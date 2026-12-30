(() => {
    const grid = document.getElementById('dynamicChartsContainer');
    const toolbar = document.getElementById('dashboardLayoutToolbar');
    const edit = document.getElementById('dashboardLayoutEdit');
    const actions = document.getElementById('dashboardLayoutActions');
    const help = document.getElementById('dashboardLayoutHelp');
    const status = document.getElementById('dashboardLayoutStatus');
    const helpText = help.textContent;
    const desktop = matchMedia('(min-width: 1024px)');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const columns = 12;
    const minColumns = 3;
    const precision = 1e-6;
    const rowLimit = 2000;
    const defaults = new Map([['chart1', [8, 7]], ['chart3', [4, 7]], ['chart2', [6, 7]], ['chart4', [6, 7]]]);
    const drafts = new Map();
    const animations = new WeakMap();
    let epoch, owner, cards = [], layout = new Map(), drag, resizeFrame;
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const roundWidth = value => Math.round(value / precision) / (1 / precision);
    const right = slot => roundWidth(slot.x + slot.w);
    const order = (a, b) => a.y - b.y || a.x - b.x;
    const sharesColumns = (a, b) => a.x < right(b) - precision && right(a) > b.x + precision;
    const sharesRows = (a, b) => a.y < b.y + b.h && a.y + a.h > b.y;
    const overlap = (a, b) => sharesColumns(a, b) && sharesRows(a, b);
    const height = slots => Math.max(0, ...Array.from(slots.values(), slot => slot.y + slot.h));
    const draft = () => drafts.get(owner);
    const sameSlot = (a, b) => a && b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

    function fit(slots, slot) {
        let colliding;
        while ((colliding = [...slots.values()].filter(other => overlap(slot, other))).length) {
            slot = { ...slot, y: Math.max(...colliding.map(other => other.y + other.h)) };
        }
        return slot;
    }

    function arrange(stored, priority, movingDown = false) {
        const placed = new Map();
        const known = new Map(Object.entries(stored ?? {}));
        const fixed = [];
        const missing = [];
        for (const card of cards) {
            const { key, width, rows } = card;
            const item = known.get(key);
            if (item && Number.isFinite(item.x) && Number.isFinite(item.w) && Number.isInteger(item.y) && Number.isInteger(item.h)) {
                const w = roundWidth(clamp(item.w, minColumns, columns));
                const slot = { x: roundWidth(clamp(item.x, 0, columns - w)), y: clamp(item.y, 0, rowLimit), w, h: clamp(item.h, 5, 16) };
                fixed.push([key, slot]);
            } else {
                missing.push({ key, width, rows });
            }
        }
        fixed.sort(([keyA, a], [keyB, b]) => {
            if (movingDown && a.y !== b.y) return a.y - b.y;
            if (keyA === priority) return movingDown ? 1 : -1;
            if (keyB === priority) return movingDown ? -1 : 1;
            return order(a, b);
        });
        for (const [key, slot] of fixed) placed.set(key, fit(placed, slot));
        for (const { key, width, rows } of missing) {
            let slot = { x: 0, y: 0, w: width, h: rows };
            while ([...placed.values()].some(other => overlap(slot, other))) {
                slot = slot.x + width < columns ? { ...slot, x: slot.x + 1 } : { ...slot, x: 0, y: slot.y + 1 };
            }
            placed.set(key, slot);
        }
        // Cada cartão sobe até o fim do último cartão que ocupa suas colunas.
        const compact = new Map();
        for (const [key, slot] of [...placed].sort(([, a], [, b]) => order(a, b))) {
            let y = 0;
            for (const above of compact.values()) {
                if (sharesColumns(slot, above)) y = Math.max(y, above.y + above.h);
            }
            compact.set(key, { ...slot, y });
        }
        return compact;
    }

    function collect() {
        const customOrder = new Map(customCharts.map((chart, index) => ['canvas_' + chart.id, index + defaults.size]));
        const defaultOrder = new Map([...defaults.keys()].map((key, index) => [key, index]));
        return [...grid.children].flatMap(node => {
            if (node.classList.contains('hidden')) return [];
            const key = node.querySelector('canvas[id]')?.id;
            if (!key) return [];
            const standard = defaults.get(key);
            if (!dashboardHasWidget(standard ? 'default-chart' : 'custom-chart', standard ? key : key.slice(7))) return [];
            const [fallbackWidth, rows] = standard ?? [6, 7];
            const width = normalizeChartSpan(node.dataset.chartSpan, fallbackWidth);
            return [{ key, node, width, rows }];
        }).sort((a, b) => (defaultOrder.get(a.key) ?? customOrder.get(a.key)) - (defaultOrder.get(b.key) ?? customOrder.get(b.key)));
    }

    function updateChartSizes() {
        cancelAnimationFrame(resizeFrame);
        resizeFrame = requestAnimationFrame(() => {
            for (const { key, node } of cards) {
                const chart = Chart.getChart(key);
                if (!chart || !node.getClientRects().length) continue;
                applyChartScrollWidth(chart, false);
                chart.resize();
            }
        });
    }

    function addHandles(card, plot) {
        if (card.node.querySelector('.dashboard-chart-handles')) return;
        const controls = document.createElement('div');
        controls.className = 'dashboard-chart-handles';
        for (const [action, text] of [['move', 'Mover'], ['size', 'Ajustar altura']]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'v3-button';
            button.dataset.layoutAction = action;
            button.textContent = text;
            button.setAttribute('aria-label', text + ' ' + card.node.querySelector('h3,h4')?.textContent.trim());
            button.setAttribute('aria-describedby', help.id);
            controls.append(button);
        }
        for (const [action, label] of [['edge-left', 'esquerda'], ['edge-right', 'direita']]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'dashboard-chart-edge';
            button.dataset.layoutAction = action;
            button.setAttribute('aria-label', 'Ajustar borda ' + label + ' de ' + card.node.querySelector('h3,h4')?.textContent.trim());
            button.setAttribute('aria-describedby', help.id);
            controls.append(button);
        }
        plot.before(controls);
    }

    function renderWidth(node, slot) {
        node.style.setProperty('--chart-x', slot.x + 1);
        node.style.setProperty('--chart-w', slot.w);
        node.style.setProperty('--chart-offset-ratio', slot.x / columns);
        node.style.setProperty('--chart-width-ratio', slot.w / columns);
    }

    function show(animate = false) {
        const editing = Boolean(draft());
        const arranged = editing || Object.keys(owner?.chartLayout ?? {}).length > 0;
        const focused = document.activeElement;
        const positions = animate && !reduced.matches
            ? new Map(cards.map(({ node }) => [node, node.getBoundingClientRect()])) : null;
        grid.toggleAttribute('data-arranged', arranged);
        grid.toggleAttribute('data-editing', editing);
        toolbar.hidden = !cards.length;
        if (!editing) help.textContent = helpText;
        edit.hidden = editing;
        actions.hidden = help.hidden = !editing;
        edit.setAttribute('aria-expanded', String(editing));
        const displayed = arranged ? [...cards].sort((a, b) => order(layout.get(a.key), layout.get(b.key))) : cards;
        for (const { key, node } of displayed) {
            animations.get(node)?.cancel();
            node.dataset.layoutChart = key;
            const plot = node.querySelector('canvas[id]').closest('.chart-scroll-box')?.parentElement
                ?? node.querySelector('canvas[id]').parentElement;
            plot.classList.add('dashboard-chart-plot');
            const slot = layout.get(key);
            renderWidth(node, slot);
            node.style.setProperty('--chart-y', slot.y + 1);
            node.style.setProperty('--chart-h', slot.h);
            if (editing) addHandles({ key, node }, plot.hidden ? plot.nextElementSibling ?? plot : plot);
            else node.querySelector('.dashboard-chart-handles')?.remove();
        }
        const visible = new Set(displayed.map(({ node }) => node));
        let next = [...grid.children].find(node => visible.has(node));
        for (const { node } of displayed) {
            if (node !== next) grid.insertBefore(node, next ?? null);
            next = node.nextElementSibling;
            while (next && !visible.has(next)) next = next.nextElementSibling;
        }
        if (focused?.isConnected && grid.contains(focused) && document.activeElement !== focused) focused.focus({ preventScroll: true });
        if (positions) for (const { node } of cards) {
            const { left, top } = node.getBoundingClientRect();
            const before = positions.get(node);
            if (left !== before.left || top !== before.top) {
                animations.set(node, node.animate([{ translate: `${before.left-left}px ${before.top-top}px` }, { translate: 'none' }], { duration: 160, easing: 'ease-out' }));
            }
        }
        updateChartSizes();
    }

    function refresh() {
        endDrag();
        if (epoch !== sessionEpoch) { epoch = sessionEpoch; drafts.clear(); }
        for (const board of drafts.keys()) if (!dashboards.includes(board)) drafts.delete(board);
        owner = getActiveDashboard();
        cards = collect();
        layout = arrange(draft()?.slots ?? owner?.chartLayout);
        show();
    }

    function projectChange(key, next) {
        const current = layout.get(key);
        if (sameSlot(current, next)) return layout;
        const slots = Object.fromEntries(layout);
        slots[key] = next;
        return arrange(slots, key, next.y > current.y);
    }

    function change(key, next) {
        applyLayout(key, projectChange(key, next));
    }

    function applyLayout(key, projected) {
        if ([...projected].every(([id, slot]) => sameSlot(layout.get(id), slot))) return;
        layout = projected;
        draft().slots = Object.fromEntries(layout);
        draft().changed = true;
        show(true);
        const slot = layout.get(key);
        status.textContent = `Gráfico ajustado. Coluna ${slot.x+1}, linha ${slot.y+1}, largura de ${Math.round(slot.w / columns * 100)}% e ${slot.h} linhas de altura.`;
    }

    function mobilePosition(key, target, after) {
        const from = layout.get(key), to = layout.get(target);
        if (!to || key === target) return from;
        return { ...from, x: 0, y: after ? to.y + to.h : to.y };
    }

    function adjusted(slot, action, dx, dy) {
        if (action === 'size') {
            return { ...slot, h: clamp(slot.h + dy, 5, 16) };
        }
        return { ...slot, x: clamp(slot.x + dx, 0, columns - slot.w), y: clamp(slot.y + dy, 0, Math.min(rowLimit, height(layout))) };
    }

    function makeDivider(key, edge) {
        const source = layout.get(key);
        const boundary = edge === 'edge-left' ? source.x : right(source);
        const affected = new Map([[key, edge]]);
        for (const [id, slot] of layout) {
            if (id === key || !sharesRows(source, slot)) continue;
            if (edge === 'edge-left' && Math.abs(right(slot) - boundary) < precision) affected.set(id, 'edge-right');
            if (edge === 'edge-right' && Math.abs(slot.x - boundary) < precision) affected.set(id, 'edge-left');
        }
        let min = 0, max = columns;
        for (const [id, side] of affected) {
            const slot = layout.get(id);
            if (side === 'edge-left') max = Math.min(max, right(slot) - minColumns);
            else min = Math.max(min, slot.x + minColumns);
            for (const [otherId, other] of layout) {
                if (affected.has(otherId) || !sharesRows(slot, other)) continue;
                if (side === 'edge-left' && right(other) <= boundary + precision) min = Math.max(min, right(other));
                if (side === 'edge-right' && other.x >= boundary - precision) max = Math.min(max, other.x);
            }
        }
        return { boundary, affected, min, max };
    }

    function resizeDivider(divider, delta) {
        const boundary = roundWidth(clamp(divider.boundary + delta, divider.min, divider.max));
        if (boundary === divider.boundary) return layout;
        const resized = new Map(layout);
        for (const [key, side] of divider.affected) {
            const slot = layout.get(key);
            resized.set(key, side === 'edge-left'
                ? { ...slot, x: boundary, w: roundWidth(right(slot) - boundary) }
                : { ...slot, w: roundWidth(boundary - slot.x) });
        }
        return resized;
    }

    function drawDivider() {
        const step = (grid.clientWidth + 16) / columns;
        drag.resized = resizeDivider(drag.divider, (drag.point.x - drag.startX) / step);
        for (const [key, node] of drag.nodes) renderWidth(node, drag.resized.get(key));
    }

    function dragFrame(panning = true) {
        const { point, key, action, slot, start } = drag;
        const edge = 60;
        if (panning && (point.y < edge || point.y > innerHeight - edge)) window.scrollBy({ top: point.y < edge ? -10 : 10, behavior: 'instant' });
        const rect = grid.getBoundingClientRect();
        const gap = 16, row = 64, column = (rect.width + gap)/columns;
        drag.next = adjusted(slot, action, desktop.matches ? Math.round((point.x-start.x)/column) : 0,
            Math.round((point.y-rect.top-start.y)/row));
        const nearby = document.elementFromPoint(point.x, point.y)?.closest('[data-layout-chart]');
        if (!desktop.matches && action === 'move') {
            const target = nearby?.getBoundingClientRect();
            drag.next = mobilePosition(key, nearby?.dataset.layoutChart, target && point.y > target.top + target.height/2);
            if (target) Object.assign(drag.preview.style, {
                left: '0', top: `${(point.y > target.top+target.height/2 ? target.bottom : target.top)-rect.top-2}px`,
                width: '100%', height: '4px',
            });
        } else {
            const requested = drag.next;
            if (!sameSlot(drag.requested, requested)) {
                drag.requested = requested;
                drag.projected = projectChange(key, requested).get(key);
            }
            const next = drag.projected;
            Object.assign(drag.preview.style, {
                left: `${desktop.matches ? next.x*column : 0}px`,
                top: `${desktop.matches ? next.y*row : start.cardTop}px`,
                width: desktop.matches ? `${next.w*column-gap}px` : '100%',
                height: `${next.h*row-gap}px`,
            });
        }
        if (panning) drag.frame = requestAnimationFrame(() => dragFrame());
    }

    function endDrag(restoreWidths = true) {
        if (!drag) return;
        const { frame, preview, handle, pointer, nodes } = drag;
        drag = undefined;
        cancelAnimationFrame(frame);
        preview?.remove();
        if (restoreWidths && nodes) for (const [key, node] of nodes) renderWidth(node, layout.get(key));
        if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
    }

    grid.addEventListener('pointerdown', event => {
        const handle = event.target.closest('[data-layout-action]');
        if (!handle || !draft() || event.button !== 0 || drag) return;
        const card = handle.closest('[data-layout-chart]'), key = card.dataset.layoutChart;
        const action = handle.dataset.layoutAction;
        if (desktop.matches && action.startsWith('edge-')) {
            const divider = makeDivider(key, action);
            const nodes = cards.filter(item => divider.affected.has(item.key)).map(item => [item.key, item.node]);
            drag = { key, action, handle, pointer: event.pointerId, divider, nodes,
                point: { x: event.clientX }, startX: event.clientX };
            handle.setPointerCapture(event.pointerId);
            return;
        }
        const preview = document.createElement('div');
        preview.className = 'dashboard-layout-preview';
        preview.setAttribute('aria-hidden', 'true');
        grid.append(preview);
        handle.setPointerCapture(event.pointerId);
        const rect = grid.getBoundingClientRect();
        const point = { x: event.clientX, y: event.clientY };
        drag = { key, action: handle.dataset.layoutAction, handle, pointer: event.pointerId, preview, point,
            slot: layout.get(key), start: { x: point.x, y: point.y-rect.top, cardTop:card.getBoundingClientRect().top-rect.top } };
        drag.frame = requestAnimationFrame(() => dragFrame());
    });
    grid.addEventListener('pointermove', event => {
        if (drag?.pointer !== event.pointerId) return;
        drag.point = { x: event.clientX, y: event.clientY };
        if (drag.divider) {
            cancelAnimationFrame(drag.frame);
            drag.frame = requestAnimationFrame(drawDivider);
        }
    });
    grid.addEventListener('pointerup', event => {
        if (drag?.pointer !== event.pointerId) return;
        drag.point = { x: event.clientX, y: event.clientY };
        if (drag.divider) {
            drawDivider();
            const { key, resized } = drag;
            const sameDashboard = owner === getActiveDashboard();
            endDrag(!sameDashboard);
            if (sameDashboard && resized !== layout) applyLayout(key, arrange(Object.fromEntries(resized)));
            return;
        }
        dragFrame(false);
        const { key, next } = drag;
        endDrag();
        if (next && owner === getActiveDashboard()) change(key, next);
    });
    grid.addEventListener('pointercancel', endDrag);
    grid.addEventListener('lostpointercapture', event => { if (event.pointerId === drag?.pointer) endDrag(); });
    grid.addEventListener('keydown', event => {
        const handle = event.target.closest('[data-layout-action]');
        if (!handle || !draft() || drag) return;
        const deltas = { ArrowUp: [0,-1], ArrowDown: [0,1], ArrowLeft: [-1,0], ArrowRight: [1,0] };
        const delta = deltas[event.key];
        if (!delta) return;
        event.preventDefault();
        const [dx, dy] = delta, key = handle.closest('[data-layout-chart]').dataset.layoutChart;
        const action = handle.dataset.layoutAction;
        if (desktop.matches && action.startsWith('edge-')) {
            if (dx) {
                const resized = resizeDivider(makeDivider(key, action), dx * 0.25);
                if (resized !== layout) applyLayout(key, arrange(Object.fromEntries(resized)));
            }
        } else if (desktop.matches && action === 'move' && dy) {
            const from = layout.get(key);
            const neighbours = [...layout.values()].filter(slot => sharesColumns(from, slot) && (slot.y - from.y) * dy > 0);
            const target = neighbours.sort((a, b) => (a.y - b.y) * dy)[0];
            if (target) change(key, { ...from, y: target.y });
        } else if (desktop.matches || action === 'size') {
            change(key, adjusted(layout.get(key), action, desktop.matches ? dx : 0, dy));
        } else if (dy) {
            const list = [...layout].sort(([,a], [,b]) => order(a,b));
            change(key, mobilePosition(key, list[list.findIndex(([id]) => id === key)+dy]?.[0], dy > 0));
        }
    });
    edit.addEventListener('click', () => {
        if (!owner || !cards.length || drafts.has(owner)) return;
        drafts.set(owner, { initial: new Map(layout), slots: Object.fromEntries(layout), changed: false });
        show();
        cards[0]?.node.querySelector('[data-layout-action]')?.focus();
    });
    // ---------- Organização automática ----------
    // Mantém a ordem atual e monta fileiras que ocupam a largura toda. Gráficos com 2 ou mais
    // séries, ou com muitas competências, ficam mais largos. O resultado entra como rascunho.
    const autoButton = document.getElementById('dashboardLayoutAuto');

    function isWide(key) {
        const chart = Chart.getChart(key);
        return Boolean(chart) && (chart.data.datasets.length > 1 || (chart.data.labels?.length ?? 0) > 18);
    }

    function automaticSlots() {
        const keys = [...layout].sort(([, a], [, b]) => order(a, b)).map(([key]) => key);
        const rows = [];
        let row = [], used = 0;
        for (const key of keys) {
            const item = { key, wide: isWide(key) };
            const width = item.wide ? 6 : 4;
            if (row.length && used + width > columns) { rows.push(row); row = []; used = 0; }
            row.push(item);
            used += width;
        }
        if (row.length) rows.push(row);
        // Evita um gráfico sozinho no fim depois de uma fileira de três.
        const last = rows[rows.length - 1], previous = rows[rows.length - 2];
        if (last?.length === 1 && previous?.length === 3) last.unshift(previous.pop());

        const slots = {};
        let y = 0;
        for (const items of rows) {
            const wide = items.filter(item => item.wide).length;
            const total = items.reduce((sum, item) => sum + (item.wide ? 6 : 4), 0);
            const h = items.length === 1 ? 9 : 8;
            let x = 0;
            for (const item of items) {
                // A sobra vai para os gráficos largos; sem eles, divide por igual.
                const w = wide && total <= columns ? (item.wide ? 6 : 4) + (item.wide ? (columns - total) / wide : 0)
                    : columns / items.length;
                slots[item.key] = { x: roundWidth(x), y, w: roundWidth(w), h };
                x += w;
            }
            y += h;
        }
        return slots;
    }

    autoButton.addEventListener('click', () => {
        if (!owner || !cards.length) return;
        endDrag();
        if (!drafts.has(owner)) drafts.set(owner, { initial: new Map(layout), slots: Object.fromEntries(layout), changed: false });
        const editing = draft();
        layout = arrange(automaticSlots());
        editing.slots = Object.fromEntries(layout);
        editing.changed = true;
        show(true);
        help.textContent = 'Prévia da organização automática. Clique em Aplicar layout para manter ou em Cancelar edição para voltar. Você ainda pode ajustar qualquer gráfico pelas alças.';
        status.textContent = help.textContent;
        document.getElementById('dashboardLayoutApply').focus({ preventScroll: true });
    });

    function close(apply) {
        const editing = draft();
        if (!editing) return;
        endDrag();
        drafts.delete(owner);
        help.textContent = helpText;
        const changed = editing.changed && [...layout].some(([key, slot]) => !sameSlot(editing.initial.get(key), slot));
        if (apply && changed && owner === getActiveDashboard() && epoch === sessionEpoch) {
            owner.chartLayout = { ...owner.chartLayout, ...Object.fromEntries(layout) };
            saveDashboards();
            status.textContent = 'Layout aplicado. Use Salvar alterações para compartilhar o novo layout.';
        } else status.textContent = apply ? 'Nenhuma alteração de layout.' : 'Edição de layout cancelada.';
        refresh();
        if (!edit.hidden) edit.focus();
    }
    document.getElementById('dashboardLayoutApply').onclick = () => close(true);
    document.getElementById('dashboardLayoutCancel').onclick = () => close(false);
    document.getElementById('view-dashboard').addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !draft() || event.target.closest('dialog,[id^="modal"]')) return;
        event.preventDefault();
        if (drag) endDrag();
        else close(false);
    });
    desktop.addEventListener('change', () => { endDrag(); updateChartSizes(); });
    function setWidth(key, w) {
        const stored = owner?.chartLayout?.[key];
        if (owner !== getActiveDashboard() || !layout.has(key)) return;
        const resized = slot => ({ ...slot, x: Math.min(slot.x, columns - w), w });
        if (stored) {
            const slots = { ...owner.chartLayout, [key]: resized(stored) };
            owner.chartLayout = { ...slots, ...Object.fromEntries(arrange(slots, key)) };
        }
        if (draft()) change(key, resized(layout.get(key)));
    }
    window.DGranelChartLayout = { refresh, setWidth, hasDraft: () => epoch === sessionEpoch && drafts.size > 0 };
})();
