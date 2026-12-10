import { createHandler } from '../supabase/functions/seguranca-viaria-ia/handler.ts';
import { context, stored } from './report-fixtures.mjs';

const assert = (value: unknown, message: string) => { if (!value) throw Error(message); };
const database = stored(15);
const selection = { type: 'comparativo', sector: 'TODOS', ids: database.indicadores.map((_, i) => 'indice:' + i), start: 'Jan', end: 'Dez' };
let updatedAt = '2026-11-20T12:00:00Z';
let email = 'teste@dgranel.com.br';
let allowRead = true;
let calendarVersion: number | undefined;
let groqStatus = 200;
let completion = 'stop';
let groqCalls = 0;
let captured: any;
let requestBytes = 0;
let invalidOnePage: 'foreign' | 'signal' | 'extra' | 'json' | 'duplicate' | null = null;
const fetcher: typeof fetch = async (url, init) => {
    const endpoint = new URL(String(url));
    const headers = new Headers(init?.headers);
    if (endpoint.hostname === 'example.supabase.co') {
        assert(headers.get('Authorization') === 'Bearer session' && headers.get('apikey') === 'public', 'Leitura sem JWT ou chave pública');
        if (endpoint.pathname === '/auth/v1/user') return Response.json({ id: 'tester', email, email_confirmed_at: updatedAt });
        assert(endpoint.pathname === '/rest/v1/dashboard_state' && endpoint.searchParams.get('id') === 'eq.1', 'Leitura fora do snapshot');
        return Response.json(allowRead ? [{ data: { ...database, calendarVersion }, updated_at: updatedAt }] : []);
    }
    assert(endpoint.href === 'https://api.groq.com/openai/v1/chat/completions' && headers.get('Authorization') === 'Bearer mock-groq', 'Transporte Groq');
    groqCalls++;
    requestBytes = new TextEncoder().encode(String(init?.body)).length;
    captured = JSON.parse(String(init?.body));
    const input = JSON.parse(captured.messages[1].content);
    assert(!JSON.stringify(input).includes('indice:'), 'Identificador interno enviado ao provedor');
    if (groqStatus !== 200) return Response.json({ error: 'RAW_PRIVATE_ERROR' }, { status: groqStatus, headers: { 'Retry-After': '17' } });
    if (input.indicators[0]?.signals) {
        const refs = input.indicators.map((i: {ref:string}) => i.ref);
        const signal = input.indicators[0].signals[0];
        const fact = {ref:refs[0],signal,action:signal==='missing'?'verify':signal==='none'?'monitor':'investigate'};
        const onepage = {analysis:[
            {...fact,ref:invalidOnePage==='foreign'?'other':refs[0],
                ...(invalidOnePage==='signal'?{signal:'unverified'}:{}),
                ...(invalidOnePage==='extra'?{text:'Resultado de 999 acidentes.',width:500}:{})},
            ...(invalidOnePage==='duplicate'?[fact]:[]),
        ]};
        return Response.json({ choices:[{finish_reason:completion,message:{content:invalidOnePage==='json'?'{':JSON.stringify(onepage)}}] });
    }
    const refs = [input.indicators[0].key];
    const answer = input.question ? 'Confira as competências e os dados disponíveis.' : JSON.stringify({
        summary: { text: 'Priorize a revisão das barreiras que mantêm a operação distante da referência.', refs },
        findings: [
            { type: 'hypothesis', title: 'Completude dos registros', text: 'Comparar as fichas recebidas com o fechamento do período pode esclarecer a lacuna.', refs },
            { type: 'integrated', title: 'Dado inventado', text: 'Houve 999 acidentes.', refs },
            { type: 'integrated', title: 'Fora do recorte', text: 'Conferir os registros.', refs: ['inventado'] },
        ],
        actions: [
            { method: 'post', title: 'Como registrar uma ocorrência', text: 'Publicar no canal interno um guia com os dados necessários para abrir uma ocorrência.', refs,
                audience:'Motoristas e líderes de turno', owner: 'Segurança Viária e Operações', followUp: 'Verificar as pendências no próximo fechamento.', days: 30 },
            { method: 'post', title: 'Material redundante', text: 'Repetir o guia no mesmo canal.', refs,
                audience:'Motoristas', owner: 'Operações', followUp: 'Conferir a publicação.', days: 30 },
            { method: 'flyer', title: 'Guia de conferência no pátio', text: 'Distribuir um guia curto nas áreas de entrega de documentos.', refs,
                audience:'Equipes de pátio', owner: 'Operações', followUp: 'Conferir se as entregas chegam completas.', days: 30 },
            { method: 'campanha', title: 'Material excedente', text: 'Lançar uma campanha no mesmo ciclo.', refs,
                audience:'Equipes de pátio', owner: 'Operações', followUp: 'Conferir o alcance.', days: 60 },
        ],
    });
    return Response.json({ choices: [{ finish_reason: completion, message: { content: answer } }] });
};
const settings: Record<string, string> = {
    SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'public',
    GROQ_API_KEY: 'mock-groq', DASHBOARD_ALLOWED_ORIGINS: 'https://dashboard.example',
};
const handler = createHandler(key => settings[key], fetcher);
async function invoke(body: object, expected = 200, origin = 'https://dashboard.example', token = 'session') {
    const response = await handler(new Request('https://edge.example', {
        method: 'POST', headers: { Origin: origin, ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body),
    }));
    const result = await response.json();
    assert(response.status === expected && result.success === (expected === 200), JSON.stringify(result));
    assert(Boolean(result.diagnosticId), 'Diagnóstico ausente');
    return { response, result };
}

await invoke({ action: 'preview', selection }, 403, 'https://other.example');
await invoke({ action: 'preview', selection }, 401, undefined, '');
email = 'teste@example.org';
await invoke({ action: 'preview', selection }, 403);
email = 'teste@dgranel.com.br';
allowRead = false;
await invoke({ action: 'chat', question: 'Acidentes' }, 403);
allowRead = true;
await invoke({ action: 'chat', question: 'Acidentes', values: [999] }, 400);
assert(groqCalls === 0, 'Solicitação não autorizada chegou à Groq');

const managementContext = { ...context(false), previousMeeting:'Acordo da reunião anterior para registrar na pauta.' };
const preview = (await invoke({ action: 'preview', selection, managementContext })).result.report;
const basis = { selection, managementContext, expectedUpdatedAt: updatedAt, expectedReportBasis: preview.basis };
assert(preview.indicators.length === 15 && groqCalls === 0, 'Prévia consumiu IA ou perdeu indicadores');
await invoke({ action: 'generate', ...basis, expectedReportBasis: 'incorreto' }, 409);
const generated = (await invoke({ action: 'generate', ...basis })).result;
assert(groqCalls === 1 && captured.response_format.json_schema.strict, 'Contrato Groq');
assert(!JSON.stringify(captured).includes(managementContext.observations), 'Contexto sem consentimento enviado');
const firstEvidence = JSON.parse(captured.messages[1].content).indicators[0];
assert(firstEvidence.latest.competency==='Dez/2026' && firstEvidence.monthChange[0]==='Nov/2026'
    && firstEvidence.targetDeviation.length===2 && firstEvidence.change[0]==='Jan/2026',
    'A Groq precisa receber as bases de comparação prontas');
assert(generated.evidenceKeys.length === 8 && generated.coverage.partial && generated.document.sections.length === 4, 'Cobertura ou conteúdo');
const suggestions=generated.document.sections.filter((section: {type: string})=>section.type==='action');
assert(suggestions.map((section: {method: string})=>section.method).join(',')==='post,flyer'
    && suggestions[0].audience==='Motoristas e líderes de turno','Limite, formatos distintos e público');
assert(generated.validation.removed===2 && generated.document.sections[1].type==='hypothesis' && generated.document.sections[2].owner==='Segurança Viária e Operações', 'Elaboração parcial ou plano');
assert(!/inventado|999 acidentes/.test(JSON.stringify(generated.document)), 'Conteúdo arbitrário do provedor aceito');
const review = { action: 'review', ...basis, document: generated.document, reviewAcknowledged: true };
await invoke({ ...review, reviewAcknowledged: false }, 422);
await invoke(review);
const invalid = structuredClone(generated.document);
invalid.sections[0].text = 'Houve 999 acidentes.';
await invoke({ ...review, document: invalid }, 422);
updatedAt = '2026-11-21T12:00:00Z';
await invoke(review, 409);
updatedAt = basis.expectedUpdatedAt;
assert(groqCalls === 1, 'Revisão acionou a Groq');

const shared = { ...context(true), previousMeeting:managementContext.previousMeeting };
const withContext = (await invoke({ action: 'preview', selection, managementContext: shared })).result.report;
await invoke({ action: 'generate', ...basis, managementContext: shared, expectedReportBasis: withContext.basis });
assert(JSON.stringify(captured).includes(shared.observations), 'Contexto autorizado ausente');
assert(!JSON.stringify(captured).includes(shared.previousMeeting), 'Acordos anteriores pertencem à pauta do PDF');
const chat = (await invoke({ action: 'chat', question: 'Acidentes' })).result;
assert(chat.coverage.sent <= 6 && chat.response.includes('competências') && !captured.response_format, 'Central');
assert(JSON.parse(captured.messages[1].content).indicators[0].name.startsWith('Acidentes'), 'Recorte da pergunta');
assert(chat.evidence[0].startsWith('Acidentes') && chat.evidence.length === chat.coverage.sent, 'Evidências oficiais da consulta');
await invoke({ action: 'chat', question: 'Acidentes', period: ['Jan/2027'] }, 422);
const originalLabels = database.mesesLabels;
try {
    calendarVersion = 2;
    database.mesesLabels = [...originalLabels.map(label => label + '/2026'), 'Jan/2027'];
    database.indicadores.forEach(item => item.valores.push(item.indicador.startsWith('Acidentes') ? 21 : null));
    const scoped = (await invoke({ action: 'chat', question: 'Acidentes', period: ['Jan/2027'] })).result;
    const sent = JSON.parse(captured.messages[1].content);
    assert(scoped.period.join() === 'Jan/2027' && sent.period.join() === 'Jan/2027' && JSON.stringify(sent.indicators[0].series) === '[["Jan/2027",21]]', 'Chat enviou competências fora do recorte');
} finally {
    database.mesesLabels = originalLabels;
    database.indicadores.forEach(item => item.valores.pop());
    calendarVersion = undefined;
}
const originalIndicators = structuredClone(database.indicadores);
try {
    for (const item of database.indicadores) {
        item.indicador += ' “Prevenção” e revisão das ocorrências'.repeat(5);
        item.setor = '"Operações" e gestão de riscos'.repeat(5);
        item.und = '"Ocorrências" por competência'.repeat(3);
    }
    const detail = '"Conferir pendências e revisar as ações". '.repeat(4);
    const largeContext = { ...context(true), actionsTaken: detail, difficulties: detail, achievements: detail,
        priorities: detail, goals: detail, observations: detail };
    const largePreview = (await invoke({ action: 'preview', selection, managementContext: largeContext })).result.report;
    const largeBasis = { selection, managementContext: largeContext, expectedUpdatedAt: updatedAt, expectedReportBasis: largePreview.basis };
    const large = (await invoke({ action: 'generate', ...largeBasis })).result;
    const sent = JSON.parse(captured.messages[1].content);
    assert(requestBytes<=6500 && large.coverage.sent===sent.indicators.length && large.coverage.sent>0
        && large.coverage.selected===largePreview.indicators.length && large.coverage.partial,'Orçamento ou cobertura do relatório longo');
    const checked = (await invoke({ action: 'review', ...largeBasis, document: large.document, reviewAcknowledged: true })).result;
    assert(JSON.stringify(checked.evidenceKeys)===JSON.stringify(large.evidenceKeys),'Revisão perdeu referências após compactação');
    for (const item of database.indicadores) {
        item.indicador = 'Acidentes ' + '界'.repeat(120);
        item.setor = '点'.repeat(70);
        item.und = '件'.repeat(30);
    }
    // Keep legacy identities distinct while exercising the UTF-8 byte limit.
    database.indicadores.forEach((item, index) => { item.indicador += ' ' + index; });
    const longQuestion = 'Acidentes. ' + '"Compare a evolução das ocorrências no período". '.repeat(20);
    const longChat = (await invoke({ action: 'chat', question: longQuestion })).result;
    assert(requestBytes<=6500 && longChat.coverage.sent>0 && longChat.evidence.length===longChat.coverage.sent,'Orçamento ou evidências da consulta longa');
    const chatInput = JSON.parse(captured.messages[1].content);
    assert(chatInput.indicators.length<6 || chatInput.indicators.some((item: { series?: unknown }) => !item.series),'Consulta longa não exercitou a compactação');
} finally {
    database.indicadores = originalIndicators;
}
await invoke({ action: 'chat', question: 'Contato pessoa@example.test' }, 422);
const onepageSelection = {...selection,type:'executivo',ids:selection.ids.slice(0,12)};
const onepage = {action:'onepage',selection:onepageSelection,orientation:'landscape',expectedUpdatedAt:updatedAt};
const beforeOnePage = groqCalls;
await invoke({...onepage,expectedUpdatedAt:'stale'},409);
await invoke({...onepage,orientation:'square'},400);
await invoke({...onepage,selection:{...onepageSelection,ids:selection.ids}},400);
await invoke({...onepage,selection:{...onepageSelection,ids:['indicador não selecionável']}},422);
assert(groqCalls===beforeOnePage,'Requisições inválidas de OnePage chegaram à Groq');
const composed = (await invoke(onepage)).result;
const onepageInput = JSON.parse(captured.messages[1].content);
assert(captured.response_format.json_schema.strict && requestBytes<=6500 && !('orientation' in onepageInput) &&
    onepageInput.indicators.length===12 && !JSON.stringify(onepageInput).includes(database.indicadores[12].indicador) &&
    composed.snapshotUpdatedAt===updatedAt && composed.composition.mode==='ai' && composed.composition.analysis[0].id===onepageSelection.ids[0],
    'Análise estruturada e restrita à seleção da One Page');
function hasOnlySelectedIndicators(composition: {analysis:{id:string|number}[]}){
    const ids = composition.analysis.map(fact=>fact.id);
    return ids.length>0&&ids.length<=2&&new Set(ids).size===ids.length&&ids.every(id=>onepageSelection.ids.some(selected=>selected===id));
}
for(const failure of ['foreign','signal','extra','duplicate','json'] as const){
    invalidOnePage=failure;
    const result=(await invoke(onepage)).result.composition;
    assert(hasOnlySelectedIndicators(result),'Resposta fora da seleção: '+failure);
    assert(result.mode===(['extra','duplicate'].includes(failure)?'ai':'automatic'),'Modo de recuperação incorreto: '+failure);
    assert(!JSON.stringify(result).includes('999 acidentes')&&!JSON.stringify(result).includes('width'),'Conteúdo sem evidência sobreviveu');
}
invalidOnePage=null;
completion = 'length';
const truncated=(await invoke(onepage)).result.composition;
assert(truncated.mode==='automatic'&&hasOnlySelectedIndicators(truncated),'Resposta truncada deixou a OnePage incompleta');
await invoke({ action: 'generate', ...basis }, 502);
completion = 'stop';
groqStatus = 429;
const limited = await invoke({ action: 'chat', question: 'Acidentes' }, 429);
assert(limited.response.headers.get('Retry-After') === '17' && !JSON.stringify(limited.result).includes('RAW_PRIVATE_ERROR'), 'Limite ou vazamento');
const before = groqCalls;
await invoke({ action: 'generate', ...basis }, 429);
await invoke(onepage,429);
await invoke({ action: 'preview', selection });
assert(groqCalls === before, 'Cooldown ou prévia fizeram nova chamada');
console.log('PASS Edge, JWT/RLS, relatórios, chat, cobertura da OnePage, recuperação de respostas incompletas e limite Groq.');
