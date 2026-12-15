(() => {
    const $ = id => document.getElementById(id);
    const data = window.WorkspaceHomeData;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const integer = new Intl.NumberFormat('pt-BR');
    const percent = new Intl.NumberFormat('pt-BR', {style:'percent', maximumFractionDigits:1});
    const statusLabels = {within:'Dentro da meta', outside:'Fora da meta', ineligible:'Monitoramento', missing:'Sem registro'};
    const statusTones = {within:'good', outside:'attention', ineligible:'secondary', missing:'neutral'};
    const kindLabels = {indicator:'Indicador', chart:'Gráfico', kpi:'KPI'};
    const chartLabels = {line:'Linha', area:'Área', bar:'Colunas', horizontalBar:'Barras', rank:'Ranking', table:'Tabela',
        doughnut:'Rosca', radar:'Radar', polarArea:'Tabela de valores'};
    const standardCharts = ['chart1','chart2','chart3','chart4'];
    const interval = 9500;

    const element = (tag, className, content) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (content != null) node.textContent = content;
        return node;
    };
    const button = (className, content, action) => {
        const node = element('button', className, content);
        node.type = 'button';
        node.onclick = action;
        return node;
    };
    const searchText = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
    const cssColor = name => getComputedStyle(root).getPropertyValue('--home-' + name).trim();
    const format = (value, unit) => DashboardCharts.format(value, unit);
    const sectorOf = item => item?.setor || 'Sem setor';
    const sourceOf = entry => [...entry.panels].join(' · ') || (entry.kind === 'indicator' ? sectorOf(entry.indicator.item) : 'Painel personalizado');
    const unitOf = entry => entry.config?.unit || (entry.indicator ? DashboardCharts.unit(entry.indicator.item) : '');

    const overviewPage = {key:'overview', shortTitle:'Panorama', title:'Panorama operacional', eyebrow:'Visão consolidada', host:'homeOverviewPage'};
    const safetyPage = {key:'safety', shortTitle:'Segurança & Risco', title:'Segurança viária & prevenção', eyebrow:'Indicadores críticos de segurança', host:'homeChartsPage', entries:[]};
    const fleetPage = {key:'fleet', shortTitle:'Frota & Custos', title:'Frota ativa, custos & infrações', eyebrow:'Dimensionamento e impacto financeiro', host:'homeChartsPage', entries:[]};
    const sectorsPage = {key:'sectors', shortTitle:'Setores', title:'Setores e situação das metas', eyebrow:'Cobertura dos dados', host:'homeSectorsPage'};

    let root, stage, active, userId, autoplay, readingState, catalogKey, syncKey;
    let catalog = [], deck = [], points = [], position = -1, latestPosition = -1, overview = data.summarize([], null), history = [];
    let pages = [overviewPage], pageIndex = 0, focusedEntry = null;
    let sectorPage = 0, sectorsPerPage = 5, catalogPage = 0;
    let timer, progress, startedAt, remaining = interval, gesture, chartHover = false, transition;
    const charts = new Map();

    const playing = () => autoplay ?? !reduced.matches;
    const page = () => pages[pageIndex] ?? overviewPage;
    const activePanel = () => $(page().host);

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
        if (!active || document.hidden || !playing() || pages.length < 2 || gesture || chartHover ||
            document.querySelector('dialog[open]') || !$('modalDetail').classList.contains('hidden') ||
            root.contains(focus) && focus !== $('homePlayback')) {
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
        timer = setTimeout(() => { timer = null; go(pageIndex + 1); }, remaining);
    }

    function renderTabPills() {
        const container = $('homePageTabs');
        if (!container) return;
        container.replaceChildren(...pages.map((item, index) => {
            const tab = button('home-page-tab', '', () => go(index, true));
            tab.role = 'tab';
            tab.setAttribute('aria-selected', String(index === pageIndex));
            if (index === pageIndex) tab.dataset.active = 'true';
            tab.append(element('span', 'home-tab-index', String(index + 1)), element('span', 'home-tab-label', item.shortTitle));
            return tab;
        }));
    }

    function updateControls() {
        renderTabPills();
        $('homePosition').textContent = (pageIndex + 1) + ' / ' + pages.length;
        $('homeActiveScreenBadge').textContent = 'Tela ' + (pageIndex + 1) + ' de ' + pages.length + ' · ' + page().shortTitle;
        $('homeBrowseCount').textContent = integer.format(deck.length);
        for (const id of ['homePrevious','homePlayback','homeNext']) $(id).disabled = pages.length < 2;
        $('homeBrowse').disabled = !deck.length;
        const playback = $('homePlayback');
        const label = playing() ? 'Pausar apresentação' : 'Iniciar apresentação';
        playback.dataset.playing = String(playing());
        playback.setAttribute('aria-label', label);
        playback.title = label;
    }

    function rebuildPages() {
        const old = page();
        const groups = catalog.length && position >= 0 ? data.curatedGroups(catalog, points, position) : {safety:[], fleet:[]};
        safetyPage.entries = groups.safety;
        fleetPage.entries = groups.fleet;

        const nextPages = [overviewPage];
        if (safetyPage.entries.length) nextPages.push(safetyPage);
        if (fleetPage.entries.length) nextPages.push(fleetPage);
        if (catalog.length && position >= 0) nextPages.push(sectorsPage);

        pages = nextPages;
        const keepIndex = pages.findIndex(item => item.key === old.key);
        pageIndex = keepIndex >= 0 ? keepIndex : 0;
        updateControls();
    }

    function clearTransition() { transition?.(); transition = null; }

    function snapshotOf(previous) {
        const snapshot = previous.cloneNode(true);
        snapshot.removeAttribute('id');
        snapshot.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
        snapshot.setAttribute('aria-hidden', 'true');
        snapshot.inert = true;
        const originals = previous.querySelectorAll('canvas');
        for (const [index, clone] of [...snapshot.querySelectorAll('canvas')].entries()) {
            const original = originals[index];
            if (original.width && original.height) clone.getContext('2d').drawImage(original, 0, 0);
        }
        const selects = previous.querySelectorAll('select');
        snapshot.querySelectorAll('select').forEach((select,index) => { select.selectedIndex = selects[index].selectedIndex; });
        snapshot.classList.add('home-outgoing');
        return snapshot;
    }

    function animatePage(snapshot, next, direction) {
        stage.append(snapshot);
        const settings = {duration:360, easing:'cubic-bezier(.22,.72,.24,1)'};
        const leave = snapshot.animate([{transform:'translateX(0)', opacity:1},{transform:'translateX(' + (-28 * direction) + 'px)', opacity:0}], settings);
        const enter = next.animate([{transform:'translateX(' + (28 * direction) + 'px)', opacity:0},{transform:'translateX(0)', opacity:1}], settings);
        const cleanup = () => { leave.cancel(); enter.cancel(); snapshot.remove(); };
        transition = cleanup;
        enter.finished.then(() => { if (transition === cleanup) clearTransition(); }, () => {});
    }

    function go(index, manual = false, entryKey = null, direction = index >= pageIndex ? 1 : -1) {
        if (!Number.isInteger(index) || !active) return;
        const next = (index + pages.length) % pages.length;
        const previous = activePanel();
        clearTransition();
        resetClock();
        const changed = next !== pageIndex;
        const snapshot = changed && !reduced.matches && !document.hidden ? snapshotOf(previous) : null;
        pageIndex = next;
        focusedEntry = entryKey;
        chartHover = false;
        renderPage(changed);
        if (snapshot) animatePage(snapshot, activePanel(), direction);
        if (manual) $('homeAnnouncement').textContent = page().title + ' · Tela ' + $('homePosition').textContent;
        schedule();
    }

    function destroyPlots() {
        for (const chart of charts.values()) chart.destroy();
        charts.clear();
    }

    function draw(canvas, config, animate, empty = 'Nenhum registro no período.') {
        charts.get(canvas)?.destroy();
        charts.delete(canvas);
        const message = canvas.parentElement.querySelector('.home-chart-message');
        const available = Boolean(config && typeof window.Chart === 'function' && !document.hidden);
        canvas.hidden = !available;
        if (message) {
            message.hidden = available;
            message.textContent = config ? 'Gráfico indisponível no momento.' : empty;
        }
        if (!available) return;
        const options = config.options ?? {};
        const plugins = {...options.plugins, 'dgranel-motion-presentation':false, datalabels:false,
            tooltip:{...options.plugins?.tooltip, backgroundColor:cssColor('panel'), titleColor:cssColor('text'),
                bodyColor:cssColor('text'), borderColor:cssColor('border'), borderWidth:1, padding:10, cornerRadius:10}};
        try {
            charts.set(canvas, new Chart(canvas, {...config, options:{...options, plugins,
                responsive:true, maintainAspectRatio:false, animation:animate && !reduced.matches ? {duration:420} : false}}));
        } catch {
            Chart.getChart(canvas)?.destroy();
            canvas.hidden = true;
            if (message) { message.hidden = false; }
        }
    }

    function renderMetrics() {
        const {counts} = overview;
        const ready = readingState === 'ready', hasPeriod = position >= 0;
        const eligible = counts.within + counts.outside, total = catalog.length;
        const recorded = total - counts.missing;
        const evaluated = eligible ? 'De ' + eligible + ' avaliáveis' : 'Sem indicadores avaliáveis';
        const rateText = hasPeriod && eligible ? percent.format(counts.within / eligible) : '—';
        $('homeBannerRate').textContent = rateText;

        const metrics = [
            ['Total', ready ? total : null, ready ? recorded + ' com registro' : readingState === 'loading' ? 'Carregando' : 'Base indisponível', recorded, total],
            ['OnTarget', hasPeriod && eligible ? counts.within : null, evaluated, counts.within, eligible],
            ['Outside', hasPeriod && eligible ? counts.outside : null, evaluated, counts.outside, eligible],
            ['Missing', hasPeriod ? counts.missing : null, hasPeriod ? 'De ' + total + ' cadastrados' : 'Sem competência', counts.missing, total],
        ];
        for (const [key, count, caption, part, whole] of metrics) {
            const value = $('home' + key);
            const prefix = key === 'OnTarget' ? 'On' : key;
            value.dataset.value = String(count);
            value.textContent = count == null ? '—' : integer.format(count);
            $('home' + prefix + 'Context').textContent = caption;
            $('home' + prefix + 'Meter').style.width = whole ? part / whole * 100 + '%' : '0%';
        }
        root.querySelectorAll('[data-home-status]').forEach(node => {
            const key = node.dataset.homeStatus;
            node.disabled = key === 'all' ? !total : !hasPeriod || !counts[key];
        });
    }

    function renderHistory(animate) {
        const valid = history.some(({counts}) => counts.within + counts.outside);
        const ink = cssColor('muted');
        const colors = ['within','outside'].map(key => cssColor('plot-' + statusTones[key]));
        const datasets = ['within','outside'].map((key,index) => ({
            label:statusLabels[key], data:history.map(({counts}) => counts.within + counts.outside ? counts[key] : null),
            borderColor:colors[index], backgroundColor: context => {
                const {ctx, chartArea} = context.chart;
                if (!chartArea) return colors[index] + '22';
                const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                gradient.addColorStop(0, colors[index] + (index === 0 ? '38' : '22'));
                gradient.addColorStop(1, colors[index] + '00');
                return gradient;
            }, borderWidth:2.4, fill:true, pointRadius:3, pointHoverRadius:6,
            pointBackgroundColor:colors[index], cubicInterpolationMode:'monotone', spanGaps:false,
        }));
        draw($('homeHistoryChart'), valid ? {
            type:'line', data:{labels:history.map(point => point.label), datasets},
            options:{interaction:{mode:'index', intersect:false}, plugins:{legend:{display:false}},
                scales:{
                    x:{grid:{display:false}, border:{display:false}, ticks:{color:ink,maxRotation:0,maxTicksLimit:8,font:{size:10}}},
                    y:{beginAtZero:true, grid:{color:cssColor('grid')}, border:{display:false}, ticks:{color:ink,precision:0,maxTicksLimit:5,font:{size:10}}},
                }},
        } : null, animate, readingState === 'loading' ? 'Carregando a operação…' : 'Sem avaliações de meta no período.');
    }

    function renderDistribution(gauge, animate) {
        const keys = gauge ? ['within','outside'] : Object.keys(statusLabels);
        const {counts} = overview;
        const values = keys.map(key => counts[key]);
        const eligible = counts.within + counts.outside;
        const labels = keys.map(key => statusLabels[key]);
        const canvas = $(gauge ? 'homeGaugeChart' : 'homeDistributionChart');
        const mode = gauge ? 'doughnut' : $('homeDistributionMode').value;
        canvas.setAttribute('aria-label', labels.map((label,index) => label + ' ' + values[index]).join(', '));
        if (gauge) {
            $('homeGaugeValue').hidden = !eligible;
            $('homeRate').textContent = eligible ? percent.format(counts.within / eligible) : '—';
            $('homeGaugeContext').textContent = eligible ? counts.within + ' de ' + eligible + ' indicadores na meta' : 'Sem indicadores avaliáveis';
        } else {
            $('homeDistributionPeriod').textContent = points[position]?.label ?? 'Sem competência';
            for (const [key,id] of Object.entries({within:'homeWithinLegend', outside:'homeOutsideLegend', ineligible:'homeIneligibleLegend', missing:'homeMissingLegend'})) $(id).textContent = integer.format(counts[key]);
        }
        draw(canvas, values.some(Boolean) ? {
            type:mode,
            data:{labels, datasets:[{data:values, backgroundColor:keys.map(key => cssColor('plot-' + statusTones[key])),
                borderColor:cssColor('panel'), borderWidth:2, hoverOffset:5, borderRadius:gauge ? 6 : 3}]},
            plugins:gauge ? [{id:'home-gauge-label', afterUpdate(plot) {
                const arc = plot.getDatasetMeta(0).data[0];
                if (!arc) return;
                const {y, outerRadius} = arc.getProps(['y','outerRadius'], true);
                $('homeGaugeValue').style.top = Math.max(0, y - outerRadius * .12) + 'px';
            }}] : [],
            options:{plugins:{legend:{display:false}}, cutout:mode === 'pie' ? 0 : gauge ? '78%' : '66%',
                rotation:gauge ? -90 : 0, circumference:gauge ? 180 : 360, layout:{padding:4}},
        } : null, animate, gauge ? 'Sem avaliação nesta competência.' : 'Sem indicadores na competência.');
    }

    function renderSectors() {
        const sectors = overview.sectors;
        const max = Math.max(1, Math.ceil(sectors.length / sectorsPerPage));
        sectorPage = Math.min(sectorPage, max - 1);
        $('homeSectorControls').hidden = max === 1;
        $('homeSectorPosition').textContent = (sectorPage + 1) + ' / ' + max;
        $('homeSectorPrevious').disabled = sectorPage === 0;
        $('homeSectorNext').disabled = sectorPage === max - 1;
        $('homeSectorList').replaceChildren(...sectors.slice(sectorPage * sectorsPerPage, (sectorPage + 1) * sectorsPerPage)
            .map(({name, total, recorded}) => {
                const row = button('home-sector-row', '', () => showCatalog('all', name, 'all'));
                row.title = name;
                row.setAttribute('aria-label', name + ', ' + recorded + ' de ' + total + ' indicadores com registro');
                const meter = element('span','home-meter'), fill = element('span','');
                fill.style.width = recorded / total * 100 + '%';
                meter.append(fill);
                row.append(element('span','home-sector-name',name), element('strong','',recorded + ' / ' + total), meter);
                return row;
            }));
    }

    function indicatorChart(entry, model) {
        const {history, target, current} = model;
        const recentHistory = history.slice(-6);
        const unit = unitOf(entry);
        const bars = /^(qtd\.?|unid\.?)$/i.test(unit);
        const hasHistory = recentHistory.some(point => point.value !== null);
        const line = cssColor('chart-line'), accent = cssColor('accent');
        const datasets = [{
            label:'Resultado', data:recentHistory.map(point => point.value),
            backgroundColor:bars ? recentHistory.map(point => point === current ? line : line + '55') : context => {
                const {ctx, chartArea} = context.chart;
                if (!chartArea) return line + '24';
                const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                gradient.addColorStop(0, line + '36'); gradient.addColorStop(1, line + '00'); return gradient;
            }, borderColor:line, borderWidth:bars ? 0 : 2.2, borderRadius:bars ? 6 : 0, maxBarThickness:28,
            pointRadius:recentHistory.map(point => point === current ? 4.5 : 2.5), pointHoverRadius:6,
            pointBackgroundColor:recentHistory.map(point => point === current ? accent : line),
            cubicInterpolationMode:'monotone', fill:!bars, spanGaps:false,
        }];
        if (target !== null) datasets.push({type:'line', label:'Meta', data:recentHistory.map(() => target),
            borderColor:accent, borderDash:[4,4], borderWidth:1.5, pointRadius:0, spanGaps:false});
        const ink = cssColor('muted');
        const options = {scales:{
            x:{grid:{display:false}, border:{display:false}, ticks:{color:ink, maxRotation:0, font:{size:10}}},
            y:{beginAtZero:bars, grace:'8%', grid:{color:cssColor('grid')}, border:{display:false},
                ticks:{color:ink, maxTicksLimit:4, font:{size:10}, callback:value => format(value, unit === '%' ? '%' : '')}},
        }, interaction:{mode:'index', intersect:false}, plugins:{legend:{display:false},
            tooltip:{callbacks:{label:context => context.dataset.label + ' · ' + format(context.parsed.y, unit)}}}};
        return {chart:hasHistory ? {type:bars ? 'bar' : 'line', data:{labels:recentHistory.map(point => point.label), datasets}, options} : null,
            table:{headers:['Competência','Resultado', ...(target === null ? [] : ['Meta atual'])],
                rows:history.some(p => p.value !== null) ? history.map(point => [point.label, format(point.value, unit), ...(target === null ? [] : [format(target, unit)])]) : [],
                issue:hasHistory ? '' : 'Sem histórico no período.'}};
    }

    function showValues(title, table) {
        $('homeValuesTitle').textContent = title;
        $('homeValuesTable').replaceChildren(dashboardChartTable(table));
        $('homeValuesDialog').showModal();
        schedule();
    }

    function renderEntry(entry, plots, animate, index) {
        const article = element('article','home-panel home-entry');
        article.style.setProperty('--stagger', String(index));
        article.dataset.entry = entry.key;
        article.dataset.kind = entry.kind;
        if (entry.key === focusedEntry) article.dataset.focused = '';

        const indicator = entry.indicator;
        const analysis = data.series(indicator, points, position);
        const {current, previous, delta, target, direction, unconfirmed} = analysis;
        const status = overview.readings.get(indicator.key)?.status ?? 'missing';
        const unit = unitOf(entry);

        const topBar = element('div', 'home-entry-top');
        const badgeGroup = element('div', 'home-entry-badges');
        badgeGroup.append(element('span', 'home-sector-pill', sectorOf(indicator.item)));
        const statusBadge = element('span', 'home-status', status !== 'ineligible' ? statusLabels[status]
            : unconfirmed ? 'Meta 0 a confirmar' : statusLabels.ineligible);
        statusBadge.dataset.tone = statusTones[status];
        badgeGroup.append(statusBadge);

        const actions = element('div', 'home-entry-actions');
        const model = indicatorChart(entry, analysis);
        if (model.table.rows.length) {
            const tblBtn = button('home-mini-icon-btn', '⊞', e => { e.stopPropagation(); showValues(entry.title, model.table); });
            tblBtn.title = 'Ver tabela de valores';
            tblBtn.setAttribute('aria-label', 'Ver tabela de valores de ' + entry.title);
            actions.append(tblBtn);
        }
        const detailBtn = button('home-mini-icon-btn', '↗', e => { e.stopPropagation(); openDetailModal(indicator.index); });
        detailBtn.title = 'Abrir análise completa do indicador';
        detailBtn.setAttribute('aria-label', 'Abrir análise completa de ' + entry.title);
        actions.append(detailBtn);
        topBar.append(badgeGroup, actions);

        const name = element('h3', '', entry.title);
        name.title = entry.title;
        const reading = element('div', 'home-reading');
        reading.append(element('strong', '', format(current?.value ?? null, unit)));

        const comparable = ['menor_melhor','maior_melhor'].includes(direction);
        if (delta != null && previous) {
            const arrow = delta > 0 ? '↑ ' : delta < 0 ? '↓ ' : '• ';
            const diffStr = delta === 0 ? 'Estável' : arrow + (delta > 0 ? '+' : '') + (unit === '%' ? format(delta) + ' p.p.' : format(delta, unit));
            const deltaPill = element('span', 'home-delta-pill', diffStr + ' vs. ' + previous.label);
            if (delta !== 0 && comparable) deltaPill.dataset.tone = (direction === 'menor_melhor' ? delta < 0 : delta > 0) ? 'good' : 'attention';
            else deltaPill.dataset.tone = 'neutral';
            reading.append(deltaPill);
        } else {
            const metaInfo = element('span', 'home-delta-pill', target != null ? 'Meta: ' + format(target, unit) : 'Sem meta definida');
            metaInfo.dataset.tone = 'neutral';
            reading.append(metaInfo);
        }

        article.append(topBar, name, reading,
            element('p', 'home-entry-note', target != null ? 'Meta definida: ' + format(target, unit) : 'Acompanhamento operacional mensal'));

        const plot = element('div', 'home-chart');
        const canvas = element('canvas', '');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', entry.title);
        plot.append(canvas, element('p', 'home-chart-message'));
        article.append(plot);
        plots.push(() => draw(canvas, model.chart, animate, model.table.issue));
        article.onclick = () => openDetailModal(indicator.index);
        return article;
    }

    function renderPage(animate = false) {
        const current = page();
        destroyPlots();
        for (const id of ['homeOverviewPage','homeSectorsPage','homeChartsPage']) $(id).hidden = id !== current.host;
        if (current === overviewPage) {
            renderHistory(animate);
            renderDistribution(true, animate);
        } else if (current === sectorsPage) {
            renderDistribution(false, animate);
            renderSectors();
        } else {
            $('homeChartsTitle').textContent = current.title;
            $('homeChartsSubtitle').textContent = current.eyebrow + ' · ' + current.entries.length + ' indicadores';
            const grid = $('homeChartGrid');
            const plots = [];
            grid.replaceChildren(...current.entries.map((entry, idx) => renderEntry(entry, plots, animate, idx)));
            plots.forEach(render => render());
        }
        updateControls();
    }

    function renderCatalog() {
        const term = searchText($('homeSearch').value);
        const sector = $('homeSectorFilter').value, status = $('homeStatusFilter').value, kind = $('homeKindFilter').value;
        const filtered = deck.filter(entry => {
            const item = entry.indicator?.item;
            const reading = overview.readings.get(entry.indicator?.key);
            return (kind === 'all' || entry.kind === kind) &&
                (!sector || item && sectorOf(item) === sector) && (status === 'all' || reading?.status === status) &&
                (!term || searchText([entry.title, sourceOf(entry), item?.setor, item?.indicador, entry.config?.desc].join(' ')).includes(term));
        });
        const size = innerHeight < 530 ? 4 : innerHeight < 690 ? 6 : 8;
        const max = Math.max(1, Math.ceil(filtered.length / size));
        catalogPage = Math.min(catalogPage, max - 1);
        $('homeCatalogCount').textContent = filtered.length ? integer.format(filtered.length) + (filtered.length === 1 ? ' item encontrado' : ' itens encontrados') : 'Nenhum item encontrado';
        $('homeCatalogPrevious').disabled = catalogPage === 0;
        $('homeCatalogNext').disabled = catalogPage === max - 1;
        $('homeCatalogPosition').textContent = (catalogPage + 1) + ' / ' + max;
        $('homeCatalogGrid').replaceChildren(...filtered.slice(catalogPage * size, (catalogPage + 1) * size).map(entry => {
            const card = button('home-catalog-card','', () => {
                $('homeCatalog').close();
                if (entry.indicator) openDetailModal(entry.indicator.index);
                else {
                    const targetScreen = pages.findIndex(item => item.entries?.some(e => e.key === entry.key));
                    if (targetScreen >= 0) go(targetScreen, true, entry.key);
                }
            });
            const reading = overview.readings.get(entry.indicator?.key);
            const value = reading ? format(reading.value, unitOf(entry)) : chartLabels[entry.config?.type] || kindLabels[entry.kind];
            const caption = element('span','home-catalog-name',entry.title);
            const description = element('small','',kindLabels[entry.kind] + ' · ' + sourceOf(entry));
            caption.title = entry.title;
            description.title = description.textContent;
            const result = element('strong','',value);
            result.dataset.tone = statusTones[reading?.status] ?? 'neutral';
            card.append(caption,description,result);
            return card;
        }));
    }

    function showCatalog(status = 'all', sector = '', kind = 'indicator') {
        $('homeKindFilter').value = kind;
        $('homeSearch').value = '';
        $('homeSectorFilter').value = sector;
        $('homeStatusFilter').value = status;
        catalogPage = 0;
        renderCatalog();
        $('homeCatalog').showModal();
        schedule();
    }

    function refreshSync() {
        const key = JSON.stringify([catalogKey, isSavingState, hasUnsavedChanges, $('lastSavedTag').textContent]);
        if (key === syncKey) return;
        syncKey = key;
        const syncBtn = $('homeSync');
        const state = readingState === 'loading' ? 'loading' : readingState !== 'ready' ? 'error'
            : isSavingState ? 'loading' : $('lastSavedTag').textContent === 'Falha ao salvar' ? 'error'
            : hasUnsavedChanges ? 'warning' : 'ready';
        syncBtn.dataset.state = state;
        $('homeSyncLabel').textContent = readingState === 'loading' ? 'Sincronizando…' : readingState !== 'ready' ? 'Leitura indisponível'
            : isSavingState ? 'Salvando…' : $('lastSavedTag').textContent === 'Falha ao salvar' ? 'Falha ao salvar'
            : hasUnsavedChanges ? 'Alterações pendentes' : 'Base sincronizada';
    }

    function updateOverview() {
        overview = data.summarize(catalog, points[position]);
        history = points.slice(Math.max(0,position - 11), position + 1)
            .map(point => ({label:point.label, counts:data.summarize(catalog, point).counts}));
        const select = $('homeSectorFilter'), selected = select.value;
        const sectors = overview.sectors.map(({name}) => name).sort((a,b) => a.localeCompare(b,'pt-BR'));
        select.replaceChildren(new Option('Todos os setores',''), ...sectors.map(name => new Option(name,name)));
        select.value = sectors.includes(selected) ? selected : '';
        renderMetrics();
        rebuildPages();
        renderPage(true);
        if ($('homeCatalog').open) renderCatalog();
    }

    function refresh() {
        if (!root) return;
        if (!currentSession || root.classList.contains('hidden')) {
            if (active) {
                active.abort(); active = null; gesture = null; chartHover = false;
                resetClock(); clearTransition(); destroyPlots();
                root.querySelectorAll('dialog[open]').forEach(dialog => dialog.close()); catalogKey = null;
            }
            if (!currentSession) userId = null;
            return;
        }
        if (userId !== currentSession.user?.id) {
            userId = currentSession.user?.id;
            try { autoplay = JSON.parse(localStorage.getItem('dgranel.home.' + userId))?.auto; } catch { autoplay = null; }
            if (typeof autoplay !== 'boolean') autoplay = null;
            $('homePeriod').dataset.selected = '';
            pages = [overviewPage]; pageIndex = sectorPage = 0; focusedEntry = null; catalogKey = null; resetClock();
        }
        if (!active) observePresentation();
        const state = document.body.hasAttribute('data-reading') ? 'loading'
            : supabaseReady && supabaseStateLoaded ? 'ready' : 'error';
        const labels = getDashboardMonthLabels();
        const key = JSON.stringify([state, stateRevision, pendingTracker.version, activeYear, labels]);
        if (key !== catalogKey) {
            catalogKey = key; readingState = state; const ready = state === 'ready';
            catalog = ready ? data.entries(currentData, item => getDashboardChartData(item, labels).values) : [];
            points = ready ? data.periods(labels, new Date(), activeYear !== null) : [];
            const readStandard = id => standardCharts.includes(id) ? getDefaultChartConfig(id) : null;
            deck = ready ? data.rotation(catalog, dashboards, customCharts, kpiCards, readStandard, indicatorIndex) : [];
            const picker = $('homePeriod');
            picker.replaceChildren(new Option('Mais recente',''), ...points.map(point => new Option(point.label,point.label)));
            picker.disabled = !points.length;
            const recent = points.findLastIndex(point => catalog.some(entry => data.numeric(entry.values[point.index]) !== null));
            latestPosition = recent < 0 ? points.length - 1 : recent;
            picker.options[0].textContent = points.length ? points[latestPosition].label + ' · mais recente' : 'Indisponível';
            picker.value = points.some(point => point.label === picker.dataset.selected) ? picker.dataset.selected : '';
            position = picker.value ? points.findIndex(point => point.label === picker.value) : latestPosition;
            updateOverview();
        }
        refreshSync(); schedule();
    }

    function observePresentation() {
        active = new AbortController();
        const {signal} = active;
        const resize = new ResizeObserver(([{contentRect:{width,height}}]) => {
            const sectorSize = Math.max(3, Math.min(9, Math.floor((width < 610 ? height * .45 - 66 : height - 120) / 48)));
            if (sectorSize !== sectorsPerPage) {
                sectorsPerPage = sectorSize;
                if (page() === sectorsPage) renderSectors();
            }
            if ($('homeCatalog').open) renderCatalog();
        });
        resize.observe(stage);
        const detail = new MutationObserver(schedule);
        detail.observe($('modalDetail'), {attributes:true, attributeFilter:['class']});
        signal.addEventListener('abort', () => { resize.disconnect(); detail.disconnect(); });
        for (const type of ['focusin','focusout','close']) document.addEventListener(type, () => queueMicrotask(schedule), {signal, capture:true});
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) { clearTransition(); destroyPlots(); } else renderPage();
            schedule();
        }, {signal});
        reduced.addEventListener('change', () => { clearTransition(); resetClock(); updateControls(); schedule(); }, {signal});
    }

    document.addEventListener('DOMContentLoaded', () => {
        root = $('view-home'); stage = $('homeStage');
        $('homePeriod').onchange = ({target}) => {
            target.dataset.selected = target.value;
            position = target.value ? points.findIndex(point => point.label === target.value) : latestPosition;
            sectorPage = 0; resetClock(); clearTransition(); updateOverview(); schedule();
        };
        $('homeDistributionMode').onchange = () => renderDistribution(false,true);
        $('homeSync').onclick = () => window.DGranelDataStatus?.open($('homeSync'));
        $('homePrevious').onclick = () => go(pageIndex - 1,true);
        $('homeNext').onclick = () => go(pageIndex + 1,true);
        $('homePlayback').onclick = () => {
            autoplay = !playing(); chartHover = false;
            try { localStorage.setItem('dgranel.home.' + userId, JSON.stringify({auto:autoplay})); } catch {}
            resetClock(); updateControls(); schedule();
        };
        root.addEventListener('keydown', event => {
            if (!['ArrowLeft','ArrowRight'].includes(event.key) || pages.length < 2 ||
                event.target.closest('input, select, dialog, #homeSectorControls')) return;
            event.preventDefault();
            go(pageIndex + (event.key === 'ArrowRight' ? 1 : -1),true);
        });
        stage.addEventListener('pointermove', event => {
            const hover = event.pointerType === 'mouse' && event.target.tagName === 'CANVAS';
            if (hover !== chartHover) { chartHover = hover; schedule(); }
        });
        stage.addEventListener('pointerleave', () => { chartHover = false; schedule(); });
        stage.addEventListener('pointerdown', event => {
            if (event.pointerType !== 'touch' || event.target.closest('button,select')) return;
            gesture = [event.clientX,event.clientY]; stage.setPointerCapture(event.pointerId); schedule();
        });
        stage.addEventListener('pointerup', event => {
            if (!gesture) return;
            const dx = event.clientX - gesture[0], dy = event.clientY - gesture[1]; gesture = null;
            if (pages.length > 1 && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.35) go(pageIndex + (dx < 0 ? 1 : -1),true);
            schedule();
        });
        stage.addEventListener('pointercancel', () => { gesture = null; schedule(); });
        const filter = () => { catalogPage = 0; renderCatalog(); };
        $('homeSearch').oninput = filter;
        for (const id of ['homeKindFilter','homeSectorFilter','homeStatusFilter']) $(id).onchange = filter;
        $('homeCatalogPrevious').onclick = () => { catalogPage--; renderCatalog(); };
        $('homeCatalogNext').onclick = () => { catalogPage++; renderCatalog(); };
        $('homeSectorPrevious').onclick = () => { sectorPage--; renderSectors(); };
        $('homeSectorNext').onclick = () => { sectorPage++; renderSectors(); };
        $('homeBrowse').onclick = () => showCatalog('all','','all');
        root.querySelectorAll('[data-home-status]').forEach(node => { node.onclick = () => showCatalog(node.dataset.homeStatus); });
        root.querySelectorAll('[data-home-close]').forEach(node => { node.onclick = () => node.closest('dialog').close(); });
        refresh();
    });

    window.DGranelHome = {refresh, themeChanged() { if (!active) return; clearTransition(); renderPage(); }};
})();
