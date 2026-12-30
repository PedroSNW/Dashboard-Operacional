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
        // Paleta D'Granel: azul de destaque, verde-água, amarelo da marca e rosa.
        const palette = dark ? ['#6BB1FF','#60D2B0','#F2C442','#FF8CA2'] : ['#1B64C8','#0A7364','#9A6A00','#B82848'];
        const ink = dark?'#B9C6DB':'#46556E';
        const grid = dark?'#ffffff14':'#0e1a2e14';
        const surface = dark?'#0C1322':'#FFFFFF';
        const gradient = (context,color,from,to,across=false) => {
            const area = context.chart.chartArea;
            if (!area) return color+'66';
            const fill = across ? context.chart.ctx.createLinearGradient(area.left,0,area.right,0)
                : context.chart.ctx.createLinearGradient(0,area.top,0,area.bottom);
            fill.addColorStop(0,color+from);fill.addColorStop(1,color+to);
            return fill;
        };
        const horizontal = type==='rank' || type==='horizontalBar';
        const bars = horizontal || type==='bar';
        const valueAxis = horizontal?'x':'y';
        const categoryAxis = horizontal?'y':'x';
        const axes = (config.axisMode==='independent' || !comparable) && series.length>1;
        const sharedTitle = sharedUnit || 'Valor';
        const options = {responsive:true,maintainAspectRatio:false,animation:false,indexAxis:categoryAxis,
            font:{family:'Inter, system-ui, -apple-system, sans-serif',size:12},
            interaction:{mode:['doughnut','radar'].includes(type)?'nearest':'index',intersect:false},
            layout:{padding:{top:8,right:10,bottom:2}},
            plugins:{
                legend:{display:series.length>1 || type==='doughnut',position:'top',align:'start',
                    labels:{color:ink,usePointStyle:true,pointStyle:'circle',boxWidth:8,boxHeight:8,padding:18,font:{size:12,weight:'500'}}},
                tooltip:{backgroundColor:'rgba(7,12,24,.96)',borderColor:'rgba(255,255,255,.14)',borderWidth:1,titleColor:'#FFFFFF',
                    bodyColor:'#D6E0F0',footerColor:'#9FB0CB',padding:12,cornerRadius:12,boxPadding:6,usePointStyle:true,caretSize:6,
                    titleFont:{size:13,weight:'700'},bodyFont:{size:12},
                    callbacks:{
                        label(context){
                            const value = typeof context.parsed==='number'?context.parsed:context.parsed?.[valueAxis]??context.parsed?.r;
                            return [(['doughnut','rank','radar'].includes(type)?context.label:context.dataset.label)||'Valor',format(value,context.dataset.unit)].join(' · ');
                        },
                        afterLabel(context){
                            if (['doughnut','rank','radar'].includes(type)) return '';
                            const current = context.dataset.data[context.dataIndex], previous = context.dataset.data[context.dataIndex-1];
                            if (!valid(current) || !valid(previous)) return '';
                            const change = Math.round((current-previous)*100)/100;
                            const sign = change>0?'▲ +':change<0?'▼ −':'● ';
                            return sign+number.format(Math.abs(change))+(context.dataset.unit==='%'?' p.p.':'')+' vs. competência anterior';
                        },
                    }},
            }};
        // Linhas de meta (somente gráficos de série por competência)
        const goalLines = {}, goalValues = new Map();
        if (!['rank','radar','doughnut'].includes(type) && !horizontal) {
            const targetColor = dark?'#F2C442':'#9A6A00';
            items.forEach((item,index) => {
                const goal = Number(item?.meta);
                const has = typeof hasIndicatorTarget==='function' ? hasIndicatorTarget(item) : Number.isFinite(goal) && goal!==0;
                if (!has || !Number.isFinite(goal) || Object.keys(goalLines).length>=2) return;
                const scaleID = axes ? valueAxis+(index+1) : valueAxis; 
                if (Object.values(goalLines).some(line => line.scaleID===scaleID && line.value===goal)) return;
                goalValues.set(scaleID,[...(goalValues.get(scaleID)||[]),goal]);
                goalLines['goal'+index] = {type:'line',scaleID,value:goal,borderColor:targetColor,borderWidth:1.5,borderDash:[6,5],drawTime:'beforeDatasetsDraw',
                    label:{display:true,content:'Meta '+format(goal,series[index].unit),position:Object.keys(goalLines).length?'start':'end',yAdjust:-12,color:targetColor,
                        backgroundColor:'transparent',borderWidth:0,textStrokeColor:surface,textStrokeWidth:3,font:{size:11,weight:'700'},padding:2}};
            });
            if (Object.keys(goalLines).length) options.plugins.annotation = {annotations:goalLines};
        }
        const axis = (name,color=ink,drawOnChartArea=true,scaleID=valueAxis) => {
            const goals = goalValues.get(scaleID) || [];
            return {
                type:'linear',beginAtZero:bars||type==='area',grace:bars?'7%':'8%',
                ...(goals.length ? {suggestedMin:Math.min(...goals),suggestedMax:Math.max(...goals)} : {}),
                title:{display:true,text:name,color,font:{size:11.5,weight:'600'},padding:{bottom:6}},
                ticks:{color,padding:8,font:{size:11.5},callback:value=>format(value)},
                border:{display:false,dash:[3,5]},
                grid:{color:grid,drawOnChartArea,drawTicks:false},
            };
        };
        const datasets = series.map((s,index)=>{
            const color=palette[index%palette.length];
            const base = {label:s.name,unit:s.unit,data:s.values,borderColor:color,spanGaps:false,
                [valueAxis+'AxisID']:axes?valueAxis+(index+1):valueAxis};
            if (bars) return {...base,backgroundColor:context => gradient(context,color,'FF','B8',horizontal),hoverBackgroundColor:color,borderWidth:0,
                borderRadius:horizontal?{topRight:8,bottomRight:8}:{topLeft:8,topRight:8},borderSkipped:false,maxBarThickness:46,
                categoryPercentage:.8,barPercentage:.86,datalabels:{anchor:'end',align:'end',offset:2}};
            return {...base,backgroundColor:type==='area' ? context => gradient(context,color,'59','05') : color+'27',
                borderWidth:2.5,borderDash:index%2?[6,4]:[],pointStyle:['circle','rectRounded','triangle','rectRot'][index%4],
                pointRadius:labels.length>18?0:3.5,pointHoverRadius:6,pointBackgroundColor:surface,pointBorderColor:color,pointBorderWidth:2,
                pointHoverBackgroundColor:color,cubicInterpolationMode:'monotone',fill:type==='area',
                datalabels:{anchor:'end',align:'top',offset:6}};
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
            options.scales={[categoryAxis]:{ticks:{color:ink,maxRotation:0,autoSkipPadding:14,padding:8,font:{size:11.5}},grid:{display:false},border:{color:grid}}};
            if (axes) datasets.forEach((dataset,index)=>{
                const side=horizontal?(index%2?'top':'bottom'):(index%2?'right':'left');
                const name=series[index].unit||series[index].name;
                options.scales[dataset[valueAxis+'AxisID']]={...axis(name,dataset.borderColor,index===0,dataset[valueAxis+'AxisID']),position:side};
            });
            else options.scales[valueAxis]=axis(sharedTitle);
            if (axes) note='Cada série tem sua própria escala. Compare os valores pelos respectivos eixos.';
        }
        return {table,note,chart:{type:bars?'bar':type==='area'?'line':type,data,options}};
    }

    window.DashboardCharts = {build,guidance,unit,format,competence,percentValue};
})();
