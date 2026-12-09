(() => {
    const ns = 'http://schemas.openxmlformats.org';
    const office = ns+'/officeDocument/2006/relationships';
    const w = ns+'/wordprocessingml/2006/main', a = ns+'/drawingml/2006/main';
    const c = ns+'/drawingml/2006/chart', wp = ns+'/drawingml/2006/wordprocessingDrawing';
    const sheet = ns+'/spreadsheetml/2006/main', pic = ns+'/drawingml/2006/picture';
    const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const content = 'application/vnd.openxmlformats-officedocument.';
    const navy = '092747', blue = '0B4C8E', ink = '1D2B3A', muted = '4B6177', gold = 'A27100';
    const pageWidth = 11906, margin = 1134, bodyWidth = pageWidth-margin*2;
    const xmlText = value => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu,' ')
        .replace(/[&<>"']/g,ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[ch]));
    const fonts = '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/>';
    const pkg = path => '<Override PartName="/'+path[0]+'" ContentType="'+path[1]+'"/>';
    const rel = (id,type,target) => '<Relationship Id="'+id+'" Type="'+office+'/'+type+'" Target="'+target+'"/>';
    const rels = parts => xml+'<Relationships xmlns="'+ns+'/package/2006/relationships">'+parts.join('')+'</Relationships>';
    const types = (parts,defaults='') => xml+'<Types xmlns="'+ns+'/package/2006/content-types">'+
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
        '<Default Extension="xml" ContentType="application/xml"/>'+defaults+parts.map(pkg).join('')+'</Types>';
    const run = (value,properties='') => '<w:r>'+(properties?'<w:rPr>'+properties+'</w:rPr>':'')+
        String(value ?? '').split(/\r\n|\n|\r/).map(line=>'<w:t xml:space="preserve">'+xmlText(line)+'</w:t>').join('<w:br/>')+'</w:r>';
    const paragraph = (runs,properties='') => '<w:p>'+(properties?'<w:pPr>'+properties+'</w:pPr>':'')+runs+'</w:p>';
    const pStyle = name => '<w:pStyle w:val="'+name+'"/>';
    const size = pt => '<w:sz w:val="'+(pt*2)+'"/><w:szCs w:val="'+(pt*2)+'"/>';
    const color = code => '<w:color w:val="'+code+'"/>';
    const field = (code,value) => '<w:fldSimple w:instr="'+code+'">'+run(value)+'</w:fldSimple>';

    function styles() {
        const style = (id,name,p,r) => '<w:style w:type="paragraph" w:styleId="'+id+'"'+(id==='Normal'?' w:default="1"':'')+'>'+
            '<w:name w:val="'+name+'"/>'+(id==='Normal'?'':'<w:basedOn w:val="Normal"/>')+
            '<w:qFormat/><w:pPr>'+p+'</w:pPr><w:rPr>'+fonts+r+'</w:rPr></w:style>';
        const spacing = (before,after) => '<w:spacing w:before="'+before+'" w:after="'+after+'"/>';
        const heading = (id,label,level,pt) => style(id,label,'<w:keepNext/><w:keepLines/>'+spacing(240,95)+
            '<w:outlineLvl w:val="'+level+'"/>','<w:b/>'+color(level===0?navy:blue)+size(pt));
        return xml+'<w:styles xmlns:w="'+w+'"><w:docDefaults><w:rPrDefault><w:rPr>'+fonts+
            color(ink)+size(11)+'<w:lang w:val="pt-BR"/></w:rPr></w:rPrDefault></w:docDefaults>'+
            style('Normal','Normal','<w:widowControl/><w:spacing w:after="130" w:line="276" w:lineRule="auto"/>',color(ink)+size(11))+
            style('Title','Title','<w:keepNext/><w:keepLines/>'+spacing(120,250),'<w:b/>'+color(navy)+size(26))+
            heading('Heading1','heading 1',0,16)+heading('Heading2','heading 2',1,12)+
            style('Caption','Caption','<w:keepNext/>'+spacing(180,75),'<w:b/>'+color(navy)+size(10))+
            style('ReportNote','Nota do relatório',spacing(0,110),color(muted)+size(9))+
            style('ReportTable','Célula do relatório',spacing(0,55),size(9))+'</w:styles>';
    }

    function tableXml(headers,rows,widths,numeric=[]) {
        const weights=widths.length===headers.length?widths:headers.map(()=>1);
        const sum=weights.reduce((a,b)=>a+b,0);
        const columns=weights.map(weight=>Math.floor(bodyWidth*weight/sum));
        columns[columns.length-1]+=bodyWidth-columns.reduce((a,b)=>a+b,0);
        const borders=['top','left','bottom','right','insideH','insideV'].map(side=>
            '<w:'+side+' w:val="single" w:sz="4" w:color="D3E0EC"/>').join('');
        const row = (cells,index) => {
            const header=index<0;
            return '<w:tr>'+(header?'<w:trPr><w:tblHeader/></w:trPr>':'')+columns.map((width,n)=>{
                const background=header?navy:index%2===0?'F1F5FA':'FFFFFF';
                return '<w:tc><w:tcPr><w:tcW w:w="'+width+'" w:type="dxa"/><w:shd w:val="clear" w:fill="'+background+
                    '"/><w:vAlign w:val="top"/></w:tcPr>'+paragraph(run(cells[n]??'—',header?'<w:b/>'+color('FFFFFF'):''),
                        pStyle('ReportTable')+(numeric.includes(n)?'<w:jc w:val="right"/>':''))+'</w:tc>';
            }).join('')+'</w:tr>';
        };
        const padding=['top','left','bottom','right'].map(side=>'<w:'+side+' w:w="95" w:type="dxa"/>').join('');
        return '<w:tbl><w:tblPr><w:tblW w:w="'+bodyWidth+'" w:type="dxa"/><w:tblBorders>'+borders+
            '</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar>'+padding+'</w:tblCellMar></w:tblPr><w:tblGrid>'+
            columns.map(width=>'<w:gridCol w:w="'+width+'"/>').join('')+'</w:tblGrid>'+row(headers,-1)+
            (rows.length?rows:[['Sem registros neste recorte.']]).map(row).join('')+'</w:tbl>';
    }

    function inlineDrawing(id,label,width,height,uri,object) {
        return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="'+width+'" cy="'+height+
            '"/><wp:docPr id="'+id+'" name="Objeto '+id+'" descr="'+xmlText(label)+'"/><a:graphic><a:graphicData uri="'+uri+'">'+
            object+'</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
    }

    function logoDrawing(bytes) {
        if (!bytes || bytes.length<24) return '';
        const header=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
        if(header.getUint32(0)!==0x89504E47) return '';
        const width=header.getUint32(16),height=header.getUint32(20);
        if(!width||!height)return '';
        const cx=Math.min(1224000,Math.floor(680000*width/height)),cy=Math.round(cx*height/width);
        return inlineDrawing(1,'D’Granel',cx,cy,pic,'<pic:pic xmlns:pic="'+pic+'"><pic:nvPicPr><pic:cNvPr id="0" name="DGranel.png"/>'+
            '<pic:cNvPicPr><a:picLocks noChangeAspect="1"/></pic:cNvPicPr></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdLogo"/>'+
            '<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="'+cx+
            '" cy="'+cy+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>');
    }

    function chartXml(chart) {
        const cache=(values,numeric)=>'<c:'+(numeric?'numCache':'strCache')+'>'+
            (numeric?'<c:formatCode>General</c:formatCode>':'')+'<c:ptCount val="'+values.length+'"/>'+
            values.map((value,n)=>value===null?'':'<c:pt idx="'+n+'"><c:v>'+xmlText(value)+'</c:v></c:pt>').join('')+
            '</c:'+(numeric?'numCache':'strCache')+'>';
        const ref=(type,range,values)=>'<c:'+type+'Ref><c:f>Dados!'+range+'</c:f>'+cache(values,type==='num')+'</c:'+type+'Ref>';
        const series = chart.series.map((entry,n) => {
            const column=n===0?'B':'C', stroke='<a:solidFill><a:srgbClr val="'+(n===0?blue:gold)+'"/></a:solidFill>';
            return '<c:ser><c:idx val="'+n+'"/><c:order val="'+n+'"/><c:tx>'+ref('str','$'+column+'$1',[entry.name])+'</c:tx>'+
                '<c:spPr><a:ln w="28575">'+stroke+(n===0?'':'<a:prstDash val="dash"/>')+'</a:ln></c:spPr>'+
                '<c:marker><c:symbol val="'+(n===0?'circle':'none')+'"/>'+(n===0?'<c:size val="4"/>':'')+'</c:marker>'+
                '<c:cat>'+ref('str','$A$2:$A$'+(chart.labels.length+1),chart.labels)+'</c:cat><c:val>'+
                ref('num','$'+column+'$2:$'+column+'$'+(chart.labels.length+1),entry.values)+'</c:val><c:smooth val="0"/></c:ser>';
        }).join('');
        const tx = '<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"><a:latin typeface="Arial"/>'+
            '<a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:defRPr></a:pPr><a:endParaRPr lang="pt-BR"/></a:p></c:txPr>';
        const axis = (kind,id,other) => {
            const isValue=kind==='val';
            return '<c:'+kind+'Ax><c:axId val="'+id+'"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/>'+
                '<c:axPos val="'+(isValue?'l':'b')+'"/>'+(isValue?'<c:majorGridlines/><c:numFmt formatCode="General" sourceLinked="0"/>':'')+
                '<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>'+tx+
                '<c:crossAx val="'+other+'"/><c:crosses val="autoZero"/>'+
                (isValue?'<c:crossBetween val="between"/>':'<c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>'+
                    '<c:tickLblSkip val="'+Math.max(1,Math.ceil(chart.labels.length/8))+'"/>')+'</c:'+kind+'Ax>';
        };
        return xml+'<c:chartSpace xmlns:c="'+c+'" xmlns:a="'+a+'" xmlns:r="'+office+'"><c:lang val="pt-BR"/><c:chart>'+
            '<c:autoTitleDeleted val="1"/><c:plotArea><c:layout/><c:lineChart><c:grouping val="standard"/>'+series+
            '<c:marker val="1"/><c:smooth val="0"/><c:axId val="100"/><c:axId val="200"/></c:lineChart>'+
            axis('cat',100,200)+axis('val',200,100)+'</c:plotArea>'+
            (chart.series.length>1?'<c:legend><c:legendPos val="b"/><c:overlay val="0"/>'+tx+'</c:legend>':'')+
            '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>'+tx+
            '<c:externalData r:id="rIdData"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>';
    }

    async function workbook(chart) {
        const zip=new window.JSZip();
        const textCell=(address,value)=>'<c r="'+address+'" t="inlineStr"><is><t xml:space="preserve">'+xmlText(value)+'</t></is></c>';
        const row=(index,body)=>'<row r="'+index+'">'+body+'</row>';
        const headers=row(1,textCell('A1','Competência')+chart.series.map((s,n)=>textCell((n===0?'B':'C')+'1',s.name)).join(''));
        const data=chart.labels.map((label,n)=>row(n+2,textCell('A'+(n+2),label)+chart.series.map((s,k)=>{
            const value=s.values[n],addr=(k===0?'B':'C')+(n+2);
            return value===null?'':'<c r="'+addr+'"><v>'+value+'</v></c>';
        }).join(''))).join('');
        zip.file('[Content_Types].xml',types([['xl/workbook.xml',content+'spreadsheetml.sheet.main+xml'],
            ['xl/worksheets/sheet1.xml',content+'spreadsheetml.worksheet+xml']]));
        zip.file('_rels/.rels',rels([rel('rIdBook','officeDocument','xl/workbook.xml')]));
        zip.file('xl/workbook.xml',xml+'<workbook xmlns="'+sheet+'" xmlns:r="'+office+'"><sheets><sheet name="Dados" sheetId="1" r:id="rIdSheet"/></sheets></workbook>');
        zip.file('xl/_rels/workbook.xml.rels',rels([rel('rIdSheet','worksheet','worksheets/sheet1.xml')]));
        zip.file('xl/worksheets/sheet1.xml',xml+'<worksheet xmlns="'+sheet+'"><sheetData>'+headers+data+'</sheetData></worksheet>');
        return zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
    }

    async function build(report,{logo=null,previousReport=null}={}) {
        const blocks=[], entries=[], charts=[], counters={Tabela:0,Quadro:0};
        const chartIds=new Set(window.ReportContent.chartIds(report));
        let pageBreak=false,contentsIndex=-1;
        function add(runs,style='Normal',extra='') {
            blocks.push(paragraph(runs,pStyle(style)+(pageBreak?'<w:pageBreakBefore/>':'')+extra));
            pageBreak=false;
        }
        function text(value,pt=11,bold=false,center=false,rgb=null) {
            const tint=rgb?color(rgb.map(channel=>channel.toString(16).padStart(2,'0')).join('').toUpperCase()):'';
            add(run(value,(bold?'<w:b/>':'')+tint+size(pt===12?11:pt)),pt<=9?'ReportNote':'Normal',center?'<w:jc w:val="center"/>':'');
        }
        function heading(title,section=false,center=false) {
            let runs=run(title);
            if(section){
                const id=entries.length+1;
                entries.push({id,title});
                runs='<w:bookmarkStart w:id="'+id+'" w:name="Secao'+id+'"/>'+runs+'<w:bookmarkEnd w:id="'+id+'"/>';
            }
            add(runs,section?'Heading1':'Heading2',center?'<w:jc w:val="center"/>':'');
        }
        function table(title,head,rows,widths=[],numeric=[],kind='Tabela') {
            add(run(kind+' '+(++counters[kind])+' – '+title),'Caption');
            blocks.push(tableXml(head,rows,widths,numeric));
            text('Fonte: Dashboard D’Granel, snapshot validado do Supabase.',9);
        }
        const period=(report.competencias[0]??'Não informado')+' a '+(report.competencias.at(-1)??'Não informado');
        const sector=report.sector==='TODOS'?'Todos os setores':report.sector??'Setor não informado';
        const emitted=new Date(report.generatedAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
        function cover(title) {
            text('RELATÓRIO COMPLETO · SEGURANÇA VIÁRIA',9,true);
            add(run(title),'Title');
            text(period+' · '+sector,11,true);
            text('Emissão '+emitted+' (Brasília)',9);
            blocks.push(tableXml(['Indicadores no recorte','Pontos de atenção','Competências'],[
                [report.indicators.length,report.criticalCount,report.competencias.length]],[]));
        }
        function meetingCover(meeting) {
            text('RELATÓRIO EXECUTIVO DE SEGURANÇA VIÁRIA',9,true);
            add(run(meeting.headline),'Title');
            text(period+' · '+sector,11,true);
            if(meeting.cards.length)blocks.push(tableXml(meeting.cards.map(([,label])=>label),
                [meeting.cards.map(([value])=>value)],[]));
        }
        const hasGraph=i=>chartIds.has(i.id)&&i.estatisticas.mensais.some(p=>Number.isFinite(p.valor));
        function chart(i,title) {
            const points=i.estatisticas.mensais;
            const labels=points.map(p=>p.competencia);
            const values=points.map(p=>Number.isFinite(p.valor)?p.valor:null);
            if(!values.some(v=>v!==null))return;
            const target=i.estatisticas.meta;
            const series=[{name:i.indicador,values}];
            if(Number.isFinite(target))series.push({name:'Meta cadastrada',values:labels.map(()=>target)});
            const index=charts.push({labels,series});
            add(run('Gráfico '+index+' – '+title+' · '+(i.unidade??'Unidade não informada')),'Caption');
            const width=bodyWidth*635-127000;
            add(inlineDrawing(index+1,title,width,Math.round(width*0.39),c,'<c:chart r:id="rIdChart'+index+'"/>'),
                'Normal','<w:jc w:val="center"/>');
            text('Fonte: Dashboard D’Granel. '+period+'. Lacunas preservadas.',9);
        }
        const renderer={
            heading,text,table,cover,meetingCover,hasGraph,meetingGraph:chart,
            graph:i=>{if(hasGraph(i))chart(i,i.indicador);},
            newPage:()=>{pageBreak=true;},ensure:()=>{},space:()=>{},historyFits:()=>false,
            contents:()=>{add(run('Sumário'),'Title');contentsIndex=blocks.push('')-1;},
            *finish(){},
        };
        const flow=window.ReportPdf.composeContent(report,renderer,{previousReport});
        while(!flow.next().done) { /* The compositor writes into the renderer. */ }
        if(contentsIndex>=0)blocks[contentsIndex]=entries.map(({id,title})=>
            paragraph('<w:hyperlink w:anchor="Secao'+id+'">'+run(title,color(blue))+'</w:hyperlink>')).join('');
        const zip=new window.JSZip();
        const parts=[['word/document.xml',content+'wordprocessingml.document.main+xml'],['word/styles.xml',content+'wordprocessingml.styles+xml'],
            ['word/header1.xml',content+'wordprocessingml.header+xml'],['word/footer1.xml',content+'wordprocessingml.footer+xml']];
        const relations=[rel('rIdStyles','styles','styles.xml'),rel('rIdHeader','header','header1.xml'),rel('rIdFooter','footer','footer1.xml')];
        const wordNs=' xmlns:w="'+w+'" xmlns:r="'+office+'" xmlns:a="'+a+'" xmlns:wp="'+wp+'" xmlns:c="'+c+'"';
        zip.file('_rels/.rels',rels([rel('rIdDocument','officeDocument','word/document.xml')]));
        zip.file('word/document.xml',xml+'<w:document'+wordNs+'><w:body>'+blocks.join('')+
            '<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/>'+
            '<w:pgSz w:w="'+pageWidth+'" w:h="16838"/><w:pgMar w:top="1380" w:right="'+margin+'" w:bottom="1240" w:left="'+margin+
            '" w:header="425" w:footer="540" w:gutter="0"/></w:sectPr></w:body></w:document>');
        zip.file('word/styles.xml',styles());
        const mark=logoDrawing(logo);
        if(mark){
            zip.file('word/media/logo.png',logo);
            zip.file('word/_rels/header1.xml.rels',rels([rel('rIdLogo','image','media/logo.png')]));
        }
        zip.file('word/header1.xml',xml+'<w:hdr'+wordNs+'>'+paragraph(
            (mark||run('D’GRANEL','<w:b/>'+color(navy)))+run('   SEGURANÇA VIÁRIA',color(navy)+size(9)))+'</w:hdr>');
        zip.file('word/footer1.xml',xml+'<w:ftr'+wordNs+'>'+paragraph(
            run('D’Granel  |  Uso interno  ·  Página ')+field('PAGE','1'),pStyle('ReportNote')+'<w:jc w:val="right"/>')+'</w:ftr>');
        for(const [n,graph] of charts.entries()){
            const id=n+1;
            parts.push(['word/charts/chart'+id+'.xml',content+'drawingml.chart+xml']);
            relations.push(rel('rIdChart'+id,'chart','charts/chart'+id+'.xml'));
            zip.file('word/charts/chart'+id+'.xml',chartXml(graph));
            zip.file('word/charts/_rels/chart'+id+'.xml.rels',rels([rel('rIdData','package','../embeddings/dados'+id+'.xlsx')]));
            zip.file('word/embeddings/dados'+id+'.xlsx',await workbook(graph));
        }
        zip.file('word/_rels/document.xml.rels',rels(relations));
        zip.file('[Content_Types].xml',types(parts,(mark?'<Default Extension="png" ContentType="image/png"/>':'')+
            (charts.length?'<Default Extension="xlsx" ContentType="'+content+'spreadsheetml.sheet"/>':'')));
        return zip.generateAsync({type:'blob',mimeType:mime,compression:'DEFLATE'});
    }
    window.ReportWord = {build};
})();
