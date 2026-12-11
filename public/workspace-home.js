(() => {
    const $ = id => document.getElementById(id);
    const data = window.WorkspaceHomeData;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const clock = new Intl.DateTimeFormat('pt-BR', {
        dateStyle:'short', timeStyle:'short', timeZone:'America/Sao_Paulo',
    });
    const integer = new Intl.NumberFormat('pt-BR');
    const percent = new Intl.NumberFormat('pt-BR', {style:'percent', maximumFractionDigits:1});
    const statusLabels = {within:'Dentro da meta', outside:'Fora da meta', ineligible:'Sem avaliação de meta', missing:'Sem registro'};
    const statusTones = {within:'good', outside:'attention', ineligible:'secondary', missing:'neutral'};
    const kindLabels = {indicator:'Indicador', chart:'Gráfico', kpi:'KPI do painel'};
    const chartLabels = {line:'Linha', area:'Área', bar:'Colunas', horizontalBar:'Barras', rank:'Ranking', table:'Tabela',
        doughnut:'Rosca', radar:'Radar', polarArea:'Tabela de valores'};
    const standardCharts = ['chart1','chart2','chart3','chart4'];
    const interval = 8000;
    const pageSize = 9;
    const element = (tag, className, content) => {
        const node = document.createElement(tag);
        node.className = className;
        if (content != null) node.textContent = content;
        return node;
    };
    const searchText = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
    const cssColor = name => getComputedStyle(root).getPropertyValue('--home-' + name).trim();
    const format = (value, unit) => DashboardCharts.format(value, unit);
    const sectorOf = item => item?.setor || 'Sem setor';
    const sourceOf = entry => [...entry.panels].join(' · ') || (entry.kind === 'indicator' ? sectorOf(entry.indicator.item) : 'Sem painel vinculado');
    const unitOf = entry => entry.config?.unit || (entry.indicator ? DashboardCharts.unit(entry.indicator.item) : '');

    let root, carousel, controls, active, userId, autoplayPreference, inView = false;
    let readingState, catalogKey, syncKey, catalog = [], deck = [], points = [], position = -1, latestPosition = -1, slideIndex = 0;
    let overview = data.summarize([], null);
    let slideKey, chart, distributionChart, distributionMode = 'gauge', slideMotion;
    let kind = 'all', showCount = pageSize;
    let timer, progress, startedAt, remaining = interval, gesture;

    function playing() { return autoplayPreference ?? !reduced.matches; }

    function pauseClock() {
        if (timer != null) {
            clearTimeout(timer);
            remaining = Math.max(0, remaining - (performance.now() - startedAt));
            timer = null;
        }
        progress?.pause();
    }

    function resetClock() {
        pauseClock();
        progress?.cancel();
        progress = null;
        remaining = interval;
    }

    function schedule() {
        const focus = document.activeElement;
        const blocked = !active || !inView || document.hidden || !playing() || deck.length < 2 || gesture ||
            document.querySelector('dialog[open]') || !$('modalDetail').classList.contains('hidden') ||
            carousel.contains(focus) && focus !== $('homePlayback') ||
            matchMedia('(hover: hover)').matches && $('homeSlide').matches(':hover');
        if (blocked) {
            pauseClock();
            return;
        }
        if (timer != null) return;
        if (!reduced.matches) {
            progress ??= $('homeProgress').animate(
                [{transform:'scaleX(0)'},{transform:'scaleX(1)'}], {duration:interval, fill:'both'},
            );
            progress.play();
        }
        startedAt = performance.now();
        timer = setTimeout(() => {
            timer = null;
            go(slideIndex + 1);
        }, remaining);
    }

    function readPreference() {
        try {
            const saved = JSON.parse(localStorage.getItem('dgranel.home.' + userId));
            return typeof saved?.auto === 'boolean' ? saved.auto : null;
        } catch { return null; }
    }

    function updateControls() {
        $('homePosition').textContent = (slideIndex + 1) + ' / ' + deck.length;
        for (const id of ['homePrevious','homePlayback','homeNext']) $(id).disabled = deck.length < 2;
        const playback = $('homePlayback');
        const label = playing() ? 'Pausar reprodução automática' : 'Iniciar reprodução automática';
        playback.dataset.playing = String(playing());
        playback.setAttribute('aria-label', label);
        playback.title = label;
    }

    function chartOptions(animate) {
        return {
            responsive:true, maintainAspectRatio:false, animation:animate && !reduced.matches ? {duration:520} : false,
            plugins:{
                'dgranel-motion-presentation':false, datalabels:false,
                tooltip:{backgroundColor:cssColor('panel'), titleColor:cssColor('text'), bodyColor:cssColor('text'),
                    borderColor:cssColor('border'), borderWidth:1, padding:11},
            },
        };
    }

    function indicatorChart(entry, model) {
        const {history, target, current} = model;
        const unit = unitOf(entry);
        const bars = /^(qtd\.?|unid\.?)$/i.test(unit);
        const hasHistory = history.some(point => point.value !== null);
        const area = !bars && unit !== '%' && history.every(point => point.value === null || point.value >= 0) && !(target < 0);
        const line = cssColor('chart-line'), accent = cssColor('accent');
        const datasets = [{
            label:'Resultado',
            data:history.map(point => point.value),
            backgroundColor:bars ? history.map(point => point === current ? line : line + '64') : line + '23',
            borderColor:line, borderWidth:bars ? 0 : 2, borderRadius:bars ? 5 : 0, maxBarThickness:40,
            pointRadius:history.map(point => point === current ? 4 : 2.5), pointHoverRadius:6,
            pointBackgroundColor:history.map(point => point === current ? accent : line),
            fill:area, spanGaps:false,
        }];
        if (target !== null) datasets.push({
            type:'line', label:'Meta atual', data:history.map(() => target), borderColor:accent, borderDash:[5,4],
            borderWidth:1.5, pointRadius:0, spanGaps:false,
        });
        const ink = cssColor('muted');
        const options = {
            scales:{
                x:{grid:{display:false}, border:{display:false}, ticks:{color:ink, maxRotation:0, font:{size:11}}},
                y:{beginAtZero:bars || area, grace:'6%', grid:{color:cssColor('grid')}, border:{display:false},
                    ticks:{color:ink, maxTicksLimit:5, callback:value => format(value, unit === '%' ? '%' : '')}},
            },
            interaction:{mode:'index', intersect:false},
            plugins:{
                legend:{display:datasets.length > 1, labels:{color:ink, usePointStyle:true, boxWidth:8}},
                tooltip:{callbacks:{label:context => context.dataset.label + ' · ' + format(context.parsed.y, unit)}},
            },
        };
        return {
            chart:hasHistory ? {type:bars ? 'bar' : 'line', data:{labels:history.map(point => point.label), datasets}, options} : null,
            table:{headers:['Competência','Resultado', ...(target === null ? [] : ['Meta atual'])],
                rows:hasHistory ? history.map(point => [point.label, format(point.value, unit),
                    ...(target === null ? [] : [format(target, unit)])]) : [],
                issue:hasHistory ? '' : 'Nenhum registro no histórico deste recorte.'},
        };
    }

    function applyChartModel(model, title, animate) {
        chart?.destroy();
        chart = null;
        const canvas = $('homeCanvas'), area = $('homeChartArea'), message = $('homeChartMessage');
        const values = $('homeChartValues'), slide = $('homeSlide');
        const hasRows = model.table.rows.length > 0;
        let showPlot = Boolean(model.chart && typeof window.Chart === 'function');
        canvas.hidden = !showPlot;
        area.hidden = !showPlot && hasRows;
        if (showPlot) {
            const defaults = chartOptions(animate);
            const config = model.chart;
            const plugins = {...config.options.plugins, ...defaults.plugins};
            plugins.tooltip = {...config.options.plugins.tooltip, ...defaults.plugins.tooltip};
            canvas.setAttribute('aria-label', title);
            try {
                chart = new Chart(canvas, {...config, options:{...config.options, ...defaults, plugins}});
            } catch {
                showPlot = false;
            }
        }
        canvas.hidden = !showPlot;
        area.hidden = !showPlot && hasRows;
        message.hidden = showPlot || hasRows;
        message.textContent = model.table.issue || 'Gráfico indisponível no momento.';
        slide.classList.toggle('home-table-slide', !showPlot && hasRows);
        slide.classList.toggle('home-has-values', hasRows);
        values.replaceChildren();
        if (!hasRows) return;
        const table = dashboardChartTable(model.table);
        table.setAttribute('aria-label', 'Valores de ' + title);
        if (showPlot) {
            const details = element('details', 'home-values');
            details.append(element('summary', '', 'Ver valores'), table);
            values.append(details);
        } else values.append(table);
    }

    function renderSlide(animate = false, direction = 1) {
        const entry = deck[slideIndex];
        $('homeSlide').hidden = controls.hidden = !entry;
        $('homeFeatureEmpty').hidden = Boolean(entry);
        if (!entry) {
            chart?.destroy();
            chart = null;
            slideKey = null;
            $('homeEmptyTitle').textContent = readingState === 'ready' ? 'Nenhum gráfico ou indicador cadastrado'
                : readingState === 'loading' ? 'Carregando a operação' : 'Dados indisponíveis';
            $('homeEmptyText').textContent = readingState === 'ready' ? 'Os gráficos e indicadores aparecerão aqui ao serem cadastrados.'
                : readingState === 'loading' ? 'Aguardando leitura da base.' : 'Consulte o estado da sincronização no rodapé.';
            return;
        }
        updateControls();
        const nextKey = JSON.stringify([catalogKey, currentTheme, position, entry.key]);
        if (slideKey === nextKey || document.hidden) return;
        slideKey = nextKey;
        $('homeSlide').setAttribute('aria-label', $('homePosition').textContent);
        $('homeSector').textContent = kindLabels[entry.kind] + ' · ' + sourceOf(entry);
        $('homeIndicatorName').textContent = entry.title;
        const status = $('homeTargetStatus'), meta = $('homeSlideMeta'), variation = $('homeVariation');
        const indicator = entry.indicator;
        $('homeReading').hidden = status.hidden = $('homeOpenIndicator').hidden = !indicator;
        let model;
        if (entry.kind === 'chart') {
            model = buildDashboardChart(entry.config, points.slice(0, position + 1).map(point => point.label));
            meta.textContent = [entry.config.desc, model.table.rows.length ? model.table.issue || model.note : ''].filter(Boolean).join(' · ');
        } else if (indicator) {
            const analysis = data.series(indicator, points, position);
            const {current, previous, delta, target, direction:rule, result, unconfirmed} = analysis;
            const unit = unitOf(entry);
            $('homeValue').textContent = format(current?.value ?? null, unit);
            const directional = ['menor_melhor','maior_melhor'].includes(rule);
            variation.dataset.tone = delta && directional
                ? (rule === 'menor_melhor' ? delta < 0 : delta > 0) ? 'good' : 'attention' : 'neutral';
            variation.textContent = delta === null ? 'Sem comparação mensal' :
                (delta === 0 ? 'Sem variação' : (delta > 0 ? '+' : '') +
                    (unit === '%' ? format(delta) + ' p.p.' : format(delta, unit))) + ' vs. ' + previous.label;
            const state = overview.readings.get(indicator.key)?.status;
            status.textContent = result !== 'N/A' || state === 'missing' ? statusLabels[state]
                : unconfirmed ? 'Meta zero a confirmar' : target === null ? 'Sem meta'
                : rule === 'neutro' ? 'Direção neutra' : 'Direção pendente';
            status.dataset.tone = statusTones[state] ?? 'neutral';
            meta.textContent = [current?.label, target === null ? null : 'Meta atual ' + format(target, unit),
                INTELLIGENCE_DIRECTION_LABELS[rule]].filter(Boolean).join(' · ');
            model = indicatorChart(entry, analysis);
        } else {
            meta.textContent = 'O indicador vinculado a este KPI está indisponível.';
            model = {table:{rows:[], issue:'Nenhum histórico disponível.'}};
        }
        meta.hidden = !meta.textContent;
        applyChartModel(model, entry.title, animate);
        slideMotion?.cancel();
        if (animate && !reduced.matches) {
            slideMotion = $('homeSlide').animate(
                [{opacity:.3, transform:'translateX(' + (8 * direction) + 'px)'},{opacity:1, transform:'translateX(0)'}],
                {duration:380, easing:'cubic-bezier(.2,.7,.2,1)'},
            );
        }
    }

    function go(index, manual = false) {
        if (!deck.length) return;
        const next = (index + deck.length) % deck.length;
        const direction = index >= slideIndex ? 1 : -1;
        resetClock();
        slideIndex = next;
        renderSlide(true, direction);
        if (manual) $('homeAnnouncement').textContent = deck[next].title + ' · ' + $('homePosition').textContent;
        syncCatalogSelection();
        schedule();
    }

    function renderDistribution(animate) {
        const {counts} = overview;
        const mode = distributionMode, gauge = mode === 'gauge';
        const keys = gauge ? ['within','outside'] : Object.keys(statusLabels);
        const values = keys.map(key => counts[key]);
        const eligible = counts.within + counts.outside;
        const available = readingState === 'ready' && position >= 0 && catalog.length > 0;
        const visual = $('homeDistributionVisual'), empty = $('homeDistributionEmpty'), canvas = $('homeDistributionChart');
        const canPlot = available && values.some(Boolean) && typeof window.Chart === 'function';
        visual.dataset.mode = mode;
        visual.hidden = !canPlot;
        empty.hidden = canPlot;
        empty.textContent = !available ? 'Sem indicadores na competência.' : !values.some(Boolean) ?
            'Nenhum indicador avaliável na competência.' : 'Gráfico indisponível no momento.';
        $('homeDistributionValue').hidden = !gauge;
        $('homeDistributionLegend').hidden = !available;
        $('homeDistributionMode').disabled = !available;
        $('homeDistributionPeriod').textContent = points[position]?.label ?? 'Sem competência selecionada';
        $('homeRate').textContent = eligible ? percent.format(counts.within / eligible) : '—';
        for (const [key, id] of Object.entries({within:'homeWithinLegend', outside:'homeOutsideLegend',
            ineligible:'homeIneligibleLegend', missing:'homeMissingLegend'})) $(id).textContent = integer.format(counts[key]);
        distributionChart?.destroy();
        distributionChart = null;
        if (!canPlot || document.hidden) return;
        const labels = keys.map(key => statusLabels[key]);
        canvas.setAttribute('aria-label', labels.map((label,index) => label + ' ' + values[index]).join(', '));
        const options = chartOptions(animate);
        options.plugins.legend = {display:false};
        const colors = keys.map(key => cssColor('plot-' + statusTones[key]));
        distributionChart = new Chart(canvas, {
            type:mode === 'pie' ? 'pie' : 'doughnut',
            data:{labels, datasets:[{data:values, backgroundColor:colors, borderColor:cssColor('panel'), borderWidth:2, hoverOffset:4}]},
            options:{...options, cutout:mode === 'pie' ? 0 : gauge ? '77%' : '62%', rotation:gauge ? -90 : 0,
                circumference:gauge ? 180 : 360, layout:{padding:5}},
        });
    }

    function renderMetrics() {
        const {counts} = overview;
        const available = readingState === 'ready';
        const hasPeriod = position >= 0;
        const eligible = counts.within + counts.outside, total = catalog.length;
        const recorded = total - counts.missing;
        const evaluated = eligible ? 'De ' + eligible + ' avaliáveis' : 'Sem indicadores avaliáveis';
        const metrics = [
            ['Total', available ? total : null, available ? recorded + ' com registro na competência' : 'Base indisponível', recorded, total],
            ['OnTarget', hasPeriod && eligible ? counts.within : null, evaluated, counts.within, eligible],
            ['Outside', hasPeriod && eligible ? counts.outside : null, evaluated, counts.outside, eligible],
            ['Missing', hasPeriod ? counts.missing : null, hasPeriod ? 'De ' + total + ' cadastrados' : 'Sem competência disponível', counts.missing, total],
        ];
        for (const [key, count, caption, part, whole] of metrics) {
            const value = $('home' + key);
            value.dataset.value = String(count);
            value.textContent = count === null ? '—' : integer.format(count);
            const prefix = key === 'OnTarget' ? 'On' : key;
            $('home' + prefix + 'Context').textContent = caption;
            $('home' + prefix + 'Meter').style.width = whole ? part / whole * 100 + '%' : '0%';
        }
        root.querySelectorAll('[data-home-status]').forEach(button => {
            const key = button.dataset.homeStatus;
            button.disabled = key === 'all' ? !total : !hasPeriod || !counts[key];
        });
    }

    function renderSectors() {
        const list = $('homeSectorList');
        list.replaceChildren();
        if (position < 0 || !overview.sectors.length) {
            list.append(element('p','home-chart-message','Sem registros por setor.'));
            return;
        }
        for (const {name, total, recorded} of overview.sectors) {
            const button = element('button', 'home-sector-row');
            button.type = 'button';
            button.title = name;
            button.setAttribute('aria-label', name + ', ' + recorded + ' de ' + total + ' indicadores com registro');
            const meter = element('span', 'home-meter');
            const fill = element('span', '');
            fill.style.width = recorded / total * 100 + '%';
            meter.append(fill);
            button.append(element('span', 'home-sector-name', name), element('strong', '', recorded + ' / ' + total), meter);
            button.onclick = () => showCatalog('all', name);
            list.append(button);
        }
    }

    function syncCatalogSelection() {
        for (const item of $('homeCatalogGrid').querySelectorAll('button[data-entry]')) {
            item.setAttribute('aria-current', String(item.dataset.entry === deck[slideIndex]?.key));
        }
    }

    function renderCatalog() {
        const term = searchText($('homeSearch').value);
        const sector = $('homeSectorFilter').value, status = $('homeStatusFilter').value;
        const filtered = deck.filter(entry => {
            const item = entry.indicator?.item;
            const reading = overview.readings.get(entry.indicator?.key);
            return (kind === 'all' || entry.kind === kind) &&
                (!sector || item && sectorOf(item) === sector) && (status === 'all' || reading?.status === status) &&
                (!term || searchText([entry.title, sourceOf(entry), item?.setor, item?.indicador, entry.config?.desc].join(' ')).includes(term));
        });
        root.querySelectorAll('[data-home-kind]').forEach(button =>
            button.setAttribute('aria-pressed', String(button.dataset.homeKind === kind)));
        const shown = Math.min(showCount, filtered.length);
        $('homeCatalogCount').textContent = filtered.length ? shown + ' de ' + filtered.length + ' itens' : 'Nenhum item encontrado';
        $('homeCatalogMore').hidden = shown >= filtered.length;
        const cards = filtered.slice(0, shown).map(entry => {
            const button = element('button', 'home-catalog-card');
            button.type = 'button';
            button.dataset.entry = entry.key;
            button.dataset.kind = entry.kind;
            const source = sourceOf(entry);
            const reading = overview.readings.get(entry.indicator?.key);
            const value = reading ? format(reading.value, unitOf(entry)) : chartLabels[entry.config?.type] || kindLabels[entry.kind];
            const badge = element('span', 'home-card-badge', kindLabels[entry.kind]);
            const headline = element('span','home-card-name',entry.title);
            const detail = element('span','home-card-source',source);
            const tileValue = element('strong','home-card-value',value);
            tileValue.dataset.tone = statusTones[reading?.status] ?? 'neutral';
            button.append(badge, headline, detail, tileValue);
            button.onclick = () => {
                go(deck.indexOf(entry), true);
                jumpTo($('homeFeatureTitle'), carousel);
            };
            return button;
        });
        $('homeCatalogGrid').replaceChildren(...cards);
        syncCatalogSelection();
    }

    function jumpTo(heading, host) {
        heading.focus({preventScroll:true});
        host.scrollIntoView({block:'start', behavior:reduced.matches ? 'instant' : 'smooth'});
    }

    function showCatalog(status, sector = '') {
        kind = 'indicator';
        $('homeSearch').value = '';
        $('homeSectorFilter').value = sector;
        $('homeStatusFilter').value = status;
        showCount = pageSize;
        renderCatalog();
        jumpTo($('homeCatalogTitle'), $('homeCatalog'));
    }

    function refreshSync() {
        const nextKey = JSON.stringify([catalogKey, isSavingState, hasUnsavedChanges, $('lastSavedTag').textContent]);
        if (nextKey === syncKey) return;
        syncKey = nextKey;
        const savedAt = pendingTracker.version ? new Date(pendingTracker.version) : null;
        const available = readingState === 'ready';
        const updated = available && savedAt && Number.isFinite(savedAt.valueOf()) ? ' · ' + clock.format(savedAt) : '';
        const latest = catalog.reduce((date, {item}) => Math.max(date, Date.parse(item.ultimaAtualizacao) || -Infinity), -Infinity);
        $('homeMonthlyUpdate').hidden = !Number.isFinite(latest);
        if (Number.isFinite(latest)) $('homeMonthlyUpdate').textContent = 'Dados mensais · ' + clock.format(latest);
        $('homeSyncLabel').textContent = readingState === 'loading' ? 'Sincronizando…' : !available ? 'Leitura indisponível'
            : isSavingState ? 'Salvando…' : $('lastSavedTag').textContent === 'Falha ao salvar' ? 'Falha ao salvar'
            : hasUnsavedChanges ? 'Alterações pendentes' : updated ? 'Base confirmada' + updated : 'Base carregada';
    }

    function refresh() {
        if (!root) return;
        if (!currentSession || root.classList.contains('hidden')) {
            if (active) {
                active.abort();
                active = null;
                inView = false;
                gesture = null;
                resetClock();
                chart?.destroy();
                distributionChart?.destroy();
                chart = distributionChart = null;
                slideMotion?.cancel();
                slideKey = catalogKey = null;
            }
            if (!currentSession) userId = null;
            return;
        }
        if (userId !== currentSession.user?.id) {
            userId = currentSession.user?.id;
            autoplayPreference = readPreference();
            $('homePeriod').dataset.selected = '';
            $('homeSearch').value = '';
            $('homeStatusFilter').value = 'all';
            $('homeSectorFilter').value = '';
            kind = 'all';
            showCount = pageSize;
            deck = [];
            slideIndex = 0;
            catalogKey = null;
            resetClock();
        }
        if (!active) observePlayback();
        const state = document.body.hasAttribute('data-reading') ? 'loading'
            : supabaseReady && supabaseStateLoaded ? 'ready' : 'error';
        const labels = getDashboardMonthLabels();
        const nextKey = JSON.stringify([state, stateRevision, pendingTracker.version, activeYear, labels]);
        if (nextKey !== catalogKey) {
            const previous = deck[slideIndex]?.key;
            catalogKey = nextKey;
            readingState = state;
            const ready = state === 'ready';
            catalog = ready ? data.entries(currentData, item => getDashboardChartData(item, labels).values) : [];
            points = ready ? data.periods(labels, new Date(), activeYear !== null) : [];
            const readStandard = id => standardCharts.includes(id) ? getDefaultChartConfig(id) : null;
            deck = ready ? data.rotation(catalog, dashboards, customCharts, kpiCards, readStandard, indicatorIndex) : [];
            slideIndex = Math.max(0, deck.findIndex(entry => entry.key === previous));
            if (previous !== deck[slideIndex]?.key) resetClock();
            const picker = $('homePeriod');
            picker.replaceChildren(new Option('Mais recente', ''), ...points.map(point => new Option(point.label, point.label)));
            picker.disabled = !points.length;
            const recent = points.findLastIndex(point => catalog.some(entry => data.numeric(entry.values[point.index]) !== null));
            latestPosition = recent < 0 ? points.length - 1 : recent;
            picker.options[0].textContent = points.length ? points[latestPosition].label + ' · mais recente' : 'Indisponível';
            picker.value = points.some(point => point.label === picker.dataset.selected) ? picker.dataset.selected : '';
            position = picker.value ? points.findIndex(point => point.label === picker.value) : latestPosition;
            const counts = deck.reduce((totals, {kind}) => { totals[kind]++; return totals; }, {chart:0, kpi:0, indicator:0});
            const label = (count, one, many) => integer.format(count) + ' ' + (count === 1 ? one : many);
            $('homeDeckSummary').textContent = ready
                ? [label(counts.chart,'gráfico','gráficos'),label(counts.kpi,'KPI','KPIs'),
                    label(counts.indicator,'indicador','indicadores')].join(' · ')
                : 'Gráficos, KPIs e indicadores da operação';
            updateOverview();
        }
        refreshSync();
        renderSlide();
        schedule();
    }

    function updateOverview() {
        overview = data.summarize(catalog, points[position]);
        const select = $('homeSectorFilter'), selected = select.value;
        const options = overview.sectors.map(({name}) => name).sort((a,b) => a.localeCompare(b,'pt-BR'));
        select.replaceChildren(new Option('Todos os setores', ''), ...options.map(name => new Option(name, name)));
        select.value = options.includes(selected) ? selected : '';
        renderMetrics();
        renderDistribution(true);
        renderSectors();
        renderCatalog();
    }

    function observePlayback() {
        active = new AbortController();
        const {signal} = active;
        const intersection = new IntersectionObserver(([entry]) => {
            inView = entry.intersectionRatio >= .25;
            schedule();
        }, {threshold:.25});
        intersection.observe(carousel);
        const modal = new MutationObserver(schedule);
        modal.observe($('modalDetail'), {attributes:true, attributeFilter:['class']});
        signal.addEventListener('abort', () => { intersection.disconnect(); modal.disconnect(); });
        for (const type of ['pointerenter','pointerleave']) $('homeSlide').addEventListener(type, () => queueMicrotask(schedule), {signal});
        for (const type of ['focusin','focusout','close']) document.addEventListener(type, () => queueMicrotask(schedule), {signal, capture:true});
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                chart?.destroy();
                distributionChart?.destroy();
                chart = distributionChart = null;
                slideKey = null;
            } else {
                renderDistribution(false);
                renderSlide();
            }
            schedule();
        }, {signal});
        reduced.addEventListener('change', () => {
            slideMotion?.cancel();
            resetClock();
            updateControls();
            schedule();
        }, {signal});
    }

    document.addEventListener('DOMContentLoaded', () => {
        root = $('view-home');
        carousel = $('homeCarousel');
        controls = $('homeControls');
        $('homePeriod').onchange = event => {
            const picker = event.target;
            picker.dataset.selected = picker.value;
            position = picker.value ? points.findIndex(point => point.label === picker.value) : latestPosition;
            resetClock();
            updateOverview();
            refresh();
        };
        $('homeDistributionMode').onchange = event => {
            distributionMode = event.target.value;
            renderDistribution(true);
        };
        $('homeSync').onclick = () => window.DGranelDataStatus?.open($('homeSync'));
        $('homeOpenIndicator').onclick = () => openDetailModal(deck[slideIndex].indicator.index);
        $('homePrevious').onclick = () => go(slideIndex - 1, true);
        $('homeNext').onclick = () => go(slideIndex + 1, true);
        $('homePlayback').onclick = () => {
            autoplayPreference = !playing();
            try { localStorage.setItem('dgranel.home.' + userId, JSON.stringify({auto:autoplayPreference})); } catch {}
            resetClock();
            updateControls();
            schedule();
        };
        carousel.addEventListener('keydown', event => {
            if (!['ArrowLeft','ArrowRight'].includes(event.key) || deck.length < 2 ||
                event.target.closest('.dashboard-chart-table')) return;
            event.preventDefault();
            go(slideIndex + (event.key === 'ArrowRight' ? 1 : -1), true);
        });
        const slide = $('homeSlide');
        slide.addEventListener('pointerdown', event => {
            if (event.pointerType !== 'touch' || event.target.closest('button, summary, .dashboard-chart-table')) return;
            gesture = [event.clientX, event.clientY];
            slide.setPointerCapture(event.pointerId);
            schedule();
        });
        slide.addEventListener('pointerup', event => {
            if (!gesture) return;
            const dx = event.clientX - gesture[0], dy = event.clientY - gesture[1];
            gesture = null;
            if (deck.length > 1 && Math.abs(dx) > 45 && Math.abs(dy) < 35) go(slideIndex + (dx < 0 ? 1 : -1), true);
            schedule();
        });
        slide.addEventListener('pointercancel', () => { gesture = null; schedule(); });
        const filter = () => { showCount = pageSize; renderCatalog(); };
        $('homeSearch').oninput = filter;
        $('homeSectorFilter').onchange = filter;
        $('homeStatusFilter').onchange = filter;
        root.querySelectorAll('[data-home-kind]').forEach(button => {
            button.onclick = () => {
                kind = button.dataset.homeKind;
                if (kind === 'chart') {
                    $('homeSectorFilter').value = '';
                    $('homeStatusFilter').value = 'all';
                }
                filter();
            };
        });
        root.querySelectorAll('[data-home-status]').forEach(button => {
            button.onclick = () => showCatalog(button.dataset.homeStatus);
        });
        $('homeCatalogMore').onclick = () => {
            const firstNew = showCount;
            showCount += pageSize;
            renderCatalog();
            $('homeCatalogGrid').children[firstNew]?.focus();
        };
        refresh();
    });
    window.DGranelHome = {
        refresh,
        themeChanged() {
            if (!active) return;
            renderDistribution(false);
            renderSlide();
        },
    };
})();
