'use strict';
(()=>{
  const path=name=>chrome.runtime.getURL('vendor/'+name);
  async function recognize(canvas,progress,signal){
    signal?.throwIfAborted();
    progress('正在加载本机识别引擎…');
    const worker=await Tesseract.createWorker('eng',1,{
      workerPath:path('worker.min.js'),workerBlobURL:false,
      corePath:path('tesseract-core-lstm.js'),langPath:path('eng.traineddata').replace('/eng.traineddata',''),
      gzip:false,cacheMethod:'none',
      logger:event=>{
        if(event.status==='recognizing text' && Number.isFinite(event.progress))
          progress('本机文字识别 '+Math.round(100*event.progress)+'%');
      }
    });
    const stop=()=>worker.terminate();
    signal?.addEventListener('abort',stop,{once:true});
    try{
      signal?.throwIfAborted();
      await worker.setParameters({tessedit_pageseg_mode:'6'});
      signal?.throwIfAborted();
      return (await worker.recognize(canvas)).data.text;
     }finally{
      signal?.removeEventListener('abort',stop);
      await worker.terminate();
    }
  }
  function surface(w,h){
    const scale=Math.min(3,2400/Math.max(w,h));
    const canvas=document.createElement('canvas');
    canvas.width=Math.ceil(w*scale);canvas.height=Math.ceil(h*scale);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
    return {canvas,ctx,scale};
  }
  // Cache only text, scoped to the selected file in this popup.
  const indexes=new WeakMap();
  async function pageText(page){
    const items=(await page.getTextContent()).items;
    if(items.length>15000)throw Error('页面过大，请裁剪明细区域。');
    return roxyScan.layout(items);
  }
  function summary(text,index){
    const data=roxyScan.extract(text);
    return [String(index+1),data.city,data.dept,data.po?'PO '+data.po:'',
      data.verified?data.count+' 行 / '+data.qty+' 箱':'需核对'].filter(Boolean).join(' · ');
  }
  function result(text,ocr,index,pageNo){
    const data=roxyScan.extract(text,ocr);
    const split=!!data.po && index.numbers.filter(n=>n===data.po).length>1;
    return {...data,split,pages:index.labels.length,labels:index.labels,text,pageNo};
  }
  async function read(file,pageNo,progress=()=>{},signal){
    signal?.throwIfAborted();
    if(file.size>20*1024*1024)throw Error('文件上限 20 MB。');
    let text='',ocr=true,pages=1;
    let index=indexes.get(file);
    if(index?.texts[pageNo-1]?.trim().length>=20)
      return result(index.texts[pageNo-1],false,index,pageNo);
    if(/\.pdf$/i.test(file.name)){
      if(!Uint8Array.prototype.toHex)throw Error('请使用支持 Uint8Array.toHex 的新版 Chrome。');
      const pdf=await import(path('pdf.min.mjs'));
      pdf.GlobalWorkerOptions.workerSrc=path('pdf.worker.min.mjs');
      const task=pdf.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,
        useWasm:false,useWorkerFetch:false,standardFontDataUrl:path('standard_fonts/')});
      try{
        const doc=await task.promise;
        pages=doc.numPages;
        if(pages>50)throw Error('最多 50 页，请拆分文件。');
        if(!index){
          const texts=[];
          let length=0;
          for(let i=1;i<=pages;i++){
            signal?.throwIfAborted();
            progress('正在读取 PDF 第 '+i+' / '+pages+' 页…');
            const sheet=await doc.getPage(i);
            const content=await pageText(sheet);
            length+=content.length;
            if(length>1500000)throw Error('文件文字过多，请分批导入。');
            texts.push(content);
            sheet.cleanup();
          }
          index={texts,labels:texts.map(summary),numbers:texts.map(t=>roxyScan.extract(t).po)};
          indexes.set(file,index);
        }
        text=index.texts[pageNo-1];
        ocr=text.trim().length<20;
        if(ocr){
          const page=await doc.getPage(pageNo);
          const v=page.getViewport({scale:1});
          const {canvas,ctx,scale}=surface(v.width,v.height);
          await page.render({canvasContext:ctx,viewport:page.getViewport({scale})}).promise;
          text=await recognize(canvas,progress,signal);
        }
      }finally{await task.destroy();}
    }else{
      const bitmap=await createImageBitmap(file);
      try{
        const {canvas,ctx}=surface(bitmap.width,bitmap.height);
        ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
        text=await recognize(canvas,progress,signal);
      }finally{bitmap.close();}
    }
    if(!text.trim())throw Error('无法识别，请换清晰正面照片。');
    return result(text,ocr,index||{labels:['1'],numbers:[]},pageNo);
  }
  globalThis.readPOFile=read;
})();
