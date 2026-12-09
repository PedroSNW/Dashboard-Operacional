import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {buildReport} from '../supabase/functions/seguranca-viaria-ia/reports.js';
import {report as sampleReport} from './report-fixtures.mjs';

const module = {exports:{}};
new Function('module','exports',readFileSync('public/vendor/jszip-3.10.1.min.js','utf8'))(module,module.exports);
const win = {JSZip:module.exports};
for (const file of ['report-content','report-executive','report-evidence','report-pdf','report-word']) {
    new Function('window','globalThis',readFileSync('public/'+file+'.js','utf8'))(win,win);
}
const logo = new Uint8Array(readFileSync('public/report-logo-dgranel.png'));
const path = '.validation-tools/word';
mkdirSync(path,{recursive:true});
const raw = [0,null,74.03,1220];
const stored = {mesesLabels:['Jan','Fev','Mar','Abr'],indicadores:[
    {id:'a',indicador:'Total de acidentes',setor:'Controle de Sinistro',und:'Qtd',meta:1000,direcaoDesempenho:'menor_melhor',valores:raw},
]};
const report = buildReport(stored,{
    type:'executivo',sector:'TODOS',ids:['a'],start:'Jan',end:'Abr',
},'2026-11-17T12:00:00Z');

for (const exportFormat of ['executive','complete']) {
    const blob = await win.ReportWord.build({...report,exportFormat},{logo});
    assert.equal(blob.type,'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    writeFileSync(path+'/'+exportFormat+'.docx',bytes);
    const zip = await win.JSZip.loadAsync(bytes);
    const doc = await zip.file('word/document.xml').async('string');
    assert(doc.includes('<w:tblHeader/>')&&doc.includes('<w:tblLayout w:type="fixed"/>'));
    assert(doc.includes('1.220')&&(doc.includes('Resultados')||doc.includes('Panorama')));
    assert.equal(doc.includes('Histórico completo'),exportFormat==='complete');
    assert(doc.includes('<c:chart r:id="rIdChart1"/>'));
    assert(zip.file('word/media/logo.png'));
    const styles = await zip.file('word/styles.xml').async('string');
    assert(styles.includes('w:ascii="Arial"')&&styles.includes('w:styleId="Heading1"'));
    const chart = await zip.file('word/charts/chart1.xml').async('string');
    assert(chart.includes('<c:dispBlanksAs val="gap"/>')&&chart.includes('<c:externalData r:id="rIdData">'));
    assert(chart.includes('<c:pt idx="0"><c:v>0</c:v></c:pt>'));
    const worksheet = await win.JSZip.loadAsync(await zip.file('word/embeddings/dados1.xlsx').async('uint8array'));
    const sheet = await worksheet.file('xl/worksheets/sheet1.xml').async('string');
    assert(sheet.includes('<c r="B2"><v>0</v></c>')&&!sheet.includes('r="B3"'));
    assert(sheet.includes('<c r="B4"><v>74.03</v></c>')&&sheet.includes('<c r="B5"><v>1220</v></c>'));
    assert(sheet.includes('<c r="C5"><v>1000</v></c>'));
}

const authored = {...sampleReport(8),basis:'base-word',exportFormat:'complete'};
const refs = win.ReportEvidence.evidence(authored).items.slice(0,2).map(i=>i.key);
authored.authored={
    reviewed:true,basis:authored.basis,snapshotUpdatedAt:authored.snapshotUpdatedAt,evidenceKeys:refs,
    document:{title:'Relatório gerencial de segurança viária',sections:[
        {id:'section-0',order:1,priority:'primary',type:'summary',title:'Síntese executiva',
            text:'Avaliar a rotina de conferência dos registros de autuação e investigar as pendências com a equipe de operações.',refs,days:0},
    ]},
};
const edited = await win.ReportWord.build(authored,{logo});
const editedBytes = new Uint8Array(await edited.arrayBuffer());
writeFileSync(path+'/revisado.docx',editedBytes);
const editedZip = await win.JSZip.loadAsync(editedBytes);
assert.match(await editedZip.file('word/document.xml').async('string'),/Avaliar a rotina de conferência/);
await assert.rejects(()=>win.ReportWord.build({...authored,authored:{...authored.authored,reviewed:false}}),/incompatível/);
console.log('PASS Word executivo, completo e revisado, fontes, tabelas e dados editáveis de gráficos.');
