import Papa from 'npm:papaparse@5.3.2';
import '../public/competencies.js';
import { buildReport } from '../supabase/functions/seguranca-viaria-ia/reports.js';
import { analyzeIndicator } from '../supabase/functions/seguranca-viaria-ia/analytics.js';

const assert = (condition, message) => { if (!condition) throw Error(message); };
const throws = (operation, expected) => {
    try { operation(); } catch (error) { assert(expected.test(error.message), error.message); return; }
    throw Error('Entrada inválida foi aceita.');
};
const { parse, normalize, identify, csv, json, plan, yearLabels, localYear } = Competencies;
const legacy = identify([
    { setor:'Sinistros', indicador:'Total de acidentes', meta:20, und:'Qtd', valores:[11, 0, 3, null, null, null, null, null, null, null, null, 12] },
    { setor:'Sinistros', indicador:'Lesões', id:'s-2', meta:0, und:'Qtd', valores:[4, 0, 6] }
]);
const labels = yearLabels(2026).map(label => label.split('/')[0]);
const unresolved = normalize(labels, legacy);
assert(unresolved.unresolved && unresolved.months[0] === 'Jan', 'Atribuiu ano sem confirmação.');
const original = normalize(labels, legacy, 2026);
assert(original.mapping[0].original === 'Jan' && original.months.at(-1) === 'Dez/2026', 'Conversão não preservou a referência da origem.');
assert(localYear(new Date('2027-01-01T01:00:00Z')) === 2026 && localYear(new Date('2027-01-01T03:00:00Z')) === 2027, 'Virada em São Paulo.');
assert(parse('01/2027').label === 'Jan/2027' && parse('janeiro de 2027') === null && parse('03/27').label === 'Mar/2027', 'Calendário canônico.');
const directions = direction => direction || null;
const readCsv = (text, year) => {
    const parsed = Papa.parse(text, { skipEmptyLines:'greedy' });
    assert(!parsed.errors.length, 'Falha na fixture CSV.');
    return csv(parsed.data, year, directions);
};
const unusedId = () => { throw Error('Cadastro inesperado.'); };
const base = 'Setor;Indicador;';
const row = 'Sinistros;Total de acidentes;';
const withYear = readCsv(`${base}Ano;Jan\n${row}2027;21`);
const first = plan(original.items, original.months, withYear, unusedId);
assert(first.changes.length === 1 && first.changes[0].label === 'Jan/2027' && first.items[0].valores[0] === 11 && first.items[0].valores[12] === 21, 'CSV com Ano=2027 afetou 2026.');
assert(first.items[1].valores[0] === 4 && first.items[1].valores[12] === null, 'CSV parcial alterou indicador omitido.');
assert(readCsv(`${base}Jan\n${row}10`).needsYear, 'Legado passou sem ano explícito.');
assert(readCsv(`${base}Jan\n${row}10`,2027).records[0].values.get('Jan/2027') === 10, 'Ano explícito ignorado.');
throws(() => readCsv(`${base}Ano;Jan/2026\n${row}2027;12`), /conflita/);
throws(() => readCsv(`${base}Jan/2027;01/2027\n${row}21;22`), /conflitantes/);
const repeat = readCsv(`${base}Jan/2027;01/2027\n${row}21;21`);
assert(!plan(first.items, first.months, repeat, unusedId).changes.length, 'Arquivo idêntico não foi idempotente.');
const partial = plan(first.items, first.months, readCsv(`${base}Jan/2026;Fev/2026\n${row};0`), unusedId);
assert(partial.changes.length===1 && partial.changes[0].kind==='Removido' && partial.changes[0].before===11 && partial.changes[0].after===null, 'Vazio explícito e zero não foram separados.');
assert(partial.items[1].valores[0] === 4 && partial.items[1].valores[1] === 0, 'CSV parcial removeu histórico omitido.');

const updated = { version:2, competencias:['Jan/2027','Mar/2026'], indicadores:[
    { id:'s-2', setor:'Sinistros', indicador:'Lesões', valores:[0,6] },
    { id:'indice:0', setor:'Sinistros', indicador:'Acidentes renomeado', valores:[21,33] }
] };
const revised = plan(first.items, first.months, json(updated, null, directions), unusedId);
assert(revised.items[1].id==='indice:0' && revised.items[1].indicador==='Acidentes renomeado' && revised.items[1].valores[0]===11 && revised.items[1].valores[2]===33, 'JSON reordenado ou renomeado desassociou a série.');
assert(!plan(revised.items, revised.months, json(updated, null, directions), unusedId).changes.length, 'JSON idêntico não foi idempotente.');
throws(() => json(legacy, null, directions), /origem/);
throws(() => json(legacy, ['Jan'], directions), /mês e ano/);

const selection = (start,end,type='executivo') => ({start,end,type,sector:'TODOS',ids:['indice:0']});
const empty = buildReport({calendarVersion:2, mesesLabels:original.months, indicadores:original.items}, selection('Jan/2027','Dez/2027','anual'));
assert(empty.competencias.length===12 && empty.indicators[0].estatisticas.ausentes===12 && empty.indicators[0].estatisticas.soma===null, 'Ano vazio mostrou dados antigos ou soma zero.');
const snapshot = {calendarVersion:2, mesesLabels:revised.months, indicadores:revised.items};
const jan = buildReport(snapshot, selection('Jan/2027','Jan/2027','mensal')).indicators[0].estatisticas.mensais[0];
assert(jan.valor === 21 && jan.competenciaAnterior === 'Dez/2026' && jan.variacaoAnterior.absoluta === 9, 'Janeiro não comparou com dezembro fora do recorte.');
const withGap = structuredClone(snapshot);
withGap.indicadores[1].valores[11] = null;
assert(buildReport(withGap,selection('Jan/2027','Jan/2027','mensal')).indicators[0].estatisticas.mensais[0].variacaoAnterior === null, 'Pulou dezembro ausente.');
const scoped = buildReport(snapshot, {...selection('Fev/2026','Abr/2026'),months:['Fev/2026','Abr/2026']}).indicators[0].estatisticas;
assert(scoped.mensais[0].estado === 'zero_registrado' && scoped.mensais[1].estado === 'ausente' && scoped.soma === 0, 'O recorte discreto da IA misturou valores.');
assert(analyzeIndicator({valores:[0, null]}, ['Dez/2026','Jan/2027']).mensais[1].variacaoAnterior === null, 'Lacuna se tornou zero.');
console.log('PASS competências, CSV/JSON com PapaParse, idempotência, IDs, ano vazio, virada e recortes.')
