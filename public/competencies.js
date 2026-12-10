(() => {
    const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    const names = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
    const clean = value => String(value ?? '').replace(/^\uFEFF/, '').trim();
    const fold = value => clean(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const yearNumber = value => /^\d{4}$/.test(clean(value)) && Number(value) >= 1900 ? Number(value) : null;
    const labelAt = ordinal => `${months[ordinal % 12]}/${Math.floor(ordinal / 12)}`;
    function parse(value, fallback = null) {
        const text = fold(value);
        const iso = text.match(/^(\d{4})-(\d{2})$/);
        const numeric = text.match(/^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/);
        const named = text.match(/^([a-z]+)(?:\s*[ /-]\s*(\d{2}|\d{4}))?$/);
        const index = iso ? Number(iso[2]) - 1 : numeric ? Number(numeric[1]) - 1 : names.findIndex((name, m) => name === named?.[1] || fold(months[m]) === named?.[1]);
        if (index < 0 || index > 11) return null;
        const raw = iso?.[1] ?? numeric?.[2] ?? named?.[2];
        const year = raw == null ? yearNumber(fallback) : yearNumber(raw.length === 2 ? `20${raw}` : raw);
        if (raw != null && year === null) return null;
        const ordinal = year === null ? null : year * 12 + index;
        return { month: index + 1, year, ordinal, label: ordinal === null ? months[index] : labelAt(ordinal) };
    }
    const yearLabels = year => months.map((month, index) => labelAt(year * 12 + index));
    const localYear = (now = new Date()) => Number(new Intl.DateTimeFormat('en', { year:'numeric', timeZone:'America/Sao_Paulo' }).format(now));
    const sort = labels => [...new Set(labels)].sort((a, b) => parse(a).ordinal - parse(b).ordinal);
    const identity = (sector, indicator) => `${fold(sector)}::${fold(indicator)}`;
    const validId = id => typeof id === 'string' ? Boolean(id.trim()) : Number.isSafeInteger(id);
    const valueAt = (item, index) => item?.valores?.[index] ?? null;

    function identify(items) {
        const ids = new Set();
        for (const { id } of items) {
            if (id == null || id === '') continue;
            if (!validId(id) || ids.has(String(id))) throw Error('Identificadores de indicador inválidos ou duplicados na base.');
            ids.add(String(id));
        }
        return items.map((item, index) => {
            if (validId(item.id)) return item;
            let id = `indice:${index}`;
            while (ids.has(id)) id = `legado:${id}`;
            ids.add(id);
            return { ...item, id, legadoIdentidade: [item.setor ?? null, item.indicador ?? null, item.und ?? null] };
        });
    }

    function normalize(labels, items, confirmedYear = null) {
        const parsed = labels.map(label => parse(label, confirmedYear));
        if (parsed.some(value => !value)) throw Error('A base contém um rótulo de competência inválido. Confira o calendário de origem.');
        if (items.some(item => !Array.isArray(item.valores) || item.valores.length > labels.length)) {
            throw Error('Há valores sem posição correspondente no calendário. Confira a planilha de origem.');
        }
        if (parsed.some(value => value.year === null)) return { months: labels, items, unresolved: true };
        const months = sort(parsed.map(value => value.label));
        return {
            months, unresolved: false,
            items: items.map(item => {
                const byMonth = new Map();
                parsed.forEach(({ label }, index) => {
                    const value = valueAt(item, index);
                    if (value === null) return;
                    if (typeof value !== 'number' || !Number.isFinite(value)) throw Error(`Valor inválido em ${item.indicador}, ${label}.`);
                    if (byMonth.has(label) && byMonth.get(label) !== value) throw Error(`Valores diferentes na base para ${item.indicador}, ${label}.`);
                    byMonth.set(label, value);
                });
                return { ...item, valores: months.map(label => byMonth.get(label) ?? null) };
            }),
            mapping: labels.map((original, index) => ({ original, competencia: parsed[index].label }))
        };
    }

    function number(value, context) {
        const text = clean(value).replace(/^(R\$)\s*/i, '').replace(/\s*%$/, '');
        if (text === '' || text === '-') return null;
        const normalized = text.includes(',') && /^[-+]?(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/.test(text)
            ? text.replaceAll('.', '').replace(',', '.') : text;
        if (!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(normalized) || !Number.isFinite(Number(normalized))) {
            throw Error(`Valor inválido em ${context}.`);
        }
        return Number(normalized);
    }

    function addValue(values, label, value, context) {
        if (values.has(label) && values.get(label) !== value) throw Error(`Valores conflitantes para ${context}, ${label}.`);
        values.set(label, value);
    }

    function csv(rows, fallbackYear, direction) {
        const headerIndex = rows.findIndex(row => row.some(cell => fold(cell) === 'setor') && row.some(cell => fold(cell) === 'indicador'));
        if (headerIndex < 0) throw Error('O CSV precisa dos cabeçalhos Setor e Indicador.');
        const headers = rows[headerIndex].map(fold);
        const field = aliases => headers.findIndex(name => aliases.includes(name));
        const indexes = {
            sector: field(['setor']), name: field(['indicador']), id: field(['id', 'indicador_id', 'id do indicador']),
            unit: field(['und', 'und.', 'unidade']), target: field(['meta']), direction: field(['direcao', 'direcao de desempenho', 'direcaodesempenho']), year: field(['ano'])
        };
        const dates = headers.flatMap((header, index) => {
            const month = parse(header);
            return month ? [{ ...month, index }] : [];
        });
        if (!dates.length) throw Error('O CSV precisa de pelo menos uma coluna de mês.');
        const records = [];
        let needsYear = false;
        rows.slice(headerIndex + 1).forEach((row, index) => {
            if (row.every(value => clean(value) === '')) return;
            const line = `linha ${headerIndex + index + 2}`;
            const setor = clean(row[indexes.sector]), indicador = clean(row[indexes.name]);
            if (!setor || !indicador) throw Error(`Informe setor e indicador na ${line}.`);
            const id = clean(row[indexes.id]) || undefined;
            const declaredYear = clean(row[indexes.year]);
            const year = yearNumber(declaredYear);
            if (declaredYear && year === null) throw Error(`Ano inválido na ${line}. Use quatro dígitos.`);
            const values = new Map();
            for (const month of dates) {
                if (year && month.year && year !== month.year) throw Error(`Ano ${year} na ${line} conflita com ${month.label} no cabeçalho.`);
                if (month.index >= row.length) continue;
                const resolved = month.year ? month : parse(month.label, year ?? fallbackYear);
                if (resolved.year === null) { needsYear = true; continue; }
                addValue(values, resolved.label, number(row[month.index], `${line}, ${resolved.label}`), indicador);
            }
            records.push({ id, setor, indicador, und: clean(row[indexes.unit]) || 'Qtd', meta: number(row[indexes.target], `${line}, meta`),
                direcaoDesempenho: direction(row[indexes.direction]), values });
        });
        if (!records.length) throw Error('O arquivo não contém indicadores.');
        return { records, needsYear, updateCatalog: false };
    }

    function json(document, legacyLabels, direction) {
        const legacy = Array.isArray(document);
        const original = legacy ? legacyLabels : document?.competencias;
        const items = legacy ? document : document?.indicadores;
        if (legacy && !original) throw Error('Informe o calendário de origem de todas as posições do JSON legado.');
        if ((!legacy && document?.version !== 2) || !Array.isArray(original) || !Array.isArray(items)) throw Error('JSON inválido. Use a versão 2 com competências e indicadores.');
        const dates = original.map(label => parse(label));
        if (dates.some(date => !date?.year)) throw Error('Informe mês e ano em todas as competências do JSON.');
        const records = items.map(item => {
            if (!item || typeof item.setor !== 'string' || typeof item.indicador !== 'string' || !clean(item.setor) || !clean(item.indicador) ||
                (item.id != null && !validId(item.id)) || (!legacy && !validId(item.id)) || !Array.isArray(item.valores) || item.valores.length > dates.length) {
                throw Error('Indicador, ID ou lista de valores inválida no JSON.');
            }
            const values = new Map();
            item.valores.forEach((value, index) => {
                if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) throw Error(`Valor inválido em ${item.indicador}, ${dates[index].label}.`);
                addValue(values, dates[index].label, value, item.indicador);
            });
            if (item.meta != null && (typeof item.meta !== 'number' || !Number.isFinite(item.meta))) throw Error(`Meta inválida em ${item.indicador}.`);
            const catalog = { setor: clean(item.setor), indicador: clean(item.indicador) };
            if (Object.hasOwn(item, 'und')) catalog.und = clean(item.und) || 'Qtd';
            if (Object.hasOwn(item, 'meta')) catalog.meta = item.meta;
            if (Object.hasOwn(item, 'direcaoDesempenho')) catalog.direcaoDesempenho = direction(item.direcaoDesempenho);
            if (Object.hasOwn(item, 'metaZeroConfirmada')) catalog.metaZeroConfirmada = item.metaZeroConfirmada === true;
            return { ...catalog, id: item.id, values };
        });
        return { records, needsYear: false, updateCatalog: true, reorder: !legacy };
    }

    function plan(items, months, input, makeId) {
        const byId = new Map(items.map(item => [String(item.id), item]));
        const byName = new Map();
        for (const item of items) {
            const name = identity(item.setor, item.indicador);
            if (!byName.has(name)) byName.set(name, []);
            byName.get(name).push(item);
        }
        const proposed = new Map();
        for (const { id, values, ...fields } of input.records) {
            const candidates = byName.get(identity(fields.setor, fields.indicador)) ?? [];
            if (id == null && candidates.length > 1) throw Error(`Há mais de um indicador chamado ${fields.indicador}. Importe com o ID do indicador.`);
            const existing = id == null ? candidates[0] : byId.get(String(id));
            if (!existing && id != null && candidates.length) throw Error(`O ID de ${fields.indicador} diverge do cadastro.`);
            const key = id == null && !existing ? JSON.stringify(['name', identity(fields.setor, fields.indicador)]) : JSON.stringify(['id', String(existing?.id ?? id)]);
            let entry = proposed.get(key);
            if (!entry) {
                const item = existing ? { ...existing, ...(input.updateCatalog ? fields : {}) } : { meta: null, und: 'Qtd', ...fields, id: id ?? makeId() };
                entry = { item, values: new Map(), existing };
                proposed.set(key, entry);
            } else if (input.updateCatalog || identity(entry.item.setor, entry.item.indicador) !== identity(fields.setor, fields.indicador)) {
                throw Error(`Indicador duplicado ou conflitante no arquivo: ${fields.indicador}.`);
            }
            for (const [label, value] of values) addValue(entry.values, label, value, fields.indicador);
        }

        const entries = new Map([...proposed.values()].map(entry => [String(entry.item.id), entry]));
        if (entries.size !== proposed.size) throw Error('O arquivo produziria IDs de indicador duplicados.');
        const changes = [];
        const positions = new Map(months.map((label, index) => [label, index]));
        for (const { item, values, existing } of entries.values()) {
            const row = { indicador: item.indicador, setor: item.setor, id: item.id };
            if (!existing) changes.push({ ...row, kind: 'Cadastro incluído' });
            else if (input.updateCatalog && ['setor','indicador','und','meta','direcaoDesempenho','metaZeroConfirmada'].some(field => item[field] !== existing[field])) changes.push({ ...row, kind: 'Cadastro alterado' });
            for (const [label, after] of values) {
                const before = valueAt(existing, positions.get(label));
                if (before === after) continue;
                changes.push({ ...row, label, before, after, kind: after === null ? 'Removido' : before === null ? 'Incluído' : 'Alterado' });
            }
        }

        const ordered = input.reorder
            ? [...entries.values()].map(entry => entry.item).concat(items.filter(item => !entries.has(String(item.id))))
            : [...items.map(item => entries.get(String(item.id))?.item ?? item), ...[...entries.values()].filter(entry => !entry.existing).map(entry => entry.item)];
        if (input.reorder && ordered.filter(item => byId.has(String(item.id))).some((item, index) => item.id !== items[index].id)) {
            changes.push({ indicador: 'Ordem dos indicadores', kind: 'Cadastro reordenado' });
        }
        const nextMonths = sort([...months, ...changes.flatMap(change => change.label ? [change.label] : [])]);
        const nextItems = ordered.map(item => {
            const values = entries.get(String(item.id))?.values;
            const before = byId.get(String(item.id));
            return { ...item, valores: nextMonths.map(label => values?.has(label) ? values.get(label) : valueAt(before, positions.get(label))) };
        });
        return { changes, items: nextItems, months: nextMonths };
    }

    globalThis.Competencies = { parse, yearNumber, yearLabels, labelAt, localYear, sort, identity, identify, normalize, csv, json, plan, validId };
})();
