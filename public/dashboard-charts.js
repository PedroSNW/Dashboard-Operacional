(() => {
    const number = new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2});
    const guidance = {
        line:'Acompanhe a evolução por competência. Lacunas interrompem a linha.',
        area:'Use área para destacar a magnitude de uma única série ao longo do tempo.',
        bar:'Compare resultados por competência com barras que partem de zero.',
        horizontalBar:'Compare competências com rótulos na vertical.',
        rank:'Ordene indicadores da mesma unidade pelo valor da última competência selecionada.',
        table:'Consulte valores exatos, inclusive de indicadores com unidades diferentes.',
        doughnut:'Mostre um percentual entre 0% e 100% e seu complemento na última competência.',
        radar:'Compare o perfil de indicadores da mesma unidade na última competência.',
        polarArea:'Use a tabela para ler os valores de uma configuração polar legada.',
    };
    const valid = value => typeof value === 'number' && Number.isFinite(value);
    const unit = item => {
        const name = (item.indicador ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
        if (/acidentes? (?:com culpa )?por\s+\(?milhao\)?\s+de km/.test(name)) return 'acidentes por milhão de km';
        if (/^(?:km['’]?s?|quilometros) rodados$/.test(name.trim())) return 'km';
        return String(item.und ?? item.unidade ?? '').trim();
    };
    const percentValue = (value,unit) => unit === '%' && valid(value) && value >= 0 && value <= 100;
    const competence = label => {
        const match = String(label).match(/^(\p{L}+)(?:[ /](\d{2}|\d{4}))?$/u);
        if (!match) return label;
        return match[1].slice(0,3)+'/'+(match[2]?.length === 2 ? '20'+match[2] : match[2] ?? '2026');
    };
    function format(value,unit='') {
        if (!valid(value)) return 'Sem dado';
        if (unit === '%') return number.format(value)+'%';
        if (unit === 'R$') return new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(value);
        return number.format(value)+(unit ? ' '+unit : '');
    }

    function build(config, items, labels, read, dark=false) {
        const titles = labels.map(competence);
        const recent = titles.at(-1);
        const type = Object.hasOwn(guidance,config.type) ? config.type : 'line';
        const series = items.map(item => {
            const monthly = read(item);
            const dates = new Map(monthly.labels.map((label,index)=>[label,monthly.values[index]]));
            return {name:item.indicador,unit:unit(item),values:labels.map(label=>valid(dates.get(label))?dates.get(label):null)};
        });
        const present = series.filter(s=>s.values.at(-1)!==null && s.values.length);
        const sharedUnit = series[0]?.unit ?? '';
        const comparable = series.every(s=>s.unit.toLowerCase()===sharedUnit.toLowerCase()) && (series.length===1 || sharedUnit);
        const headers = ['Indicador','Unidade',...titles];
        const rows = series.map(s=>[s.name,s.unit||'—',...s.values.map(v=>format(v))]);
        let issue = '';
        if (!labels.length || !series.length) issue = 'Selecione indicadores e competências para visualizar os resultados.';
        else if (!series.some(s=>s.values.some(valid))) issue = 'Sem valores nas competências selecionadas.';
        else if (type==='rank' && (series.length<2 || !comparable || present.length<2)) issue = 'O ranking exige dois resultados na última competência e uma unidade comum.';
        else if (type==='doughnut' && (series.length!==1 || !percentValue(series[0].values.at(-1),sharedUnit))) issue = 'A rosca exige um único indicador percentual com valor entre 0% e 100% na última competência.';
        else if (type==='radar' && (!comparable || series.length<3 || present.length!==series.length)) issue = 'O radar exige três ou mais resultados comparáveis na última competência.';
        else if (type==='area' && series.length!==1) issue = 'Selecione uma única série para usar área preenchida.';
        else if (type==='polarArea') issue = guidance.polarArea;
        const table = {headers,rows,issue};
        if (type==='table' || issue) return {table};
        const palette = dark ? ['#A9B0FF','#5DC7CF','#F6C65A','#FDA4BD'] : ['#4653B8','#107774','#8C5704','#B32D61'];
        const ink = dark?'#cbd5e1':'#475569';
        const grid = dark?'#ffffff19':'#16274a16';
        const horizontal = type==='rank' || type==='horizontalBar';
        const bars = horizontal || type==='bar';
        const valueAxis = horizontal?'x':'y';
        const categoryAxis = horizontal?'y':'x';
        const axes = (config.axisMode==='independent' || !comparable) && series.length>1;
        const sharedTitle = sharedUnit || 'Valor';
        const options = {responsive:true,maintainAspectRatio:false,animation:false,indexAxis:categoryAxis,
            plugins:{
                legend:{display:series.length>1 || type==='doughnut',labels:{color:ink,usePointStyle:true,boxWidth:9}},
                tooltip:{callbacks:{label(context){
                    const value = typeof context.parsed==='number'?context.parsed:context.parsed?.[valueAxis]??context.parsed?.r;
                    return [(['doughnut','rank','radar'].includes(type)?context.label:context.dataset.label)||'Valor',format(value,context.dataset.unit)].join(' · ');
                }}},
            }};
        const axis = (name,color=ink,drawOnChartArea=true) => ({
            type:'linear',beginAtZero:bars||type==='area',grace:bars?'7%':'5%',
            title:{display:true,text:name,color},ticks:{color,callback:value=>format(value)},
            grid:{color:grid,drawOnChartArea},
        });
        const datasets = series.map((s,index)=>{
            const color=palette[index%palette.length];
            return {label:s.name,unit:s.unit,data:s.values,borderColor:color,backgroundColor:bars?color:color+'27',
                borderWidth:bars?0:2,borderDash:bars?[]:(index%2?[6,4]:[]),pointStyle:['circle','rectRounded','triangle','rectRot'][index%4],
                pointRadius:labels.length>18?0:2.5,tension:0,spanGaps:false,fill:type==='area',
                [valueAxis+'AxisID']:axes?valueAxis+(index+1):valueAxis};
        });
        let data = {labels:titles,datasets};
        let note = '';
        if (type==='doughnut') {
            const value = series[0].values.at(-1);
            data = {labels:['Realizado','Restante até 100%'],datasets:[{unit:'%',data:[value,100-value],backgroundColor:[palette[0],dark?'#495367':'#dbe1ec'],borderWidth:0}]};
            options.cutout='68%';
            note=recent+' · '+format(value,'%')+' realizado';
        } else if (type==='rank' || type==='radar') {
            const values = type==='rank'?[...present].sort((a,b)=>b.values.at(-1)-a.values.at(-1)):present;
            data={labels:values.map(s=>s.name),datasets:[{label:recent,unit:sharedUnit,data:values.map(s=>s.values.at(-1)),
                borderColor:palette[0],backgroundColor:type==='rank'?palette[0]:palette[0]+'30',spanGaps:false}]};
            options.plugins.legend.display=false;
            options.scales=type==='radar'?{r:{beginAtZero:true,pointLabels:{color:ink},ticks:{display:false}}}:
                {x:axis(sharedTitle),y:{ticks:{color:ink,autoSkip:false},grid:{display:false}}};
            note=recent+(present.length<series.length?' · '+(series.length-present.length)+' sem dado na competência':'');
        } else {
            options.scales={[categoryAxis]:{ticks:{color:ink,maxRotation:0},grid:{display:false}}};
            if (axes) datasets.forEach((dataset,index)=>{
                const side=horizontal?(index%2?'top':'bottom'):(index%2?'right':'left');
                const name=series[index].unit||series[index].name;
                options.scales[dataset[valueAxis+'AxisID']]={...axis(name,dataset.borderColor,index===0),position:side};
            });
            else options.scales[valueAxis]=axis(sharedTitle);
            if (axes) note='Cada série tem sua própria escala. Compare os valores pelos respectivos eixos.';
        }
        return {table,note,chart:{type:bars?'bar':type==='area'?'line':type,data,options}};
    }

    window.DashboardCharts = {build,guidance,unit,format,competence,percentValue};
})();
