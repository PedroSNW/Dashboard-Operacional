import {normalizeManagementContext,buildReportIntelligence,operationalAssessment} from './report-intelligence.js';
export {buildReportIntelligence} from './report-intelligence.js';
import {analyzeIndicator} from './analytics.js';
import {buildReportManagement} from './report-management.js';
export {buildReportManagement} from './report-management.js';

const monthNames = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function reportCompetency(label) {
    const numeric = label.match(/^(\d{1,2})\/(\d{2}|\d{4})$/);
    const named = label.match(/^(\p{L}+)(?:[ /](\d{2}|\d{4}))?$/u);
    const month = numeric ? Number(numeric[1]) - 1 : monthNames.findIndex(m => m.toLowerCase() === normalize(named?.[1]).slice(0,3));
    // O calendário original do Dashboard usa meses sem sufixo para 2026.
    const rawYear = numeric?.[2] ?? named?.[2] ?? '2026';
    const year = Number(rawYear.length === 2 ? '20' + rawYear : rawYear);
    if (month < 0 || month > 11 || year < 1900 || year > 9999) throw Error('REPORT: Competência inválida.');
    return { label: monthNames[month] + '/' + year, key: year * 12 + month };
}

function byCalendarKey(key) {
    return { label: monthNames[key % 12] + '/' + Math.floor(key / 12), key };
}

function calendarSelection(stored, selection, canonical) {
    const labels = stored.mesesLabels;
    const { start, end, months } = selection;
    if (canonical) {
        const first = reportCompetency(start), last = reportCompetency(end);
        if (last.key < first.key || last.key - first.key >= 120) throw Error('REPORT: Intervalo de competências inválido.');
        if (first.label !== start || last.label !== end) throw Error('REPORT: Use competências canônicas com mês e ano.');
        if (months) {
            const selected = months.map(reportCompetency);
            if (selected.some((date, index) => months[index] !== date.label || (index > 0 && date.key <= selected[index - 1].key)) ||
                selected[0]?.key !== first.key || selected.at(-1)?.key !== last.key) throw Error('REPORT: Recorte inválido.');
            return selected;
        }
        return Array.from({length: last.key - first.key + 1}, (_, index) => byCalendarKey(first.key + index));
    }
    if (months) throw Error('REPORT: Confirme o calendário da base antes de consultar por ano.');
    const a = labels.indexOf(start), b = labels.indexOf(end);
    if (a < 0 || b < a) throw Error('REPORT: Intervalo de competências inválido.');
    const calendar = labels.slice(a, b + 1).map(reportCompetency);
    if (calendar.some((date, index) => index > 0 && date.key - calendar[index - 1].key !== 1)) throw Error('REPORT: O período precisa de competências consecutivas e ordenadas.');
    return calendar;
}

function roadSafetyRole(indicator) {
    if (!/sinistro/.test(normalize(indicator.setor))) return null;
    const name = normalize(indicator.indicador).trim().replace(/\s*-\s*mensal$/, '');
    if (name === 'total de acidentes') return 'volume';
    if (/^acidentes? (?:com culpa )?por\s+\(?milhao\)?\s+de km rodad[oa]s?$/.test(name)) return name.includes('com culpa') ? 'faultRate' : 'rate';
    if (/^(?:km['’]?s?|quilometros) rodados$/.test(name)) return 'distance';
    if (name === 'tombamento proprio') return 'severity';
    if (name === 'acidentes com culpa') return 'fault';
    return null;
}

function roadSafetySummary(indicators) {
    const total = indicators.filter(i => i.roadSafetyRole === 'volume');
    if (total.length !== 1) return null;
    const unique = role => {
        const matches = indicators.filter(i => i.roadSafetyRole === role && i.setor === total[0].setor);
        return matches.length === 1 ? matches[0] : null;
    };
    const rate = unique('rate'), distance = unique('distance'), severity = unique('severity');
    const common = total[0].estatisticas.mensais.flatMap((p, n) => {
        const km = distance?.estatisticas.mensais[n]?.valor;
        return p.valor !== null && p.valor >= 0 && km > 0 ? [{ ...p, km }] : [];
    });
    const km = common.reduce((sum, p) => sum + p.km, 0);
    const accidents = common.reduce((sum, p) => sum + p.valor, 0);
    const accumulatedRate = km ? accidents / km * 1e6 : null;
    return { volumeId: total[0].id, rateId: rate?.id ?? null, distanceId: distance?.id ?? null, severityId: severity?.id ?? null,
        accumulated: accumulatedRate !== null && Number.isFinite(accumulatedRate) && Number.isFinite(km) && Number.isFinite(accidents)
            ? { rate: accumulatedRate, km, accidents, competencies: common.map(p => p.competencia) } : null };
}

/** @param {any} stored @param {any} selection @param {any} updatedAt @param {any} managementContext */
export function buildReport(stored, selection, updatedAt = null, managementContext = null) {
    const reportContext=normalizeManagementContext(managementContext);
    if(!stored||!Array.isArray(stored.indicadores)||!Array.isArray(stored.mesesLabels))throw Error('REPORT: Estado remoto indisponível.');
    const labels=stored.mesesLabels;
    if(labels.some(l=>typeof l!=='string')||new Set(labels).size!==labels.length)throw Error('REPORT: Rótulos de competências inválidos ou duplicados.');
    const {type,sector,ids,months}=selection??{};
    if(!['executivo','mensal','trimestral','anual','comparativo','critico'].includes(type)||!Array.isArray(ids)||!ids.length||ids.length>500||new Set(ids).size!==ids.length)throw Error('REPORT: Selecione o tipo e os indicadores.');
    if (months && (type !== 'executivo' || !Array.isArray(months) || !months.length || months.length > 12)) throw Error('REPORT: Recorte inválido.');
    const explicit = labels.length > 0 && labels.every(label => /\d{2,4}$/.test(label));
    const canonical = stored.calendarVersion === 2 || (explicit && typeof selection.start === 'string' && typeof selection.end === 'string' &&
        reportCompetency(selection.start).label === selection.start && reportCompetency(selection.end).label === selection.end);
    const calendar = calendarSelection(stored, selection, canonical);
    const positions = new Map();
    const firstSource = canonical ? 0 : labels.indexOf(selection.start);
    for (const [index, label] of labels.entries()) {
        if (!canonical && (index < firstSource || index >= firstSource + calendar.length)) continue;
        const date = reportCompetency(label);
        if ((stored.calendarVersion === 2 && date.label !== label) || (canonical && positions.has(date.key))) throw Error('REPORT: Calendário incompatível com a versão 2.');
        positions.set(date.key, index);
    }
    const competencies=calendar.map(c=>c.label);
    if(type==='mensal'&&competencies.length!==1)throw Error('REPORT: Mensal exige uma competência.');
    if(type==='trimestral'&&competencies.length!==3)throw Error('REPORT: Trimestral exige três competências consecutivas.');
    if(type==='anual'&&competencies.length!==12)throw Error('REPORT: Anual exige doze competências consecutivas.');
    const items=stored.indicadores.map((i,n)=>({...i,id:i.id??`indice:${n}`})).filter(i=>ids.includes(i.id));
    if(items.length!==ids.length||items.some(i=>sector&&sector!=='TODOS'&&i.setor!==sector))throw Error('REPORT: Seleção indisponível no snapshot autorizado. Atualize os filtros.');
    if(selection.expectedIndicators && (!Array.isArray(selection.expectedIndicators)||selection.expectedIndicators.length!==items.length||items.some(i=>!selection.expectedIndicators.some(e=>e.id===i.id&&e.indicador===i.indicador&&e.setor===(i.setor??null)))))throw Error('REPORT: Os indicadores mudaram desde a seleção. Recarregue o Dashboard antes de gerar.');
    const source=items.map(i=>{
        const role=roadSafetyRole(i);
        const unit=role==='rate'?'acidentes por milhão de km':role==='faultRate'?'acidentes com culpa por milhão de km':role==='distance'?'km':i.und??null;
        const targetStatus=i.meta==null?'missing':i.meta===0?(i.metaZeroConfirmada===true?'zero_confirmed':'zero_unconfirmed'):'registered';
        return {id:i.id,stableId:stored.calendarVersion===2,indicador:i.indicador,setor:i.setor??null,unidade:unit,unidadeCadastro:i.und??null,meta:i.meta??null,targetStatus,roadSafetyRole:role,direcaoDesempenho:i.direcaoDesempenho??null,ultimaAtualizacao:i.ultimaAtualizacao??null,valores:i.valores};
    });
    const indicators=source.map(i=>{
        if(!Array.isArray(i.valores)||i.valores.length>labels.length||i.valores.some(v=>v!==null&&(typeof v!=='number'||!Number.isFinite(v)))||(i.meta!==null&&(typeof i.meta!=='number'||!Number.isFinite(i.meta))))throw Error('REPORT: Indicador com valores ou alinhamento de competências inválidos.');
        const item={...i,valores:calendar.map(date=>i.valores[positions.get(date.key)]??null)};
        const previous = canonical ? key => {
            const value = i.valores[positions.get(key)] ?? null;
            return value === null ? null : { label: byCalendarKey(key).label, value };
        } : undefined;
        const stats=analyzeIndicator({...item,meta:item.targetStatus==='zero_unconfirmed'?null:item.meta},competencies,undefined,previous);
        if(!stats.tendencia.comparavel)throw Error('REPORT: Competências ambíguas; revise os rótulos antes de gerar.');
        const last=stats.mensais.at(-1);
        const off=last&&last.valor!==null&&stats.meta!==null&&(stats.direcao==='menor_melhor'?last.valor>stats.meta:stats.direcao==='maior_melhor'?last.valor<stats.meta:false);
        const d=stats.primeiroUltimo?.absoluta;
        const worse=d!==null&&d!==undefined&&(stats.direcao==='menor_melhor'?d>0:stats.direcao==='maior_melhor'?d<0:false);
        return {...item,estatisticas:stats,critical:Boolean(off||worse),criticalReason:off?'Resultado da competência final fora da meta':worse?'Piora descritiva entre primeiro e último valor válido':null};
    });
    const report={type,sector,competencias:competencies,generatedAt:new Date().toISOString(),snapshotUpdatedAt:updatedAt,selectedCount:items.length,indicators:type==='critico'?indicators.filter(i=>i.critical||operationalAssessment(i).level==='Alta'):indicators,criticalCount:indicators.filter(i=>i.critical).length,
        limitations:['Dados agregados; competências permanentemente revisáveis.','Valores ausentes não são zero. Taxas não são somadas; médias de taxas não são ponderadas sem denominadores vinculados.','Tendência é descritiva, não causa comprovada. Direção neutra/indefinida não recebe julgamento.'],aiUsed:false};
    const result={...report,managementContext:reportContext,management:buildReportManagement(report)};
    return {...result,roadSafety:roadSafetySummary(result.indicators),intelligence:buildReportIntelligence(result)};
}
