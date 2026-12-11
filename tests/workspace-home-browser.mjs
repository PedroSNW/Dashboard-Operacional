// Run from the repository root with the validation Chart.js, Lucide and Tailwind assets.
// deno run --allow-read --allow-write=.validation-tools --allow-run --allow-net=127.0.0.1 tests/workspace-home-browser.mjs
const names = [
    ['Controle de Sinistro', 'Total de acidentes - Mensal', 'Qtd', 20, 'menor_melhor', [26,24,27,19,22,17]],
    ['Controlde de Sinistro', 'Acidentes com culpa - Mensal', 'Qtd', 8, 'menor_melhor', [15,14,13,null,9,11]],
    ['Controle de Sinistro', 'ACIDENTE POR (MILHAO) DE KM RODADO - Mensal', '%', 4, 'menor_melhor', [4,4.1,3.4,4.6,3.2,3.4]],
    ['Controle de Velocidade', 'Numero de motoristas com ocorrencias acima da velocidade permitida - Mensal', 'Qtd', 0, 'menor_melhor', [1,2,3,4,0,1]],
    ['Controle de Penalidade', 'Multas Mapeadas Mês - Mensal', 'Qtd', 100, 'neutro', [150,125,110,109,98,102]],
    ['Controle de Penalidade/Autuações', 'Redução quantidade de multas por frota - Mensal', '%', .35, null, [.6,.7,.2,.4,.3,.5]],
    ['Controle de SCORE do motorista', 'SCORE - Mensal', 'pts', 600, 'maior_melhor', [530,550,560,580,590,610]],
    ['Controle de de Autuações', 'Autuações tratadas', 'Qtd', null, 'maior_melhor', [259,240,255,229,260,null]],
    ['Frota', 'Veículos em verificação', 'Qtd', null, null, []],
    ['Frota', 'Disponibilidade da frota', '%', 99, 'maior_melhor', [96,97,96,98,99,100]],
];
const fixture = {
    indicadores: names.map(([setor, indicador, und, meta, direcaoDesempenho, valores], index) => ({
        id:'fixture-' + index, setor, indicador, und, meta, direcaoDesempenho, valores, ultimaAtualizacao:'2021-07-24T15:30:00Z',
    })),
    mesesLabels:['Fev/2021','Mar/2021','Abr/2021','Mai/2021','Jun/2021','Jul/2021','Jan/2099'],
    graficos:[
        {id:'series', title:'Série do score', type:'area', ind1:6},
        {id:'share', title:'Disponibilidade em rosca', type:'doughnut', ind1:9},
        {id:'legacy', title:'Gráfico legado', type:'bar', ind1:7},
    ],
    graficosPadrao:{
        chart1:{title:'Dados da frota', type:'table', ind1:8, ind2:9, ind3:-1, ind4:-1},
        chart3:{title:'Gráfico removido', deleted:true},
    },
    kpis:[{id:'score', title:'Pontuação', indicator:6, unit:'pts'}, {id:'removed', title:'Cartão removido', deleted:true}],
    dashboards:[
        {id:'first',name:'Operação',widgets:[
            {id:'s1', type:'custom-chart', ref:'series'}, {id:'t1', type:'default-chart', ref:'chart1'},
            {id:'k1', type:'kpi', ref:'score'}, {id:'d1', type:'default-chart', ref:'chart3'},
        ]},
        {id:'second',name:'Frota',widgets:[
            {id:'s2', type:'custom-chart', ref:'series'}, {id:'p2', type:'custom-chart', ref:'share'},
        ]},
    ],
};
const session = {access_token:'local', user:{id:'home-test',email:'teste@dgranel.com.br',user_metadata:{full_name:'Pessoa de Teste'}}};
const baseline = Deno.args.includes('--baseline');
const publicFolder = baseline ? '.validation-tools/workspace-home-baseline/public' : 'public';
const tests = `
    window.__errors = []; window.__calls = [];
    addEventListener('error', event => __errors.push(event.message));
    addEventListener('unhandledrejection', event => __errors.push(String(event.reason)));
    window.__session = ${JSON.stringify(session)};
    window.ChartDataLabels={id:'mock-labels'};
    window.Swal={fire:async()=>({})};
    window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:__session}}),onAuthStateChange(){}}})};
    const network = fetch;
    window.fetch = (url, options) => {
        if (typeof url === 'string' && url.includes('/rest/v1/dashboard_state?')) {
            __calls.push('dashboard_state');
            return Promise.resolve(Response.json([{data:${JSON.stringify(fixture)},updated_at:'2021-07-24T15:30:00Z'}]));
        }
        if (typeof url === 'string' && url.includes('/rest/v1/audit_logs?')) return Promise.resolve(Response.json([]));
        if (typeof url === 'string' && url.startsWith('https:')) {
            __calls.push(url.includes('/functions/v1/')?'IA':'external');
            return Promise.reject(Error('Rede isolada'));
        }
        return network(url, options);
    };
`;
let page = await Deno.readTextFile(publicFolder+'/index.html');
page = page.replace(/<script src="https:[^"]+"><\/script>/g, markup =>
    markup.includes('chart.js@') ? '<script src="/local/chart.js"></script><script src="/fixture.js"></script>' :
    markup.includes('tailwindcss.com') ? '<script src="/local/tailwind.js"></script>' :
    markup.includes('lucide@') ? '<script src="/local/lucide.js"></script>' : ''
).replace(/<link[^>]+href="https:[^"]+"[^>]*>/g, '');

const media = {'.js':'text/javascript', '.css':'text/css', '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp'};
const server = Deno.serve({hostname:'127.0.0.1',port:0,onListen(){}}, async request => {
    const {pathname} = new URL(request.url);
    if (pathname === '/') return new Response(page, {headers:{
        'content-type':'text/html;charset=utf-8',
        'content-security-policy':"default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self';",
    }});
    if (pathname === '/fixture.js') return new Response(tests, {headers:{'content-type':'text/javascript;charset=utf-8'}});
    if (!/^\/(local\/|vendor\/)?[\w.-]+$/.test(pathname)) return new Response(null,{status:404});
    const file = pathname.startsWith('/local/') ? pathname.replace('/local/','.validation-tools/') : publicFolder + pathname;
    const bytes = await Deno.readFile(file).catch(() => null);
    return new Response(bytes,{status:bytes ? 200 : 404,headers:{'content-type':media[pathname.slice(pathname.lastIndexOf('.'))] ?? 'application/octet-stream'}});
});
const folder = '.validation-tools/workspace-home';
await Deno.mkdir(folder,{recursive:true});
const profile = await Deno.realPath(await Deno.makeTempDir({dir:folder,prefix:'chrome-'}));
const chrome = new Deno.Command('C:/Program Files/Google/Chrome/Application/chrome.exe',{args:[
    '--headless','--disable-gpu','--no-first-run','--disable-background-networking','--disable-extensions',
    '--remote-debugging-port=9337','--user-data-dir=' + profile,
],stdout:'null',stderr:'inherit'}).spawn();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const assert = (value,message) => { if (!value) throw Error(message); };
let ws;
try {
    let version;
    for (let count=0; count<70; count++) {
        try { version = await (await fetch('http://127.0.0.1:9337/json/version',{signal:AbortSignal.timeout(400)})).json(); break; }
        catch { await sleep(100); }
    }
    assert(version,'Chrome indisponível');
    ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve,reject) => { ws.onopen=resolve; ws.onerror=reject; });
    let seq=0;
    const pending = new Map();
    ws.onmessage = event => {
        const reply = JSON.parse(event.data), handler = pending.get(reply.id);
        if (!handler) return;
        pending.delete(reply.id);
        clearTimeout(handler.timer);
        if (reply.error) handler.reject(Error(JSON.stringify(reply.error)));
        else handler.resolve(reply.result);
    };
    const call = (method,params={},sessionId) => new Promise((resolve,reject) => {
        const id=++seq, timer=setTimeout(() => reject(Error('Tempo excedido em '+method)),10000);
        pending.set(id,{resolve,reject,timer});
        ws.send(JSON.stringify({id,method,params,sessionId}));
    });
    const {targetId}=await call('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
    const cdp = (method,params) => call(method,params,sessionId);
    const evalJS = async expression => {
        const result=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
        assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
        return result.result.value;
    };
    const emulation = (width,height,mobile=false) => cdp('Emulation.setDeviceMetricsOverride',{width,height,mobile,deviceScaleFactor:1});
    const frame = () => evalJS('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    const motion = value => cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value}]});
    const shot = async (name, full=false) => {
        const clip = full ? {...(await cdp('Page.getLayoutMetrics')).cssContentSize,scale:1} : undefined;
        const {data}=await cdp('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:full,clip});
        await Deno.writeFile(folder+'/'+name+'.png',Uint8Array.from(atob(data),char=>char.charCodeAt(0)));
    };
    const evaluateCheck = async (expression,message) => assert(await evalJS(expression),message);
    await cdp('Page.enable');
    await emulation(1920,1080);
    await motion('reduce');
    await cdp('Page.navigate',{url:'http://127.0.0.1:'+server.addr.port+'/'});
    if (baseline) {
        for(let count=0;count<100;count++){
            if(await evalJS("document.querySelector('#v3Count')?.textContent==='10'")) break;
            await sleep(100);
        }
        await evaluateCheck("document.querySelector('#v3Count')?.textContent==='10'",'Carregamento da versão anterior');
        await emulation(1366,768);
        await evalJS("applyTheme('light');scrollTo(0,0)");
        await frame();
        await shot('antes-1366x768-light');
    } else {
    for (let count=0; count<100; count++) {
        if (await evalJS("document.getElementById('homeTotal')?.dataset.value==='10' && Boolean(Chart.getChart('homeHistoryChart'))")) break;
        await sleep(100);
    }
    const click = id => evalJS("document.getElementById(" + JSON.stringify(id) + ").click()");
    const choose = (id,value) => evalJS("(()=>{const e=document.getElementById(" + JSON.stringify(id) +
        "); e.value=" + JSON.stringify(value) + "; e.dispatchEvent(new Event('change'));})()");
    const selectedCard = "document.querySelector('#homeChartGrid .home-entry[data-focused]')";
    const selectEntry = async title => {
        await click('homeBrowse');
        await evalJS("homeSearch.value=" + JSON.stringify(title) +
            ";homeSearch.dispatchEvent(new Event('input'));homeCatalogGrid.querySelector('button').click();document.activeElement.blur()");
    };
    await evaluateCheck("homeTotal.dataset.value==='10' && !homeOverviewPage.hidden && Boolean(Chart.getChart('homeHistoryChart'))",
        'Primeira tela após autenticação ' + await evalJS("JSON.stringify({errors:__errors,calls:__calls})"));
    await evaluateCheck("homeOnTarget.dataset.value==='4' && homeOutside.dataset.value==='1' && homeMissing.dataset.value==='2' && homeRate.textContent==='80%'", 'Classificação, ausência e denominador');
    await evaluateCheck("![...homePeriod.options].some(o=>o.text.includes('2099')) && homePlayback.dataset.playing==='false'", 'Competências futuras e movimento reduzido');
    const geometry = () => evalJS("(()=>{const stage=homeStage.getBoundingClientRect();const dock=homeControls.getBoundingClientRect();const screens=[...homeStage.children].filter(e=>!e.hidden);const overflows=[...screens[0].querySelectorAll('.home-panel,.home-chart-grid,.home-summary-grid,.home-analysis-grid')].filter(e=>{const r=e.getBoundingClientRect();return r.bottom>stage.bottom+1||r.left<stage.left-1||r.right>stage.right+1||e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2}).map(e=>[e.className,e.querySelector('h3')?.textContent,e.scrollWidth,e.clientWidth,e.scrollHeight,e.clientHeight]);return{document:[document.documentElement.scrollHeight,innerHeight,document.documentElement.scrollWidth,innerWidth,scrollY],dock:dock.bottom,active:screens.length,overflows};})()");
    for (const [width,height] of [[568,320],[844,390],[320,568],[390,844],[768,1024],[1024,768],[1280,570],[1366,768],[1440,900],[1920,1080]]) {
        await emulation(width,height,width < 500);
        for (const theme of ['light','dark']) {
            await evalJS("applyTheme(" + JSON.stringify(theme) + ")");
            await frame();
            const count = await evalJS("homePagePicker.options.length");
            for (let index=0;index<count;index++) {
                await choose('homePagePicker',String(index));
                await frame();
                const g = await geometry();
                assert(g.document[0]<=height+1 && g.document[2]<=width+1 && !g.document[4] && g.dock<=height+1 &&
                    g.active===1 && !g.overflows.length, width+'x'+height+' '+theme+' página '+index+' '+JSON.stringify(g));
                if (index<=2 && (width===1440 || width===390)) await shot('apresentacao-'+width+'-'+theme+'-tela-'+(index+1));
            }
            await choose('homePagePicker','0');
            await evaluateCheck("getComputedStyle(document.querySelector('.home-fleet .fleet-scene-day')).opacity==='" +
                (theme==='light' ? '1' : '0')+"'", 'Cena da frota · '+theme);
        }
        console.log('PASS sem rolagem em todas as telas',width,height);
    }

    await emulation(1440,900);
    await frame();
    await click('homeNext');
    await evaluateCheck("!homeSectorsPage.hidden && Chart.getChart('homeDistributionChart').config.type==='doughnut'", 'Segunda tela com setores e rosca');
    await choose('homeDistributionMode','pie');
    await evaluateCheck("Chart.getChart('homeDistributionChart').config.type==='pie' && Chart.getChart('homeDistributionChart').data.datasets[0].data.join(',')==='4,1,3,2'", 'Pizza e proporção sobre todo o cadastro');
    await evalJS("[...homeSectorList.children].find(e=>e.title==='Frota').click()");
    await evaluateCheck("homeCatalog.open && homeSectorFilter.value==='Frota' && homeCatalogGrid.children.length===2", 'Barra filtra os indicadores do setor');
    await evalJS("homeCatalog.close();homeNext.focus()");
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
    await evaluateCheck("!homeChartsPage.hidden && homeChartGrid.children.length>1 && homeChartGrid.textContent.includes('Operação · Frota')", 'Teclado, painéis agrupados e deduplicação');
    const visited = await evalJS("(()=>{const names=[]; const count=homePagePicker.options.length; for(let n=0;n<count;n++){if(!homeChartsPage.hidden)names.push(...[...homeChartGrid.querySelectorAll('h3')].map(node=>node.textContent));homeNext.click()}return names;})()");
    assert(visited.length===15 && new Set(visited).size===15 && visited.includes('Veículos em verificação') &&
        visited.includes('Pontuação') && !visited.some(name=>name.includes('removido')), 'Rotação completa '+JSON.stringify(visited));
    await selectEntry('Dados da frota');
    await evaluateCheck(selectedCard + ".querySelector('.home-table-preview').children.length===2", 'Tabela preservada na apresentação');
    await evalJS(selectedCard + ".querySelector('footer button').click()");
    await evaluateCheck("homeValuesDialog.open && homeValuesTable.querySelector('table').tBodies[0].rows.length===2", 'Detalhe tabular');
    await evalJS("homeValuesDialog.close()");
    await selectEntry('Disponibilidade em rosca');
    await evaluateCheck("Chart.getChart(" + selectedCard + ".querySelector('canvas')).data.datasets[0].data[0]===100", 'Rosca de outro painel');
    await selectEntry('Acidentes com culpa');
    await evaluateCheck("Chart.getChart(" + selectedCard + ".querySelector('canvas')).data.datasets[0].data.includes(null)", 'Lacunas preservadas');
    await selectEntry('Disponibilidade da frota');
    await evaluateCheck(selectedCard + ".textContent.includes('+1 p.p.')", 'Pontos percentuais');
    await selectEntry('acima da velocidade');
    await evaluateCheck(selectedCard + ".textContent.includes('Meta zero a confirmar')", 'Meta zero não confirmada');
    await choose('homePeriod','Jun/2021');
    await evaluateCheck(selectedCard + ".textContent.includes('0 Qtd') && homeMissing.dataset.value==='1'", 'Zero e competência');
    await choose('homePeriod','');
    await choose('homePagePicker','0');
    await evalJS("document.querySelector('.home-metric[data-home-status=outside]').click()");
    await evaluateCheck("homeCatalog.open && homeStatusFilter.value==='outside' && homeCatalogGrid.children.length===1", 'Cartão filtra o catálogo');
    await evalJS("homeCatalog.close()");
    await click('homeBrowse');
    await click('homeCatalogNext');
    await evaluateCheck("homeCatalogPosition.textContent==='2 / 3' && homeCatalogGrid.children.length===6", 'Catálogo paginado');
    await evalJS("homeCatalog.close()");
    await selectEntry('Veículos em verificação');
    await evaluateCheck(selectedCard + ".textContent.includes('Nenhum registro')", 'Indicador sem histórico');
    await evalJS(selectedCard + ".querySelector('footer button').click()");
    await evaluateCheck("!modalDetail.classList.contains('hidden')", 'Acesso ao detalhe');
    await evalJS("closeModal('modalDetail')");
    await click('homeSync');
    await evaluateCheck("workspaceDataDialog.open && workspaceDataState.textContent==='Base sincronizada'", 'Estado da sincronização');
    await evalJS("workspaceDataDialog.close();currentData[0].valores[5]=25;saveData(currentData)");
    await evaluateCheck("homeOutside.dataset.value==='2'", 'Atualização retroativa');

    await emulation(390,844,true);
    await choose('homePagePicker','0');
    await frame();
    const coords = await evalJS("(()=>{const r=homeStage.getBoundingClientRect();return {x:r.left+r.width*.8,y:r.top+30};})()");
    await cdp('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[coords]});
    await cdp('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:coords.x-120,y:coords.y}]});
    await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await evaluateCheck("!homeSectorsPage.hidden && scrollY===0", 'Deslizar no celular sem rolagem');
    await cdp('Emulation.setTouchEmulationEnabled',{enabled:false});

    await emulation(1440,900);
    await choose('homePagePicker','0');
    await motion('no-preference');
    await frame();
    await click('homeNext');
    const animation = await evalJS("({outgoing:Boolean(homeStage.querySelector('.home-outgoing')),frames:homeSectorsPage.getAnimations().map(a=>a.effect.getKeyframes()),reduced:matchMedia('(prefers-reduced-motion: reduce)').matches})");
    assert(animation.outgoing && animation.frames.some(frames=>frames[0].transform==='translateX(100%)'), 'Animação lateral da tela inteira '+JSON.stringify(animation));
    await sleep(480);
    await evaluateCheck("!homeStage.querySelector('.home-outgoing')", 'Limpeza da tela anterior');
    await evalJS("document.activeElement.blur()");
    const initial = await evalJS("homePosition.textContent");
    await sleep(8400);
    await evaluateCheck("homePosition.textContent!==" + JSON.stringify(initial), 'Reprodução automática de oito segundos');
    const stable = await evalJS("homePosition.textContent");
    await evalJS("homeNext.focus({preventScroll:true})");
    await sleep(8200);
    await evaluateCheck("homePosition.textContent===" + JSON.stringify(stable), 'Pausa por foco');
    await evalJS("document.activeElement.blur();Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))");
    await evaluateCheck("!Object.values(Chart.instances).some(item=>homeStage.contains(item.canvas))", 'Gráficos desligados com documento oculto');
    await evalJS("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))");
    await click('homePlayback');
    await evalJS("switchTab('dashboard')");
    await evaluateCheck("!Object.values(Chart.instances).some(item=>homeStage.contains(item.canvas)) && Chart.getChart('canvas_series')?.data.datasets[0].data.includes(610) && getComputedStyle(document.documentElement).overflowY!=='hidden'", 'Saída da apresentação e Painéis preservados');
    for (const tab of ['datagrid','reports','intelligence','onepage','governance','home']) {
        await evalJS("switchTab(" + JSON.stringify(tab) + ")");
        await evaluateCheck("!document.getElementById('view-" + tab + "').classList.contains('hidden')", 'Navegação '+tab);
    }
    await evaluateCheck("homePlayback.dataset.playing==='false' && scrollY===0", 'Pausa persistida e retorno à Visão Geral');
    await evaluateCheck("__calls.filter(call=>call==='dashboard_state').length===1 && !__calls.includes('IA') && __errors.length===0",
        'Sem consultas extras e erros: ' + await evalJS('JSON.stringify({errors:__errors,calls:__calls})'));
    await evalJS("supabaseStateLoaded=false; refreshOperationalUI()");
    await evaluateCheck("homeTotal.dataset.value==='null' && !homeOverviewPage.hidden && homeNext.disabled", 'Falha na leitura');
    await evalJS("supabaseStateLoaded=true; customCharts=[]; dashboards=[]; kpiCards=[]; saveData([])");
    await evaluateCheck("homeTotal.dataset.value==='0' && !homeOverviewPage.hidden && homeNext.disabled", 'Base vazia confirmada');
    await evalJS('handleAuthSession(null)');
    await evaluateCheck("!document.body.classList.contains('authenticated') && !Chart.getChart('homeHistoryChart')", 'Sessão encerrada');
    console.log('PASS apresentação, navegação manual e automática, filtros, dados e ciclo de vida');
    }
    if (Deno.args.includes('--regression')) {
        const file = new URL(baseline
            ? '../.validation-tools/workspace-home-baseline/.validation-tools/reports-browser.html#visual'
            : '../.validation-tools/reports-browser.html#visual',import.meta.url);
        await cdp('Page.navigate',{url:file.href});
        let status;
        for(let count=0;count<120;count++){
            status=await evalJS("document.querySelector('#report-validation')?.textContent");
            if (/^(PASS|FAIL)/.test(status??'')) break;
            await sleep(100);
        }
        assert(status?.startsWith('PASS'), 'Regressão dos módulos: '+status);
        console.log(status);
    }
} finally {
    ws?.close();
    try { chrome.kill(); } catch {}
    await server.shutdown();
}
