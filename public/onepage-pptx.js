(() => {
    let library;
    function loadScript(src, ready) {
        if (ready()) return Promise.resolve();
        return new Promise((resolve,reject) => {
            const script = document.createElement('script');
            let done = false;
            const finish = error => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                script.onload = script.onerror = null;
                if (error) {script.remove();reject(error);} else resolve();
            };
            const timer = setTimeout(() => finish(Error('Tempo excedido ao carregar '+src)),15000);
            script.src = src;
            script.onload = () => finish(ready() ? null : Error('Biblioteca incompatível: '+src));
            script.onerror = () => finish(Error('Não foi possível carregar '+src));
            document.head.append(script);
        });
    }
    function load() {
        const pptxReady = () => typeof window.PptxGenJS === 'function';
        const zipReady = () => typeof window.JSZip?.loadAsync === 'function';
        if (pptxReady() && zipReady()) return Promise.resolve();
        if (!library) library = (async () => {
            try {
                await loadScript('vendor/pptxgenjs-4.0.1.bundle.js',pptxReady);
            } catch (firstError) {
                console.warn('[OnePage] PptxGenJS 4.0.1 indisponível; tentando cópia local 4.0.0.',firstError);
                await loadScript('vendor/pptxgenjs-4.0.0.bundle.js',pptxReady);
            }
            if (!zipReady()) await loadScript('vendor/jszip-3.10.1.min.js',zipReady);
        })().catch(error => {library = null;throw error;});
        return library;
    }

    async function readXml(zip,path) {
        const part = zip.file(path);
        if (!part) throw Error('Parte do arquivo PowerPoint ausente: '+path);
        const doc = new DOMParser().parseFromString(await part.async('string'),'application/xml');
        if (doc.getElementsByTagName('parsererror').length) throw Error('O PowerPoint gerado contém uma parte XML inválida.');
        return doc;
    }

    async function rewriteXml(zip,path,transform) {
        const doc = await readXml(zip,path);
        transform(doc.documentElement);
        zip.file(path,new XMLSerializer().serializeToString(doc));
    }

    async function normalizeSlidePackage(zip) {
        const isNotes = path => /^\/?ppt\/notes(?:Masters|Slides)\//.test(path);
        // One Page slides have no speaker notes. Remove the complete notes graph so
        // PowerPoint can copy the slide into a destination with its own notes master.
        await rewriteXml(zip,'ppt/presentation.xml',root => {
            Array.from(root.children).find(el => el.localName === 'notesMasterIdLst')?.remove();
        });
        await rewriteXml(zip,'ppt/_rels/presentation.xml.rels',root => {
            Array.from(root.children).filter(el => el.getAttribute('Type')?.endsWith('/notesMaster')).forEach(el => el.remove());
        });
        await rewriteXml(zip,'ppt/slides/_rels/slide1.xml.rels',root => {
            for (const rel of Array.from(root.children)) {
                const type = rel.getAttribute('Type');
                if (type?.endsWith('/notesSlide')) rel.remove();
                else if (type?.endsWith('/chart')) {
                    const target = rel.getAttribute('Target');
                    if (target?.startsWith('/ppt/charts/')) rel.setAttribute('Target','..'+target.slice('/ppt'.length));
                }
            }
        });
        await rewriteXml(zip,'[Content_Types].xml',root => {
            Array.from(root.children).filter(el => isNotes(el.getAttribute('PartName') ?? '')).forEach(el => el.remove());
        });
        Object.keys(zip.files).filter(isNotes).forEach(path => zip.remove(path));
    }

    async function compatiblePowerPoint(file, models) {
        // PptxGenJS 4.0.1 emits independent object IDs and some out-of-order chart elements.
        const zip = await window.JSZip.loadAsync(file);
        const slidePath = 'ppt/slides/slide1.xml';
        const slide = await zip.file(slidePath).async('string');
        let id = 0;
        zip.file(slidePath,slide.replace(/(<p:cNvPr id=")\d+"/g,(_match,prefix)=>prefix+(++id)+'"'));
        await normalizeSlidePackage(zip);
        const namespace = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
        const chartIds = Object.keys(zip.files).flatMap(path => {
            const match = path.match(/^ppt\/charts\/chart(\d+)\.xml$/);
            return match ? [Number(match[1])] : [];
        }).sort((a,b) => a-b);
        if (chartIds.length !== models.length) throw Error('O PowerPoint não contém todos os gráficos selecionados.');
        for (const [index, model] of models.entries()) {
            const chartId = chartIds[index];
            const path = 'ppt/charts/chart'+chartId+'.xml';
            const xml = await readXml(zip,path);
            const format = window.OnePageModel.officeFormat(model.format);
            const cells = new Map();
            for (const series of xml.getElementsByTagNameNS(namespace,'ser')) {
                const index = Number(series.getElementsByTagNameNS(namespace,'idx')[0].getAttribute('val'));
                const values = model.series[index].values;
                const range = series.getElementsByTagNameNS(namespace,'val')[0];
                const [column,start] = range.getElementsByTagNameNS(namespace,'f')[0].textContent.match(/\$([A-Z]+)\$(\d+)/).slice(1);
                const cache = range.getElementsByTagNameNS(namespace,'numCache')[0];
                const existing = cache.getElementsByTagNameNS(namespace,'formatCode')[0];
                const formatCode = existing ?? xml.createElementNS(namespace,'c:formatCode');
                formatCode.textContent = format;
                if (!existing) cache.prepend(formatCode);
                // The combined-chart XLSX writer omits zero. Populate both Office
                // representations from the same raw series and leave nulls blank.
                Array.from(cache.getElementsByTagNameNS(namespace,'pt')).forEach(point => point.remove());
                values.forEach((raw,offset) => {
                    cells.set(column+(Number(start)+offset),raw);
                    if (raw === null) return;
                    const point = xml.createElementNS(namespace,'c:pt');
                    point.setAttribute('idx',String(offset));
                    const v = xml.createElementNS(namespace,'c:v');
                    v.textContent = String(raw);
                    point.append(v);
                    cache.append(point);
                });
            }
            for (const axis of xml.getElementsByTagNameNS(namespace,'catAx')) {
                const labels = axis.getElementsByTagNameNS(namespace,'noMultiLvlLbl')[0];
                for (const skip of Array.from(axis.children).filter(el=>['tickLblSkip','tickMarkSkip'].includes(el.localName))) {
                    if (labels) axis.insertBefore(skip,labels);
                }
            }
            for (const type of ['lineChart','barChart','areaChart']) {
                for (const chart of xml.getElementsByTagNameNS(namespace,type)) {
                    Array.from(chart.children).filter(el=>el.localName==='axId').slice(2).forEach(el=>el.remove());
                    if (type !== 'barChart' && !chart.getElementsByTagNameNS(namespace,'grouping').length) {
                        const grouping = xml.createElementNS(namespace,'c:grouping');
                        grouping.setAttribute('val','standard');
                        chart.prepend(grouping);
                    }
                    if (type !== 'barChart') Array.from(chart.getElementsByTagNameNS(namespace,'invertIfNegative')).forEach(el=>el.remove());
                    for (const series of chart.getElementsByTagNameNS(namespace,'ser')) {
                        const children = Array.from(series.children);
                        const marker = children.find(el=>el.localName==='marker');
                        const following = Array.from(series.children).find(el=>['dPt','dLbls','trendline','errBars','cat','val','smooth'].includes(el.localName));
                        if (marker && following) series.insertBefore(marker,following);
                        const dataLabels = children.find(el => el.localName === 'dLbls');
                        if (dataLabels) children.filter(el => el.localName === 'dPt').forEach(el => series.insertBefore(el,dataLabels));
                    }
                }
            }
            zip.file(path,new XMLSerializer().serializeToString(xml));
            const relPath = 'ppt/charts/_rels/chart'+chartId+'.xml.rels';
            const rel = await readXml(zip,relPath);
            const workbookRel = Array.from(rel.documentElement.children).find(el => el.getAttribute('Type')?.endsWith('/package'));
            const target = workbookRel?.getAttribute('Target');
            const workbookPath = target ? new URL(target,'https://package.invalid/ppt/charts/chart'+chartId+'.xml').pathname.slice(1) : '';
            const embedded = zip.file(workbookPath);
            if (!workbookPath.startsWith('ppt/embeddings/') || !embedded) throw Error('Planilha incorporada ausente no gráfico '+chartId+'.');
            zip.file(workbookPath,await formatWorkbook(await embedded.async('arraybuffer'),model.format,cells));
        }
        return zip.generateAsync({type:'blob',mimeType:'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
    }

    async function formatWorkbook(file,format,values) {
        const workbook = await window.JSZip.loadAsync(file);
        const stylesPath = 'xl/styles.xml', sheetPath = 'xl/worksheets/sheet1.xml';
        const styles = await workbook.file(stylesPath).async('string');
        const sheet = await workbook.file(sheetPath).async('string');
        const codes = Array.from({length:format.precision+1},(_,i) =>
            window.OnePageModel.officeFormat(format,i).replaceAll('&','&amp;').replaceAll('"','&quot;'));
        const cells = '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
            '<cellXfs count="'+(codes.length+1)+'"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'+
            codes.map((_,i) => '<xf numFmtId="'+(164+i)+'" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>').join('')+'</cellXfs>'+
            '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>';
        workbook.file(stylesPath,styles.replace(/<numFmts.*?<\/numFmts>/,
            '<numFmts count="'+codes.length+'">'+codes.map((code,i) =>
                '<numFmt numFmtId="'+(164+i)+'" formatCode="'+code+'"/>').join('')+'</numFmts>').replace('<dxfs',cells+'<dxfs'));
        const adjusted = sheet.replace(/<c r="([A-Z]+\d+)"(?: t="n")?(?:><v>[^<]*<\/v><\/c>|\/>)/g,
            (cell,address) => {
                if (!values.has(address)) return cell;
                const raw = values.get(address);
                values.delete(address);
                return raw === null ? '<c r="'+address+'"/>' : '<c r="'+address+'" s="'+
                    (window.OnePageModel.decimalCount(raw,format)+1)+'"><v>'+raw+'</v></c>';
            });
        if ([...values.values()].some(value => value !== null)) throw Error('A planilha do gráfico está incompleta.');
        workbook.file(sheetPath,adjusted);
        return workbook.generateAsync({type:'arraybuffer'});
    }

    const hex = value => value.slice(1);
    // Dashboard fields can contain control characters pasted from a spreadsheet.
    const xmlText = value => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu,' ');

    async function imageData(item) {
        const render = window.OnePageRender;
        const image = await render.loadImage(item.src || render.brand);
        const box = render.imageBounds(item,image);
        const canvas = document.createElement('canvas');
        const width = image.naturalWidth ?? image.width, height = image.naturalHeight ?? image.height;
        const ratio = Math.min(1,1024/Math.max(width,height));
        canvas.width = Math.max(1,Math.round(width*ratio));
        canvas.height = Math.max(1,Math.round(height*ratio));
        canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
        return {...box,data:canvas.toDataURL('image/png')};
    }

    function addNativeChart(pptx,slide,item,box,font,toPoint,theme) {
        const {chart} = item;
        const {officeFormat,decimalCount} = window.OnePageModel;
        const format = officeFormat(chart.format,chart.labelDecimals ?? chart.format.precision);
        const axisFormat = chart.axis ? officeFormat(chart.format,decimalCount(chart.axis.spacing,chart.format)) : format;
        const fontSize = toPoint(17);
        const common = {
            ...box,showLegend:false,showTitle:false,showPercent:false,showCatName:false,showSerName:false,
            showValue:chart.showValues && chart.type !== 'donut',displayBlanksAs:'gap',
            catAxisLabelFontFace:font,valAxisLabelFontFace:font,legendFontFace:font,dataLabelFontFace:font,
            catAxisLabelFontSize:fontSize,valAxisLabelFontSize:fontSize,legendFontSize:fontSize,dataLabelFontSize:fontSize,
            catAxisLabelColor:hex(theme.muted),valAxisLabelColor:hex(theme.muted),dataLabelColor:hex(theme.ink),
            plotArea:{fill:{color:hex(theme.surface)}},chartArea:{fill:{color:hex(theme.surface)}},
            dataLabelFormatCode:format,valAxisLabelFormatCode:axisFormat,chartColors:chart.colors.map(hex),
            catAxisLabelFrequency:Math.max(1,Math.ceil(chart.labels.length/Math.max(1,Math.floor(item.w/105)))),
            valGridLine:{color:hex(theme.grid),size:0.6},lineSize:1.7,lineDataSymbol:'circle',lineDataSymbolSize:3,
            barDir:['horizontal','stackedHorizontal'].includes(chart.type) ? 'bar' : 'col',
            catAxisLabelPos:'low',catAxisOrientation:['horizontal','stackedHorizontal'].includes(chart.type) ? 'maxMin' : 'minMax',
            showMarker:false,
            ...(chart.axis ? {valAxisMinVal:chart.axis.minimum,valAxisMaxVal:chart.axis.maximum,valAxisMajorUnit:chart.axis.spacing} : {}),
        };
        const data = s => ({name:xmlText(s.name),labels:chart.labels.map(xmlText),values:[...s.values]});
        if (chart.type === 'donut') {
            slide.addChart(pptx.ChartType.doughnut,chart.series.map(data),{...common,holeSize:62,firstSliceAng:0});
            return;
        }
        const nativeType = {area:pptx.ChartType.area,stackedArea:pptx.ChartType.area,bar:pptx.ChartType.bar,
            stackedBar:pptx.ChartType.bar,stackedHorizontal:pptx.ChartType.bar,horizontal:pptx.ChartType.bar,line:pptx.ChartType.line};
        const groups = new Map();
        for (const s of chart.series) {
            const key = s.target && s.kind === 'line' ? 'target' : s.kind;
            if (!groups.has(key)) groups.set(key,{type:nativeType[s.kind],data:[],options:{
                chartColors:[],barDir:common.barDir,barGrouping:['stackedArea','stackedBar','stackedHorizontal'].includes(s.kind) ? 'stacked' : undefined,
                ...(key === 'target' ? {lineDash:'dash',lineDataSymbol:'none',showValue:false} : {}),
            }});
            const group = groups.get(key);
            group.data.push(data(s));
            group.options.chartColors.push(hex(s.color));
        }
        const native = [...groups.values()];
        if (native.length === 1) {
            const [group] = native;
            slide.addChart(group.type,group.data,{...common,...group.options});
        } else slide.addChart(native,common);
    }

    async function build(scene, fidelity = false) {
        await load();
        const pptx = new window.PptxGenJS();
        const {width,inches,heightInches = 7.5} = scene.format;
        if (scene.format === window.OnePageModel.formats.landscape) pptx.layout = 'LAYOUT_WIDE';
        else {
            pptx.defineLayout({name:'ONEPAGE',width:inches,height:heightInches});
            pptx.layout = 'ONEPAGE';
        }
        pptx.author = 'Dashboard D’Granel';
        pptx.title = xmlText(scene.title);
        pptx.lang = 'pt-BR';
        pptx.theme = {headFontFace:scene.font,bodyFontFace:scene.font,lang:'pt-BR'};
        const slide = pptx.addSlide();
        slide.background = {color:hex(scene.theme.bg)};
        const scale = inches/width;
        const toPoint = px => px*scale*72;
        const bounds = ({x,y,w,h}) => ({x:x*scale,y:y*scale,w:w*scale,h:h*scale});
        if (fidelity) {
            const canvas = await window.OnePageRender.raster(scene);
            slide.addImage({data:canvas.toDataURL('image/png'),x:0,y:0,w:inches,h:heightInches,altText:xmlText(scene.title)});
        } else {
            for (const item of scene.items) {
                const box = bounds(item);
                if (item.kind === 'rect') slide.addShape(item.r ? pptx.ShapeType.roundRect : pptx.ShapeType.rect,{
                    ...box,fill:{color:hex(item.fill)},line:item.stroke ? {color:hex(item.stroke),width:0.5} : {transparency:100},
                    ...(item.r ? {rectRadius:item.r*scale} : {}),
                });
                else if (item.kind === 'text') slide.addText(xmlText(item.text),{
                    ...box,fontFace:scene.font,fontSize:toPoint(item.size),bold:Boolean(item.bold),color:hex(item.color),
                    margin:0,valign:'top',wrap:false,lang:'pt-BR',
                });
                else if (item.kind === 'image') {
                    if (item.backdrop) slide.addShape(pptx.ShapeType.rect,{...box,fill:{color:'FFFFFF'},line:{transparency:100}});
                    const img = await imageData(item);
                    slide.addImage({...bounds(img),data:img.data,altText:item.role === 'brand' ? 'D’Granel' : 'Logotipo do programa'});
                } else if (item.kind === 'chart') addNativeChart(pptx,slide,item,box,scene.font,toPoint,scene.theme);
            }
        }
        const charts = fidelity ? [] : scene.items.filter(i => i.kind === 'chart').map(i => i.chart);
        const file = await pptx.write({outputType:'arraybuffer'});
        try {return await compatiblePowerPoint(file,charts);}
        catch (error) {throw Error('Falha ao validar a estrutura do PPTX: '+(error?.message || String(error)),{cause:error});}
    }
    window.OnePagePptx = {build};
})();
