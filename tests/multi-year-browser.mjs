import { chromium } from 'npm:playwright@1.58.2';
import Papa from 'npm:papaparse@5.3.2';
import { buildReport } from '../supabase/functions/seguranca-viaria-ia/reports.js';

const assert = (condition, message) => { if (!condition) throw Error(message); };
const root = new URL('../', import.meta.url);
const decoder = new TextDecoder();
const date = '2027-01-11T14:00:00.000Z';
const session = { access_token:'local-only', user:{ id:'local-editor', email:'teste@dgranel.com.br' } };
let snapshot = { id:1, updated_at:'2026-12-20T10:00:00.000Z', data:{
    mesesLabels:['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'],
    indicadores:[{ id:'total', setor:'Sinistros', indicador:'Total de acidentes - Mensal', meta:99, und:'Qtd', direcaoDesempenho:'menor_melhor',
        valores:[11,0,3,null,null,null,null,null,null,null,null,12] }],
    kpis:[{ id:'total-kpi', title:'Acidentes', indicator:0 }],
    graficosPadrao:{chart2:{title:'Acidentes por competência',type:'line',ind1:0,ind2:null}},
    dashboards:[{ id:'dashboard_main', name:'Geral', widgets:[{ type:'kpi', ref:'total-kpi' },{type:'default-chart',ref:'chart2'}] }]
} };
let chatPeriod;
const mockAudit = [];
const bootstrap = `
    window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:${JSON.stringify(session)}}}),onAuthStateChange(){}}})};
    window.Swal={fire:async()=>({isConfirmed:true})};
    window.ChartDataLabels={id:'fixture-datalabels'};
    const originalFetch=window.fetch.bind(window);
    window.fetch=(input, options)=>{
        const url=new URL(input, location.href);
        return originalFetch(url.hostname.endsWith('.supabase.co') ? '/mock'+url.pathname+url.search : input, options);
    };
    window.Papa={parse:(text,config)=>fetch('/fixture/csv',{method:'POST',body:text}).then(r=>r.json()).then(config.complete)};
`;
const original = await Deno.readTextFile(new URL('public/index.html', root));
const html = original.replace(/<script src="https:[^"]+"><\/script>/g, script => {
    if (script.includes('chart.js@')) return '<script src="/validation/chart.js"></script>';
    if (script.includes('tailwindcss')) return '<script src="/validation/tailwind.js"></script>';
    if (script.includes('lucide@')) return '<script src="/validation/lucide.js"></script>';
    return '';
}).replace(/<link[^>]+href="https:[^"]+"[^>]*>/g, '').replace('</head>', '<script src="/fixture/bootstrap.js"></script></head>');

const server = Deno.serve({ hostname:'127.0.0.1', port:0, onListen(){} }, async request => {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === '/') return new Response(html, { headers:{ 'content-type':'text/html; charset=utf-8',
        'content-security-policy':"default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self'" } });
    if (path === '/fixture/bootstrap.js') return new Response(bootstrap, { headers:{ 'content-type':'text/javascript' } });
    if (path === '/fixture/csv') return Response.json(Papa.parse(await request.text(), { skipEmptyLines:'greedy' }));
    if (path === '/mock/rest/v1/dashboard_state') {
        if (request.method === 'PATCH') {
            if (url.searchParams.get('updated_at') !== 'eq.' + snapshot.updated_at) return Response.json([]);
            snapshot = { ...await request.json(), id:1 };
        }
        return Response.json([snapshot]);
    }
    if (path === '/mock/rest/v1/audit_logs') {
        if (request.method === 'POST') { mockAudit.push(await request.json()); return new Response(null, {status:201}); }
        return Response.json(mockAudit);
    }
    if (path === '/mock/functions/v1/seguranca-viaria-ia') {
        const input = await request.json();
        if (input.action === 'chat') {
            chatPeriod = input.period;
            return Response.json({ success:true, response:'Resposta sintética', coverage:{ sent:1, selected:1 } });
        }
        try { return Response.json({ success:true, report:{ ...buildReport(snapshot.data, input.selection, snapshot.updated_at), basis:'fixture' } }); }
        catch (error) { return Response.json({ success:false, error:error.message }, {status:422}); }
    }
    if (!/^\/(?:validation\/|vendor\/)?[\w.-]+$/.test(path)) return new Response(null, {status:404});
    const location = path.startsWith('/validation/') ? path.replace('/validation/', '.validation-tools/') : 'public' + path;
    const bytes = await Deno.readFile(new URL(location, root)).catch(() => null);
    const contentType = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'application/octet-stream';
    return new Response(bytes, { status:bytes ? 200 : 404, headers:{ 'content-type':contentType + '; charset=utf-8' } });
});

let browser;
try {
    browser = await chromium.launch({ executablePath:Deno.env.get('DGRANEL_BROWSER_EXE') || undefined, headless:true, args:['--disable-background-networking'] });
    const context = await browser.newContext({ timezoneId:'America/Sao_Paulo', acceptDownloads:true });
    await context.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await context.addInitScript(now => {
        const NativeDate = Date;
        window.Date = class extends NativeDate {
            constructor(...args) { super(...(args.length ? args : [now])); }
            static now() { return NativeDate.parse(now); }
        };
    }, date);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.addr.port}/`);
    await page.waitForFunction(() => !!pendingTracker.reference);
    const selectYear = async year => page.locator('#dashboardYear').selectOption(String(year));
    const save = async () => {
        await page.evaluate(() => saveCurrentState());
        await page.locator('#pendingSaveConfirm').click();
        await page.waitForFunction(() => !hasUnsavedChanges && !isSavingState);
        await page.locator('#pendingClose').click();
    };
    const upload = async source => {
        await page.locator('#csvFileInput').setInputFiles({ name:'sintetico.csv', mimeType:'text/csv', buffer:Buffer.from(source) });
        await page.locator('#importPreviewDialog').waitFor({ state:'visible' });
    };
    const csv = 'Setor;Indicador;Ano;Jan\nSinistros;Total de acidentes - Mensal;2027;21';
    await selectYear(2026);
    assert(await page.evaluate(() => getDashboardChartData(currentData[0]).values[0]) === 11, 'Histórico de 2026 não apareceu.');
    await selectYear(2027);
    assert(await page.evaluate(() => getDashboardMonthLabels().length === 12 && getDashboardChartData(currentData[0]).values.every(value => value === null)), '2027 carregou dados antigos.');
    await upload(csv);
    assert(await page.locator('#applyImportPreview').isDisabled(), 'CSV passou antes de confirmar calendário legado.');
    await page.locator('#importPreviewDialog').getByRole('button',{ name:'Cancelar' }).click();
    await page.locator('#resolveCalendar').click();
    await page.locator('#legacyCalendarYear').fill('2026');
    await page.locator('#legacyCalendarForm button[type=submit]').click();
    await selectYear(2027);
    assert(await page.evaluate(() => hasUnsavedChanges), 'Troca de ano descartou a confirmação pendente.');
    await upload(csv);
    assert((await page.locator('#importPreviewChanges').textContent()).includes('Jan/2027'), 'Prévia sem competência canônica.');
    await page.locator('#applyImportPreview').click();
    await save();
    await page.reload();
    await page.waitForFunction(() => !!pendingTracker.reference);
    assert(await page.evaluate(() => getValueForCompetency(currentData[0],'Jan/2026')===11 && getValueForCompetency(currentData[0],'Jan/2027')===21), 'Janeiros não persistiram separadamente.');

    await selectYear(2026);
    const marchAlertId = await page.evaluate(() => {
        const alert = generateDeterministicAlerts().find(item => item.category==='variation' && item.competency==='Mar/2026');
        saveReadAlertIds(new Set([alert.readKey]));
        return alert.id;
    });
    await page.evaluate(() => { switchTab('datagrid'); openEditModal(0); });
    assert((await page.locator('#modalEditHeading').textContent()).includes('2026'), 'Ano ausente do formulário.');
    await page.locator('#val_2').fill('33');
    await page.locator('#editForm button[type=submit]').click();
    assert(!mockAudit.some(log => log.acao.includes('ALTERAÇÃO DE VALORES')), 'Alteração de rascunho foi registrada como confirmada.');
    await save();
    await page.reload();
    await page.waitForFunction(() => !!pendingTracker.reference);
    await selectYear(2027);
    await page.evaluate(() => switchTab('dashboard'));
    assert((await page.locator('#kpiContainer').textContent()).includes('21'), 'KPI não acompanhou 2027.');
    assert(await page.evaluate(() => Chart.getChart('chart2').data.datasets[0].data[0]) === 21, 'Gráfico renderizado não acompanhou 2027.');
    assert(await page.evaluate(() => getDashboardChartData(currentData[0]).values[0] === 21 && getPreviousCalendarValue(currentData[0],'Jan/2027') === 12), 'Virada não consultou dezembro.');
    await selectYear(2026);
    assert(await page.evaluate(() => getDashboardChartData(currentData[0]).values[2] === 33 && calcMetrics(currentData[0]).last === 12), 'Correção retroativa ou KPI de 2026 incorreto.');
    assert(await page.evaluate(id => generateDeterministicAlerts().some(alert => alert.id===id && !alert.isRead), marchAlertId), 'Correção não recalculou o alerta da competência.');

    await selectYear(2027);
    const download = page.waitForEvent('download');
    await page.evaluate(() => exportToCSV());
    const file = await download;
    const bytes = await Deno.readFile(await file.path());
    assert(decoder.decode(bytes).includes('Jan/2027') && !decoder.decode(bytes).includes('Jan/2026'), 'CSV exportou outro ano.');
    const json = await page.locator('#jsonEditor').inputValue().then(JSON.parse);
    assert(json.version===2 && json.competencias[0]==='Jan/2027' && json.indicadores[0].valores[0]===21, 'JSON exportou competência ou valores incorretos.');
    const report = await page.evaluate(async () => {
        switchTab('reports');
        document.getElementById('reportType').value='mensal';
        document.getElementById('reportStart').value='Jan/2027';
        syncReportPeriod();
        return (await requestManagementReport()).report;
    });
    assert(report.competencias.join()==='Jan/2027' && report.indicators[0].estatisticas.mensais[0].variacaoAnterior.absoluta===9, 'Relatório misturou anos ou perdeu a variação anterior.');
    await page.evaluate(() => { switchTab('intelligence'); switchIntelligenceSubtab('pilot'); });
    await page.locator('#aiPromptInput').fill('Acidentes no período selecionado');
    await page.locator('#aiQuestionForm').evaluate(form => form.requestSubmit());
    await page.waitForFunction(() => document.getElementById('aiResponseBody').textContent.includes('Resposta sintética'));
    assert(chatPeriod?.length===12 && chatPeriod[0]==='Jan/2027', 'Chat não enviou período do painel.');
    assert(errors.length===0, errors.join('\n'));
    console.log('PASS navegador: ano vazio, confirmação do legado, importação, dois janeiros, correção retroativa, KPI, CSV, relatório e chat.');
} finally {
    await browser?.close();
    await server.shutdown();
}
