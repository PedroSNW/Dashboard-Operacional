import assert from 'node:assert/strict';
import '../public/onepage-model.js';

const model = globalThis.OnePageModel;
const measure = (text,size) => [...text].length*size*0.51;
const page = {title:'Segurança Viária',orientation:'landscape',font:'Arial',blocks:[]};
const source = {months:['03/2026','01/2026','02/2026'],items:[
    {id:1,key:'a',name:'Ocorrências',unit:'Qtd',values:[1220,0,null],meta:1000,direction:'menor_melhor'},
    {id:2,key:'b',name:'Taxa da frota',unit:'%',values:[0.4508,null,0],meta:0,percentScale:'fraction'},
    {id:3,key:'c',name:'Taxa de conformidade',unit:'%',values:[45.08,-74.03,0],meta:50},
    {id:4,key:'d',name:'Registros',unit:'Qtd',values:[0,24,36],meta:0,zeroConfirmed:true,direction:'menor_melhor'},
]};
const points = model.period(source,page);
assert.deepEqual(points.map(p=>p.label),['Jan/2026','Fev/2026','Mar/2026']);
assert.deepEqual(model.period(source,page,{start:'01/2026',end:'02/2026'}).map(p=>p.index),[1,2]);
const [count,fraction,percent,zero] = source.items.map(item=>model.canonical(item,points));
assert.deepEqual(count.series.map(p=>[p.raw,p.formatted,p.missing]),[[0,'0',false],[null,'Sem dado',true],[1220,'1.220',false]]);
assert.equal(count.status,'bad');
assert.equal(count.delta,null);
assert.equal(model.valueText(74.03,count.format),'74,03');
assert.equal(fraction.current.formatted,'45,08%');
assert.equal(fraction.current.raw,0.4508);
assert.equal(percent.current.formatted,'45,08%');
assert.equal(percent.series[0].formatted,'-74,03%');
assert.equal(percent.status,'muted');
assert.equal(fraction.target,null);
assert.equal(zero.target,0);
assert.equal(zero.status,'good');
assert.equal(model.officeFormat(fraction.format),'#,##0.00%');
assert.equal(model.officeFormat(percent.format),'#,##0.00"%"');
assert.equal(model.officeFormat(count.format,model.decimalCount(1220,count.format)),'#,##0');
assert.equal(model.officeFormat(count.format,model.decimalCount(74.03,count.format)),'#,##0.00');

const chart = (type,indicator,indicators=[],target=false) => ({type:'chart',indicator,indicators,chart:type,target});
const indicators = {type:'table',indicators:['a','b','c','d'],target:true,comparison:true};
for (const [orientation,format] of Object.entries(model.formats)) {
    for (const charts of [[],[chart('line','a')],[chart('horizontal','a',['d']),chart('donut','b')],[
        chart('stackedArea','a',['d']),chart('stackedBar','a',['d']),chart('combo','c',[],true),
    ]]) {
        const scene = model.build({...page,orientation,blocks:[indicators,...charts]},source,measure);
        assert.equal(scene.format,format);
        assert.deepEqual(scene.issues,[]);
        assert.equal(scene.indicators.length,4);
        assert.equal(scene.charts.length,charts.length);
        for (const {x,y,w,h} of scene.items) assert(x>=0&&y>=0&&w>0&&h>0&&x+w<=format.width+0.0001&&y+h<=format.height);
    }
}
const stacks = model.build({...page,blocks:[chart('stackedHorizontal','a',['d'])]},source,measure).charts[0];
assert.deepEqual(stacks.series[0].values,[0,null,1220]);
assert.deepEqual(stacks.layers[0],[{value:0,base:0,end:0},{value:24,base:0,end:24}]);
assert.equal(stacks.layers[1][0],null);
const donut = model.build({...page,blocks:[chart('donut','b')]},source,measure).charts[0];
assert.equal(donut.series[0].values[0],0.4508);
assert.equal(donut.series[0].values.reduce((sum,v)=>sum+v,0),1);

const extended = {...source,items:Array.from({length:13},(_,i)=>({...source.items[0],id:i,key:String(i),name:'Indicador '+i}))};
const allKeys = extended.items.map(i=>i.key);
const full = {type:'table',indicators:allKeys.slice(0,12),target:true,comparison:true};
const max = model.build({...page,blocks:[full,chart('area','0'),chart('bar','1'),chart('line','2')]},extended,measure);
assert.deepEqual(max.issues,[]);
assert.equal(max.indicators.length,12);
assert.equal(max.charts.length,3);
assert(model.build({...page,blocks:[{...full,indicators:allKeys}]},extended,measure).issues.some(s=>s.includes('12')));
assert(model.build({...page,blocks:Array(5).fill(chart('line','a'))},source,measure).issues.some(s=>s.includes('quatro')));
assert(model.build({...page,blocks:[chart('combo','a',['b'])]},source,measure).issues.some(s=>s.includes('mesma unidade')));
assert(model.build({...page,blocks:[{type:'text',text:'Enviar este documento para revisão '.repeat(30)}]},source,measure).issues.some(s=>s.includes('rodapé')));
const textsOf = scene => scene.items.filter(item=>item.kind==='text').map(item=>item.full ?? item.text).join('\n');
const unconfirmedPage = model.build({...page,blocks:[{type:'table',indicators:['b'],target:true,comparison:false}],analysis:[{key:'a',signal:'target',action:'investigate'}]},source,measure);
assert(!/meta:|meta zero|sem meta|não atingida|ação sugerida|metas cadastradas/i.test(textsOf(unconfirmedPage)),'Indicador sem meta específica ou rodapé automático exibiu meta/texto não manual');
const confirmedZeroPage = model.build({...page,blocks:[{type:'table',indicators:['d'],target:true,comparison:false}]},source,measure);
assert(textsOf(confirmedZeroPage).includes('Meta: 0'),'Meta zero confirmada deixou de aparecer');
const manualFooterPage = model.build({...page,blocks:[{type:'note',tone:'attention',text:'Revisar desvios'},{type:'text',text:'Alinhar meta trimestral'}]},source,measure);
assert(textsOf(manualFooterPage).includes('Revisar desvios') && textsOf(manualFooterPage).includes('Alinhar meta trimestral'),'Rodapé manual não renderizou');
const current = model.build({...page,blocks:[indicators]},source,measure);
const revised = {...source,items:[{...source.items[0],values:[0,0,null]},...source.items.slice(1)]};
assert.equal(current.indicators[0].current.raw,1220);
assert.equal(model.build({...page,blocks:[indicators]},revised,measure).indicators[0].current.raw,0);
console.log('PASS One Page, escala percentual, lacunas, metas, direção, revisão histórica e geometria dos formatos.');
