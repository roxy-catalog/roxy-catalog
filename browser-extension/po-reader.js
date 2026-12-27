'use strict';
(()=>{
  const path=name=>chrome.runtime.getURL('vendor/'+name);
  async function recognize(canvas){
    const worker=await Tesseract.createWorker('eng',1,{
      workerPath:path('worker.min.js'),workerBlobURL:false,
      corePath:path('tesseract-core-lstm.js'),langPath:path('eng.traineddata').replace('/eng.traineddata',''),
      gzip:false,cacheMethod:'none'
    });
    try{
      await worker.setParameters({tessedit_pageseg_mode:'6'});
      return (await worker.recognize(canvas)).data.text;
    }finally{await worker.terminate();}
  }
  function surface(w,h){
    const scale=Math.min(3,2400/Math.max(w,h));
    const canvas=document.createElement('canvas');
    canvas.width=Math.ceil(w*scale);canvas.height=Math.ceil(h*scale);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
    return {canvas,ctx,scale};
  }
  async function read(file,pageNo){
    if(file.size>20*1024*1024)throw Error('文件上限 20 MB。');
    let text='',ocr=true,pages=1;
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
        const page=await doc.getPage(pageNo);
        const items=(await page.getTextContent()).items;
        if(items.length>15000)throw Error('页面过大，请裁剪明细区域。');
        text=roxyScan.layout(items);
        ocr=text.trim().length<20;
        if(ocr){
          const v=page.getViewport({scale:1});
          const {canvas,ctx,scale}=surface(v.width,v.height);
          await page.render({canvasContext:ctx,viewport:page.getViewport({scale})}).promise;
          text=await recognize(canvas);
        }
      }finally{await task.destroy();}
    }else{
      const bitmap=await createImageBitmap(file);
      try{
        const {canvas,ctx}=surface(bitmap.width,bitmap.height);
        ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
        text=await recognize(canvas);
      }finally{bitmap.close();}
    }
    if(!text.trim())throw Error('无法识别，请换清晰正面照片。');
    return {...roxyScan.extract(text,ocr),pages,text};
  }
  globalThis.readPOFile=read;
})();
