import { PGlite } from 'npm:@electric-sql/pglite@0.3.14';
import { stored } from './report-fixtures.mjs';

const assert = (condition, message) => { if (!condition) throw Error(message); };
const database = new PGlite();
const query = (sql, params) => database.query(sql, params);
const rows = async (sql, params) => (await query(sql, params)).rows;
const rejected = async (operation, message) => {
    try { await operation(); } catch (error) { assert(message.test(error.message), error.message); return; }
    throw Error('Operação inválida foi aceita.');
};
const actor1 = '00000000-0000-0000-0000-000000000001';
const actor2 = '00000000-0000-0000-0000-000000000002';
const setActor = actor => query('select set_config($1, $2, false)', ['request.jwt.claims', JSON.stringify({ sub: actor, email: `editor-${actor.at(-1)}@dgranel.com.br` })]);
const readSnapshot = async () => (await rows('select data, updated_at::text as version from public.dashboard_state where id=1'))[0];
const patchSnapshot = (data, originalVersion) => query(`update public.dashboard_state set data=$1::jsonb,
    updated_at=greatest(clock_timestamp(), updated_at + interval '1 millisecond') where id=1 and updated_at=$2::timestamptz returning id`, [JSON.stringify(data), originalVersion]);

try {
    await database.exec(`
        create role anon; create role authenticated; create role service_role;
        create schema auth;
        create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb$$;
        create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
        grant usage on schema auth to authenticated;
        create table public.dashboard_state (id bigint primary key, data jsonb not null, updated_at timestamptz not null);
        create table public.audit_logs (created_at timestamptz not null default clock_timestamp(), user_email text not null, acao text not null, detalhes text not null);
        alter table public.dashboard_state enable row level security;
        grant select,update on public.dashboard_state to authenticated;
        grant select on public.dashboard_state to anon;
        create policy state_select on public.dashboard_state for select to authenticated using (auth.uid() is not null);
        create policy state_edit on public.dashboard_state for update to authenticated using (auth.uid() is not null) with check (auth.uid() is not null);
    `);
    const legacy = stored(8);
    legacy.indicadores[0].valores = [11, 0, 3, null, null, null, null, null, null, null, null, 12];
    const approved = legacy.mesesLabels.map(label => `${label}/2026`);
    await query('insert into dashboard_state values (1,$1,$2)', [JSON.stringify(legacy), '2027-01-05T12:00:00Z']);
    const source = await readSnapshot();
    await database.exec(await Deno.readTextFile(new URL('../supabase/migrations/20261210202759_monthly_indicator_history.sql', import.meta.url)));
    assert((await readSnapshot()).version === source.version, 'Preparação alterou o snapshot de origem.');
    await rejected(() => query('select dashboard_periods.activate($1,$2,$3)', [source.version, approved, '']), /evidência/);
    await rejected(() => query('select dashboard_periods.activate($1,$2,$3)', ['2026-01-05T12:00:00Z', approved, 'fixture']), /snapshot mudou/);
    await rejected(() => query('select dashboard_periods.canonicalize_snapshot($1,$2)', [JSON.stringify(legacy), ['Fev/2026', ...approved.slice(1)]]), /diverge/);
    await rejected(() => query('select dashboard_periods.canonicalize_snapshot($1,$2)', [JSON.stringify({...legacy, mesesLabels:['01/2027', ...legacy.mesesLabels.slice(1)]}), approved]), /diverge/);

    await query('select dashboard_periods.activate($1,$2,$3)', [source.version, approved, 'Calendário da fixture sintética conferido.']);
    const opened = await readSnapshot();
    assert(opened.data.calendarVersion === 2 && opened.data.calendarioLegado[0].original === 'Jan', 'Rótulo original perdido.');
    assert(JSON.stringify((await rows('select snapshot_data from dashboard_periods.cutovers'))[0].snapshot_data) === JSON.stringify(source.data), 'Backup diferente da origem.');
    const cells = await rows('select indicador_id, competencia::text, valor::text from dashboard_periods.snapshot_cells($1)', [JSON.stringify(opened.data)]);
    assert(cells.length === 96, 'Grade mensal perdeu células.');
    const key = (id, month) => `${id}::${month}`;
    const actual = new Map(cells.map(row => [key(row.indicador_id, row.competencia), row.valor === null ? null : Number(row.valor)]));
    for (const [index, item] of legacy.indicadores.entries()) {
        item.valores.forEach((value, month) => {
            const date = `2026-${String(month + 1).padStart(2, '0')}-01`;
            assert(actual.has(key(`indice:${index}`, date)) && actual.get(key(`indice:${index}`, date)) === value, 'Divergência da origem por indicador e mês.');
        });
    }
    assert((await rows('select * from dashboard_periods.reconcile($1)', [JSON.stringify(opened.data)])).length === 0, 'Divergência do backfill.');
    assert((await rows('select * from dashboard_periods.monthly_audit')).length === 0, 'Backfill fabricou auditoria.');
    assert((await rows('select count(*)::int as total from dashboard_periods.monthly_values where valor=0'))[0].total === 1, 'Zero perdido.');

    await database.exec('set role anon');
    assert((await rows('select id from dashboard_state')).length === 0, 'Leitura anônima foi aberta.');
    await rejected(() => patchSnapshot(opened.data, opened.version), /permission denied/);
    await database.exec('reset role; set role authenticated');
    await setActor(actor1);
    await rejected(() => rows('select * from dashboard_periods.monthly_values'), /permission denied/);

    const january = structuredClone(opened.data);
    january.mesesLabels.push('Jan/2027');
    january.indicadores.forEach((item, index) => item.valores.push(index === 0 ? 21 : null));
    assert((await patchSnapshot(january, opened.version)).rows.length === 1, 'Primeiro editor não salvou.');
    const januarySaved = await readSnapshot();

    // Two clients read the same revision. The first one commits; the stale UPDATE matches no row.
    const march = structuredClone(januarySaved.data);
    march.indicadores[0].valores[2] = 33;
    march.indicadores[0].indicador = 'Acidentes renomeado';
    march.indicadores.reverse();
    const stale = structuredClone(januarySaved.data);
    stale.indicadores[0].valores[2] = 99;
    assert((await patchSnapshot(march, januarySaved.version)).rows.length === 1, 'Correção retroativa falhou.');
    await setActor(actor2);
    assert((await patchSnapshot(stale, januarySaved.version)).rows.length === 0, 'A edição concorrente sobrescreveu a primeira.');
    const corrected = await readSnapshot();
    assert(corrected.data.indicadores.find(item => item.id === 'indice:0').valores.join('|') === march.indicadores.at(-1).valores.join('|'), 'Recarga associou valores ao indicador errado.');
    await patchSnapshot(corrected.data, corrected.version);
    const identical = await readSnapshot();
    await database.exec('reset role');
    const edited = await rows('select indicador_id, competencia::text, autor_id, valor_anterior::text, valor_novo::text, edited_at from dashboard_periods.monthly_audit order by id');
    assert(edited.length === 2 && edited[0].competencia === '2027-01-01' && edited[0].valor_novo === '21', 'Gravação idêntica ou rejeitada deixou log.');
    assert(edited[1].competencia === '2026-03-01' && edited[1].autor_id === actor1 && edited[1].valor_anterior === '3' && edited[1].valor_novo === '33' && edited[1].edited_at, 'Auditoria retroativa incompleta.');
    assert((await rows('select detalhes from public.audit_logs')).some(log => log.detalhes.includes('Mar/2026')), 'Log de compatibilidade sem ano.');

    // Force a failure on the last statement of the trigger to verify transactionality.
    await database.exec("alter table public.audit_logs add constraint fail_synthetic_audit check (detalhes not like '%9999%')");
    const fails = structuredClone(identical.data);
    fails.indicadores.at(-1).valores[2] = 9999;
    await database.exec('set role authenticated');
    await rejected(() => patchSnapshot(fails, identical.version), /fail_synthetic_audit/);
    await database.exec('reset role');
    const stillCorrect = await readSnapshot();
    assert(stillCorrect.version === identical.version && (await rows('select * from dashboard_periods.monthly_audit')).length === 2, 'Falha na auditoria deixou alteração parcial.');
    assert((await rows('select * from dashboard_periods.reconcile($1)', [JSON.stringify(stillCorrect.data)])).length === 0, 'Falha transacional deixou divergência.');

    const reversed = (await rows('select dashboard_periods.reverse_cutover($1) as snapshot', [stillCorrect.version]))[0].snapshot;
    assert(JSON.stringify(reversed) === JSON.stringify(stillCorrect.data), 'Reversão perdeu dados após a troca.');
    assert((await rows("select count(*)::int as total from dashboard_periods.monthly_values where competencia='2027-01-01'"))[0].total === 1, 'Reversão removeu 2027 do histórico mensal.');
    assert((await rows('select * from dashboard_periods.monthly_audit')).length === 2, 'Reversão removeu auditoria.');
    assert(!(await rows("select 1 from pg_trigger where tgname='dashboard_periods_sync'")).length, 'Reversão não desativou sincronização.');
    console.log('PASS PostgreSQL local: migração e conferência de 96 células, permissões, concorrência, rollback transacional e reversão com dados de 2027.');
} finally {
    await database.close();
}
