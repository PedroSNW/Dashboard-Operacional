import { generateReport } from '../supabase/functions/seguranca-viaria-ia/report-ai.ts';
import { report } from './report-fixtures.mjs';

const read = (path: string) => Deno.readTextFile(path);
let html = await read('public/index.html');
const localScripts = [...html.matchAll(/<script src="([a-z][a-z0-9.-]+\.js)(?:\?[^"]*)?"><\/script>/g)].map(match => match[1]);
html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<link\b[^>]*>/gi, '')
    .replace(/\sonerror="[^"]*"/g, '').replace(/src="https:[^"]*"/g, 'src="data:,"');
const preview = { ...report(4), basis: 'fixture-report' };
const generated = await generateReport(preview, async (_instruction, input: any) => ({
    content: JSON.stringify({
        summary: { text: 'A gestão deve conferir as pendências antes de ampliar a intervenção.', refs: [input.indicators[0].key] },
        findings: [{ type: 'integrated', title: 'Lacuna de tratamento', text: 'Conferir os registros que ficaram pendentes pode orientar a decisão.', refs: [input.indicators[0].key] }],
        actions: [{ title: 'Revisar o fluxo de conferência', text: 'Analisar as pendências com a operação.', refs: [input.indicators[0].key],
            method:'post',audience:'Equipes de operação',owner: 'Segurança Viária', followUp: 'Acompanhar o fechamento dos registros.', days: 30 }],
    }),
    model: 'mock',
}));
const setup = `
window.__errors=[];
addEventListener('error',event=>window.__errors.push(event.message));
addEventListener('unhandledrejection',event=>window.__errors.push(String(event.reason)));
window.ChartDataLabels={id:'mock-labels'};
window.Swal={fire:async()=>({})};
window.__session=null;
window.Chart=class { static defaults={plugins:{}}; static register(){} static getChart(){return null;} destroy(){} };
window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:window.__session}}),onAuthStateChange(){}}})};
`;
const checks = [
    'const smokeReport='+JSON.stringify(preview)+';',
    'const smokeGeneration='+JSON.stringify(generated)+';',
    'const smokeLogo='+JSON.stringify(btoa(String.fromCharCode(...await Deno.readFile('public/report-logo-dgranel.png'))))+';',
    'const smokeBrand='+JSON.stringify('data:image/png;base64,'+btoa(Array.from(await Deno.readFile('public/dgranel-mark.png'),byte=>String.fromCharCode(byte)).join('')))+';',
    `
addEventListener('load',async()=>{
    const status=document.createElement('pre');status.id='report-validation';document.body.append(status);
    const assert=(valid,message)=>{if(!valid)throw Error(message);};
    const node=id=>document.getElementById(id);
    try {
        for(const image of document.querySelectorAll('.fleet-scene img')){
            image.src=smokeFleet[image.getAttribute('src')];
        }
        document.querySelectorAll('img[src="dgranel-mark.png"]').forEach(image=>{image.srcset=smokeBrand;});
        currentData=smokeReport.indicators.map((i,n)=>({...i,und:n===3?'%':i.unidade}));
        mesesLabels=smokeReport.competencias;
        sectors=[...new Set(currentData.map(i=>i.setor))];
        supabaseStateLoaded=supabaseReady=true;
        currentSession={access_token:'mock',user:{id:'reviewer',email:'teste@dgranel.com.br'}};
        window.__session=currentSession;
        document.body.classList.add('authenticated');
        dashboards=[{id:'dashboard_main',name:'Painel de teste',widgets:getDefaultDashboardWidgets()}];
        activeDashboardId=dashboards[0].id;
        confirmPersistedSnapshot(projectPersistedState(),smokeReport.snapshotUpdatedAt);
        const sampleMonths=['Jan','Fev','Mar'];
        const samples=[{indicador:'Resultado A',und:'Qtd',valores:[-2,null,0]},{indicador:'Resultado B',und:'Qtd',valores:[4,1,8]}];
        const readSample=i=>({labels:sampleMonths,values:i.valores});
        const ranked=DashboardCharts.build({type:'rank'},samples,sampleMonths,readSample);
        assert(ranked.chart.data.datasets[0].data.join(',')==='8,0'&&ranked.table.rows[0][3]==='Sem dado','Ranking e ausência de dados distintos de zero');
        const mixed=DashboardCharts.build({type:'horizontalBar'},[samples[0],{...samples[1],und:'R$'}],sampleMonths,readSample);
        assert(mixed.chart.options.scales.x1.title.text==='Qtd'&&mixed.chart.options.scales.x2.title.text==='R$'&&
            mixed.chart.options.plugins.tooltip.callbacks.label({parsed:{x:-2,y:1},dataset:{unit:'Qtd',label:'Resultado A'}}).includes('-2 Qtd'),
            'Escalas mistas e tooltip horizontal');
        assert(!DashboardCharts.build({type:'doughnut'},samples,sampleMonths,readSample).chart,'Rosca não pode dividir séries distintas');
        assert(DashboardCharts.build({type:'doughnut'},[{...samples[0],und:'%'}],sampleMonths,readSample).chart.data.datasets[0].data.join(',')==='0,100','Complemento percentual válido');
        node('workspaceDataMenu').click();
        const dataDialog=node('workspaceDataDialog');
        assert(dataDialog.open&&node('workspaceDataState').textContent==='Base sincronizada'&&
            node('workspaceDataCutoff').textContent.includes('(Brasília)'),'Origem e data de corte acessíveis pelo menu');
        supabaseStateLoaded=false;
        DGranelDataStatus.refresh();
        assert(!node('workspaceDataRetry').hidden&&node('workspaceDataState').textContent==='Leitura indisponível','Estado de leitura e recuperação do painel');
        assert(!document.querySelector('.workspace-data-notice').hidden,'Aviso de indisponibilidade nos módulos');
        supabaseStateLoaded=true;
        DGranelDataStatus.refresh();
        dataDialog.close();
        let fail=true,onepageFailure=true,logoLoaded=false;const actions=[];
        window.fetch=async(url,options)=>{
            if(String(url).includes('/rest/v1/audit_logs?'))return Response.json([]);
            if(url==='report-logo-dgranel.png'){
                logoLoaded=true;
                return new Response(Uint8Array.from(atob(smokeLogo),ch=>ch.charCodeAt(0)));
            }
            assert(String(url).endsWith('/seguranca-viaria-ia'),'Rota única');
            const body=JSON.parse(options.body);actions.push(body.action);
            if(body.action==='chat'){
                assert(Object.keys(body).length===2,'O navegador enviou dados operacionais para a consulta');
                return Response.json({success:true,response:'<b>Resposta como texto</b>',evidence:['Resultado oficial do teste.'],coverage:{sent:3,selected:4}});
            }
            if(body.action==='preview')return Response.json({success:true,report:smokeReport});
            if(body.action==='onepage'){
                assert(Object.keys(body).length===4&&body.orientation==='landscape'&&body.expectedUpdatedAt===smokeReport.snapshotUpdatedAt,
                    'A OnePage enviou dados ou recorte incompatíveis');
                const ids=body.selection.ids;
                assert(ids.length===2&&ids[0]===smokeReport.indicators[0].id&&ids[1]===smokeReport.indicators[1].id,'Seleção da OnePage com IA');
                if(onepageFailure)return Response.json({success:false,error:'Montagem indisponível no teste'},{status:502});
                return Response.json({success:true,snapshotUpdatedAt:smokeReport.snapshotUpdatedAt,composition:{
                    mode:'ai',analysis:[{id:ids[0],signal:'none',action:'monitor'}],
                }});
            }
            assert(body.expectedReportBasis===smokeReport.basis,'Snapshot não vinculado');
            const identity={success:true,reportBasis:smokeReport.basis,snapshotUpdatedAt:smokeReport.snapshotUpdatedAt};
            if(body.action==='generate')return fail?Response.json({success:false,error:'Falha simulada'},{status:502})
                :Response.json({...identity,...smokeGeneration});
            assert(body.action==='review'&&body.reviewAcknowledged,'Revisão sem confirmação');
            const check=ReportEvidence.validate(body.document,ReportEvidence.evidence(smokeReport,smokeGeneration.evidenceKeys));
            return Response.json({...identity,document:check.document,success:check.valid},{status:check.valid?200:422});
        };
        node('aiQuestionForm').requestSubmit();
        await new Promise(resolve=>setTimeout(resolve,50));
        assert(node('aiResponseBody').firstChild.textContent==='<b>Resposta como texto</b>'&&!node('aiResponseBody').querySelector('b')&&node('aiResponseBody').querySelector('details').textContent.includes('Resultado oficial do teste.'),'Central - '+node('aiStatusText').textContent+' - '+node('aiResponseBody').textContent+' - '+actions.join(','));
        window.refreshOperationalUI();
        assert(node('homeOnContext').textContent.includes('avaliáveis')&&node('homeTotal').dataset.value==='4','Panorama operacional');
        document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true,cancelable:true}));
        const search=node('workspaceSearch'),query=search.querySelector('input');
        assert(search.open&&!search.textContent.includes('Auditoria'),'Busca global e acesso à auditoria');
        query.value='relatorios';query.dispatchEvent(new Event('input'));
        query.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
        assert(!search.open&&!node('view-reports').classList.contains('hidden'),'Navegação pelo teclado');
        node('reportType').value='mensal';
        node('reportType').dispatchEvent(new Event('change'));
        assert(node('reportStart').value===node('reportEnd').value&&node('reportEnd').disabled,'Período mensal');
        node('reportType').value='comparativo';
        node('reportType').dispatchEvent(new Event('change'));
        node('reportEnd').value=smokeReport.competencias.at(-1);
        refreshReportFilters();
        assert(!node('reportAI').disabled&&node('reportDownload').hidden,'Análise direta e exportação antes da prévia');
        await ReportAuthoring.generate();
        assert(managementReport?.basis===smokeReport.basis&&actions.join(',')==='chat,preview,generate','O clique de IA deve preparar e analisar');
        assert(!node('reportExport').disabled&&node('reportStatus').textContent.includes('Falha simulada'),'Falha Groq bloqueou a base');
        assert(window.buildManagementPdf(managementReport).getNumberOfPages()>1,'PDF da base');
        fail=false;await ReportAuthoring.generate();
        assert(node('reportExport').disabled&&node('reportExportWord').disabled&&!node('reportEditorial').hidden,'Revisão obrigatória');
        assert(node('reportEditorial').textContent.includes('Síntese executiva')&&node('reportEditorial').textContent.includes('Evidências oficiais'),'Leitura da análise');
        const sections=[...node('reportEditorial').querySelectorAll('nav button')];
        sections.at(-1).click();
        const format=[...node('reportEditorial').querySelectorAll('select')].find(field=>field.value==='post');
        assert(format&&node('reportEditorial').textContent.includes('Público'),'Revisão de formato e público');
        format.value='stories';format.dispatchEvent(new Event('change'));
        node('reportEditorial').querySelector('nav button').click();
        const input=document.querySelector('#reportEditorial textarea');
        input.value='Houve 999 acidentes.';input.dispatchEvent(new Event('input'));
        node('reportEditorialAck').click();
        assert(node('reportEditorialSave').disabled,'Revisão aceitou número sem evidência');
        ReportAuthoring.restoreSection(smokeGeneration.document.sections[0].id);node('reportEditorialAck').click();
        await ReportAuthoring.save();
        assert(managementReport.authored?.reviewed&&!node('reportExport').disabled&&!node('reportExportWord').disabled,'Revisão e exportação');
        for(const exportFormat of ['executive','complete']){
            const pdf=window.buildManagementPdf({...managementReport,exportFormat});
            assert(pdf.reportLayout.authored&&pdf.reportLayout.format===exportFormat&&pdf.output('arraybuffer').byteLength>1000,'PDF '+exportFormat);
            assert(pdf.reportLayout.blocks.some(block=>block.text?.includes('Como acompanhar')),'Acompanhamento no PDF');
            assert(pdf.reportLayout.blocks.some(block=>block.text?.includes('Formato · Stories')),'Formato revisado no PDF');
        }
        reportPdfLibraries=Promise.resolve();
        let downloaded=false;
        reportDownloadBlob=(blob,name)=>{downloaded=blob.size>1000&&name.endsWith('.pdf');};
        const scheduleFrame=window.requestAnimationFrame;
        window.requestAnimationFrame=callback=>setTimeout(()=>callback(performance.now()),0);
        try{await exportManagementReport();}finally{window.requestAnimationFrame=scheduleFrame;}
        assert(logoLoaded&&downloaded,'Exportação do PDF com a logo: '+node('reportStatus').textContent);
        if(PdfProgress.dialog.open)PdfProgress.dialog.close();
        let word;
        reportDownloadBlob=(blob,name)=>{if(name.endsWith('.docx'))word=blob;};
        node('reportExportWord').click();
        for(let n=0;n<100&&managementBusy;n++)await new Promise(resolve=>setTimeout(resolve,20));
        assert(word?.size>1000&&node('reportStatus').textContent.includes('Word'),'Exportação via botão Word: '+node('reportStatus').textContent);
        const wordZip=await JSZip.loadAsync(await word.arrayBuffer());
        const wordBody=await wordZip.file('word/document.xml').async('string');
        assert(wordBody.includes('<w:tbl>')&&wordBody.includes('Formato · Stories')&&wordBody.includes('<c:chart'),'Revisão, tabelas e gráficos nativos no Word');
        for(const key of Object.keys(localStorage).filter(key=>key.startsWith('dgranel.onepage.v1.reviewer.'))) localStorage.removeItem(key);
        switchTab('onepage');
        const edit=(root,label,value)=>{
            const input=[...node(root).querySelectorAll('label')].find(item=>item.querySelector('span')?.textContent===label)?.querySelector('input, select, textarea');
            assert(input,'Campo OnePage ausente: '+label);
            if(input.type==='checkbox')input.checked=value;
            else input.value=value;
            input.dispatchEvent(new Event(input.matches('select, [type=checkbox]')?'change':'input'));
        };
        const add=label=>[...node('opAdd').querySelectorAll('button')].find(item=>item.textContent==='+ '+label).click();
        const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve));
        edit('opSettings','Título','Dados da operação');
        edit('opSettings','Formato','landscape');
        add('Indicador');
        const indicators=()=>[...node('opInspector').querySelectorAll('select')].find(item=>item.options[0].textContent==='Selecione o indicador');
        edit('opInspector','Indicador',indicators().options[1].value);
        edit('opInspector','Observação para o rodapé','Conferir na reunião.');
        add('Gráfico');
        edit('opInspector','Indicador',indicators().options[4].value);
        edit('opInspector','Tipo de gráfico','donut');
        edit('opInspector','Exibir valores no gráfico',true);
        const preview=node('opPreview');
        await tick();
        assert(preview.querySelector('canvas[role=img]')?.getAttribute('aria-label').includes('81%'),'Rosca percentual da competência final');
        edit('opInspector','Indicador',indicators().options[1].value);
        await tick();
        assert(!preview.querySelector('canvas')&&node('opLayoutStatus').textContent.includes('Rosca requer'),'Rosca sem denominador percentual');
        edit('opInspector','Tipo de gráfico','bar');
        edit('opInspector','Exibir valores no gráfico',false);
        add('Ponto de atenção');
        edit('opInspector','Conteúdo','Acompanhar o próximo ciclo.');
        add('Ação');
        edit('opInspector','Conteúdo','Próximos passos.');
        await tick();
        const sheet=preview.querySelector('.op-paper');
        const box=sheet.getBoundingClientRect();
        assert(sheet.scrollWidth===1920&&sheet.scrollHeight===1080&&Math.abs(box.width/box.height-16/9)<0.003,'Canvas horizontal');
        assert(preview.querySelectorAll('canvas').length===1&&preview.textContent.includes('Conferir na reunião.')&&
            preview.textContent.includes('Próximos passos.')&&preview.textContent.includes('Acompanhar o próximo ciclo.'),'Gráfico ou rodapé ausente');
        node('opPreview').parentElement.querySelector('[data-op-zoom="0.25"]').click();
        assert(preview.scrollWidth>preview.clientWidth,'Zoom da prévia');
        node('opPreview').parentElement.querySelector('[data-op-zoom="0"]').click();
        const draftValues=currentData[0].valores;
        const beforeDraft=preview.textContent;
        currentData[0].valores=draftValues.map(()=>9999);
        OnePage.refresh();
        await tick();
        assert(preview.textContent===beforeDraft,'A One Page usou valores ainda não sincronizados');
        currentData[0].valores=draftValues;
        node('opPresent').click();
        assert(node('opPresentation').open&&node('opPresentationPage').textContent.includes('Dados da operação')&&
            !node('opPresentationPage').querySelector('button'),'Modo de apresentação horizontal');
        node('opClose').click();
        const captureOnePage=async id=>{
            let file;
            const create=URL.createObjectURL;
            URL.createObjectURL=blob=>{file=blob;return create.call(URL,blob);};
            try {await node(id).onclick();} finally {URL.createObjectURL=create;}
            assert(!node('opExportDownload').hidden&&node('opExportStatus').dataset.state==='success',
                'Falha no download da One Page: '+node('opExportStatus').textContent);
            return file;
        };
        const onePagePdf=await captureOnePage('opPrint');
        const pdfText=await onePagePdf?.text();
        const mediaBox=pdfText?.match(/\\/MediaBox \\[0 0 ([\\d.]+) ([\\d.]+)\\]/);
        assert(pdfText?.startsWith('%PDF')&&/\\/Count 1\\b/.test(pdfText)&&mediaBox&&Math.abs(+mediaBox[1]/+mediaBox[2]-16/9)<0.001,
            'PDF widescreen de uma página · '+node('opExportStatus').textContent+' '+(mediaBox?.[0]??''));
        const originalId=node('opPages').value;
        node('opDuplicate').click();
        const copyId=node('opPages').value;
        assert(originalId!==copyId&&node('opPages').selectedOptions[0].text.includes('(cópia)'),'Duplicação de página');
        node('opDelete').click();
        const deleteDialog=node('opConfirmDelete');
        const closed=new Promise(resolve=>deleteDialog.addEventListener('close',resolve,{once:true}));
        deleteDialog.close('delete');
        await closed;
        assert(![...node('opPages').options].some(option=>option.value===copyId),'Exclusão da cópia');
        for(const key of Object.keys(localStorage).filter(key=>key.startsWith('dgranel.onepage.v1.reviewer.'))){
            const data=JSON.parse(localStorage.getItem(key));
            assert(!JSON.stringify(data).includes('"valores"'),'Armazenamento local copiou valores do snapshot');
        }
        OnePage.reset();
        OnePage.refresh();
        assert(node('opPages').value===originalId,'Página não restaurada do armazenamento local');
        const viewer=currentSession;
        currentSession={...viewer,user:{...viewer.user,id:'outro-usuario'}};
        OnePage.reset();
        OnePage.refresh();
        assert(![...node('opPages').options].some(option=>option.value===originalId),'OnePage apareceu para outra conta');
        currentSession=viewer;
        OnePage.reset();
        OnePage.refresh();
        assert(node('opSettings').querySelector('select').value==='landscape','Orientação horizontal não persistiu');
        assert(node('view-onepage').querySelector('.op-header #onePageTitle'),'Cabeçalho da OnePage ausente');
        const interactiveTile=preview.querySelector('.op-tile-hit');
        assert(interactiveTile,'Tile interativo da OnePage ausente');
        const chartsBeforeTile=preview.querySelectorAll('canvas').length;
        interactiveTile.click();
        await tick();
        assert(preview.querySelectorAll('canvas').length!==chartsBeforeTile,'Sistema interativo de clique no indicador não alterou gráficos');
        preview.querySelector('.op-tile-hit')?.click();
        await tick();
        assert(preview.querySelectorAll('canvas').length===chartsBeforeTile,'Sistema interativo não restaurou gráficos ao fechar');
        node('opAiOpen').click();
        const aiDialog=node('opAiDialog'),aiForm=node('opAiForm'),aiChecks=node('opAiFields').querySelectorAll('.op-indicator-list input');
        assert(aiDialog.open&&aiChecks[0].checked&&!aiChecks[1].checked,'Seleção inicial do assistente');
        aiChecks[1].click();
        await aiForm.onsubmit(new Event('submit'));
        assert(aiDialog.open&&node('opAiStatus').textContent.includes('indisponível')&&node('opPages').value===originalId,
            'Falha da IA alterou a página manual');
        onepageFailure=false;
        await aiForm.onsubmit(new Event('submit'));
        await tick();
        assert(!aiDialog.open&&node('opPages').value!==originalId&&[...node('opPages').options].some(o=>o.value===originalId)&&
            preview.querySelectorAll('canvas').length===1&&!preview.textContent.includes('Ação sugerida')&&
            !preview.textContent.includes('Metas cadastradas')&&!preview.textContent.includes('Meta zero a confirmar'),
            'Análise da IA não criou página editável com rodapé manual');
        const blockButtons=[...node('opBlocks').querySelectorAll('li button:first-child')];
        const attentionBtn=blockButtons.find(b=>b.querySelector('span')?.textContent==='Ponto de atenção');
        const actionBtn=blockButtons.find(b=>b.querySelector('span')?.textContent==='Ação');
        assert(attentionBtn&&actionBtn,'Blocos editáveis de ponto de atenção e ação ausentes após IA');
        attentionBtn.click();
        edit('opInspector','Conteúdo','Ponto manual editado.');
        actionBtn.click();
        edit('opInspector','Conteúdo','Ação manual editada.');
        await tick();
        assert(preview.textContent.includes('Ponto manual editado.')&&preview.textContent.includes('Ação manual editada.'),
            'Edição manual de pontos de atenção e ações após IA falhou');
        edit('opSettings','Título','Resultado para a reunião');
        await tick();
        assert(preview.textContent.includes('Resultado para a reunião'),'Página gerada pela IA editável');
        assert(document.documentElement.scrollWidth<=innerWidth+2,'Rolagem horizontal no editor');
        const outputPptx=async(mode)=>{
            const file=await captureOnePage(mode==='fidelity'?'opFidelity':'opPptx');
            assert(file?.size>4000&&node('opExportDownload').download.endsWith('.pptx'),'Falha no PowerPoint: '+node('opExportStatus').textContent);
            const zip=await JSZip.loadAsync(await file.arrayBuffer());
            const slide=await zip.file('ppt/slides/slide1.xml').async('string');
            const presentation=await zip.file('ppt/presentation.xml').async('string');
            const slideRels=await zip.file('ppt/slides/_rels/slide1.xml.rels').async('string');
            const presentationRels=await zip.file('ppt/_rels/presentation.xml.rels').async('string');
            const contentTypes=await zip.file('[Content_Types].xml').async('string');
            const objectIds=[...slide.matchAll(/<p:cNvPr id="(\\d+)"/g)].map(match=>match[1]);
            const charts=Object.keys(zip.files).filter(path=>/^ppt\\/charts\\/chart\\d+.xml$/.test(path));
            const workbooks=Object.keys(zip.files).filter(path=>/^ppt\\/embeddings\\/.*\\.xlsx$/.test(path));
            assert(objectIds.length===new Set(objectIds).size&&presentation.includes('cx="12192000" cy="6858000"'),'IDs ou tamanho do slide');
            assert(!zip.file('ppt/slides/slide2.xml'),'One Page com mais de um slide');
            assert(!Object.keys(zip.files).some(path=>path.startsWith('ppt/notes'))&&
                ![presentation,slideRels,presentationRels,contentTypes].some(xml=>/notesSlide|notesMaster/.test(xml)),
                'O PPTX carrega vínculos de anotações que podem interferir na reutilização.');
            if(mode==='fidelity')assert(!charts.length&&!workbooks.length&&slide.includes('<p:pic>')&&!slide.includes('<a:t>'),'PowerPoint em imagem');
            else {
                assert(slide.includes('<p:pic>')&&slide.includes('<a:t>')&&slide.includes('typeface="Arial"'),'Textos nativos ou logotipo ausentes');
                assert(charts.length===1&&workbooks.length===1,'Gráfico sem planilha editável');
                assert(slideRels.includes('Target="../'+charts[0].slice(4)+'"'),'Vínculo do gráfico fora do slide');
                const workbook=await JSZip.loadAsync(await zip.file(workbooks[0]).async('arraybuffer'));
                const worksheet=await workbook.file('xl/worksheets/sheet1.xml').async('string');
                assert(worksheet.includes('<v>'+smokeReport.indicators[0].valores.at(-1)+'</v>'),'Valor original ausente da planilha');
            }
            if(location.hash==='#onepage-pptx')window.__onePagePptx=Array.from(new Uint8Array(await file.arrayBuffer()));
        };
        await outputPptx('editable');
        await outputPptx('fidelity');
        const raw = [0,null,74.03,1220];
        const native = OnePageModel.build({title:'Frota & Segurança'+String.fromCharCode(1),blocks:[
            {type:'chart',chart:'combo',indicator:'raw',target:true},
            {type:'chart',chart:'line',indicator:'fraction'},
        ]},{months:['Jan','Fev','Mar','Abr'],items:[
            {key:'raw',name:'Ocorrências'+String.fromCharCode(11)+' da frota 🚚',unit:'Qtd',meta:1000,values:raw},
            {key:'fraction',name:'Taxa',unit:'%',percentScale:'fraction',values:[0.4508,null,0,0.5]},
        ]},OnePageRender.measure);
        const nativeZip=await JSZip.loadAsync(await (await OnePagePptx.build(native)).arrayBuffer());
        const nativeCharts=Object.keys(nativeZip.files).filter(path=>path.startsWith('ppt/charts/chart')&&path.endsWith('.xml'));
        const nativeBooks=Object.keys(nativeZip.files).filter(path=>path.endsWith('.xlsx'));
        assert(nativeCharts.length===2&&nativeBooks.length===2,'Exportações consecutivas sem gráficos ou planilhas');
        for (const path of ['docProps/core.xml','ppt/slides/slide1.xml',...nativeCharts]) {
            const doc=new DOMParser().parseFromString(await nativeZip.file(path).async('string'),'application/xml');
            assert(!doc.querySelector('parsererror'),'Parte XML inválida com texto colado: '+path);
        }
        const [comboBook,fractionBook]=await Promise.all(nativeBooks.map(async path=>{
            const xlsx=await JSZip.loadAsync(await nativeZip.file(path).async('arraybuffer'));
            const sheet=await xlsx.file('xl/worksheets/sheet1.xml').async('string');
            const names=await xlsx.file('xl/sharedStrings.xml').async('string');
            assert(!new DOMParser().parseFromString(names,'application/xml').querySelector('parsererror'),'Nomes dos indicadores invalidaram a planilha');
            return new DOMParser().parseFromString(sheet,'application/xml');
        }));
        const cell=(book,addr)=>book.querySelector('c[r="'+addr+'"] v')?.textContent??null;
        assert(raw.every((value,index)=>cell(comboBook,'B'+(index+2))===(value===null?null:String(value))),
            'Zero, lacuna, decimal ou milhares alterados na planilha do gráfico combinado');
        assert(cell(fractionBook,'B2')==='0.4508'&&cell(fractionBook,'B3')===null&&cell(fractionBook,'B4')==='0',
            'Percentual original alterado na planilha');
        if(location.hash.startsWith('#onepage')){
            status.textContent='PASS One Page isolada para validação visual.';
            return;
        }
        node('workspaceSearchTrigger').click();
        query.value='autuacoes';query.dispatchEvent(new Event('input'));
        assert(search.querySelector('.workspace-search-result')?.textContent.includes('Autuações'),'Busca de indicador sem acentos');
        search.close();
        document.body.classList.add('developer-mode');
        for(const theme of ['dark','light']){
            applyTheme(theme);
            for(const module of ['home','dashboard','datagrid','intelligence','reports','onepage','governance','audit']){
                switchTab(module);
                await new Promise(resolve=>setTimeout(resolve,20));
                assert(!node('view-'+module).classList.contains('hidden')&&node('tab-'+module).getAttribute('aria-current')==='page','Abertura de '+module);
                assert(document.documentElement.scrollWidth<=innerWidth+2,'Rolagem horizontal em '+module+' no tema '+theme+' com '+innerWidth+' px');
            }
        }
        switchTab('dashboard');
        openChartModal();
        const chartForm=node('chartConfigForm'), chartType=node('chartConfigType');
        node('chartConfigInd1').value='0';
        node('chartConfigInd2').value='1';
        chartType.value='rank';
        chartType.dispatchEvent(new Event('change',{bubbles:true}));
        assert(!chartForm.querySelector('[type="submit"]').disabled&&node('chartTypeGuide').textContent.includes('Ordene'),'Prévia de criação do ranking');
        node('chartConfigInd2').value='0';
        node('chartConfigInd2').dispatchEvent(new Event('change',{bubbles:true}));
        assert(chartForm.querySelector('[type="submit"]').disabled&&node('chartConfigMessage').textContent.includes('uma vez'),'Seleção duplicada no criador');
        const beforeCharts=[...customCharts], board=getActiveDashboard(), beforeWidgets=[...board.widgets];
        node('chartConfigInd2').value='1';
        node('chartConfigTitle').value='Ranking de teste';
        saveCustomChart({preventDefault(){}});
        assert(customCharts.at(-1)?.type==='rank'&&node('modalChartConfig').classList.contains('hidden'),'Salvar ranking no painel');
        customCharts=beforeCharts;
        board.widgets=beforeWidgets;
        refreshPendingState();
        renderDynamicCharts();
        document.body.classList.remove('developer-mode');
        assert(!hasUnsavedChanges&&!window.__errors.length,window.__errors.join('; ')||'IA alterou o dashboard');
        if(location.hash==='#visual'){
            applyTheme('light');
            switchTab('home');
            document.querySelectorAll('img[src="report-logo-dgranel.png"]').forEach(img=>{img.src='data:image/png;base64,'+smokeLogo;});
        }
        status.textContent='PASS oito módulos, relatórios e edição, apresentação, exportação e persistência da One Page em '+innerWidth+' px.';
    }catch(error){status.textContent='FAIL '+error.message+' '+window.__errors.join('; ');}
});
`
].join('\n');

const optionalChart = await read('.validation-tools/chart.js').catch(() => '');
const optionalTailwind = await read('.validation-tools/tailwind.js').catch(() => '');
const fleet = Object.fromEntries(await Promise.all([
    ['maxresdefault.jpg', 'image/jpeg'],
    ['comboio-dia.webp', 'image/webp'],
].map(async ([file, mime]) => {
    const bytes = await Deno.readFile('public/' + file);
    return [file, 'data:' + mime + ';base64,' + btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))];
})));
const scripts = [setup, optionalTailwind, optionalChart, 'const smokeFleet='+JSON.stringify(fleet)+';',
    ...await Promise.all(localScripts.map(async file => {
        const script = await read('public/' + file);
        if (file !== 'onepage-render.js') return script;
        const logo = btoa(String.fromCharCode(...await Deno.readFile('public/report-logo-dgranel.png')));
        return script.replace('report-logo-dgranel.png','data:image/png;base64,'+logo);
    })),
    await read('public/vendor/jspdf-4.2.1.umd.min.js'),
    await read('public/vendor/jspdf-autotable-5.0.8.min.js'),
    await read('public/vendor/pptxgenjs-4.0.1.bundle.js'),
    await read('public/report-pdf.js'), await read('public/report-word.js'), checks];
const styles = await Promise.all(['style.css','workspace-v3.css','motion-v3-1.css','pending-changes.css','workspace-v3-2.css','report-authoring.css','workspace-ui.css','dashboard-layout.css','onepage.css','workspace-experience.css','workspace-home.css'].map(file => read('public/' + file)));
html = html.replace('<head>', () => "<head><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data:\"><style>" + styles.join('\n') + '</style>');
html = html.replace('</body>', () => scripts.map(script => '<script>'+script.replace(/<\/script/gi,'<\\/script')+'</script>').join('\n')+'</body>');
await Deno.mkdir('.validation-tools', { recursive: true });
await Deno.writeTextFile('.validation-tools/reports-browser.html', html);
