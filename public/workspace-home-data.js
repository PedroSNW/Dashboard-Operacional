(() => {
    const calendar = new Intl.DateTimeFormat('en', {timeZone:'America/Sao_Paulo', year:'numeric', month:'numeric'});
    const numeric = value => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
        Number.isFinite(Number(value)) ? Number(value) : null;
    const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

    function periods(labels, now = new Date(), includeFuture = false) {
        const parts = Object.fromEntries(calendar.formatToParts(now).map(part => [part.type, part.value]));
        const current = Number(parts.year) * 12 + Number(parts.month) - 1;
        const points = labels.map((label, index) => ({
            label, index, key: /\d{2,4}$/.test(label) ? OnePageModel.competency(label).key : null,
        }));
        if (points.every(point => point.key !== null)) points.sort((a,b) => a.key - b.key);
        return includeFuture ? points : points.filter(point => point.key === null || point.key <= current);
    }

    function entries(items, read = item => getMonthlyData(item).values) {
        const occurrences = new Map();
        return items.map((item, index) => {
            const base = item.id != null && item.id !== '' ? 'id:' + item.id
                : 'legacy:' + getIndicatorIdentity(item.setor, item.indicador);
            const ordinal = occurrences.get(base) ?? 0;
            occurrences.set(base, ordinal + 1);
            return {item, index, key:JSON.stringify([base, ordinal]), values:read(item)};
        });
    }

    function pickBestMatch(catalog, used, rules) {
        for (const rule of rules) {
            const found = catalog.find(entry => {
                if (used.has(entry.key)) return false;
                const name = normalize(entry.item.indicador);
                const sector = normalize(entry.item.setor);
                return rule(name, sector);
            });
            if (found) {
                used.add(found.key);
                return found;
            }
        }
        return null;
    }

    function curatedGroups(catalog, points, position) {
        const used = new Set();
        const toCard = indicator => ({
            key: indicator.key,
            kind: 'indicator',
            indicator,
            panels: new Set(),
            title: indicator.item.indicador,
        });

        // Grupo 1: Segurança & Risco Viário (4 solicitados + 2 complementares)
        const safetySpecs = [
            [n => n.includes('total de acidentes') && n.includes('mensal'), n => n.includes('total de acidentes')],
            [n => n.includes('acidentes com culpa') && n.includes('mensal'), n => n.includes('acidentes com culpa')],
            [n => n.includes('media geral score'), n => n.includes('score')],
            [n => n.includes('km') && n.includes('rodados'), n => n.includes('quilometros rodados')],
            [n => n.includes('acidente') && n.includes('milhao'), n => n.includes('taxa de acidentes')],
            [n => n.includes('velocidade'), n => n.includes('telemetria'), n => n.includes('treinamento')],
        ];

        // Grupo 2: Frota, Custos & Infrações (5 solicitados + 1 complementar)
        const fleetSpecs = [
            [n => n.includes('veiculos ativos') && n.includes('cavalo'), n => n.includes('cavalos mecanicos')],
            [n => n.includes('veiculos ativos') && n.includes('semirreboque'), n => n.includes('semirreboques')],
            [n => n === 'prejuizo' || n.startsWith('prejuizo'), n => n.includes('prejuizo')],
            [n => n.includes('autuacoes tratadas'), n => n.includes('autuacoes')],
            [n => n.includes('40%') && n.includes('multa'), n => n.includes('multas pagas')],
            [n => n.includes('document'), n => n.includes('multa'), n => n.includes('frota')],
        ];

        const safety = safetySpecs.map(rules => pickBestMatch(catalog, used, rules)).filter(Boolean);
        const fleet = fleetSpecs.map(rules => pickBestMatch(catalog, used, rules)).filter(Boolean);

        const validCandidates = catalog.filter(entry => !used.has(entry.key) && numeric(entry.values[points[position]?.index]) !== null);
        while (safety.length < 6 && validCandidates.length) {
            const next = validCandidates.shift();
            used.add(next.key);
            safety.push(next);
        }
        while (fleet.length < 6 && validCandidates.length) {
            const next = validCandidates.shift();
            used.add(next.key);
            fleet.push(next);
        }

        return {
            safety: safety.map(toCard),
            fleet: fleet.map(toCard),
        };
    }

    function rotation(catalog, dashboards, customCharts, kpis, defaultConfig, indexOf) {
        const items = new Map();
        const chartById = new Map(customCharts.map(chart => [chart.id, chart]));
        const kpiById = new Map(kpis.map(kpi => [kpi.id, kpi]));
        const register = (type, ref, panel) => {
            const key = JSON.stringify([type, ref]);
            let entry = items.get(key);
            if (!entry) {
                const config = type === 'default-chart' ? defaultConfig(ref)
                    : type === 'custom-chart' ? chartById.get(ref) : kpiById.get(ref);
                if (!config || config.deleted) return;
                const kind = type === 'kpi' ? 'kpi' : 'chart';
                const indicator = kind === 'kpi' ? catalog[indexOf(config, 'indicator')] : null;
                entry = {key, kind, config, indicator, panels:new Set(), title:config.title || (kind === 'kpi' ? 'KPI' : 'Gráfico')};
                items.set(key, entry);
            }
            if (panel) entry.panels.add(panel);
        };
        for (const {name, widgets} of dashboards) {
            for (const {type, ref} of widgets) {
                if (['default-chart','custom-chart','kpi'].includes(type)) register(type, ref, name);
            }
        }
        for (const chart of customCharts) register('custom-chart', chart.id);
        for (const kpi of kpis) register('kpi', kpi.id);
        const saved = [...items.values()];
        return [
            ...catalog.map(indicator => ({
                key:indicator.key, kind:'indicator', indicator, panels:new Set(), title:indicator.item.indicador,
            })),
            ...saved.filter(entry => entry.kind === 'chart'),
            ...saved.filter(entry => entry.kind === 'kpi'),
        ];
    }

    function evaluation(item, value) {
        const rawTarget = numeric(item.meta);
        const unconfirmed = rawTarget === 0 && item.metaZeroConfirmada !== true;
        const target = unconfirmed ? null : rawTarget;
        const direction = getIntelligenceDirection(item);
        const result = compareIndicatorTarget(value, target, direction);
        return {target, direction, result, unconfirmed};
    }

    function series(entry, points, position) {
        const history = points.slice(Math.max(0, position - 11), position + 1)
            .map(point => ({...point, value: numeric(entry.values[point.index])}));
        const current = history.at(-1);
        const prior = history.at(-2);
        const previous = prior && (current.key === null || prior.key === null || current.key - prior.key === 1) ? prior
            : current?.key != null ? { label: Competencies.labelAt(current.key - 1), value: getPreviousCalendarValue(entry.item, current.label) } : null;
        const delta = current?.value != null && previous?.value != null ? current.value - previous.value : null;
        return {history, current, previous, delta, ...evaluation(entry.item, current?.value ?? null)};
    }

    function summarize(catalog, point) {
        const counts = {within:0, outside:0, ineligible:0, missing:0};
        const sectors = new Map();
        const readings = new Map();
        for (const entry of catalog) {
            const value = numeric(entry.values[point?.index]);
            const {result} = evaluation(entry.item, value);
            const status = value === null ? 'missing' : result === 'OK' ? 'within'
                : result === 'ACOMPANHAR' ? 'outside' : 'ineligible';
            readings.set(entry.key, {value, status});
            counts[status]++;

            const sector = entry.item.setor || 'Sem setor';
            const group = sectors.get(sector) ?? {name:sector, total:0, recorded:0};
            group.total++;
            if (value !== null) group.recorded++;
            sectors.set(sector, group);
        }
        return {counts, readings, sectors:[...sectors.values()].sort((a,b) =>
            b.recorded - a.recorded || b.total - a.total || a.name.localeCompare(b.name, 'pt-BR'))};
    }

    window.WorkspaceHomeData = {numeric, periods, entries, curatedGroups, rotation, evaluation, series, summarize};
})();
