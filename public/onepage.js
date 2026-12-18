(() => {
    const $ = id => document.getElementById(id);
    const types = {kpi:'Indicador', chart:'Gráfico', table:'Grade de indicadores', note:'Ponto de atenção', text:'Ação'};
    const {formats,fonts,chartTypes} = OnePageModel;
    const aiIndicatorLimit = 12;
    const blankSource = {months:[], items:[], version:null};
    const unset = '';
    let owner, page, selected, source = blankSource, frame, deleteId, aiDraft, exportJob;
    let zoom = 1, presentationZoom = 1, exportUrl;
    let pages = new Map(), storageError = false;

    function node(tag, text, className) {
        const el = document.createElement(tag);
        if (text !== undefined) el.textContent = text;
        if (className) el.className = className;
        return el;
    }

    function button(label, run, className) {
        const el = node('button', label, className);
        el.type = 'button';
        el.onclick = run;
        return el;
    }

    function field(label, value, update, options = {}) {
        const group = node('label', undefined, 'op-field');
        const control = node(options.choices ? 'select' : options.rows ? 'textarea' : 'input');
        if (options.choices) {
            const choices = [...options.choices];
            if (value && !choices.some(([id]) => id === value)) choices.push([value, options.missing ?? value + ' · indisponível']);
            control.append(...choices.map(([id, text]) => new Option(text, id)));
        } else {
            control.maxLength = options.rows ? 600 : 120;
            if (options.rows) control.rows = options.rows;
        }
        control.value = value ?? '';
        control.addEventListener(options.choices ? 'change' : 'input', () => update(control.value));
        group.append(node('span', label), control);
        return group;
    }

    function toggle(label, checked, update) {
        const group = node('label', undefined, 'op-check');
        const input = node('input');
        input.type = 'checkbox';
        input.checked = checked;
        input.onchange = () => update(input.checked);
        group.append(input, node('span', label));
        return group;
    }

    const storagePrefix = () => 'dgranel.onepage.v1.' + owner + '.';
    function newPage() {
        const year = getDashboardMonthLabels().filter(label => source.months.includes(label));
        return {version:1,id:crypto.randomUUID(),title:'Indicadores de Segurança Viária',subtitle:'',accent:'site',theme:'site',font:'Arial',
            orientation:'landscape',start:year[0] ?? '',end:year.at(-1) ?? '',blocks:[],updated:0};
    }

    function loadPages() {
        try {
            const prefix = storagePrefix();
            for (const key of Object.keys(localStorage).filter(key => key.startsWith(prefix))) {
                let stored;
                try { stored = JSON.parse(localStorage.getItem(key)); } catch { continue; }
                if (stored?.version !== 1 || key !== prefix + stored.id || typeof stored.title !== 'string' ||
                    !Array.isArray(stored.blocks) || !stored.blocks.every(b => b && Object.hasOwn(types,b.type) && typeof b.id === 'string')) continue;
                if (!Object.hasOwn(formats,stored.orientation)) stored.orientation = 'landscape';
                pages.set(stored.id, stored);
            }
        } catch {
            storageError = true;
        }
        page = [...pages.values()].sort((a,b) => b.updated - a.updated)[0] ?? newPage();
    }

    function persist() {
        if (exportUrl) {clearExportDownload();exportStatus('A página foi alterada. Exporte novamente para obter a versão atual.');}
        page.updated = Date.now();
        pages.set(page.id, page);
        try {
            localStorage.setItem(storagePrefix() + page.id, JSON.stringify(page));
            storageError = false;
        } catch {
            storageError = true;
        }
        updateStatus();
    }

    function updateStatus() {
        $('opStatus').textContent = storageError ? 'Armazenamento local indisponível. Alterações mantidas nesta aba.'
            : page.updated ? 'Salvo neste navegador' : 'As páginas ficam salvas neste navegador.';
    }

    function title(p) { return p.title.trim() || 'OnePage sem título'; }
    function blockTitle(block) {
        return block.title.trim() || source.items.find(i => i.key === block.indicator)?.name
            || ((block.type === 'note' || block.type === 'text') ? block.text.trim() : '') || types[block.type];
    }
    function selectPage(next) {
        page = next;
        clearExportDownload();
        exportStatus('');
        selected = page.blocks[0]?.id;
        renderEditor();
        schedulePreview();
    }

    function readSource() {
        const snap = pendingTracker.reference;
        if (!supabaseReady || !supabaseStateLoaded || !snap) return blankSource;
        const counts = new Map(), legacyCounts = new Map();
        const months = snap.calendarVersion === 2 ? expandedCalendar(snap.mesesLabels) : snap.mesesLabels;
        const aliases = new Map((snap.calendarioLegado ?? []).map(({ original, competencia }) => [original, competencia]));
        const positions = new Map(snap.mesesLabels.map((label, index) => [label, index]));
        const items = snap.indicadores.map((i,index) => {
            const identity = typeof i.id === 'string' || typeof i.id === 'number'
                ? ['id',i.id] : ['legacy',i.setor,i.indicador,i.und];
            const base = JSON.stringify(identity);
            const occurrence = counts.get(base) ?? 0;
            counts.set(base, occurrence + 1);
            const legacy = i.legadoIdentidade ? ['legacy', ...i.legadoIdentidade] : null;
            const legacyBase = legacy && JSON.stringify(legacy);
            const legacyOrdinal = legacyCounts.get(legacyBase) ?? 0;
            if (legacyBase) legacyCounts.set(legacyBase, legacyOrdinal + 1);
            return {key:JSON.stringify([...identity,occurrence]), legacyKey:legacy && JSON.stringify([...legacy, legacyOrdinal]),
                id:i.id??'indice:'+index, name:i.indicador, sector:i.setor, unit:DashboardCharts.unit(i), meta:i.meta,
                zeroConfirmed:i.metaZeroConfirmada === true, values:months.map(label => i.valores[positions.get(label)] ?? null),
                direction:getIntelligenceDirection(i),percentScale:i.escalaPercentual,precision:i.precisaoDecimal};
        });
        return {months, items, aliases, version:pendingTracker.version};
    }

    const period = (block = {}, document = page) => OnePageModel.period(source,document,block);
    function updateLegacyPageReferences() {
        for (const document of new Set([page, ...pages.values()])) {
            for (const section of [document, ...document.blocks]) {
                for (const field of ['start', 'end']) {
                    if (!source.months.includes(section[field]) && source.aliases?.has(section[field])) section[field] = source.aliases.get(section[field]);
                }
                if (section.indicator) section.indicator = source.items.find(item => item.legacyKey === section.indicator)?.key ?? section.indicator;
            }
        }
    }

    function change(target, key, value, redraw = false) {
        target[key] = value;
        persist();
        if (redraw) renderEditor();
        else {
            const option = $('opPages').selectedOptions[0];
            if (option?.value === page.id) option.textContent = title(page);
            const blockButton = $('opBlocks').querySelector('[aria-pressed="true"] strong');
            const block = page.blocks.find(b => b.id === selected);
            if (blockButton && block) blockButton.textContent = blockTitle(block);
            syncButtons();
        }
        schedulePreview();
    }

    function newBlock(type) {
        return {id:crypto.randomUUID(),type,title:'',text:'',note:'',
            indicator:unset,indicators:[],start:'',end:'',chart:'line',target:true,comparison:true,labels:false,
            tone:type === 'note' ? 'attention' : 'neutral'};
    }

    function addBlock(type) {
        const block = newBlock(type);
        page.blocks.push(block);
        selected = block.id;
        persist();
        renderEditor();
        $('opInspector').querySelector('input')?.focus();
        schedulePreview();
    }

    function moveBlock(block, step) {
        const from = page.blocks.indexOf(block), to = from + step;
        if (to < 0 || to >= page.blocks.length) return;
        page.blocks.splice(from,1);
        page.blocks.splice(to,0,block);
        persist();
        renderEditor();
        $('opBlocks').querySelector('[aria-pressed="true"]')?.focus();
        schedulePreview();
    }

    function renderEditor() {
        const library = [...pages.values()];
        if (!pages.has(page.id)) library.push(page);
        $('opPages').replaceChildren(...library.map(p => new Option(title(p),p.id)));
        $('opPages').value = page.id;
        updateStatus();
        const update = key => value => change(page,key,value);
        const months = monthOptions();
        $('opSettings').replaceChildren(
            field('Título',page.title,update('title')),
            field('Setor ou programa',page.subtitle,update('subtitle')),
            orientationField(page.orientation,value => {
                change(page,'orientation',value,true);
                $('opOrientation')?.focus();
            },'opOrientation'),
            field('Tema',page.theme || 'site',update('theme'),{choices:[['site','Igual ao site'],['light','Claro'],['dark','Escuro']]}),
            field('Cor de destaque',!page.accent || page.accent === 'indigo' ? 'site' : page.accent,update('accent'),{choices:[['site','Igual ao site'],['blue','Azul D\'Granel'],['amber','Amarelo'],['purple','Roxo'],['rose','Vermelho'],['teal','Verde']]}),
            field('Fonte',page.font || 'Arial',update('font'),{choices:fonts.map(font => [font,font])}),
            node('p', source.months.length ? 'Período padrão dos blocos de dados' : 'Dados sincronizados indisponíveis.', 'op-field-hint'),
            dateFields(page,months,['Primeira competência','Última competência']),
            programLogoField()
        );
        if (page.milestones) $('opSettings').append(field('Marcos salvos',page.milestones,update('milestones'),{rows:3}));
        $('opBlocks').replaceChildren(...page.blocks.map((b, i) => {
            const li = node('li');
            const select = button('', () => {selected = b.id;renderEditor();$('opBlocks').querySelector('[aria-pressed="true"]')?.focus();schedulePreview();});
            select.append(node('span',types[b.type]),node('strong',blockTitle(b)));
            select.setAttribute('aria-pressed',String(selected === b.id));
            const up = button('↑',() => moveBlock(b,-1));
            const down = button('↓',() => moveBlock(b,1));
            up.setAttribute('aria-label','Subir bloco ' + blockTitle(b));
            down.setAttribute('aria-label','Descer bloco ' + blockTitle(b));
            up.disabled = i === 0;
            down.disabled = i === page.blocks.length - 1;
            li.append(select,up,down);
            return li;
        }));
        syncButtons();
        renderInspector(page.blocks.find(b => b.id === selected),months);
    }

    function syncButtons() {
        $('opDelete').disabled = !pages.has(page.id);
        $('opAiOpen').disabled = !source.version || !source.items.length;
        $('opPresent').disabled = page.blocks.length === 0;
        for (const id of ['opPptx','opFidelity','opPrint']) $(id).disabled = Boolean(exportJob) || page.blocks.length === 0;
    }

    function orientationField(value, update, id) {
        const control = field('Formato',value,update,{choices:Object.entries(formats).map(([id,setting])=>[id,setting.label])});
        if (id) control.querySelector('select').id = id;
        return control;
    }

    function monthOptions() {
        return period({},{start:'',end:''}).map(m => [m.sourceLabel,m.label]);
    }

    function programLogoField() {
        const group = node('div',undefined,'op-field');
        const label = node('label','Logotipo do programa');
        const input = node('input');
        input.type = 'file';
        input.accept = 'image/png,image/jpeg,image/webp';
        input.id = 'opProgramLogo';
        label.htmlFor = input.id;
        input.onchange = async () => {
            const target = page, file = input.files[0];
            if (!file) return;
            if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 300000) {
                $('opExportStatus').textContent = 'Use um logotipo PNG, JPG ou WebP de até 300 KB.';
                return;
            }
            const reader = new FileReader();
            reader.onload = async () => {
                try {
                    await OnePageRender.loadImage(reader.result);
                    if (page === target) change(page,'programLogo',reader.result,true);
                } catch (error) {
                    if (page === target) $('opExportStatus').textContent = error.message;
                }
            };
            reader.onerror = () => {if (page === target) $('opExportStatus').textContent = 'Falha ao ler o logotipo.';};
            reader.readAsDataURL(file);
        };
        group.append(label,input);
        if (page.programLogo) group.append(button('Remover logotipo',() => change(page,'programLogo','',true)));
        return group;
    }

    function dateFields(target, months, defaults, update = (key,value) => change(target,key,value)) {
        const row = node('div',undefined,'op-split');
        row.append(...['start','end'].map((key,n) => field(n ? 'Até' : 'De',target[key],
            value => update(key,value),{choices:[['',defaults[n]],...months]})));
        return row;
    }

    function indicatorPicker(block, {label='Indicadores da grade', limit=Infinity, update, exclude} = {}) {
        const wrapper = node('fieldset',undefined,'op-picker');
        const search = node('input');
        search.type = 'search';
        search.placeholder = 'Buscar por indicador ou setor';
        search.setAttribute('aria-label','Filtrar ' + label.toLowerCase());
        const list = node('div',undefined,'op-indicator-list');
        const save = update ?? (keys => change(block,'indicators',keys));
        const render = () => {
            const normalize = s => String(s).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
            const items = source.items.filter(i => i.key !== exclude && normalize(i.name + ' ' + i.sector).includes(normalize(search.value.trim())));
            list.replaceChildren(...items.map(i => {
                const selected = block.indicators.includes(i.key);
                const check = toggle(i.name + (i.sector ? ' · ' + i.sector : ''),selected,checked => {
                    save(checked ? [...block.indicators,i.key] : block.indicators.filter(id => id !== i.key));
                    for (const input of list.querySelectorAll('input')) input.disabled = !input.checked && block.indicators.length >= limit;
                });
                check.querySelector('input').disabled = !selected && block.indicators.length >= limit;
                return check;
            }));
            if (!items.length) list.append(node('p','Nenhum indicador encontrado.','op-field-hint'));
        };
        search.oninput = render;
        wrapper.append(node('legend',label),search,list);
        const absent = block.indicators.filter(key => !source.items.some(i => i.key === key));
        if (absent.length) wrapper.append(button('Remover ' + absent.length + ' seleção(ões) indisponível(is)', () => {
            change(block,'indicators',block.indicators.filter(key => !absent.includes(key)),true);
        }));
        render();
        return wrapper;
    }

    function renderInspector(block, months) {
        const inspector = $('opInspector');
        inspector.replaceChildren();
        if (!block) return;
        const update = key => value => change(block,key,value);
        inspector.append(
            node('h4','Editar ' + types[block.type].toLowerCase()),
            ...(block.type === 'table' ? [] : [field('Título do bloco',block.title,update('title'))]));
        if (block.type === 'text' || block.type === 'note') {
            inspector.append(field('Conteúdo',block.text,update('text'),{rows:4}));
            if (block.type === 'note') inspector.append(field('Região do rodapé',block.tone === 'attention' ? 'attention' : 'neutral',update('tone'),
                {choices:[['attention','Pontos de atenção'],['neutral','Metas e ações']]}));
        } else {
            if (block.type === 'table') inspector.append(indicatorPicker(block,{limit:12}));
            else inspector.append(field('Indicador',block.indicator,value => {
                block.indicators = (block.indicators ?? []).filter(key => key !== value);
                change(block,'indicator',value,true);
                inspector.querySelector('select')?.focus();
            },
                {choices:[['','Selecione o indicador'],...source.items.map(i => [i.key,i.name + (i.sector ? ' · ' + i.sector : '')])],missing:'Indicador indisponível'}));
            inspector.append(dateFields(block,months,['Período da página','Período da página']));
            if (block.type === 'chart') {
                block.indicators ??= [];
                inspector.append(field('Tipo de gráfico',block.chart,update('chart'),{choices:Object.entries(chartTypes)}),
                    indicatorPicker(block,{label:'Séries adicionais',limit:3,exclude:block.indicator}),
                    toggle('Exibir valores no gráfico',block.labels,update('labels')));
            } else inspector.append(toggle('Comparar com a competência anterior',block.comparison,update('comparison')));
            inspector.append(toggle('Exibir meta cadastrada',block.target,update('target')),
                field('Observação para o rodapé',block.note,update('note'),{rows:2}));
        }
        const actions = node('div',undefined,'op-actions');
        actions.append(
            button('Duplicar bloco',() => {
                const copy = {...structuredClone(block),id:crypto.randomUUID()};
                page.blocks.splice(page.blocks.indexOf(block)+1,0,copy);
                selected = copy.id;
                persist();renderEditor();schedulePreview();
                $('opInspector').querySelector('input')?.focus();
            }),
            button('Remover bloco',() => {
                const index = page.blocks.indexOf(block);
                page.blocks.splice(index,1);
                selected = (page.blocks[index] ?? page.blocks[index-1])?.id;
                persist();renderEditor();schedulePreview();
                ($('opBlocks').querySelector('[aria-pressed="true"]') ?? $('opAdd').firstElementChild)?.focus();
            },'op-danger')
        );
        inspector.append(actions);
    }

    // "Igual ao site" acompanha o tema claro/escuro escolhido no site.
    function scene() {
        const theme = page.theme === 'light' || page.theme === 'dark' ? page.theme
            : document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
        return OnePageModel.build({...page,theme,siteAccent:document.documentElement.dataset.accent},source,OnePageRender.measure);
    }

    // Os gráficos abertos são os blocos de gráfico da página; por isso PDF e PowerPoint
    // exportam exatamente o que está aberto na prévia.
    const maxCharts = 4;
    let pendingFocus;
    const chartBlocks = () => page.blocks.filter(b => b.type === 'chart');
    const openKeys = () => chartBlocks().map(b => b.indicator);

    // Garante que o indicador continue com card na página mesmo depois de fechar o gráfico.
    function keepCard(key) {
        if (page.blocks.some(b => (b.type === 'kpi' && b.indicator === key) || (b.type === 'table' && b.indicators.includes(key)))) return;
        let list = page.blocks.find(b => b.type === 'table');
        if (!list) {list = {...newBlock('table'),indicators:[]};page.blocks.unshift(list);}
        list.indicators.push(key);
    }

    function toggleChart(key) {
        const open = chartBlocks().find(b => b.indicator === key);
        keepCard(key);
        if (open) page.blocks = page.blocks.filter(b => b !== open);
        else {
            const charts = chartBlocks();
            // Com 4 abertos, o gráfico mais antigo cede lugar ao novo.
            if (charts.length >= maxCharts) page.blocks = page.blocks.filter(b => b !== charts[0]);
            page.blocks.push({...newBlock('chart'),indicator:key,chart:'line'});
        }
        if (!page.blocks.some(b => b.id === selected)) selected = page.blocks[0]?.id;
        pendingFocus = key;
        persist();
        renderEditor();
        schedulePreview();
    }

    function drawPreview(model) {
        const issues = $('opLayoutStatus');
        issues.textContent = model.issues.join(' ');
        const open = openKeys();
        OnePageRender.preview(model,$('opPreview'),zoom,toggleChart,open);
        if ($('opPresentation').open) OnePageRender.preview(model,$('opPresentationPage'),presentationZoom,toggleChart,open);
        if (pendingFocus) {
            const host = $('opPresentation').open ? $('opPresentationPage') : $('opPreview');
            host.querySelector('.op-tile-hit[data-key="' + CSS.escape(pendingFocus) + '"]')?.focus();
            pendingFocus = undefined;
        }
    }

    function schedulePreview() {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
            if (page && owner === currentSession?.user?.id) drawPreview(scene());
        });
    }

    function exportStatus(message, state = '') {
        const status = $('opExportStatus');
        if (!status) return;
        status.textContent = message;
        status.dataset.state = state;
    }

    function clearExportDownload() {
        const link = $('opExportDownload');
        if (link) { link.hidden = true; link.removeAttribute('href'); }
        if (exportUrl) { URL.revokeObjectURL(exportUrl); exportUrl = null; }
    }

    function downloadExport(blob, filename) {
        if (!(blob instanceof Blob) || !blob.size) throw Error('O exportador retornou um arquivo vazio ou inválido.');
        clearExportDownload();
        const link = $('opExportDownload');
        if (!link) throw Error('Controle de download indisponível. Atualize o site (Ctrl + F5).');
        exportUrl = URL.createObjectURL(blob);
        link.href = exportUrl;
        link.download = filename;
        link.hidden = false;
        // Keep a user-clickable link in case the browser blocks an automatic download.
        link.click();
    }

    async function exportReport(mode) {
        if (exportJob || owner !== currentSession?.user?.id) return;
        if (!page?.blocks.length) { exportStatus('Adicione pelo menos um bloco antes de exportar.', 'error'); return; }
        clearExportDownload();
        const job = {owner,version:source.version,pageId:page.id,updated:page.updated};
        exportJob = job;
        const pdf = mode === 'pdf', fidelity = mode === 'fidelity';
        let stage = 'validação da página';
        try {
            exportStatus(pdf ? 'Preparando PDF…' : 'Preparando PowerPoint…', 'busy');
            syncButtons();
            const model = scene();
            if (model.issues.length) {
                exportStatus('Exportação bloqueada: ' + model.issues.join(' '), 'error');
                return;
            }
            stage = pdf ? 'geração do PDF' : 'geração do PowerPoint';
            const slug = title(page).normalize('NFD').replace(/\p{M}/gu,'').replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').slice(0,72);
            exportStatus(pdf ? 'Gerando PDF…' : 'Gerando PowerPoint…', 'busy');
            const blob = pdf ? await OnePageRender.pdf(model) : await OnePagePptx.build(model,fidelity);
            if (exportJob !== job || job.owner !== currentSession?.user?.id) return;
            if (source.version !== job.version || (job.version && pendingTracker.version !== job.version)) {
                throw Error('A base foi atualizada durante a exportação. Gere o arquivo novamente.');
            }
            if (page?.id !== job.pageId || page.updated !== job.updated) {
                throw Error('A One Page foi alterada durante a exportação. Gere o arquivo novamente.');
            }
            stage = 'download';
            downloadExport(blob,(slug || 'OnePage')+(pdf ? '.pdf' : fidelity ? '-fidelidade.pptx' : '.pptx'));
            exportStatus('Arquivo gerado. Se o download não iniciar, use o link abaixo.', 'success');
        } catch (error) {
            if (exportJob === job) {
                console.error('[OnePage] Falha na ' + stage, error);
                exportStatus('Falha na ' + stage + ': ' + (error?.message || String(error)), 'error');
            }
        } finally {
            if (exportJob === job) {exportJob = null;syncButtons();}
        }
    }

    function openAI() {
        const available = new Set(source.items.map(item => item.key));
        const currentKeys = new Set(page.blocks.flatMap(b => [b.indicator,...(b.indicators ?? [])]).filter(key => available.has(key)));
        const draft = {
            indicators:currentKeys.size <= aiIndicatorLimit ? [...currentKeys] : [], orientation:page.orientation,
            start:page.start, end:page.end, accent:page.accent, version:source.version, busy:false,
        };
        aiDraft = draft;
        const update = (key,value) => {
            draft[key] = value;
            $('opAiStatus').textContent = '';
            syncAI(draft);
        };
        $('opAiFields').replaceChildren(
            orientationField(draft.orientation,value => update('orientation',value)),
            dateFields(draft,monthOptions(),['Primeira competência','Última competência'],update),
            indicatorPicker(draft,{label:'Indicadores da OnePage',limit:aiIndicatorLimit,update:keys => update('indicators',keys)})
        );
        $('opAiStatus').textContent = '';
        syncAI(draft);
        $('opAiDialog').showModal();
    }

    function syncAI(draft) {
        $('opAiFields').disabled = draft.busy;
        $('opAiGenerate').disabled = draft.busy || !draft.indicators.length || !period({},draft).length;
        $('opAiForm').setAttribute('aria-busy',String(draft.busy));
    }

    async function composeAI(event) {
        event.preventDefault();
        const draft = aiDraft, user = owner;
        if (!draft || draft.busy || $('opAiGenerate').disabled) return;
        const points = period({},draft);
        const chosen = new Set(draft.indicators);
        const selectedItems = source.items.filter(item => chosen.has(item.key));
        if (draft.version !== source.version || selectedItems.length !== chosen.size) {
            $('opAiStatus').textContent = 'Os dados disponíveis mudaram. Feche e reabra a montagem para refazer a seleção.';
            return;
        }
        draft.busy = true;
        syncAI(draft);
        $('opAiStatus').textContent = 'Montando a página com a Groq…';
        try {
            const result = await requestDashboardEdge({
                action:'onepage', orientation:'landscape', expectedUpdatedAt:draft.version,
                selection:{type:'executivo', sector:'TODOS', ids:selectedItems.map(item => item.id),
                    start:source.months[points[0].index], end:source.months[points.at(-1).index]},
            });
            if (aiDraft !== draft || owner !== user || currentSession?.user?.id !== user || !$('opAiDialog').open) return;
            if (source.version !== draft.version || result.snapshotUpdatedAt !== draft.version) {
                throw Error('Atualize os dados do Dashboard e abra novamente a montagem com IA.');
            }
            const composition = result.composition;
            if (!composition) throw Error('A análise dos indicadores está indisponível.');
            const blocks = [{...newBlock('table'),indicators:selectedItems.map(i => i.key)}];
            const historical = selectedItems.filter(item => points.filter(p => Number.isFinite(item.values[p.index])).length >= 2);
            const chartCount = historical.length >= 5 ? 3 : historical.length >= 3 ? 2 : 1;
            historical.slice(0,chartCount).forEach((item,i) => blocks.push({
                ...newBlock('chart'),indicator:item.key,chart:i === 0 ? 'line' : item.unit === '%' ? 'area' : 'bar',
            }));
            blocks.push({...newBlock('note'),tone:'attention'}, newBlock('text'));
            $('opAiDialog').close();
            selectPage({...newPage(),orientation:draft.orientation,font:page.font,
                accent:draft.accent,start:draft.start,end:draft.end,programLogo:page.programLogo,blocks});
            persist();
            $('opPages').focus();
            const label = composition.mode === 'ai'
                ? 'One Page montada com IA' : 'One Page montada com a base sincronizada';
            const detail = 'Edite indicadores, gráficos, pontos de atenção e ações nos blocos.';
            window.DGranelPresentation?.toast(label,detail);
        } catch (error) {
            if (aiDraft === draft && $('opAiDialog').open) $('opAiStatus').textContent = error.message;
        } finally {
            if (aiDraft === draft) {
                draft.busy = false;
                syncAI(draft);
            }
        }
    }

    function refresh() {
        if (!$('view-onepage') || $('view-onepage').classList.contains('hidden')) return;
        const user = currentSession?.user?.id;
        if (!user) return;
        const previousVersion = source.version;
        source = readSource();
        if (exportUrl && (previousVersion !== source.version || owner !== user)) {
            clearExportDownload();
            exportStatus('A base mudou. Exporte novamente para obter a versão atual.');
        }
        if (owner !== user) {
            owner = user;
            pages = new Map();
            storageError = false;
            loadPages();
            selected = page.blocks[0]?.id;
        }
        updateLegacyPageReferences();
        renderEditor();
        schedulePreview();
    }

    function reset() {
        clearExportDownload();
        exportStatus('');
        owner = page = selected = deleteId = aiDraft = null;
        source = blankSource;
        pages.clear();
        cancelAnimationFrame(frame);
        exportJob = null;
        zoom = presentationZoom = 1;
        $('opPreview')?.onePageResize?.disconnect();
        if ($('opPresentation')?.open) $('opPresentation').close();
        if ($('opConfirmDelete')?.open) $('opConfirmDelete').close();
        if ($('opAiDialog')?.open) $('opAiDialog').close();
        for (const id of ['opPages','opSettings','opBlocks','opInspector','opPreview','opPresentationPage','opStatus','opExportStatus','opAiFields','opAiStatus','opLayoutStatus']) $(id)?.replaceChildren();
    }

    window.OnePage = {refresh,reset};
    document.addEventListener('DOMContentLoaded',() => {
        for (const [id,label] of Object.entries(types)) $('opAdd').append(button('+ ' + label,() => addBlock(id)));
        $('opPages').onchange = event => {const next = pages.get(event.target.value);if (next) selectPage(next);};
        $('opNew').onclick = () => {selectPage(newPage());persist();renderEditor();$('opSettings').querySelector('input').focus();};
        $('opDuplicate').onclick = () => {
            const copy = {...structuredClone(page),id:crypto.randomUUID(),title:title(page).slice(0,110) + ' (cópia)'};
            selectPage(copy);persist();renderEditor();
        };
        $('opDelete').onclick = () => {
            deleteId = page.id;
            $('opDeleteName').textContent = title(page);
            $('opConfirmDelete').returnValue = 'cancel';
            $('opConfirmDelete').showModal();
        };
        $('opConfirmDelete').addEventListener('close',() => {
            if ($('opConfirmDelete').returnValue !== 'delete' || !deleteId || !pages.has(deleteId)) return;
            try {
                localStorage.removeItem(storagePrefix() + deleteId);
                storageError = false;
            } catch {
                storageError = true;
                updateStatus();
                return;
            }
            pages.delete(deleteId);
            deleteId = null;
            selectPage(pages.values().next().value ?? newPage());
            $('opPages').focus();
        });
        let hudTimer;
        const pokeHud = () => {
            const dialog = $('opPresentation');
            if (!dialog?.open) return;
            dialog.dataset.hudActive = 'true';
            clearTimeout(hudTimer);
            hudTimer = setTimeout(() => {
                if (dialog.open && !dialog.querySelector('.op-presentation-hud')?.contains(document.activeElement)) {
                    delete dialog.dataset.hudActive;
                }
            }, 2500);
        };
        $('opPresent').onclick = () => {
            presentationZoom = 1;
            $('opPresentationStatus').textContent = '';
            const dialog = $('opPresentation');
            dialog.showModal();
            if (dialog.requestFullscreen && document.fullscreenElement !== dialog) {
                dialog.requestFullscreen().catch(() => {});
            }
            pokeHud();
            drawPreview(scene());
        };
        for (const type of ['mousemove','pointerdown','keydown','focusin']) {
            $('opPresentation').addEventListener(type, pokeHud);
        }
        $('opClose').onclick = () => $('opPresentation').close();
        $('opPresentation').addEventListener('close',() => {
            clearTimeout(hudTimer);
            delete $('opPresentation').dataset.hudActive;
            $('opPresentationPage').onePageResize?.disconnect();
            $('opPresentationPage').replaceChildren();
            if (document.fullscreenElement === $('opPresentation')) document.exitFullscreen().catch(() => {});
        });
        $('opFullscreen').onclick = async () => {
            try {
                if (document.fullscreenElement === $('opPresentation')) await document.exitFullscreen();
                else await $('opPresentation').requestFullscreen();
            } catch {
                $('opPresentationStatus').textContent = 'Tela cheia indisponível neste navegador.';
            }
        };
        document.addEventListener('fullscreenchange',() => {
            $('opFullscreen').textContent = document.fullscreenElement === $('opPresentation') ? 'Sair da tela cheia' : 'Tela cheia';
            schedulePreview();
        });
        for (const control of $('view-onepage').querySelectorAll('[data-op-zoom]')) {
            control.onclick = () => {
                if (!page) return;
                const step = Number(control.dataset.opZoom);
                if (control.closest('dialog')) presentationZoom = step ? Math.min(3,Math.max(1,presentationZoom+step)) : 1;
                else zoom = step ? Math.min(3,Math.max(1,zoom+step)) : 1;
                drawPreview(scene());
            };
        }
        new MutationObserver(() => {if (page) schedulePreview();})
            .observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-accent']});
        $('opAiOpen').onclick = openAI;
        $('opPptx').onclick = () => exportReport('editable');
        $('opFidelity').onclick = () => exportReport('fidelity');
        $('opPrint').onclick = () => exportReport('pdf');
        $('opAiCancel').onclick = () => $('opAiDialog').close();
        $('opAiForm').onsubmit = composeAI;
        $('opAiDialog').addEventListener('close',() => {
            if ($('opAiDialog').open) return;
            aiDraft = null;
            $('opAiFields').replaceChildren();
            $('opAiStatus').textContent = '';
        });
    });
})();
