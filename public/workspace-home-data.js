(() => {
    // O cadastro legado pode não ter ID. Use a mesma identidade setor + indicador da importação.
    const featured = [
        ['Controle de Sinistro', 'Total de acidentes - Mensal'],
        ['Controlde de Sinistro', 'Acidentes com culpa - Mensal'],
        ['Controle de Sinistro', 'ACIDENTE POR (MILHAO) DE KM RODADO - Mensal'],
        ['Controle de Velocidade', 'Numero de motoristas com ocorrencias acima da velocidade permitida - Mensal'],
        ['Controle de Penalidade', 'Multas Mapeadas Mês - Mensal'],
        ['Controle de Penalidade/Autuações', 'Redução quantidade de multas por frota - Mensal'],
        ['Controle de SCORE do motorista', 'SCORE - Mensal'],
        ['Controle de de Autuações', 'Autuações tratadas'],
    ].map(([sector, name]) => getIndicatorIdentity(sector, name));
    const calendar = new Intl.DateTimeFormat('en', {timeZone:'America/Sao_Paulo', year:'numeric', month:'numeric'});
    const dateTime = new Intl.DateTimeFormat('pt-BR', {timeZone:'America/Sao_Paulo', hour:'numeric', hourCycle:'h23'});
    const numeric = value => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
        Number.isFinite(Number(value)) ? Number(value) : null;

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
            const identity = getIndicatorIdentity(item.setor, item.indicador);
            const base = item.id != null && item.id !== '' ? 'id:' + item.id : 'legacy:' + identity;
            const ordinal = occurrences.get(base) ?? 0;
            occurrences.set(base, ordinal + 1);
            return {item, index, identity, key: JSON.stringify([base, ordinal]), values:read(item)};
        });
    }

    function defaultSlides(catalog, points) {
        const available = item => points.some(point => numeric(item.values[point.index]) !== null);
        const ranked = featured.map(identity => catalog.find(item => item.identity === identity && available(item))).filter(Boolean);
        return [...new Set([...ranked, ...catalog.filter(available)])].slice(0, featured.length);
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
        const history = points.slice(Math.max(0, position - 5), position + 1)
            .map(point => ({...point, value: numeric(entry.values[point.index])}));
        const current = history.at(-1);
        const prior = history.at(-2);
        const previous = prior && (current.key === null || prior.key === null || current.key - prior.key === 1) ? prior
            : current?.key != null ? { label: Competencies.labelAt(current.key - 1), value: getPreviousCalendarValue(entry.item, current.label) } : null;
        const delta = current?.value != null && previous?.value != null ? current.value - previous.value : null;
        return {history, current, previous, delta, ...evaluation(entry.item, current?.value ?? null)};
    }

    function greeting(user, now = new Date()) {
        const hour = Number(dateTime.formatToParts(now).find(part => part.type === 'hour').value);
        const hello = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
        const name = [user?.user_metadata?.full_name, user?.user_metadata?.name]
            .find(value => typeof value === 'string' && value.trim())?.trim().split(/\s+/)[0];
        return name ? hello + ', ' + name + '.' : hello + '.';
    }

    window.WorkspaceHomeData = {numeric, periods, entries, defaultSlides, evaluation, series, greeting};
})();
