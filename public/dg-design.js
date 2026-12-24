/* D'Granel · Design v4 — animações e microinterações (sem dependências).
   Tudo respeita "reduzir movimento" do sistema e é puramente visual. */
(() => {
    'use strict';
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const all = (selector, root = document) => Array.from(root.querySelectorAll(selector));

    // 1) Barra superior ganha sombra ao rolar
    const topbar = () => document.querySelector('.v3-topbar');
    let scrollTick = false;
    addEventListener('scroll', () => {
        if (scrollTick) return;
        scrollTick = true;
        requestAnimationFrame(() => {
            topbar()?.classList.toggle('dg-scrolled', scrollY > 8);
            scrollTick = false;
        });
    }, {passive: true});

    // 2) Brilho que acompanha o cursor nos cards
    const spotlightTargets = '.glass-card, .kpi-card, .home-metric, .home-entry, .home-panel, .workspace-panel';
    let pointerFrame = 0;
    document.addEventListener('pointermove', event => {
        if (event.pointerType === 'touch' || reduce.matches) return;
        const card = event.target.closest?.(spotlightTargets);
        if (!card) return;
        const {clientX, clientY} = event;
        cancelAnimationFrame(pointerFrame);
        pointerFrame = requestAnimationFrame(() => {
            const box = card.getBoundingClientRect();
            card.style.setProperty('--mx', (clientX - box.left) + 'px');
            card.style.setProperty('--my', (clientY - box.top) + 'px');
        });
    }, {passive: true});

    // 3) Entrada escalonada ao abrir uma tela
    const revealable = '.kpi-card, .glass-card, .home-banner, .home-metric, .home-panel, .home-entry, .home-dock, .workspace-panel, .v3-metric-grid article, [data-reveal]';
    function enter(container, limit = 36) {
        if (reduce.matches || !container) return;
        const found = all(revealable, container);
        const set = new Set(found);
        const outer = found.filter(el => {
            for (let p = el.parentElement; p && p !== container; p = p.parentElement) if (set.has(p)) return false;
            return true;
        }).slice(0, limit);
        outer.forEach((el, i) => {
            el.classList.remove('dg-reveal');
            el.style.setProperty('--i', String(i));
            void el.offsetWidth;
            el.classList.add('dg-reveal');
        });
        container.classList.add('dg-enter');
        clearTimeout(container.__dgEnterTimer);
        container.__dgEnterTimer = setTimeout(() => {
            container.classList.remove('dg-enter');
            outer.forEach(el => el.classList.remove('dg-reveal'));
        }, 2400);
    }
    const viewSelector = '.page-view, #dashboardWorkspaceSection';
    const viewObserver = new MutationObserver(records => {
        for (const record of records) {
            const el = record.target;
            if (!el.matches?.(viewSelector)) continue;
            const wasHidden = (record.oldValue || '').split(/\s+/).includes('hidden');
            if (wasHidden && !el.classList.contains('hidden')) requestAnimationFrame(() => enter(el));
        }
    });

    // 4) Valores numéricos entram com um efeito visual (o texto nunca é alterado)
    const counterTargets = '.kpi-value, .home-metric strong, .home-gauge-value strong';
    const flash = el => {
        if (reduce.matches || document.hidden) return;
        el.classList.remove('dg-value-in');
        void el.offsetWidth;
        el.classList.add('dg-value-in');
        el.addEventListener('animationend', () => el.classList.remove('dg-value-in'), {once: true});
    };
    const seen = new IntersectionObserver(entries => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            seen.unobserve(entry.target);
            flash(entry.target);
        }
    }, {threshold: .35});
    const track = el => {
        if (el.__dgTracked) return;
        el.__dgTracked = true;
        seen.observe(el);
    };
    const contentObserver = new MutationObserver(records => {
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (node.nodeType !== 1) continue;
                if (node.matches?.(counterTargets)) track(node);
                all(counterTargets, node).forEach(track);
            }
        }
    });

    // 5) Troca suave de tema e cor
    let switching;
    new MutationObserver(() => {
        document.documentElement.classList.add('dg-switching');
        clearTimeout(switching);
        switching = setTimeout(() => document.documentElement.classList.remove('dg-switching'), 500);
    }).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme', 'data-accent']});


    // 6) Gráficos: guia vertical (linhas) e faixa de destaque (barras) sob o cursor
    function registerChartHover() {
        if (!window.Chart || window.__dgCrosshair) return;
        window.__dgCrosshair = true;
        Chart.register({
            id: 'dgCrosshair',
            beforeDatasetsDraw(chart) {
                const type = chart.config.type;
                if (!['line', 'bar'].includes(type) || chart.options.indexAxis === 'y' || !chart.chartArea) return;
                const active = chart.tooltip?.getActiveElements?.() ?? [];
                if (!active.length) return;
                const {ctx, chartArea: {top, bottom, left, right}} = chart;
                const x = active[0].element.x;
                const accent = getComputedStyle(document.documentElement).getPropertyValue('--ds-accent').trim() || '#6BB1FF';
                ctx.save();
                ctx.fillStyle = ctx.strokeStyle = accent;
                if (type === 'bar') {
                    const width = (right - left) / Math.max(1, chart.data.labels?.length || 1);
                    ctx.globalAlpha = .09;
                    ctx.fillRect(Math.max(left, x - width / 2), top, width, bottom - top);
                } else {
                    ctx.globalAlpha = .45;
                    ctx.lineWidth = 1;
                    ctx.setLineDash([4, 4]);
                    ctx.beginPath();ctx.moveTo(x, top);ctx.lineTo(x, bottom);ctx.stroke();
                }
                ctx.restore();
            },
        });
    }
    registerChartHover();


    // 7) Indicadores: os resumos "Dentro da meta" e "Fora da meta" também filtram a tabela
    function summaryFilters() {
        const select = document.getElementById('statusFilter');
        if (!select) return;
        const cards = [['statMetaOk', 'OK'], ['statMetaOff', 'ACOMPANHAR']]
            .map(([id, value]) => [document.getElementById(id)?.parentElement, value])
            .filter(([card]) => card);
        const sync = () => cards.forEach(([card, value]) => card.setAttribute('aria-pressed', String(select.value === value)));
        cards.forEach(([card, value]) => {
            card.dataset.dgFilter = value;
            card.setAttribute('role', 'button');
            card.tabIndex = 0;
            card.title = 'Clique para filtrar a tabela';
            const apply = () => {
                select.value = select.value === value ? 'TODOS' : value;
                select.dispatchEvent(new Event('change', {bubbles: true}));
                sync();
            };
            card.addEventListener('click', apply);
            card.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') {event.preventDefault();apply();}
            });
        });
        select.addEventListener('change', sync);
        sync();
    }


    // 8) Inteligência: barra de proporção nos resumos por gravidade
    function severityShares() {
        const cards = all('#view-intelligence .alert-severity-filter');
        if (!cards.length) return;
        const read = card => Number((card.querySelector('strong')?.textContent || '').replace(/\D/g, '')) || 0;
        const update = () => {
            const total = cards.reduce((sum, card) => sum + read(card), 0);
            cards.forEach(card => card.style.setProperty('--share', total ? (read(card) / total * 100).toFixed(1) + '%' : '0%'));
        };
        const watcher = new MutationObserver(update);
        cards.forEach(card => {
            const value = card.querySelector('strong');
            if (value) watcher.observe(value, {childList: true, characterData: true, subtree: true});
        });
        update();
    }


    // 9) Governança: proporção nos resumos e cor no seletor de direção (somente visual)
    function governanceVisuals() {
        const view = document.getElementById('view-governance');
        if (!view) return;
        const number = id => Number((document.getElementById(id)?.textContent || '').replace(/[^\d]/g, '')) || 0;
        let queued = false;
        const update = () => {
            queued = false;
            view.querySelectorAll('.governance-direction-select').forEach(select => {select.dataset.value = select.value || 'pendente';});
            const configured = number('governanceConfiguredCount'), pending = number('governancePendingCount');
            const total = configured + pending;
            const shares = {
                governanceConfiguredCount: total ? configured / total * 100 : 0,
                governancePendingCount: total ? pending / total * 100 : 0,
                governanceCompletionPercent: number('governanceCompletionPercent'),
            };
            Object.entries(shares).forEach(([id, share]) => document.getElementById(id)?.parentElement.style.setProperty('--share', share.toFixed(1) + '%'));
        };
        const queue = () => {if (!queued) {queued = true;requestAnimationFrame(update);}};
        new MutationObserver(queue).observe(view, {childList: true, subtree: true, characterData: true});
        view.addEventListener('change', queue);
        queue();
    }


    // 10) Prévia da importação: cor por tipo de mudança (somente visual)
    function importColors() {
        const list = document.getElementById('importPreviewChanges');
        if (!list) return;
        const paint = () => list.querySelectorAll('li').forEach(item => {
            const text = item.textContent.trim().toLowerCase();
            item.dataset.kind = /^(cadastro )?inclu/.test(text) ? 'novo' : /^alterad/.test(text) ? 'alterado' : /^(remov|exclu)/.test(text) ? 'removido' : 'outro';
        });
        new MutationObserver(paint).observe(list, {childList: true});
        paint();
    }

    function start() {
        importColors();
        governanceVisuals();
        severityShares();
        summaryFilters();
        all(viewSelector).forEach(view => viewObserver.observe(view, {attributes: true, attributeFilter: ['class'], attributeOldValue: true}));
        const main = document.getElementById('workspaceMain') || document.body;
        contentObserver.observe(main, {childList: true, subtree: true});
        all(counterTargets).forEach(track);
        const stage = document.getElementById('homeStage');
        if (stage) new MutationObserver(() => {
            if (stage.__dgBusy) return;
            stage.__dgBusy = true;
            requestAnimationFrame(() => {enter(stage);setTimeout(() => {stage.__dgBusy = false;}, 600);});
        }).observe(stage, {childList: true});
        const home = document.getElementById('view-home');
        if (home && !home.classList.contains('hidden')) enter(home);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once: true});
    else start();
})();
