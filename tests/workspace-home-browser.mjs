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
];
const fixture = {
    indicadores: names.map(([setor, indicador, und, meta, direcaoDesempenho, valores], index) => ({
        id:'fixture-' + index, setor, indicador, und, meta, direcaoDesempenho, valores, ultimaAtualizacao:'2021-07-24T15:30:00Z',
    })),
    mesesLabels:['Fev/2021','Mar/2021','Abr/2021','Mai/2021','Jun/2021','Jul/2021','Jan/2099'],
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
            if(await evalJS("document.querySelector('#v3Count')?.textContent==='8'")) break;
            await sleep(100);
        }
        await evaluateCheck("document.querySelector('#v3Count')?.textContent==='8'",'Carregamento da versão anterior');
        await emulation(1366,768);
        await evalJS("applyTheme('light');scrollTo(0,0)");
        await frame();
        await shot('antes-1366x768-light');
    } else {
    for(let count=0;count<100;count++){
        if(await evalJS("document.getElementById('homeTotal')?.dataset.value==='8' && Boolean(Chart.getChart('homeCanvas'))")) break;
        await sleep(100);
    }
    await evaluateCheck("document.getElementById('homeTotal').dataset.value==='8' && Boolean(Chart.getChart('homeCanvas'))", 'Login, leitura do snapshot e Chart.js ' +
        await evalJS("JSON.stringify({errors:window.__errors,calls:window.__calls,total:document.querySelector('#homeTotal')?.dataset.value,position:document.querySelector('#homePosition')?.textContent,message:document.querySelector('#homeChartMessage')?.textContent,theme:document.documentElement.dataset.theme})"));
    await evaluateCheck("document.getElementById('homeOnTarget').dataset.value==='3' && document.getElementById('homeOutside').dataset.value==='1'", 'Classificação e universo elegível');
    await evaluateCheck("document.querySelector('#homeOnContext').textContent.includes('De 4 avaliáveis') && ![...document.querySelector('#homePeriod').options].some(o=>o.text.includes('2099'))", 'Competências futuras e denominador');
    await evaluateCheck("document.querySelector('#homeGreeting').textContent.includes('Pessoa') && document.querySelector('#homePlayback').dataset.playing==='false'", 'Saudação e movimento reduzido');
    await evaluateCheck("WorkspaceHomeData.greeting(__session.user,new Date('2026-12-08T10:00:00Z')).startsWith('Bom dia') && WorkspaceHomeData.greeting(__session.user,new Date('2026-12-08T17:00:00Z')).startsWith('Boa tarde') && WorkspaceHomeData.greeting(__session.user,new Date('2026-12-08T23:00:00Z')).startsWith('Boa noite')", 'Saudação por horário de Brasília');
    const geometry = () => evalJS(`(()=>{
        const dims = e => [e.scrollWidth,e.clientWidth,e.scrollHeight,e.clientHeight];
        const selectors=['html','#workspaceMain','#view-home','#homeCarousel','.home-tools'];
        const nodes=['.home-banner','.home-metrics','.home-bento','.home-footer'].map(s=>document.querySelector(s).getBoundingClientRect());
        const canvas=Chart.getChart('homeCanvas');
        return {dims:selectors.map(s=>dims(document.querySelector(s))),footer:nodes.at(-1).bottom,
            viewport:innerHeight, overlap:nodes.some((r,i)=>i>0&&r.top<nodes[i-1].bottom-1),
            chart:[canvas?.width,canvas?.height],panel:document.querySelector('.home-intelligence').getBoundingClientRect().bottom,
            alert:document.querySelector('#homeAlertList').getBoundingClientRect().bottom};
    })()`);
    const contrast = () => evalJS(`(()=>{
        const css=getComputedStyle(document.querySelector('#view-home'));
        const luminance=token=>{
            let hex=css.getPropertyValue('--home-'+token).trim().slice(1);
            if (hex.length===3) hex=[...hex].map(c=>c+c).join('');
            const [r,g,b]=hex.match(/../g).map(pair=>parseInt(pair,16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
            return .2126*r+.7152*g+.0722*b;
        };
        const panel=luminance('panel');
        return ['text','muted','good','attention','critical','chart-line'].every(token=>{
            const value=luminance(token);
            return (Math.max(value,panel)+.05)/(Math.min(value,panel)+.05)>=4.5;
        });
    })()`);
    const layoutCases = [[2560,1440],[1920,1080],[1600,900],[1440,900],[1366,768],[1280,720],
        [1024,768],[1366,675],[1280,610],[1280,570],[768,1024],[390,844],[375,812]];
    for (const [width,height] of layoutCases) {
        await emulation(width,height,width<500);
        for (const theme of ['light','dark']) {
            await evalJS(`applyTheme('${theme}'); window.scrollTo(0,0);`);
            assert(await contrast(),'Contraste de texto no tema '+theme);
            for (const collapsed of width>=1024 ? [false,true] : [false]) {
                if (width>=1024) await evalJS(`if (document.body.classList.contains('v3-sidebar-collapsed')!==${collapsed}) document.getElementById('v3MenuToggle').click()`);
                await frame();
                const g=await geometry();
                const tag=[width,height,theme,collapsed?'recolhida':'expandida'].join(' ');
                assert(g.dims.every(d=>d[0]<=d[1]+1) && !g.overlap && g.alert<=g.panel+1,tag+' '+JSON.stringify(g));
                if (width>=1024 && height>=590) assert(g.dims.every(d=>d[2]<=d[3]+1)&&g.footer<=height+1,tag+' '+JSON.stringify(g));
                assert(g.chart[0]>150 && g.chart[1]>60,tag+' área do gráfico '+JSON.stringify(g));
                if (!collapsed && (([1920,1366].includes(width) && [1080,768].includes(height)) ||
                    (theme==='light' && [1280,390].includes(width) && [720,844].includes(height)))) {
                    await shot('visao-geral-'+width+'x'+height+'-'+theme);
                    if (width===390) await shot('visao-geral-mobile-completa',true);
                }
            }
        }
        console.log('PASS layout',width,height);
    }
    for (const zoom of [.8,1,1.25,1.5,2]) {
        await emulation(Math.floor(1440/zoom),Math.floor(900/zoom));
        await frame();
        const g=await geometry();
        assert(g.dims.every(d=>d[0]<=d[1]+1)&&!g.overlap,'Área útil equivalente a zoom '+zoom+' '+JSON.stringify(g));
        console.log('PASS área útil equivalente a zoom',zoom);
    }
    await emulation(1366,768);
    const click = id => evalJS(`document.getElementById('${id}').click()`);
    await click('homeNext');
    await evaluateCheck("document.querySelector('#homePosition').textContent==='2 / 8' && Chart.getChart('homeCanvas').data.datasets[0].data.includes(null)",'Navegação e lacunas preservadas');
    await shot('destaque-02-acidentes-com-culpa');
    await evalJS("document.querySelector('#homeNext').focus()");
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
    await evalJS("document.activeElement.blur()");
    await evaluateCheck("document.querySelector('#homeVariation').textContent.includes('p.p.')", 'Pontos percentuais');
    await shot('destaque-03-taxa-de-acidentes');
    await evalJS("document.querySelectorAll('#homeDots button')[3].click()");
    await evaluateCheck("document.querySelector('#homeVariation').textContent.includes('+1 Qtd') && document.querySelector('#homeTargetStatus').textContent==='Meta zero a confirmar'", 'Base anterior zero e meta zero não confirmada');
    await evalJS("document.querySelector('#homePeriod').value='Jun/2021';document.querySelector('#homePeriod').dispatchEvent(new Event('change'))");
    await evaluateCheck("document.querySelector('#homeValue').textContent==='0 Qtd'", 'Zero observado e mudança de competência');
    await evalJS("document.querySelector('#homePeriod').value='';document.querySelector('#homePeriod').dispatchEvent(new Event('change'))");
    await click('homeOutsideButton');
    await evaluateCheck("document.querySelector('#homeOutsideDialog').open && document.querySelector('#homeOutsideList').children.length===1",'Lista da competência fora da meta');
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await click('homeOpenIndicator');
    await evaluateCheck("!document.querySelector('#modalDetail').classList.contains('hidden')",'Acesso ao indicador completo');
    await evalJS("closeModal('modalDetail')");
    await click('homeSync');
    await evaluateCheck("document.querySelector('#workspaceDataDialog').open && document.querySelector('#workspaceDataState').textContent==='Base sincronizada'", 'Estado da sincronização');
    await evalJS("document.querySelector('#workspaceDataDialog').close()");
    await click('homeSettingsButton');
    await evaluateCheck("document.querySelector('#homeSettings').open",'Modal de preferências');
    await evalJS(`document.querySelectorAll('#homeIndicatorChoices input').forEach((input,index)=>input.checked=index===7);
        document.querySelector('#homePreferences').requestSubmit()`);
    await evaluateCheck("document.querySelector('#homeNext').disabled && document.querySelector('#homeValue').textContent==='Sem dado'",'Um slide e competência sem registro');
    await click('homeSettingsButton');
    await click('homeRestore');
    await evalJS("document.querySelector('#homePeriod').selectedIndex=0; currentData[0].valores[5]=25; saveData(currentData)");
    await evaluateCheck("document.querySelector('#homeOutside').dataset.value==='2' && Boolean(Chart.getChart('homeCanvas'))",'Atualização retroativa');
    await motion('no-preference');
    await evalJS("document.activeElement.blur()");
    await click('homePrevious');
    const initial = await evalJS("document.querySelector('#homePosition').textContent");
    await sleep(8300);
    await evaluateCheck(`document.querySelector('#homePosition').textContent!==${JSON.stringify(initial)}`,'Reprodução automática de oito segundos');
    const stable = await evalJS("document.querySelector('#homePosition').textContent");
    await evalJS("document.querySelector('#homeNext').focus()");
    await sleep(8200);
    await evaluateCheck(`document.querySelector('#homePosition').textContent===${JSON.stringify(stable)}`,'Pausa por foco');
    await evalJS("document.activeElement.blur()");
    const hover = await evalJS("(()=>{const r=document.querySelector('#homeCarousel').getBoundingClientRect(); return {x:r.left+20,y:r.top+20}})()");
    await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',...hover});
    await sleep(8200);
    await evaluateCheck(`document.querySelector('#homePosition').textContent===${JSON.stringify(stable)}`,'Pausa por ponteiro');
    await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:4,y:4});
    await evalJS("document.activeElement.blur(); Object.defineProperty(document,'hidden',{configurable:true,value:true}); document.dispatchEvent(new Event('visibilitychange'))");
    await evaluateCheck("!Chart.getChart('homeCanvas')", 'Suspensão do gráfico quando o documento é oculto');
    await sleep(8200);
    await evaluateCheck(`document.querySelector('#homePosition').textContent===${JSON.stringify(stable)}`,'Pausa quando o documento é oculto');
    await evalJS("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))");
    await evaluateCheck("Boolean(Chart.getChart('homeCanvas'))", 'Retorno do gráfico ao documento visível');
    await click('homePlayback');
    await evalJS("document.activeElement.blur(); switchTab('reports')");
    await evaluateCheck("!Chart.getChart('homeCanvas')",'Limpeza do gráfico ao sair');
    for (const tab of ['datagrid','dashboard','intelligence','onepage','governance','home']) {
        await evalJS(`switchTab('${tab}')`);
        await evaluateCheck(`!document.querySelector('#view-${tab}').classList.contains('hidden')`,'Navegação '+tab);
    }
    await evaluateCheck("document.querySelector('#homePlayback').dataset.playing==='false' && Object.values(Chart.instances).filter(c=>c.canvas.id==='homeCanvas').length===1",'Pausa persistida e instância única');
    await evalJS("document.querySelector('#homeAlertList button').click()");
    await evaluateCheck("!document.querySelector('#view-intelligence').classList.contains('hidden') && document.querySelector('#alertFilterIndicator').value!=='TODOS' && Boolean(document.querySelector('#alertsContainer [data-alert-id]'))", 'Alerta abre a Central com o filtro correto');
    await evalJS("document.querySelector('#alertsContainer [data-alert-id] button').click(); switchTab('home')");
    await evaluateCheck("document.querySelector('#homeAlertContext').textContent.includes('28 não lidos')", 'Leitura de alerta refletida na Visão Geral');
    await evaluateCheck(`(async()=>{
        const create=URL.createObjectURL, click=HTMLAnchorElement.prototype.click;
        let file, name;
        try {
            URL.createObjectURL=blob=>{file=blob;return 'blob:local';};
            HTMLAnchorElement.prototype.click=function(){name=this.download;};
            exportToCSV();
        } finally {URL.createObjectURL=create; HTMLAnchorElement.prototype.click=click;}
        return name.endsWith('.csv')&&(await file.text()).includes('Total de acidentes - Mensal');
    })()`, 'Exportação CSV pelo fluxo existente');
    await evaluateCheck("__calls.filter(call=>call==='dashboard_state').length===1 && !__calls.includes('IA') && __errors.length===0", 'Sem consultas extras e sem erros: '+ await evalJS('JSON.stringify({errors:__errors,calls:__calls})'));
    await evalJS("supabaseStateLoaded=false; refreshOperationalUI()");
    await evaluateCheck("document.querySelector('#homeAlertCount').dataset.value==='null' && document.querySelector('#homeFeatureEmpty').hidden===false", 'Leitura e alertas indisponíveis');
    await evalJS("supabaseStateLoaded=true; saveData([])");
    await evaluateCheck("document.querySelector('#homeTotal').dataset.value==='0' && document.querySelector('#homeAlertCount').dataset.value==='0' && !document.querySelector('#homeFeatureEmpty').hidden", 'Base vazia confirmada');
    await evalJS('handleAuthSession(null)');
    await evaluateCheck("!document.body.classList.contains('authenticated') && !Chart.getChart('homeCanvas')", 'Sessão encerrada');
    console.log('PASS dados, carrossel, preferências, navegação, sessão e instâncias');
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
