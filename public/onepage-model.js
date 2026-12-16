(() => {
    const formats = {
        landscape: {label:'16:9 · Widescreen', width:1920, height:1080, inches:40/3},
        classic: {label:'4:3 · Horizontal', width:1440, height:1080, inches:10},
        a4: {label:'A4 · Horizontal', width:1080*297/210, height:1080, inches:297/25.4, heightInches:210/25.4},
    };
    const fonts = ['Arial','Calibri','Aptos'];
    const chartTypes = {
        line:'Linha', area:'Área', stackedArea:'Área empilhada', horizontal:'Barras horizontais',
        stackedHorizontal:'Barras empilhadas', stackedBar:'Colunas empilhadas', bar:'Colunas', donut:'Rosca', combo:'Colunas e linhas',
    };
    // Cores do design do site (tokens --ds-*), nos temas claro e escuro.
    const themes = {
        light:{bg:'#FAFAFA',surface:'#FFFFFF',border:'#E5E7EB',grid:'#E9E9EE',rest:'#D4D4DB',ink:'#19191D',muted:'#52525B',
            good:'#22644C',bad:'#A0364B',alert:'#78521A',target:'#B7791F',series:['#5E6AD2','#1F8F7A','#C2415D','#B7791F']},
        dark:{bg:'#0A0A0A',surface:'#111111',border:'#262626',grid:'#29292F',rest:'#3A3A42',ink:'#F4F4F5',muted:'#BDBDC5',
            good:'#91C9AA',bad:'#F1A1AD',alert:'#D8B274',target:'#D8B274',series:['#A9B0FF','#6FD6C0','#F2A6B3','#E5C07B']},
    };
    const accents = {indigo:{light:'#5E6AD2',dark:'#A9B0FF'},blue:{light:'#18558B',dark:'#7DB7F0'},
        teal:{light:'#067064',dark:'#6FD6C0'},amber:{light:'#936007',dark:'#E5C07B'},rose:{light:'#9C3151',dark:'#F2A6B3'}};
    function paletteFor(page = {}) {
        const mode = page.theme === 'dark' ? 'dark' : 'light';
        return {...themes[mode],mode,accent:(accents[page.accent] || accents.indigo)[mode]};
    }
    const palette = paletteFor();
    const monthNames = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
    const numeric = value => Number.isFinite(value) ? value : null;
    const formatters = new Map();
    function formatter(precision,minimum = 0) {
        const key = precision+':'+minimum;
        if (!formatters.has(key)) formatters.set(key,new Intl.NumberFormat('pt-BR',{maximumFractionDigits:precision,minimumFractionDigits:minimum}));
        return formatters.get(key);
    }
    const scaled = (raw,format) => format.scale === 'fraction' ? raw*100 : raw;
    const clean = text => String(text ?? '').replace(/\s+/g,' ').trim();
    const hasDirection = direction => ['menor_melhor','maior_melhor'].includes(direction);
    const compactTitle = value => clean(value).replace(/\s*[-–]\s*mensal$/iu,'');
    const compactText = (text, length) => text.length <= length ? text : text.slice(0,length-1).trimEnd() + '…';
    const formatsOf = item => ({unit:item.unit || '', scale:item.unit === '%' && item.percentScale === 'fraction' ? 'fraction':'points',
        precision:Number.isInteger(item.precision) ? Math.max(0,Math.min(12,item.precision)) : 2});

    function valueText(raw, format, includeUnit = true, decimalPlaces) {
        if (raw === null) return 'Sem dado';
        const {unit,precision} = format;
        const value = formatter(decimalPlaces ?? precision,decimalPlaces).format(scaled(raw,format));
        if (!includeUnit || !unit || unit === 'Qtd') return value;
        if (unit === '%') return value + '%';
        return unit === 'R$' ? 'R$ ' + value : value + ' ' + unit;
    }

    function decimalCount(raw,format) {
        if (raw === null) return 0;
        return formatter(format.precision).formatToParts(scaled(raw,format)).find(p => p.type === 'fraction')?.value.length ?? 0;
    }

    function officeFormat({unit,scale,precision}, decimalPlaces = precision) {
        const decimals = decimalPlaces ? '.' + '0'.repeat(decimalPlaces) : '';
        return '#,##0' + decimals + (unit === '%' ? (scale === 'fraction' ? '%' : '"%"') : '');
    }

    function competency(label) {
        const numericMonth = label.match(/^(\d{1,2})\/(\d{2}|\d{4})$/);
        const named = label.match(/^(\p{L}+)(?:[ /-](\d{2}|\d{4}))?$/u);
        const short = named?.[1].normalize('NFD').replace(/\p{M}/gu,'').slice(0,3).toLowerCase();
        const month = numericMonth ? Number(numericMonth[1])-1 : monthNames.findIndex(m => m.toLowerCase() === short);
        const rawYear = numericMonth?.[2] ?? named?.[2] ?? '2026';
        const year = rawYear ? Number(rawYear.length === 2 ? '20' + rawYear : rawYear) : null;
        return monthNames[month] && year !== null ? {label:monthNames[month] + '/' + year,key:year*12+month} : {label,key:null};
    }

    function period(source, page, block = {}) {
        const points = source.months.map((label,index) => ({...competency(label),sourceLabel:label,index}));
        const byKey = new Map(points.filter(point=>point.key!==null).map(point=>[point.key,point]));
        points.forEach(point => { const prior = byKey.get(point.key - 1); point.previousPoint = !prior || point.key === null ? null : { label: prior.label, index: prior.index }; });
        if (points.every(p => p.key !== null)) points.sort((a,b) => a.key-b.key);
        const first = block.start || page.start, last = block.end || page.end;
        const start = first ? points.findIndex(p => p.sourceLabel === first) : 0;
        const end = last ? points.findIndex(p => p.sourceLabel === last) : points.length-1;
        return start < 0 || end < start ? [] : points.slice(start,end+1);
    }

    function canonical(item, points) {
        const format = formatsOf(item);
        const series = points.map(p => {
            const raw = numeric(item.values?.[p.index]);
            return {...p,raw,missing:raw === null,formatted:valueText(raw,format)};
        });
        const current = series.at(-1);
        const prior = series.at(-2);
        let previous = prior && (current.key === null || prior.key === null || current.key-prior.key === 1) ? prior : null;
        if (!previous && current?.previousPoint) {
            const raw = numeric(item.values?.[current.previousPoint.index]);
            previous = { ...current.previousPoint, raw, missing: raw === null };
        }
        const target = item.meta === 0 && !item.zeroConfirmed ? null : numeric(item.meta);
        const direction = item.direction || null;
        const delta = current && previous && !current.missing && !previous.missing ? numeric(current.raw-previous.raw) : null;
        const sign = direction === 'menor_melhor' ? -1 : 1;
        const targetGap = current && !current.missing && target !== null && hasDirection(direction)
            ? numeric((current.raw-target)*sign) : null;
        const trend = delta !== null && hasDirection(direction) ? Math.sign(delta)*sign : null;
        const status = !current || current.missing ? 'muted' : targetGap < 0 ? 'bad'
            : trend === -1 ? 'alert' : targetGap !== null || trend === 1 ? 'good' : 'muted';
        return {id:item.id,key:item.key,name:item.name,sector:item.sector,format,direction,series,current,previous,
            target,rawTarget:numeric(item.meta),targetText:target === null ? null : valueText(target,format),delta,targetGap,trend,status};
    }

    function signedDelta(item) {
        if (item.delta === null) return '';
        if (item.delta === 0) return 'Estável';
        const sign = item.delta > 0 ? '+' : '';
        if (item.format.unit === '%') return sign + valueText(item.delta,item.format,false) + ' p.p.';
        return sign + valueText(item.delta,item.format);
    }

    function chartData(block, rows, color, issues, palette) {
        const type = Object.hasOwn(chartTypes,block.chart) ? block.chart : 'line';
        const first = rows[0];
        const labels = first.series.map(p => p.label);
        if (!labels.length) return null;
        if (rows.length > 4) issues.push('Escolha até quatro séries por gráfico.');
        if (rows.some(r => r.format.unit !== first.format.unit || r.format.scale !== first.format.scale)) {
            issues.push('Use a mesma unidade e escala nas séries de um gráfico.');
            return null;
        }
        if (type === 'combo' && rows.length === 1 && !(block.target && first.target !== null)) {
            issues.push('O gráfico combinado precisa de duas séries ou de uma meta cadastrada.');
        }
        const format = {...first.format,precision:Math.max(...rows.map(r => r.format.precision))};
        const colors = [color,...palette.series.filter(c => c !== color)].slice(0,4);
        const series = rows.slice(0,4).map((r,index) => ({
            name:r.name, values:r.series.map(p => p.raw), color:colors[index],
            kind:type === 'combo' ? (index ? 'line' : 'bar') : type,
        }));
        if (type === 'donut') {
            const values = rows.map(r => r.current.raw);
            const labels = rows.map(r => r.name);
            if (rows.length === 1 && format.unit === '%') {
                const total = format.scale === 'fraction' ? 1 : 100;
                if (values[0] !== null && values[0] <= total) {
                    values.push(total-values[0]);
                    labels.splice(0,1,'Realizado','Restante até 100%');
                    colors[1] = palette.rest;
                }
            }
            if (labels.length < 2 || values.some(v => v === null || v < 0) || !Number.isFinite(values.reduce((a,b) => a+b,0)) || !values.some(v => v > 0)) {
                issues.push('Rosca requer categorias com valores presentes e não negativos ou um percentual entre 0 e 100%.');
                return null;
            }
            return {type,labels,series:[{name:first.name,values,kind:type,color}],colors,format,
                showValues:Boolean(block.labels),title:clean(block.title) || compactTitle(first.name)};
        }
        const stacked = ['stackedArea','stackedBar','stackedHorizontal'].includes(type);
        if (block.target && !stacked) {
            rows.slice(0,4).forEach((row,index) => {
                if (row.target === null) return;
                series.push({name:rows.length === 1 ? 'Meta' : 'Meta · ' + row.name,
                    values:labels.map(() => row.target), color:rows.length === 1 ? palette.target : colors[index],
                    kind:type === 'horizontal' ? 'horizontal' : 'line', target:true});
            });
        }
        if (block.target && stacked && rows.some(row => row.target !== null)) {
            issues.push('Desative as metas no gráfico empilhado ou escolha outro tipo de gráfico.');
        }
        if (block.labels && (labels.length > 8 || rows.length > 1)) {
            issues.push('Para exibir rótulos numéricos, use até oito competências e uma série de resultados.');
        }
        const labelDecimals = Math.max(0,...series[0].values.map(raw => decimalCount(raw,format)));
        return {type,labels,series,colors,format,labelDecimals,showValues:Boolean(block.labels),...plotData(labels,series,stacked,format),
            title:clean(block.title) || (rows.length === 1 ? compactTitle(first.name) : chartTypes[type])};
    }

    function plotData(labels,series,stacked,format) {
        const layers = labels.map((_,i) => {
            let positive = 0, negative = 0;
            return series.map(s => {
                const value = s.values[i];
                if (value === null) return null;
                const base = stacked ? (value >= 0 ? positive : negative) : 0;
                const end = base+value;
                if (stacked && value >= 0) positive = end;
                if (stacked && value < 0) negative = end;
                return {value,base,end};
            });
        });
        const limits = layers.flat().filter(Boolean).map(p => p.end);
        if (!limits.length) return {layers,axis:null};
        const low = Math.min(0,...limits), high = Math.max(0,...limits);
        const span = high-low || (format.scale === 'fraction' ? 0.01 : 1);
        if (!Number.isFinite(span)) return {layers,axis:null};
        const smallest = 10**-(format.precision+(format.scale === 'fraction' ? 2 : 0));
        const step = Math.max(smallest,10**Math.floor(Math.log10(span/4)));
        const spacing = [1,2,5,10].map(n => n*step).find(n => span/n <= 5) || step;
        const minimum = Math.floor(low/spacing)*spacing;
        const maximum = Math.max(minimum+spacing,Math.ceil(high/spacing)*spacing);
        return {layers,axis:{minimum,maximum,spacing}};
    }

    function build(page, source, measure) {
        const format = formats[page.orientation] || formats.landscape;
        const {width,height} = format;
        const font = fonts.includes(page.font) ? page.font : fonts[0];
        const palette = paletteFor(page), accent = palette.accent;
        const scene = {format,font,theme:palette,items:[],issues:[],indicators:[],charts:[],tiles:[],title:clean(page.title) || 'One Page Report'};
        const {items,issues} = scene;
        const rect = (x,y,w,h,fill,stroke,r) => items.push({kind:'rect',x,y,w,h,fill,stroke,...(r ? {r} : {})});
        const text = (copy,x,y,w,h,size,options = {}) => {
            const full = clean(copy);
            if (!full) return;
            const limit = options.lines || 1;
            const words = full.split(' ');
            const lines = [];
            let line = '';
            const fits = s => measure(s,size,font,options.bold) <= w-5;
            for (const word of words) {
                if (fits(line ? line+' '+word : word)) line = line ? line+' '+word : word;
                else if (line) { lines.push(line); line = word; }
                else { line = word; }
            }
            if (line) lines.push(line);
            const needsShortening = lines.length > limit || lines.some(l => !fits(l));
            const result = lines.slice(0,limit).map((l,index) => {
                if (fits(l) && (index !== limit-1 || lines.length <= limit)) return l;
                const letters = Array.from(l);
                while (letters.length && !fits(letters.join('')+'…')) letters.pop();
                return letters.join('').trimEnd()+'…';
            });
            if (needsShortening && options.guard) issues.push(options.guard);
            items.push({kind:'text',x,y,w,h,size,color:palette.ink,...options,full,text:result.join('\n')});
        };

        const byKey = new Map(source.items.map(i => [i.key,i]));
        const pagePoints = period(source,page);
        const reports = [];
        const notes = {attention:[],actions:[]};
        if (clean(page.milestones)) notes.actions.push(clean(page.milestones));
        for (const block of page.blocks) {
            if (block.type === 'note' || block.type === 'text') {
                if (clean(block.text)) notes[block.type === 'note' && block.tone === 'attention' ? 'attention' : 'actions']
                    .push([clean(block.title),clean(block.text)].filter(Boolean).join(' · '));
                continue;
            }
            if (clean(block.note)) notes.actions.push(clean(block.note));
            const keys = block.type === 'table' ? block.indicators : [block.indicator,...(block.type === 'chart' ? block.indicators ?? [] : [])];
            const unique = [...new Set((keys ?? []).filter(Boolean))];
            const points = period(source,page,block);
            if (!unique.length || unique.some(key => !byKey.has(key))) issues.push('Revise os blocos com indicadores indisponíveis ou sem seleção.');
            if (!points.length) issues.push('Revise as competências dos blocos de dados.');
            const rows = unique.filter(key => byKey.has(key)).map(key => canonical(byKey.get(key),points));
            if (!rows.length || !points.length) continue;
            if (block.type !== 'chart') {
                for (const row of rows) reports.push({...row, title:block.type === 'kpi' ? clean(block.title) : '',showTarget:block.target,showComparison:block.comparison});
            } else {
                for (const row of rows) {
                    if (!reports.some(r => r.key === row.key && r.current.index === row.current.index)) {
                        reports.push({...row,title:'',showTarget:block.target,showComparison:true,fromChart:true});
                    }
                }
                const chart = chartData(block,rows,accent,issues,palette);
                if (chart) scene.charts.push(chart);
            }
        }
        scene.indicators = reports.filter(r => !r.fromChart || !reports.some(other => !other.fromChart && other.key === r.key && other.current.index === r.current.index));
        const rows = scene.indicators;
        if (rows.length > 12) issues.push('Selecione até 12 resultados para a grade de indicadores.');
        if (scene.charts.length > 4) issues.push('Selecione até quatro gráficos por One Page.');
        const sectors = [...new Set(rows.map(r => r.sector).filter(Boolean))];
        const range = pagePoints.length ? pagePoints[0].label + (pagePoints.length > 1 ? ' a ' + pagePoints.at(-1).label : '') : 'Competência indisponível';
        const margin = 32, gap = 18, available = width - margin*2;
        rect(0,0,width,height,palette.bg);
        const titleX = margin+24, logoX = page.programLogo ? width-411 : width-254;
        const headingWidth = logoX-20-titleX;
        rect(margin,12,8,90,palette.accent,undefined,4);
        text('ONE PAGE REPORT',titleX,9,420,24,17,{bold:true,color:palette.accent});
        text(scene.title,titleX,33,headingWidth,50,40,{bold:true,guard:'Encurte o título da página.'});
        text((clean(page.subtitle) || (sectors.length === 1 ? sectors[0] : 'Segurança Viária')) + '  ·  ' + range,titleX,82,headingWidth,28,22,
            {color:palette.muted,guard:'Encurte o nome do setor ou programa.'});
        rect(width-254,14,222,83,'#FFFFFF',palette.border,14);
        items.push({kind:'image',x:width-247,y:19,w:208,h:73,role:'brand'});
        if (page.programLogo) {
            rect(width-411,14,155,83,'#FFFFFF',palette.border,14);
            items.push({kind:'image',x:width-405,y:19,w:143,h:73,role:'program',src:page.programLogo,backdrop:true});
        }
        rect(0,118,width,1,palette.border);

        const bodyY = 139, footerY = 921, bodyH = footerY-bodyY-gap;
        const shown = rows.slice(0,12);
        // Reserve more room for a dense KPI grid, while keeping the slide horizontal.
        const dense = shown.length >= 7;
        const leftW = scene.charts.length ? Math.round((available-gap)*(dense ? 0.40 : 0.34)) : available;
        const cols = shown.length === 1 ? 1 : scene.charts.length ? 2 : shown.length > 8 ? 4 : shown.length > 4 ? 3 : 2;
        const rowCount = Math.max(1,Math.ceil(shown.length/cols));
        const tileW = Math.min(560,(leftW-(cols-1)*12)/cols);
        const tileH = Math.min(210,(bodyH-(rowCount-1)*12)/rowCount);

        // One shared, measured layout for HTML, PDF and editable PPTX. Numeric
        // strings are indivisible: never abbreviate, clip or round to make them fit.
        function cardWrap(copy, maxWidth, size, bold = false) {
            if (!copy) return [];
            const lines = [];
            let line = '';
            for (const word of copy.split(/\s+/u)) {
                if (measure(word,size,font,bold) > maxWidth) return null;
                const next = line ? line+' '+word : word;
                if (measure(next,size,font,bold) <= maxWidth) line = next;
                else {lines.push(line);line = word;}
            }
            if (line) lines.push(line);
            return lines;
        }
        function cardPart(copy, maxWidth, size, bold, maxLines) {
            const lines = cardWrap(copy,maxWidth,size,bold);
            if (!lines || lines.length > maxLines) return null;
            return {copy,lines,size,bold,height:lines.length*size*1.22};
        }
        function fitCard(row, inner, height) {
            const name = row.title || compactTitle(row.name);
            const f = row.format;
            const fullValue = row.current.formatted;
            const hasSeparateUnit = !row.current.missing && f.unit && !['Qtd','%','R$'].includes(f.unit);
            const baseValue = hasSeparateUnit ? valueText(row.current.raw,f,false) : fullValue;
            const meta = [];
            if (row.showTarget) meta.push(row.target !== null ? 'Meta: '+valueText(row.target,f,!hasSeparateUnit) : row.rawTarget === 0 ? 'Meta zero a confirmar' : 'Sem meta cadastrada');
            if (row.showComparison && row.delta !== null) {
                const delta = row.delta === 0 ? 'Estável' : (row.delta > 0 ? '+' : '')+valueText(row.delta,f,!hasSeparateUnit && f.unit !== '%')+(f.unit === '%' ? ' p.p.' : '');
                meta.push('Vs. anterior: '+delta);
            }
            if (row.current.index !== pagePoints.at(-1)?.index) meta.push(row.current.label);
            // Extra width reserve compensates for Office/browser text metric differences.
            const maxW = (inner-5)*0.94;
            const compact = height < 145;
            for (const shortenName of [false,true]) {
                for (let valueSize = compact ? 34 : 44; valueSize >= 18; valueSize--) {
                    for (let labelSize = compact ? 19 : 22; labelSize >= 14; labelSize--) {
                        let label = cardPart(name,maxW,labelSize,true,compact ? 2 : 3);
                        if (!label && shortenName) {
                            // Only the descriptive name may be shortened, never data.
                            const chars = Array.from(name);
                            while (chars.length && !label) {
                                chars.pop();
                                label = cardPart(chars.join('').trimEnd()+'…',maxW,labelSize,true,compact ? 2 : 3);
                            }
                            if (label) label.copy = name;
                        }
                        if (!label) continue;
                        for (const separate of hasSeparateUnit ? [false,true] : [false]) {
                            const value = cardPart(separate ? baseValue : fullValue,maxW,valueSize,true,1);
                            if (!value) continue;
                            for (let detailSize = compact ? 16 : 18; detailSize >= 13; detailSize--) {
                                const unit = separate ? cardPart(f.unit,maxW,detailSize,false,2) : null;
                                if (separate && !unit) continue;
                                const details = meta.length ? cardPart(meta.join(' · '),maxW,detailSize,false,compact ? 3 : 4) : null;
                                if (meta.length && !details) continue;
                                const parts = [label,value,unit,details].filter(Boolean);
                                const spacing = compact ? 2 : 4;
                                if (parts.reduce((sum,p)=>sum+p.height,0)+spacing*(parts.length-1) <= height) return {label,value,unit,details,spacing};
                            }
                        }
                    }
                }
            }
            return null;
        }
        shown.forEach((row,index) => {
            const x = margin + (tileW+12)*(index%cols);
            const y = bodyY + (tileH+12)*Math.floor(index/cols);
            const pad = (tileH < 145 ? 10 : 14)+6, vertical = tileH < 145 ? 5 : 10;
            const inner = tileW-pad*2, color = palette[row.status];
            rect(x,y,tileW,tileH,palette.surface,palette.border,12);
            scene.tiles.push({key:row.key,name:row.title || compactTitle(row.name),x,y,w:tileW,h:tileH});
            rect(x+10,y+vertical+2,4,tileH-vertical*2-4,row.status === 'muted' ? palette.border : color,undefined,2);
            const fitted = fitCard(row,inner,tileH-vertical*2);
            if (!fitted) {
                issues.push('O indicador “'+(row.title || compactTitle(row.name))+'” não cabe com todos os detalhes. Use 16:9, reduza os detalhes opcionais ou separe o recorte.');
                text('Revise o espaço deste indicador',x+pad,y+vertical,inner,tileH-vertical*2,16,{lines:3,color:palette.bad});
                return;
            }
            let cursor = y+vertical;
            for (const [part,ink] of [[fitted.label,palette.ink],[fitted.value,color],[fitted.unit,palette.muted],[fitted.details,palette.muted]]) {
                if (!part) continue;
                items.push({kind:'text',x:x+pad,y:cursor,w:inner,h:part.height,size:part.size,color:ink,bold:part.bold,full:part.copy,text:part.lines.join('\n')});
                cursor += part.height+fitted.spacing;
            }
        });
        if (!shown.length) text('Adicione indicadores ou gráficos para montar o relatório.',margin,185,available,60,30,{color:palette.muted});

        const rightX = margin+leftW+gap, rightW = available-leftW-gap;
        const charts = scene.charts.slice(0,4);
        const donutOnly = charts.every(c => c.type === 'donut');
        const largeIndex = charts.length === 3
            ? charts.reduce((best,c,i) => c.type !== 'donut' && (charts[best].type === 'donut' || c.labels.length >= charts[best].labels.length) ? i : best,0)
            : -1;
        const top = charts.filter((_,i) => i !== largeIndex);
        function placeChart(chart,x,y,w,h) {
            rect(x,y,w,h,palette.surface,palette.border,14);
            const unit = chart.format.unit;
            const heading = chart.title + (unit && unit !== 'Qtd' ? ' · ' + unit : '');
            text(heading,x+16,y+12,w-32,36,25,{bold:true});
            const legend = chart.type === 'donut' ? chart.labels.map((label,i) => ({
                name:label + (chart.showValues ? ' · '+valueText(chart.series[0].values[i],chart.format) : ''),color:chart.colors[i],
            }))
                : chart.series.length > 1 ? chart.series : [];
            const legendRows = legend.length ? Math.ceil(legend.length/2) : 0;
            const legendY = y+h-14-legendRows*23;
            if (chart.showValues && chart.type !== 'donut') {
                const horizontal = ['horizontal','stackedHorizontal'].includes(chart.type);
                const slot = (horizontal ? legendY-y-105 : (w-24)*0.85)/chart.labels.length;
                const maxLabel = horizontal ? 20 : Math.max(0,...chart.series[0].values.filter(value => value !== null)
                    .map(value => measure(valueText(value,chart.format,true,chart.labelDecimals),17,font)));
                if (maxLabel+4 > slot) issues.push('Os rótulos de um gráfico excedem o espaço. Reduza o período ou desative os rótulos.');
            }
            items.push({kind:'chart',x:x+12,y:y+50,w:w-24,h:legendY-y-53,chart});
            const legendW = (w-36)/2;
            legend.forEach((s,i) => {
                const lx = x+18+legendW*(i%2), ly = legendY+Math.floor(i/2)*23;
                rect(lx,ly+6,12, s.target ? 3 : 12,s.color);
                text(s.target && s.name === 'Meta' ? 'Meta · '+valueText(s.values[0],chart.format) : s.name,
                    lx+18,ly,legendW-25,23,17,{color:palette.muted});
            });
        }
        if (charts.length === 1) placeChart(charts[0],rightX,bodyY,rightW,bodyH);
        else if (charts.length === 4) {
            const w = (rightW-gap)/2, h = (bodyH-gap)/2;
            charts.forEach((chart,i) => placeChart(chart,rightX+(i%2)*(w+gap),bodyY+Math.floor(i/2)*(h+gap),w,h));
        }
        else if (charts.length === 2 && !donutOnly && charts.every(c => c.type !== 'donut')) {
            const h = (bodyH-gap)/2;
            charts.forEach((chart,i) => placeChart(chart,rightX,bodyY+i*(h+gap),rightW,h));
        } else if (charts.length > 1) {
            const w = (rightW-gap)/2, topH = charts.length === 3 ? Math.round((bodyH-gap)*0.44) : bodyH;
            top.forEach((chart,i) => placeChart(chart,rightX+i*(w+gap),bodyY,w,topH));
            if (largeIndex >= 0) placeChart(charts[largeIndex],rightX,bodyY+topH+gap,rightW,bodyH-topH-gap);
        }

        const aiLines = analysisLines(page.analysis,rows);
        const alertRows = rows.filter(r => r.status === 'bad' || r.status === 'alert' || r.current.missing)
            .sort((a,b) => Number(b === aiLines.priority)-Number(a === aiLines.priority));
        const attention = alertRows.length ? alertRows.slice(0,2).map(r =>
            compactText(compactTitle(r.name),42)+' · '+(r.current.missing ? 'Sem dado' : r.status === 'bad' ? 'Meta não atingida' : 'Piora em relação ao mês anterior')).join(' | ')
            + (alertRows.length > 2 ? ' · +' + (alertRows.length-2) + ' nos cards' : '') : '';
        const targets = rows.filter(r => r.showTarget && r.target !== null);
        const registered = targets.length ? targets.slice(0,2).map(r => compactText(compactTitle(r.name),34)+' '+r.targetText).join(' | ')
            + (targets.length > 2 ? ' · +' + (targets.length-2) + ' nos cards' : '') : '';
        const footerW = (available-gap)/2;
        [[margin,'PONTOS DE ATENÇÃO',attention,notes.attention,''],
            [margin+footerW+gap,'METAS E AÇÕES',registered ? 'Metas cadastradas · '+registered : '',notes.actions,aiLines.actions]]
            .forEach(([x,label,summary,manual,analysis]) => {
                rect(x,footerY,footerW,127,palette.surface,palette.border,14);
                rect(x+16,footerY+20,12,12,palette.accent,undefined,6);
                text(label,x+38,footerY+12,footerW-53,30,23,{bold:true});
                const content = [summary,...manual,analysis].filter(Boolean).join(' • ');
                text(content || '—',x+15,footerY+47,footerW-30,70,18,{lines:3,
                    guard:manual.length ? 'Encurte os textos do rodapé para caberem em até três linhas por bloco.' : undefined});
            });
        scene.issues = [...new Set(issues)];
        return scene;
    }

    function analysisLines(analysis, rows) {
        const outputs = {priority:null,actions:''};
        for (const fact of Array.isArray(analysis) ? analysis : []) {
            const row = rows.find(r => r.key === fact.key);
            if (!row) continue;
            const name = compactText(compactTitle(row.name),42);
            if (!outputs.priority && (fact.signal === 'missing' && row.current.missing ||
                fact.signal === 'target' && row.targetGap < 0 || fact.signal === 'trend' && row.trend === -1)) outputs.priority = row;
            if (!outputs.actions && fact.action === 'verify' && row.current.missing) outputs.actions = 'Ação sugerida · Validar a atualização de '+name;
            if (!outputs.actions && fact.action === 'investigate' && (row.targetGap < 0 || row.trend === -1)) outputs.actions = 'Ação sugerida · Apurar o desvio de '+name;
            if (!outputs.actions && fact.action === 'monitor' && !row.current.missing) outputs.actions = 'Ação sugerida · Acompanhar '+name+' na próxima competência';
        }
        return outputs;
    }

    globalThis.OnePageModel = {formats,fonts,chartTypes,palette,paletteFor,valueText,decimalCount,officeFormat,competency,period,canonical,build};
})();

