(() => {
    const $ = id => document.getElementById(id);
    const data = window.WorkspaceHomeData;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const clock = new Intl.DateTimeFormat('pt-BR', {
        dateStyle:'short', timeStyle:'short', timeZone:'America/Sao_Paulo',
    });
    const severity = {CRITICO:'Crítico', ATENCAO:'Atenção', INFORMATIVO:'Informativo'};
    const category = {target:'Meta', variation:'Variação', trend:'Tendência', anomaly:'Variação atípica', freshness:'Atualização'};
    const rank = {CRITICO:0, ATENCAO:1, INFORMATIVO:2};
    const standard = () => ({keys:[], seconds:8, auto:null});
    const format = (value, unit) => value === null ? 'Sem dado'
        : fmtVal(value, unit) + (unit && !['R$', '%'].includes(unit) ? ' ' + unit : '');
    let root, carousel, active, userId, readingState, preferences = standard();
    let catalog = [], points = [], slides = [], outside = [], alerts = null;
    let periodLabel = null, position = -1, slideIndex = 0;
    let chart, chartKey, catalogKey, alertKey, summaryKey, dotsKey;
    let timer, startedAt, remaining, progress, pausedForDialog = false, touchStart, slideMotion;
    const counting = new Map();

    function preferenceKey() { return 'dgranel.home.' + userId; }

    function readPreferences() {
        try {
            const saved = JSON.parse(localStorage.getItem(preferenceKey()));
            if (saved) return {
                keys:Array.isArray(saved.keys) ? saved.keys.filter(key => typeof key === 'string').slice(0, 8) : [],
                seconds:[5,8,12,15].includes(saved.seconds) ? saved.seconds : 8,
                auto:typeof saved.auto === 'boolean' ? saved.auto : null,
            };
        } catch {}
        return standard();
    }

    function allowsPlayback() { return preferences.auto ?? !reduced.matches; }

    function savePreferences() {
        try {
            if (userId) localStorage.setItem(preferenceKey(), JSON.stringify(preferences));
        } catch {}
    }

    function cancelClock() {
        if (timer != null) {
            clearTimeout(timer);
            remaining = Math.max(0, remaining - (performance.now() - startedAt));
            timer = null;
        }
        progress?.pause();
    }

    function resetClock() {
        cancelClock();
        remaining = preferences.seconds * 1000;
        progress?.cancel();
        progress = null;
    }

    function schedule() {
        if (!active || document.hidden || slides.length < 2 || !allowsPlayback() || pausedForDialog || touchStart ||
            ! $('modalDetail').classList.contains('hidden') ||
            (matchMedia('(hover: hover)').matches && carousel.matches(':hover')) || carousel.contains(document.activeElement)) {
            cancelClock();
            return;
        }
        if (timer != null) return;
        if (!reduced.matches) {
            if (!progress) progress = $('homeControls').querySelector('.home-progress').animate(
                [{transform:'scaleX(0)'}, {transform:'scaleX(1)'}], {duration:preferences.seconds * 1000, fill:'both'},
            );
            progress.play();
        }
        startedAt = performance.now();
        timer = setTimeout(() => {
            timer = null;
            go(slideIndex + 1);
        }, remaining);
    }

    function setCount(id, value) {
        const visual = $(id), accessible = visual.nextElementSibling;
        const previous = Number(visual.dataset.value);
        if (visual.dataset.value === String(value)) return;
        if (counting.has(id)) cancelAnimationFrame(counting.get(id));
        visual.dataset.value = String(value);
        accessible.textContent = value === null ? 'Indisponível' : value.toLocaleString('pt-BR');
        if (value === null || reduced.matches || document.hidden || previous === value) {
            visual.textContent = value === null ? '—' : accessible.textContent;
            return;
        }
        const from = Number.isFinite(previous) ? Number(visual.textContent.replace(/\./g, '')) || 0 : 0;
        const start = performance.now();
        function frame(now) {
            const progress = Math.min(1, (now - start) / 560);
            visual.textContent = Math.round(from + (value - from) * (1 - (1 - progress) ** 3)).toLocaleString('pt-BR');
            if (progress < 1) counting.set(id, requestAnimationFrame(frame));
            else counting.delete(id);
        }
        counting.set(id, requestAnimationFrame(frame));
    }

    function finishCounts() {
        for (const [id, request] of counting) {
            cancelAnimationFrame(request);
            $(id).textContent = Number($(id).dataset.value).toLocaleString('pt-BR');
        }
        counting.clear();
    }

    function destroyChart() {
        chart?.destroy();
        chart = null;
        chartKey = null;
    }

    function draw(entry, model, animate) {
        const {history, target, current} = model;
        const canvas = $('homeCanvas'), message = $('homeChartMessage'), legend = $('homeLegend');
        const unit = resolveChartUnit({unit:entry.item.und});
        const hasHistory = history.some(point => point.value !== null);
        canvas.hidden = !hasHistory || typeof window.Chart !== 'function';
        legend.hidden = canvas.hidden;
        legend.classList.toggle('with-target', target !== null);
        message.hidden = !canvas.hidden;
        message.textContent = hasHistory ? 'Gráfico indisponível no momento.' : 'Nenhum registro no histórico desta competência.';
        if (canvas.hidden || document.hidden) {
            destroyChart();
            return;
        }
        canvas.setAttribute('aria-label', entry.item.indicador + '. Histórico: ' +
            history.map(point => point.label + ' ' + format(point.value, unit)).join(', ') +
            (target === null ? '' : '. Meta atual ' + format(target, unit)));
        const nextKey = JSON.stringify([currentTheme, entry.key, unit, history, target]);
        if (chartKey === nextKey) return;
        const css = getComputedStyle(root);
        const color = token => css.getPropertyValue('--home-' + token).trim();
        const series = color('chart-line'), selected = color('chart-selected'), targetInk = color('chart-target');
        const bars = unit === 'Qtd';
        const datasets = [{
            label:'Resultado', data:history.map(point => point.value), fill:!bars,
            backgroundColor:bars ? history.map(point => point === current ? selected : color('chart-bar')) : color('chart-area'),
            borderColor:series, borderWidth:bars ? 0 : 2, borderRadius:bars ? 4 : 0, maxBarThickness:54,
            pointRadius:history.map(point => point === current ? 4 : 2.5), pointHoverRadius:5,
            pointBackgroundColor:history.map(point => point === current ? selected : series),
        }];
        if (target !== null) datasets.push({
            type:'line', label:'Meta atual', data:history.map(() => target), pointRadius:0,
            borderColor:targetInk, borderDash:[5,4], borderWidth:1.5, order:-1,
        });
        try {
            const options = {
                responsive:true, maintainAspectRatio:false, spanGaps:false,
                scales:{
                    x:{grid:{display:false}, border:{display:false}, ticks:{color:color('muted'), maxRotation:0, font:{size:11}}},
                    y:{beginAtZero:bars, grace:'6%', grid:{color:color('chart-grid')}, border:{display:false},
                        ticks:{color:color('muted'), maxTicksLimit:5, callback:value => fmtVal(value, unit === '%' ? '%' : '')}},
                },
                interaction:{mode:'index', intersect:false},
                plugins:{'dgranel-motion-presentation':false, legend:{display:false}, datalabels:{display:false}, tooltip:{
                    backgroundColor:color('tooltip'), titleColor:color('text'), bodyColor:color('text'),
                    borderColor:color('border'), borderWidth:1, padding:10, displayColors:true,
                    callbacks:{label:context => context.dataset.label + ': ' + format(context.parsed.y, unit)},
                }},
                animation:!reduced.matches && animate ? {duration:360} : false,
            };
            const type = bars ? 'bar' : 'line';
            const chartData = {labels:history.map(point => point.label), datasets};
            if (chart && chart.config.type === type && !animate) {
                chart.data = chartData;
                chart.options = options;
                chart.update('none');
            } else {
                destroyChart();
                chart = new Chart(canvas, {type, data:chartData, options});
            }
            chartKey = nextKey;
        } catch {
            destroyChart();
            canvas.hidden = legend.hidden = true;
            message.hidden = false;
            message.textContent = 'Gráfico indisponível no momento.';
        }
    }

    function updateControls() {
        const key = JSON.stringify(slides.map(item => [item.key, item.item.indicador]));
        if (key !== dotsKey) {
            dotsKey = key;
            $('homeDots').replaceChildren(...slides.map(({item}, index) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.setAttribute('aria-label', 'Slide ' + (index + 1) + ': ' + item.indicador);
                button.onclick = () => go(index, true);
                return button;
            }));
        }
        [...$('homeDots').children].forEach((dot, index) => {
            dot.setAttribute('aria-current', index === slideIndex ? 'true' : 'false');
        });
        $('homePosition').textContent = (slideIndex + 1) + ' / ' + slides.length;
        for (const id of ['homePrevious','homeNext','homePlayback']) $(id).disabled = slides.length < 2;
        const playback = $('homePlayback');
        const label = allowsPlayback() ? 'Pausar reprodução automática' : 'Iniciar reprodução automática';
        playback.title = label;
        playback.setAttribute('aria-label', label);
        playback.dataset.playing = String(allowsPlayback());
    }

    function renderSlide(animate = false, direction = 1) {
        const entry = slides[slideIndex];
        $('homeSlide').hidden = $('homeControls').hidden = !entry;
        $('homeFeatureEmpty').hidden = Boolean(entry);
        $('homeSettingsButton').disabled = !catalog.length;
        if (!entry) {
            destroyChart();
            const [title, message] = readingState === 'loading'
                ? ['Carregando indicadores', 'Aguardando a leitura da base corporativa.']
                : readingState !== 'ready' ? ['Indicadores indisponíveis', 'Consulte o estado da sincronização no rodapé.']
                : catalog.length ? ['Nenhum destaque para exibir', 'Selecione indicadores na configuração de destaques.']
                : ['Nenhum indicador cadastrado', 'Acesse os indicadores para consultar a base.'];
            $('homeEmptyTitle').textContent = title;
            $('homeEmptyText').textContent = message;
            return;
        }
        const model = data.series(entry, points, position);
        const {current, previous, delta, target, direction:rule, result, unconfirmed} = model;
        const unit = resolveChartUnit({unit:entry.item.und});
        const name = $('homeIndicatorName');
        name.textContent = entry.item.indicador;
        name.title = entry.item.indicador;
        $('homeSector').textContent = entry.item.setor || 'Sem setor cadastrado';
        $('homeSector').title = $('homeSector').textContent;
        $('homeValue').textContent = format(current?.value ?? null, unit);
        const variation = $('homeVariation');
        variation.dataset.tone = delta && ['menor_melhor','maior_melhor'].includes(rule)
            ? (rule === 'menor_melhor' ? delta < 0 : delta > 0) ? 'good' : 'attention' : 'neutral';
        const signed = delta === null ? '' : (delta > 0 ? '+' : '') + (unit === '%' ? fmtVal(delta) + ' p.p.' : format(delta, unit));
        variation.textContent = delta === null ? 'Variação indisponível'
            : (delta === 0 ? 'Sem variação' : signed) + ' vs. ' + previous.label;
        const targetStatus = $('homeTargetStatus');
        targetStatus.textContent = result === 'OK' ? 'Dentro da meta' : result === 'ACOMPANHAR' ? 'Fora da meta'
            : current?.value == null ? 'Sem registro' : unconfirmed ? 'Meta zero a confirmar' : target === null ? 'Sem meta'
            : rule === 'neutro' ? 'Direção neutra' : 'Direção pendente';
        targetStatus.dataset.tone = result === 'OK' ? 'good' : result === 'ACOMPANHAR' ? 'attention' : 'neutral';
        $('homeSlideMeta').textContent = [
            current?.label ?? 'Sem competência',
            previous ? previous.label + ': ' + format(previous.value, unit) : 'Sem competência anterior',
            target === null ? (unconfirmed ? 'Meta a confirmar' : 'Meta não cadastrada') : 'Meta ' + format(target, unit),
            INTELLIGENCE_DIRECTION_LABELS[rule] ?? 'Direção pendente',
        ].join(' · ');
        updateControls();
        draw(entry, model, animate);
        if (animate && !reduced.matches) {
            slideMotion?.cancel();
            slideMotion = $('homeSlide').animate(
                [{opacity:.2, transform:'translateX(' + (direction * 9) + 'px)'}, {opacity:1, transform:'translateX(0)'}],
                {duration:360, easing:'cubic-bezier(.2,.7,.2,1)'},
            );
        }
    }

    function go(index, manual = false) {
        if (slides.length < 2) return;
        const next = (index + slides.length) % slides.length;
        resetClock();
        if (next !== slideIndex) {
            const direction = index > slideIndex ? 1 : -1;
            slideIndex = next;
            renderSlide(true, direction);
            if (manual) $('homeAnnouncement').textContent =
                'Slide ' + (slideIndex + 1) + ' de ' + slides.length + '. ' + slides[slideIndex].item.indicador;
        }
        schedule();
    }

    function alertDetails(alert) {
        navigateToAlerts();
        const fields = {View:'all', Severity:'TODOS', Sector:'TODOS', Indicator:String(alert.indicatorIndex),
            Competency:alert.competency, Category:alert.category};
        for (const [key, value] of Object.entries(fields)) {
            const select = $('alertFilter' + key);
            if (select && [...select.options].some(option => option.value === value)) select.value = value;
        }
        renderAlertsList();
        $('alertsContainer').querySelector('button')?.focus({preventScroll:true});
    }

    function renderAlerts() {
        const critical = alerts?.filter(alert => alert.severity === 'CRITICO').length ?? 0;
        const unread = alerts?.filter(alert => !alert.isRead).length ?? 0;
        updateHeaderAlertsBadge(unread);
        setCount('homeAlertCount', alerts?.length ?? null);
        $('homeAlertsButton').dataset.tone = critical ? 'critical' : alerts?.some(alert => alert.severity === 'ATENCAO') ? 'attention' : 'neutral';
        $('homeAlertContext').textContent = alerts ? critical + ' críticos · ' + unread + ' não lidos' : 'Notificações indisponíveis';
        const ranked = [...(alerts ?? [])].sort((a,b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3) ||
            Number(b.competency === periodLabel) - Number(a.competency === periodLabel) || Number(a.isRead) - Number(b.isRead));
        const list = $('homeAlertList');
        const visible = ranked.slice(0,2);
        const signature = JSON.stringify([Boolean(alerts), readingState, visible]);
        if (list.dataset.signature === signature) return;
        list.dataset.signature = signature;
        list.replaceChildren();
        for (const alert of visible) {
            const button = document.createElement('button');
            button.type = 'button';
            button.onclick = () => alertDetails(alert);
            const badge = document.createElement('span');
            badge.className = 'home-status';
            badge.dataset.tone = alert.severity === 'CRITICO' ? 'critical' : alert.severity === 'ATENCAO' ? 'attention' : 'neutral';
            badge.textContent = severity[alert.severity] ?? 'Alerta';
            const description = document.createElement('span');
            const title = document.createElement('strong');
            title.textContent = alert.indicator;
            const detail = document.createElement('small');
            detail.textContent = (alert.title || category[alert.category] || 'Acompanhamento') + ' · ' + alert.competency;
            description.append(title, detail);
            button.title = alert.message;
            button.append(badge, description);
            list.append(button);
        }
        if (!visible.length) {
            const message = document.createElement('p');
            message.textContent = alerts ? 'Nenhum alerta ativo pelos critérios atuais.'
                : readingState === 'loading' ? 'Carregando notificações…' : 'Notificações indisponíveis no momento.';
            list.append(message);
        }
    }

    function renderSummary() {
        let within = 0;
        outside = [];
        if (position >= 0) {
            for (const entry of catalog) {
                const value = data.numeric(entry.values[points[position].index]);
                const evaluation = data.evaluation(entry.item, value);
                if (evaluation.result === 'OK') within++;
                if (evaluation.result === 'ACOMPANHAR') outside.push({...entry, value, target:evaluation.target});
            }
        }
        const eligible = within + outside.length;
        const context = periodLabel ? 'De ' + eligible + ' avaliáveis · ' + periodLabel : 'Sem competência disponível';
        const available = readingState === 'ready';
        setCount('homeTotal', available ? catalog.length : null);
        setCount('homeOnTarget', eligible ? within : null);
        setCount('homeOutside', eligible ? outside.length : null);
        $('homeTotalContext').textContent = available ? 'Base de indicadores' : readingState === 'loading' ? 'Carregando base' : 'Base indisponível';
        $('homeOnContext').textContent = $('homeOutsideContext').textContent = context;
        $('homeOutsideButton').disabled = !outside.length;
        const savedAt = pendingTracker.version ? new Date(pendingTracker.version) : null;
        const updated = available && savedAt && Number.isFinite(savedAt.valueOf()) ? ' · ' + clock.format(savedAt) : '';
        const lastMonthlyUpdate = catalog.reduce((latest, {item}) => {
            const date = typeof item.ultimaAtualizacao === 'string' ? Date.parse(item.ultimaAtualizacao) : NaN;
            return Number.isFinite(date) && date > latest ? date : latest;
        }, -Infinity);
        const monthly = $('homeMonthlyUpdate');
        monthly.hidden = !Number.isFinite(lastMonthlyUpdate);
        if (!monthly.hidden) {
            monthly.textContent = 'Dados mensais · ' + clock.format(lastMonthlyUpdate);
            monthly.title = 'Última atualização dos valores mensais (horário de Brasília)';
        }
        $('homeSyncLabel').textContent = readingState === 'loading' ? 'Sincronizando…' : !available ? 'Leitura indisponível'
            : isSavingState ? 'Salvando…' : $('lastSavedTag').textContent === 'Falha ao salvar' ? 'Falha ao salvar'
            : hasUnsavedChanges ? 'Alterações pendentes'
            : updated ? 'Base confirmada' + updated : 'Base carregada';
        renderAlerts();
    }

    function updateSlides() {
        const previous = slides[slideIndex]?.key;
        const preferred = preferences.keys.map(key => catalog.find(entry => entry.key === key)).filter(Boolean);
        slides = preferred.length ? [...new Set(preferred)] : data.defaultSlides(catalog, points);
        slideIndex = Math.max(0, slides.findIndex(entry => entry.key === previous));
        if (previous !== slides[slideIndex]?.key) resetClock();
    }

    function reload() {
        const state = document.body.hasAttribute('data-reading') ? 'loading'
            : supabaseReady && supabaseStateLoaded ? 'ready' : 'error';
        const ready = state === 'ready';
        const labels = getSelectedDashboardMonthLabels();
        const nextCatalogKey = JSON.stringify([state, stateRevision, pendingTracker.version, labels, currentData.length]);
        if (catalogKey !== nextCatalogKey || readingState !== state) {
            catalogKey = nextCatalogKey;
            readingState = state;
            catalog = ready ? data.entries(currentData, item => getDashboardChartData(item).values) : [];
            points = ready ? data.periods(labels, new Date(), activeYear !== null) : [];
            const picker = $('homePeriod');
            picker.replaceChildren(new Option('Mais recente', ''), ...points.map(point => new Option(point.label, point.label)));
            picker.disabled = !points.length;
            picker.value = '';
            if (picker.dataset.selected && [...picker.options].some(option => option.value === picker.dataset.selected)) {
                picker.value = picker.dataset.selected;
            }
            updateSlides();
        }
        const requested = $('homePeriod').value;
        const auto = points.findLastIndex(point => catalog.some(entry => data.numeric(entry.values[point.index]) !== null));
        position = requested !== '' ? points.findIndex(point => point.label === requested) : auto >= 0 ? auto : points.length - 1;
        periodLabel = points[position]?.label ?? null;
        $('homePeriod').options[0].textContent = periodLabel ? 'Mais recente' : 'Indisponível';
        if (requested === '' && periodLabel) $('homePeriod').options[0].textContent = periodLabel + ' · mais recente';
        const nextAlertKey = JSON.stringify([catalogKey, [...getReadAlertIds()], clock.format(new Date()).split(',')[0]]);
        if (nextAlertKey !== alertKey) {
            alertKey = nextAlertKey;
            try { alerts = ready ? generateDeterministicAlerts() : null; }
            catch { alerts = null; }
        }
        const nextSummaryKey = JSON.stringify([nextAlertKey, position, isSavingState, hasUnsavedChanges, $('lastSavedTag').textContent]);
        if (summaryKey !== nextSummaryKey) {
            summaryKey = nextSummaryKey;
            renderSummary();
        }
        renderSlide();
        schedule();
    }

    function refresh() {
        if (!root) return;
        if (!currentSession || root.classList.contains('hidden')) {
            if (active) {
                active.abort();
                active = null;
                finishCounts();
                resetClock();
                destroyChart();
                slideMotion?.cancel();
                touchStart = null;
                root.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
            }
            if (!currentSession) userId = null;
            return;
        }
        if (userId !== currentSession.user.id) {
            userId = currentSession.user.id;
            preferences = readPreferences();
            $('homePeriod').dataset.selected = '';
            slides = [];
            slideIndex = 0;
            resetClock();
            catalogKey = alertKey = summaryKey = null;
        }
        $('homeGreeting').textContent = data.greeting(currentSession.user);
        if (!active) {
            active = new AbortController();
            catalogKey = null;
            const {signal} = active;
            const detailObserver = new MutationObserver(schedule);
            detailObserver.observe($('modalDetail'), {attributes:true, attributeFilter:['class']});
            signal.addEventListener('abort', () => detailObserver.disconnect(), {once:true});
            for (const type of ['pointerenter','pointerleave','focusin','focusout']) {
                carousel.addEventListener(type, () => queueMicrotask(schedule), {signal});
            }
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) {
                    finishCounts();
                    destroyChart();
                } else reload();
                schedule();
            }, {signal});
            reduced.addEventListener('change', () => {
                finishCounts();
                slideMotion?.cancel();
                resetClock();
                reload();
            }, {signal});
        }
        reload();
    }

    function openPreferences() {
        const chosen = new Set(slides.map(entry => entry.key));
        $('homeAutoplayPreference').checked = allowsPlayback();
        $('homeInterval').value = preferences.seconds;
        $('homePreferenceMessage').textContent = '';
        $('homeIndicatorChoices').replaceChildren();
        const ordered = [...slides, ...catalog.filter(entry => !chosen.has(entry.key))];
        for (const entry of ordered) {
            const label = document.createElement('label');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = chosen.has(entry.key);
            checkbox.value = entry.key;
            const title = document.createElement('span');
            title.textContent = entry.item.indicador + ' · ' + entry.item.setor;
            label.append(checkbox, title);
            $('homeIndicatorChoices').append(label);
        }
        $('homeSettings').showModal();
        pausedForDialog = true;
        schedule();
    }

    function applyPreferences(next) {
        preferences = next;
        savePreferences();
        updateSlides();
        resetClock();
        $('homeSettings').close();
        refresh();
    }

    document.addEventListener('DOMContentLoaded', () => {
        root = $('view-home');
        carousel = $('homeCarousel');
        for (const id of ['homeTotal','homeOnTarget','homeOutside','homeAlertCount']) {
            const visual = $(id), accessible = document.createElement('span');
            accessible.className = 'home-visually-hidden';
            accessible.textContent = 'Indisponível';
            visual.setAttribute('aria-hidden', 'true');
            visual.after(accessible);
        }
        const bar = document.createElement('span');
        bar.className = 'home-progress';
        bar.setAttribute('aria-hidden', 'true');
        $('homeControls').append(bar);
        root.querySelectorAll('[data-home-tab]').forEach(button => {
            button.onclick = () => {
                switchTab(button.dataset.homeTab);
                $('v3Title')?.focus({preventScroll:true});
            };
        });
        root.querySelectorAll('[data-home-alerts]').forEach(button => { button.onclick = navigateToAlerts; });
        $('homeSync').onclick = () => window.DGranelDataStatus?.open($('homeSync'));
        $('homePeriod').onchange = event => {
            event.target.dataset.selected = event.target.value;
            resetClock();
            refresh();
        };
        $('homeOpenIndicator').onclick = () => {
            if (slides[slideIndex]) openDetailModal(slides[slideIndex].index);
        };
        $('homePrevious').onclick = () => go(slideIndex - 1, true);
        $('homeNext').onclick = () => go(slideIndex + 1, true);
        $('homePlayback').onclick = () => {
            preferences.auto = !allowsPlayback();
            savePreferences();
            resetClock();
            updateControls();
            schedule();
        };
        carousel.addEventListener('keydown', event => {
            if (!['ArrowLeft','ArrowRight'].includes(event.key) || slides.length < 2) return;
            event.preventDefault();
            go(slideIndex + (event.key === 'ArrowLeft' ? -1 : 1), true);
        });
        $('homeChartArea').addEventListener('pointerdown', event => {
            if (event.pointerType === 'touch') {
                touchStart = [event.clientX, event.clientY];
                schedule();
            }
        });
        $('homeChartArea').addEventListener('pointerup', event => {
            if (touchStart && event.pointerType === 'touch') {
                const distance = event.clientX - touchStart[0];
                if (Math.abs(distance) > 45 && Math.abs(event.clientY - touchStart[1]) < 35) {
                    go(slideIndex + (distance < 0 ? 1 : -1), true);
                }
            }
            touchStart = null;
            schedule();
        });
        $('homeChartArea').addEventListener('pointercancel', () => {
            touchStart = null;
            schedule();
        });
        $('homeSettingsButton').onclick = openPreferences;
        $('homeRestore').onclick = () => applyPreferences(standard());
        $('homePreferences').onsubmit = event => {
            event.preventDefault();
            const keys = [...$('homeIndicatorChoices').querySelectorAll('input:checked')].map(input => input.value);
            if (keys.length < 1 || keys.length > 8) {
                $('homePreferenceMessage').textContent = 'Selecione de 1 a 8 indicadores para salvar.';
                return;
            }
            const auto = $('homeAutoplayPreference').checked;
            applyPreferences({keys, seconds:Number($('homeInterval').value), auto:auto === allowsPlayback() ? preferences.auto : auto});
        };
        root.querySelectorAll('[data-home-close]').forEach(button => {
            button.onclick = () => button.closest('dialog').close();
        });
        for (const id of ['homeSettings','homeOutsideDialog']) $(id).addEventListener('close', () => {
            pausedForDialog = false;
            schedule();
        });
        $('homeOutsideButton').onclick = () => {
            $('homeOutsidePeriod').textContent = 'Competência ' + periodLabel;
            $('homeOutsideList').replaceChildren(...outside.map(entry => {
                const button = document.createElement('button');
                button.type = 'button';
                const unit = resolveChartUnit({unit:entry.item.und});
                button.textContent = entry.item.indicador + ' · ' + format(entry.value, unit) + ' · Meta ' + format(entry.target, unit);
                button.onclick = () => {
                    $('homeOutsideDialog').close();
                    openDetailModal(entry.index);
                };
                return button;
            }));
            $('homeOutsideDialog').showModal();
            pausedForDialog = true;
            schedule();
        };
        refresh();
    });
    window.DGranelHome = {
        refresh,
        themeChanged() { if (active) renderSlide(); },
    };
})();
