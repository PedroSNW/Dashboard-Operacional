-- Prepare the schema. Activation is an explicit administrative step after reconciliation.
create schema dashboard_periods;
revoke all on schema dashboard_periods from public, anon, authenticated, service_role;

create table dashboard_periods.monthly_values (
    indicador_id text not null check (btrim(indicador_id) <> ''),
    competencia date not null check (extract(day from competencia) = 1),
    valor numeric not null,
    updated_at timestamptz,
    primary key (indicador_id, competencia)
);

create table dashboard_periods.monthly_audit (
    id bigint generated always as identity primary key,
    indicador_id text not null,
    indicador text not null,
    setor text not null,
    competencia date not null check (extract(day from competencia) = 1),
    autor_id uuid not null,
    autor_email text not null,
    valor_anterior numeric,
    valor_novo numeric,
    edited_at timestamptz not null,
    snapshot_version timestamptz not null,
    check (valor_anterior is distinct from valor_novo)
);

create table dashboard_periods.cutovers (
    id bigint generated always as identity primary key,
    kind text not null check (kind in ('activation', 'reversal')),
    recorded_at timestamptz not null default clock_timestamp(),
    snapshot_version timestamptz not null,
    snapshot_data jsonb not null,
    calendar_evidence text,
    calendar_mapping jsonb
);

alter table dashboard_periods.monthly_values enable row level security;
alter table dashboard_periods.monthly_audit enable row level security;
alter table dashboard_periods.cutovers enable row level security;

create function dashboard_periods.month_names()
returns text[] language sql immutable set search_path = pg_catalog as $$
    select array['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
$$;

create function dashboard_periods.label_for(competence date)
returns text language sql immutable set search_path = pg_catalog as $$
    select (dashboard_periods.month_names())[extract(month from competence)::integer] || '/' || extract(year from competence)::integer;
$$;

create function dashboard_periods.date_for(label text)
returns date language sql immutable set search_path = pg_catalog as $$
    select case when label ~ '^(Jan|Fev|Mar|Abr|Mai|Jun|Jul|Ago|Set|Out|Nov|Dez)/(19[0-9]{2}|[2-9][0-9]{3})$'
        then make_date(split_part(label, '/', 2)::integer, array_position(dashboard_periods.month_names(), split_part(label, '/', 1)), 1) end;
$$;

create function dashboard_periods.source_month(label text)
returns integer language plpgsql immutable set search_path = pg_catalog as $$
declare
    normalized text := translate(lower(btrim(label)), 'çãáé', 'caae');
    month_text text;
begin
    if normalized ~ '^[0-9]{4}-[0-9]{2}$' then return right(normalized, 2)::integer; end if;
    if normalized ~ '^[0-9]{1,2}\s*/\s*[0-9]{2,4}$' then return split_part(normalized, '/', 1)::integer; end if;
    month_text := (regexp_match(normalized, '^([a-z]+)(?:\s*[ /-]\s*(?:[0-9]{2}|[0-9]{4}))?$'))[1];
    return coalesce(array_position(array['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'], month_text),
        array_position(array['janeiro','fevereiro','marco','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'], month_text));
end;
$$;

create function dashboard_periods.source_year(label text)
returns integer language sql immutable set search_path = pg_catalog as $$
    select case when btrim(label) ~ '^[0-9]{4}-[0-9]{2}$' then left(btrim(label), 4)::integer
        when btrim(label) ~ '[ /-][0-9]{4}$' then right(btrim(label), 4)::integer
        when btrim(label) ~ '[ /-][0-9]{2}$' then 2000 + right(btrim(label), 2)::integer end;
$$;

create function dashboard_periods.validate_snapshot(snapshot jsonb)
returns void language plpgsql set search_path = pg_catalog as $$
begin
    if snapshot->'calendarVersion' is distinct from '2'::jsonb or jsonb_typeof(snapshot->'mesesLabels') is distinct from 'array'
        or jsonb_typeof(snapshot->'indicadores') is distinct from 'array' then
        raise exception 'O snapshot precisa do calendário confirmado na versão 2.';
    end if;
    if exists (
        select from (
            select dashboard_periods.date_for(label) as competence,
                lag(dashboard_periods.date_for(label)) over (order by position) as previous
            from jsonb_array_elements_text(snapshot->'mesesLabels') with ordinality as months(label, position)
        ) as calendar where competence is null or competence <= previous
    ) then raise exception 'Calendário inválido, repetido ou fora de ordem.'; end if;

    if exists (
        select from jsonb_array_elements(snapshot->'indicadores') as i(indicator)
        where coalesce(jsonb_typeof(indicator->'id'), '') not in ('string', 'number') or nullif(btrim(indicator->>'id'), '') is null
            or jsonb_typeof(indicator->'indicador') is distinct from 'string' or jsonb_typeof(indicator->'setor') is distinct from 'string'
            or jsonb_typeof(indicator->'valores') is distinct from 'array'
    ) then raise exception 'Identidade, cadastro ou série inválida no snapshot.'; end if;
    if exists (
        select from jsonb_array_elements(snapshot->'indicadores') as i(indicator)
        group by indicator->>'id' having count(*) > 1
    ) then raise exception 'IDs de indicador duplicados.'; end if;
    if exists (
        select from jsonb_array_elements(snapshot->'indicadores') as i(indicator)
        where jsonb_array_length(indicator->'valores') <> jsonb_array_length(snapshot->'mesesLabels') or exists (
            select from jsonb_array_elements(indicator->'valores') as slot(value)
            where jsonb_typeof(value) not in ('null', 'number')
        )
    ) then raise exception 'Valores mensais inválidos ou desalinhados do calendário.'; end if;
end;
$$;

create function dashboard_periods.snapshot_cells(snapshot jsonb)
returns table (indicador_id text, indicador text, setor text, competencia date, valor numeric)
language sql stable set search_path = pg_catalog as $$
    select i.indicator->>'id', i.indicator->>'indicador', i.indicator->>'setor', dashboard_periods.date_for(m.label),
        (i.indicator->'valores'->(m.position::integer - 1) #>> '{}')::numeric
    from jsonb_array_elements(snapshot->'indicadores') as i(indicator)
    cross join jsonb_array_elements_text(snapshot->'mesesLabels') with ordinality as m(label, position);
$$;

-- Each source position is explicitly mapped. Original dates with a year are also checked.
create function dashboard_periods.canonicalize_snapshot(original jsonb, approved text[], supplied_source_labels text[] default null)
returns jsonb language plpgsql set search_path = pg_catalog as $$
declare
    body jsonb := case when jsonb_typeof(original) = 'array' then jsonb_build_object('indicadores', original) else original end;
    source_labels text[];
    normalized_labels text[];
    mapping jsonb;
    indicators jsonb := '[]';
    reserved_ids text[];
    item jsonb;
    item_position integer;
    item_id text;
    next_values jsonb;
begin
    if jsonb_typeof(body->'indicadores') is distinct from 'array' or approved is null then
        raise exception 'Forneça os indicadores legados e a lista de competências aprovadas.';
    end if;
    if jsonb_typeof(body->'mesesLabels') = 'array' then
        source_labels := array(select jsonb_array_elements_text(body->'mesesLabels'));
        if supplied_source_labels is not null and supplied_source_labels is distinct from source_labels then
            raise exception 'Os rótulos informados divergem do snapshot.';
        end if;
    else
        source_labels := supplied_source_labels;
    end if;
    if source_labels is null or cardinality(source_labels) <> cardinality(approved) then
        raise exception 'Forneça os rótulos de origem e uma competência comprovada para cada posição.';
    end if;
    if exists (
        select from unnest(source_labels, approved) as x(source, target)
        cross join lateral (select dashboard_periods.date_for(x.target) as date) as k
        where k.date is null or dashboard_periods.source_month(x.source) is distinct from extract(month from k.date)::integer
            or coalesce(dashboard_periods.source_year(x.source), extract(year from k.date)::integer) <> extract(year from k.date)
    ) then raise exception 'A competência aprovada diverge do rótulo original ou tem formato inválido.'; end if;

    select array_agg(label order by dashboard_periods.date_for(label)) into normalized_labels
    from (select distinct unnest(approved) as label) as canonical;
    select coalesce(jsonb_agg(jsonb_build_object('original', source, 'competencia', target) order by position), '[]') into mapping
    from unnest(source_labels, approved) with ordinality as x(source, target, position);
    select coalesce(array_agg(indicator->>'id'), array[]::text[]) into reserved_ids
    from jsonb_array_elements(body->'indicadores') as i(indicator) where nullif(indicator->>'id', '') is not null;
    if cardinality(reserved_ids) <> (select count(distinct id) from unnest(reserved_ids) as ids(id)) then
        raise exception 'IDs de indicador duplicados no legado.';
    end if;

    for item, item_position in select indicator, position::integer from jsonb_array_elements(body->'indicadores') with ordinality as i(indicator, position) loop
        if jsonb_typeof(item->'valores') is distinct from 'array' then raise exception 'Série legada inválida.'; end if;
        if jsonb_array_length(item->'valores') > cardinality(approved) or exists (
            select from jsonb_array_elements(item->'valores') as slot(value) where jsonb_typeof(value) not in ('null', 'number')
        ) then raise exception 'Valores legados inválidos ou sem competência comprovada.'; end if;
        item_id := nullif(item->>'id', '');
        if item_id is null then
            item_id := 'indice:' || (item_position - 1);
            while item_id = any(reserved_ids) loop item_id := 'legado:' || item_id; end loop;
            reserved_ids := array_append(reserved_ids, item_id);
            item := item || jsonb_build_object('id', item_id, 'legadoIdentidade', jsonb_build_array(item->'setor', item->'indicador', item->'und'));
        end if;
        if exists (
            select from unnest(approved) with ordinality as target(label, position)
            group by label having count(distinct (item->'valores'->(position::integer - 1) #>> '{}')::numeric) > 1
        ) then raise exception 'Alias de competência com valores conflitantes para o ID %.', item_id; end if;
        select coalesce(jsonb_agg(value order by dashboard_periods.date_for(label)), '[]') into next_values from (
            select label, max((item->'valores'->(position::integer - 1) #>> '{}')::numeric) as value
            from unnest(approved) with ordinality as target(label, position) group by label
        ) as value_by_month;
        indicators := indicators || jsonb_build_array(item || jsonb_build_object('valores', next_values));
    end loop;

    body := body || jsonb_build_object('calendarVersion', 2, 'mesesLabels', coalesce(normalized_labels, array[]::text[]),
        'calendarioLegado', coalesce(body->'calendarioLegado', mapping), 'indicadores', indicators);
    perform dashboard_periods.validate_snapshot(body);
    return body;
end;
$$;

create function dashboard_periods.reconcile(snapshot jsonb)
returns table (indicador_id text, competencia date, esperado numeric, gravado numeric)
language sql stable set search_path = pg_catalog as $$
    select coalesce(c.indicador_id, m.indicador_id), coalesce(c.competencia, m.competencia), c.valor, m.valor
    from dashboard_periods.snapshot_cells(snapshot) as c
    full join dashboard_periods.monthly_values as m using (indicador_id, competencia)
    where c.valor is distinct from m.valor;
$$;

-- The caller's existing dashboard_state policies authorize the enclosing UPDATE. The private
-- trigger has only the additional responsibility of maintaining the ledger and its audit.
create function dashboard_periods.sync_monthly_values()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
    actor uuid;
    actor_email text;
    edited timestamptz := clock_timestamp();
    details text;
begin
    if old.id <> 1 then return null; end if;
    if tg_op = 'DELETE' then raise exception 'A linha operacional do Dashboard está ativa.'; end if;
    if new.id is distinct from old.id then raise exception 'O identificador do snapshot operacional não pode mudar.'; end if;
    if old.data = new.data then return null; end if;
    if new.updated_at is null or new.updated_at <= old.updated_at then raise exception 'Versão de gravação inválida.'; end if;
    perform dashboard_periods.validate_snapshot(new.data);
    if exists (select from dashboard_periods.reconcile(old.data)) then raise exception 'O snapshot anterior diverge dos valores mensais.'; end if;
    actor := auth.uid();
    actor_email := coalesce(nullif(auth.jwt()->>'email', ''), actor::text);

    with incoming as materialized (select * from dashboard_periods.snapshot_cells(new.data)),
    existing as materialized (select * from dashboard_periods.snapshot_cells(old.data) where valor is not null),
    events as (
        insert into dashboard_periods.monthly_audit
            (indicador_id, indicador, setor, competencia, autor_id, autor_email, valor_anterior, valor_novo, edited_at, snapshot_version)
        select coalesce(n.indicador_id, o.indicador_id), coalesce(n.indicador, o.indicador), coalesce(n.setor, o.setor),
            coalesce(n.competencia, o.competencia), actor, actor_email, o.valor, n.valor, edited, new.updated_at
        from incoming as n full join existing as o using (indicador_id, competencia)
        where n.valor is distinct from o.valor
        returning *
    )
    select string_agg(format('%s · Setor: %s · Competência: %s · valor anterior: %s · novo valor: %s',
        regexp_replace(indicador, '[\r\n]+', ' ', 'g'), regexp_replace(setor, '[\r\n]+', ' ', 'g'),
        dashboard_periods.label_for(competencia), coalesce(valor_anterior::text, '(vazio)'), coalesce(valor_novo::text, '(vazio)')),
        E'\n' order by indicador_id, competencia) into details from events;

    if details is null then return null; end if;
    delete from dashboard_periods.monthly_values as m where not exists (
        select from dashboard_periods.snapshot_cells(new.data) as c
        where c.indicador_id = m.indicador_id and c.competencia = m.competencia and c.valor is not null
    );
    insert into dashboard_periods.monthly_values (indicador_id, competencia, valor, updated_at)
    select indicador_id, competencia, valor, edited from dashboard_periods.snapshot_cells(new.data) where valor is not null
    on conflict (indicador_id, competencia) do update set valor = excluded.valor, updated_at = excluded.updated_at
    where monthly_values.valor is distinct from excluded.valor;

    insert into public.audit_logs (user_email, acao, detalhes)
    values (actor_email, 'ALTERAÇÃO DE VALORES CONFIRMADA',
        format('Data/hora da edição: %s (America/Sao_Paulo).', to_char(edited at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI:SS')) || E'\n' || details);
    return null;
end;
$$;

create function dashboard_periods.activate(expected_version timestamptz, approved text[], evidence text, source_labels text[] default null)
returns timestamptz language plpgsql set search_path = pg_catalog as $$
declare
    original jsonb;
    current_version timestamptz;
    next_version timestamptz;
    canonical jsonb;
begin
    if nullif(btrim(evidence), '') is null then raise exception 'Registre a evidência do calendário aprovado.'; end if;
    lock table public.dashboard_state in share row exclusive mode;
    select data, updated_at into strict original, current_version from public.dashboard_state where id = 1 for update;
    if current_version is distinct from expected_version then raise exception 'O snapshot mudou desde a conferência.'; end if;
    if exists (select from pg_trigger where tgrelid = 'public.dashboard_state'::regclass and tgname = 'dashboard_periods_sync') then
        raise exception 'O histórico mensal já está ativo.';
    end if;
    canonical := dashboard_periods.canonicalize_snapshot(original, approved, source_labels);

    if exists (select from dashboard_periods.cutovers where kind = 'activation') then
        -- A reversal kept the ledger. Re-activation requires an explicit reconciliation of any intervening edits.
        if exists (select from dashboard_periods.reconcile(canonical)) then raise exception 'Reconcilie as edições feitas depois da reversão.'; end if;
    else
        insert into dashboard_periods.monthly_values (indicador_id, competencia, valor)
        select indicador_id, competencia, valor from dashboard_periods.snapshot_cells(canonical) where valor is not null;
        if exists (select from dashboard_periods.reconcile(canonical)) then raise exception 'Reconciliação do histórico mensal falhou.'; end if;
    end if;

    insert into dashboard_periods.cutovers (kind, snapshot_version, snapshot_data, calendar_evidence, calendar_mapping)
    values ('activation', current_version, original, evidence, canonical->'calendarioLegado');
    next_version := greatest(clock_timestamp(), current_version + interval '1 millisecond');
    update public.dashboard_state set data = canonical, updated_at = next_version where id = 1;
    create trigger dashboard_periods_sync after update or delete on public.dashboard_state
    for each row execute function dashboard_periods.sync_monthly_values();
    return next_version;
end;
$$;

-- The current snapshot is already the compatibility projection. Keep it and all post-cutover rows.
create function dashboard_periods.reverse_cutover(expected_version timestamptz)
returns jsonb language plpgsql set search_path = pg_catalog as $$
declare
    current_snapshot jsonb;
    current_version timestamptz;
begin
    lock table public.dashboard_state in share row exclusive mode;
    select data, updated_at into strict current_snapshot, current_version from public.dashboard_state where id = 1 for update;
    if current_version is distinct from expected_version then raise exception 'O snapshot mudou desde a conferência.'; end if;
    if not exists (select from pg_trigger where tgrelid = 'public.dashboard_state'::regclass and tgname = 'dashboard_periods_sync') then
        raise exception 'O histórico mensal não está ativo.';
    end if;
    if exists (select from dashboard_periods.reconcile(current_snapshot)) then raise exception 'Reconcilie o snapshot e os valores mensais antes de reverter.'; end if;
    insert into dashboard_periods.cutovers (kind, snapshot_version, snapshot_data, calendar_mapping)
    values ('reversal', current_version, current_snapshot, current_snapshot->'calendarioLegado');
    drop trigger dashboard_periods_sync on public.dashboard_state;
    return current_snapshot;
end;
$$;

revoke all on all tables in schema dashboard_periods from public, anon, authenticated, service_role;
revoke all on all functions in schema dashboard_periods from public, anon, authenticated, service_role;
