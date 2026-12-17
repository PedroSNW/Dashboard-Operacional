(() => {
    const model = globalThis.OnePageModel;
    const brand = 'report-logo-dgranel.png';
    const fontString = (size,font,bold) => (bold ? 'bold ' : '')+size+'px '+font+', Arial, sans-serif';
    let metrics, pdfLibrary;
    const imageCache = new Map();

    function measure(text,size,font,bold) {
        metrics ??= document.createElement('canvas').getContext('2d');
        metrics.font = fontString(size,font,bold);
        return metrics.measureText(text).width;
    }

    function loadImage(src) {
        if (!imageCache.has(src)) {
            const img = new Image();
            img.src = src;
            imageCache.set(src,img.decode().then(() => {
                if (src !== brand) return img;
                // The official asset has transparent padding above and below the wordmark.
                const canvas = document.createElement('canvas');
                canvas.width = 788;canvas.height = 220;
                canvas.getContext('2d').drawImage(img,8,128,788,220,0,0,788,220);
                return canvas;
            }).catch(() => {
                imageCache.delete(src);
                throw Error('Não foi possível carregar um dos logotipos do relatório.');
            }));
        }
        return imageCache.get(src);
    }

    function imageBounds(item,image) {
        const width = image.naturalWidth ?? image.width, height = image.naturalHeight ?? image.height;
        const ratio = Math.min(item.w/width,item.h/height);
        const w = width*ratio, h = height*ratio;
        return {x:item.x+(item.w-w)/2,y:item.y+(item.h-h)/2,w,h};
    }

    function chartSummary(chart) {
        return chart.title + '. ' + chart.labels.map((label,i) => label + ' · ' +
            chart.series.map(s => (chart.type === 'donut' ? '' : s.name + ' ') +
                model.valueText(s.values[i],chart.format)).join(', ')).join('; ');
    }

    function paintChart(ctx,box,font,theme = model.palette) {
        const {muted,border,ink,grid} = theme;
        const {chart,x,y,w,h} = box;
        const {type,labels,series,format,showValues} = chart;
        const line = (points,color,width = 1,dash = []) => {
            ctx.beginPath(); ctx.setLineDash(dash);ctx.strokeStyle = color;ctx.lineWidth = width;
            points.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
            ctx.stroke();ctx.setLineDash([]);
        };
        const caption = (text,x,y,align = 'left',bold = false,color = muted,size = 17) => {
            ctx.font = fontString(size,font,bold);ctx.textAlign = align;
            ctx.textBaseline = 'middle';ctx.fillStyle = color;ctx.fillText(text,x,y);
        };
        const formatValue = (value,dp) => model.valueText(value,format,format.unit === '%' || format.unit === 'R$',dp);
        ctx.save();
        if (type === 'donut') {
            const values = series[0].values;
            const total = values.reduce((sum,v) => sum+v,0);
            const cx = x+w/2, cy = y+h/2, radius = Math.min(w,h)*0.38;
            let start = -Math.PI/2;
            values.forEach((value,i) => {
                const end = start+value/total*2*Math.PI;
                ctx.beginPath();ctx.arc(cx,cy,radius,start,end);
                ctx.strokeStyle = chart.colors[i];ctx.lineWidth = radius*0.44;ctx.stroke();
                start = end;
            });
            ctx.restore();
            return;
        }

        const horizontal = ['horizontal','stackedHorizontal'].includes(type);
        const stacked = ['stackedBar','stackedHorizontal','stackedArea'].includes(type);
        const {layers,axis} = chart;
        if (!axis) {
            caption('Sem dados no período',x+w/2,y+h/2,'center',true);
            ctx.restore();
            return;
        }
        const {minimum,maximum,spacing} = axis;
        const axisDecimals = model.decimalCount(spacing,format);
        const ticks = Array.from({length:Math.round((maximum-minimum)/spacing)+1},(_,i) => minimum+i*spacing);
        const left = x+(horizontal ? 88 : Math.min(w*0.28,Math.max(...ticks.map(t => measure(formatValue(t,axisDecimals),17,font)))+15));
        const top = y+19, right = x+w-24, bottom = y+h-30;
        const plotW = right-left, plotH = bottom-top;
        const valuePos = v => horizontal ? left+(v-minimum)/(maximum-minimum)*plotW : bottom-(v-minimum)/(maximum-minimum)*plotH;
        const axisLength = horizontal ? plotH : plotW;
        const cell = axisLength/labels.length;
        const catPos = i => (horizontal ? top : left)+cell*(i+0.5);
        const every = Math.max(1,Math.ceil(labels.length/Math.max(1,Math.floor(axisLength/(horizontal ? 23 : 92)))));

        for (const v of ticks) {
            const n = valuePos(v);
            line(horizontal ? [[n,top],[n,bottom]] : [[left,n],[right,n]],Math.abs(v) < spacing/100 ? muted : grid);
            caption(formatValue(v,axisDecimals),horizontal ? n : left-7,horizontal ? bottom+15 : n,horizontal ? 'center' : 'right');
        }
        labels.forEach((label,i) => {
            if (i % every !== 0) return;
            caption(label,horizontal ? left-7 : catPos(i),horizontal ? catPos(i) : bottom+15,horizontal ? 'right' : 'center');
        });

        const bars = series.filter(s => ['bar','horizontal','stackedBar','stackedHorizontal'].includes(s.kind));
        series.forEach((s,k) => {
            const bar = bars.includes(s);
            const filled = ['area','stackedArea'].includes(s.kind);
            const groups = stacked ? 1 : bars.length;
            const thickness = Math.min(horizontal ? 42 : 65,cell*0.72/Math.max(1,groups));
            const offset = stacked || !bar ? 0 : (bars.indexOf(s)-(groups-1)/2)*thickness;
            let points = [];
            const flush = () => {
                if (!points.length) return;
                if (filled && points.length > 1) {
                    ctx.save();ctx.globalAlpha = s.kind === 'area' ? 0.25 : 0.58;
                    ctx.fillStyle = s.color;ctx.beginPath();
                    points.forEach(p => ctx.lineTo(p.cx,p.end));
                    [...points].reverse().forEach(p => ctx.lineTo(p.cx,p.base));
                    ctx.closePath();ctx.fill();ctx.restore();
                }
                line(points.map(p => [p.cx,p.end]),s.color,s.target ? 2.5 : 3.5,s.target ? [9,5] : []);
                if (!s.target && !filled) points.forEach(p => {
                    ctx.fillStyle = s.color;ctx.beginPath();ctx.arc(p.cx,p.end,3.5,0,2*Math.PI);ctx.fill();
                });
                points = [];
            };
            layers.forEach((category,i) => {
                const point = category[k];
                if (!point) {flush();return;}
                const cx = catPos(i)+offset, start = valuePos(point.base), end = valuePos(point.end);
                if (bar) {
                    ctx.fillStyle = s.color;
                    if (horizontal) ctx.fillRect(Math.min(start,end),cx-thickness/2,Math.abs(end-start),thickness*0.92);
                    else ctx.fillRect(cx-thickness/2,Math.min(start,end),thickness*0.92,Math.abs(end-start));
                } else points.push({cx,end,base:start});
            });
            flush();
        });
        if (showValues) layers.forEach(([point],i) => {
            if (!point) return;
            const cx = catPos(i), end = valuePos(point.end);
            caption(formatValue(point.value,chart.labelDecimals),horizontal ? end-5 : cx,horizontal ? cx : end-12,
                horizontal ? 'right' : 'center',true,ink);
        });
        ctx.restore();
    }

    function roundPath(ctx,x,y,w,h,r) {
        const k = Math.min(r,w/2,h/2);
        ctx.beginPath();ctx.moveTo(x+k,y);ctx.arcTo(x+w,y,x+w,y+h,k);ctx.arcTo(x+w,y+h,x,y+h,k);
        ctx.arcTo(x,y+h,x,y,k);ctx.arcTo(x,y,x+w,y,k);ctx.closePath();
    }

    function paintText(ctx,item,font) {
        ctx.fillStyle = item.color;ctx.font = fontString(item.size,font,item.bold);
        ctx.textBaseline = 'top';ctx.textAlign = 'left';
        item.text.split('\n').forEach((line,i) => ctx.fillText(line,item.x,item.y+i*item.size*1.14));
    }

    function makeCanvas(w,h,ratio) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w*ratio);canvas.height = Math.round(h*ratio);
        const ctx = canvas.getContext('2d');
        ctx.scale(canvas.width/w,canvas.height/h);
        return {canvas,ctx};
    }

    async function raster(scene,ratio = 2) {
        const {width,height} = scene.format;
        const {canvas,ctx} = makeCanvas(width,height,ratio);
        const images = await Promise.all(scene.items.filter(o => o.kind === 'image').map(o => loadImage(o.src || brand)));
        let next = 0;
        for (const item of scene.items) {
            const {x,y,w,h} = item;
            if (item.kind === 'rect') {
                if (item.r) {
                    roundPath(ctx,x,y,w,h,item.r);ctx.fillStyle = item.fill;ctx.fill();
                    if (item.stroke) {roundPath(ctx,x+0.5,y+0.5,w-1,h-1,item.r);ctx.strokeStyle = item.stroke;ctx.lineWidth = 1;ctx.stroke();}
                } else {
                    ctx.fillStyle = item.fill;ctx.fillRect(x,y,w,h);
                    if (item.stroke) {ctx.strokeStyle = item.stroke;ctx.strokeRect(x+0.5,y+0.5,w-1,h-1);}
                }
            } else if (item.kind === 'text') paintText(ctx,item,scene.font);
            else if (item.kind === 'chart') paintChart(ctx,item,scene.font,scene.theme);
            else if (item.kind === 'image') {
                if (item.backdrop) {ctx.fillStyle = '#FFFFFF';ctx.fillRect(x,y,w,h);}
                const image = images[next++], b = imageBounds(item,image);
                ctx.drawImage(image,b.x,b.y,b.w,b.h);
            }
        }
        return canvas;
    }

    function preview(scene,host,zoom,onTile,openKeys = []) {
        const {width,height} = scene.format;
        const stage = document.createElement('div'), shell = document.createElement('div');
        stage.className = 'op-paper'; shell.className = 'op-paper-shell';
        stage.setAttribute('role','region');stage.setAttribute('aria-label',scene.title);
        Object.assign(stage.style,{width:width+'px',height:height+'px',fontFamily:scene.font+', Arial, sans-serif'});
        for (const item of scene.items) {
            const {kind,x,y,w,h} = item;
            let el = document.createElement('div');
            if (kind === 'rect') {
                el.style.background = item.fill;
                if (item.r) el.style.borderRadius = item.r+'px';
                if (item.stroke) el.style.boxShadow = 'inset 0 0 0 1px '+item.stroke;
            } else if (kind === 'text') {
                el.textContent = item.text;
                el.title = item.full;
                if (item.full !== item.text) el.setAttribute('aria-label',item.full);
                Object.assign(el.style,{color:item.color,fontSize:item.size+'px',fontWeight:item.bold ? '700' : '400'});
            } else if (kind === 'chart') {
                const {canvas,ctx} = makeCanvas(w,h,1.5);
                paintChart(ctx,{...item,x:0,y:0},scene.font,scene.theme);
                canvas.setAttribute('role','img');canvas.setAttribute('aria-label',chartSummary(item.chart));
                el = canvas;
            } else if (kind === 'image') {
                el = document.createElement('img');el.src = item.src || brand;
                el.alt = item.role === 'brand' ? 'D’Granel' : 'Logotipo do programa';
                if (item.backdrop) el.style.background = '#FFFFFF';
                if (item.role === 'brand') {
                    const logo = el;
                    loadImage(brand).then(canvas => {logo.src = canvas.toDataURL('image/png');}).catch(() => {});
                }
            }
            Object.assign(el.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
            stage.append(el);
        }
        if (onTile) for (const tile of scene.tiles ?? []) {
            const hit = document.createElement('button');
            hit.type = 'button';hit.className = 'op-tile-hit';hit.dataset.key = tile.key;
            const open = openKeys.includes(tile.key);
            hit.setAttribute('aria-pressed',String(open));
            hit.setAttribute('aria-label',(open ? 'Fechar' : 'Abrir') + ' gráfico: ' + tile.name);
            hit.title = (open ? 'Fechar' : 'Abrir') + ' gráfico';
            Object.assign(hit.style,{left:tile.x+'px',top:tile.y+'px',width:tile.w+'px',height:tile.h+'px',borderRadius:'12px'});
            hit.style.setProperty('--op-accent',scene.theme.accent);
            hit.onclick = () => onTile(tile.key);
            stage.append(hit);
        }
        shell.append(stage);
        const isPresentation = host.id === 'opPresentationPage';
        if (isPresentation) host.style.overflow = zoom > 1 ? 'auto' : 'hidden';
        const resize = () => {
            const availW = host.clientWidth || (isPresentation ? innerWidth : width);
            const availH = isPresentation ? (host.clientHeight || innerHeight) : height;
            const fit = isPresentation
                ? Math.min(availW/width, availH/height)
                : Math.min(availW/width, 1);
            const scale = fit*zoom;
            const w = width*scale, h = height*scale;
            shell.style.width = (isPresentation && zoom <= 1 ? Math.floor(w) : w)+'px';
            shell.style.height = (isPresentation && zoom <= 1 ? Math.floor(h) : h)+'px';
            stage.style.transform = 'scale('+scale+')';
        };
        host.replaceChildren(shell);
        host.onePageResize?.disconnect();
        host.onePageResize = new ResizeObserver(resize);
        host.onePageResize.observe(host);
        resize();
    }

    async function pdf(scene) {
        if (!window.jspdf) {
            pdfLibrary ??= reportLoadScript('vendor/jspdf-4.2.1.umd.min.js').catch(error => {pdfLibrary = null;throw error;});
            await pdfLibrary;
        }
        const w = scene.format.inches*25.4, h = (scene.format.heightInches ?? 7.5)*25.4;
        const doc = new window.jspdf.jsPDF({unit:'mm',format:[w,h],orientation:'landscape',compress:true});
        const canvas = await raster(scene);
        doc.setProperties({title:scene.title,author:'Dashboard D’Granel'});
        doc.addImage(canvas.toDataURL('image/png'),'PNG',0,0,w,h);
        return doc.output('blob');
    }

    globalThis.OnePageRender = {measure,preview,raster,pdf,loadImage,imageBounds,brand,chartSummary};
})();

