'use strict';
(()=>{
  const el=id=>document.getElementById(id);
  const panel=el('poImport'),body=el('poRows'),notice=el('poNotice'),file=el('poFile');
  if(reviewMode){panel.hidden=true;return;}
  panel.ontoggle=()=>{confirmWrite.checked=false;render();};
  el('poPrompt').onclick=async()=>{
    try{
      await navigator.clipboard.writeText('请只从同一 PO 号码的采购单页面按原顺序提取每一条商品行。每行只输出商品编号、数量、单位，用空格分隔。使用供应商商品编号，保留前导零和字母，单位按原文。不要输出标题、价格、金额、说明或代码框。不可推测、换算、合并、遗漏。若任一字段不清楚或缺失，填 ?。若页面不全，输出 ?。');
      notice.textContent='已复制提取指令。把识别结果粘贴到明细框。';
    }catch{notice.textContent='复制失败，请按示例整理明细。';}
  };
  let scan=null,source=null;
  const pages=el('scanPage'),checked=el('scanConfirm'),apply=el('poApply');
  const account=el('poAccount'),number=el('poId'),draftStatus=el('poDraft');
  let draftKey='',revision=0;
  // Keep only editable fields and validation metadata. Files, source text,
  // confirmation flags and the list of other pages stay in the popup.
  function saveDraft(reading=false){
    if(!draftKey)return;
    const current=++revision;
    const data={account:account.value,po:number.value,body:body.value,reading};
    if(scan){
      const {tt,city,dept,count,qty,split,note,pageNo}=scan;
      data.scan={tt,city,dept,count,qty,split,note,pageNo};
    }
    if(data.body.length>65536){
      draftStatus.textContent='明细过长，无法暂存。';
      return chrome.storage.session.remove(draftKey).catch(()=>{});
    }
    draftStatus.textContent='正在暂存…';
    return chrome.storage.session.set({[draftKey]:data}).then(()=>{
      if(current===revision)draftStatus.textContent=reading?'识别期间请保持弹窗打开。':'草稿已暂存至本次浏览器会话。';
    },()=>{if(current===revision)draftStatus.textContent='暂存失败，请勿关闭弹窗。';});
  }
  async function restore(){
    panel.hidden=true;panel.hasDraft=true;
    try{
      const win=await chrome.windows.getCurrent();
      draftKey='poDraftV1_'+win.id;
      const data=(await chrome.storage.session.get(draftKey))[draftKey];
      panel.hasDraft=!!data;
      if(!data)return;
      account.value=data.account;number.value=data.po;body.value=data.body;
      scan=data.scan||null;
      checked.checked=confirmWrite.checked=false;
      el('scanCheck').hidden=!scan;
      el('scanInfo').textContent=scan?.note||'';
      el('poManualTitle').textContent=scan?'核对或编辑识别明细':'手动粘贴（备用）';
      panel.open=el('poManual').open=true;
      draftStatus.textContent='已恢复本窗口草稿'+(scan?.pageNo?' · 第 '+scan.pageNo+' 页':'');
      notice.textContent=data.reading?'上次识别中断，请重新选文件或手动粘贴。':scan?.split?'同一 PO 跨页，请合并后手动粘贴。':'请重新核对明细。查看原文件或切换页面需重新选文件。';
    }catch{
      panel.hasDraft=false;draftKey='';
      draftStatus.textContent='草稿暂存不可用，请保持弹窗打开。';
    }finally{panel.hidden=false;await render();}
  }
  restore();
  for(const control of [body,account,number])control.oninput=()=>{
    checked.checked=false;panel.hasDraft=true;confirmWrite.checked=false;
    return saveDraft(body.disabled);
  };
  function resetFile(){
    el('poManual').open=false;
    el('poManualTitle').textContent='手动粘贴（备用）';
    source=scan=null;checked.checked=false;
    for(const id of ['poAccount','poId','poRows','poFile'])el(id).value='';
    for(const id of ['scanInfo','scanText','poNotice'])el(id).textContent='';
    for(const id of ['pageLabel','scanSource','scanCheck'])el(id).hidden=true;
    pages.replaceChildren();panel.hasDraft=false;
  }
  el('poReset').onclick=async()=>{
    ++revision;
    try{if(draftKey)await chrome.storage.session.remove(draftKey);}
    catch{notice.textContent='未能清除草稿，请重试。';return;}
    draftStatus.textContent='';resetFile();panel.open=false;confirmWrite.checked=false;await render();
  };
  async function loadFile(f,page=1,switching=false){
    if(apply.disabled)return;
    if(!f||!/[.](pdf|png|jpe?g|webp)$/i.test(f.name)){
      file.value='';
      notice.textContent='请一次选择一份 PDF 或一张照片，或展开手动粘贴。';
      return;
    }
    if(!switching && (source || body.value.trim()))resetFile();
    panel.hasDraft=true;confirmWrite.checked=false;
    scan=null;source=f;checked.checked=false;
    const controller=new AbortController();
    const cancel=el('poCancel');
    cancel.hidden=false;
    cancel.onclick=()=>controller.abort(Error('已取消读取。'));
    const timer=setTimeout(()=>controller.abort(Error('读取超时。')),90000);
    el('poReset').disabled=true;
    if(switching)el('poId').value='';
    body.value='';apply.disabled=file.disabled=pages.disabled=body.disabled=true;
    el('scanCheck').hidden=el('scanSource').hidden=true;
    el('scanInfo').textContent=el('scanText').textContent='';
    if(!switching)el('pageLabel').hidden=true;
    try{
      notice.textContent='正在本机读取第 '+page+' 页，请保持弹窗打开…';
      el('poId').value='';
      saveDraft(true);
      const progress=msg=>{if(!controller.signal.aborted)notice.textContent=msg;};
      const aborted=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(controller.signal.reason),{once:true}));
      scan=await Promise.race([readPOFile(f,page,progress,controller.signal),aborted]);
      if(scan.pages>1){
        pages.replaceChildren(...scan.labels.map((label,i)=>new Option(label,String(i+1))));
        pages.value=String(page);el('pageLabel').hidden=false;
      }
      el('scanCheck').hidden=el('scanSource').hidden=false;
      el('scanText').textContent=scan.text;
      el('scanInfo').textContent=scan.note;
      el('poId').value=scan.po;
      body.value=scan.body;
      el('poManualTitle').textContent='核对或编辑识别明细';
      el('poManual').open=true;
      if(scan.split){notice.textContent='同一 PO 号码出现在多页，禁止单页导入。请放弃本次导入，再手动粘贴合并后的明细。';return;}
      notice.textContent='当前仅导入第 '+page+' 页。跨页的同一张 PO 请先合并明细。';
    }catch(e){
      const account=el('poAccount').value;
      resetFile();
      el('poAccount').value=account;
      panel.hasDraft=true;
      el('poManual').open=true;
      notice.textContent=(controller.signal.aborted?e.message:'读取失败。')+'请重新选择文件或手动粘贴。';
    }finally{
      clearTimeout(timer);cancel.hidden=true;cancel.onclick=null;
      el('poReset').disabled=false;file.value='';apply.disabled=file.disabled=pages.disabled=body.disabled=false;
      saveDraft();render();
    }
  }
  pages.onchange=()=>loadFile(source,Number(pages.value),true);
  file.onchange=()=>loadFile(file.files[0]);
  panel.ondragover=e=>e.preventDefault();
  panel.ondrop=e=>{
    e.preventDefault();
    if(!el('poApply').disabled)loadFile(e.dataTransfer.files.length===1?e.dataTransfer.files[0]:null);
  };
  el('poApply').onclick=async()=>{
    if(apply.disabled)return;
    apply.disabled=file.disabled=pages.disabled=el('poReset').disabled=account.disabled=number.disabled=body.disabled=true;
    try{
      if(scan?.split)throw Error('请放弃本次导入，再手动粘贴合并后的明细。');
      const draft=roxyPO.parse(el('poAccount').value,el('poId').value,body.value);
      if(scan&&!checked.checked)throw Error('请先对照原单勾选核对确认。');
      if(scan?.tt && ((scan.count && draft.lines.length!==scan.count) ||
        (scan.qty && draft.lines.reduce((n,l)=>n+l.quantity,0)!==scan.qty)))throw Error('商品行数或数量合计不符，请核对原单。');
      const store=scan?.tt && scan.city && scan.dept ? roxyOrderRules.stores.find(([code,name])=>
        name.split(' / ')[0]===scan.city && code.endsWith(' 002')===(scan.dept==='Dairy'))?.[0]:'';
      const result=await chrome.runtime.sendMessage({type:'ROXY_PO_STAGE',draftKey,tt:!!scan?.tt,store,account:draft.customerNumber,po:draft.poNumber,text:body.value});
      if(!result?.ok)throw Error(result?.error||'导入失败。');
      ++revision;draftStatus.textContent='';
      kind.value='create';confirmWrite.checked=false;
      panel.hasDraft=false;checked.checked=false;panel.open=false;notice.textContent='';
      set('已载入 PO 预览，未写入 BC。请对照原单核对商品行、客户规则及送货地址。');
      await render();
    }catch(e){notice.textContent=e.message;}
    finally{apply.disabled=file.disabled=pages.disabled=el('poReset').disabled=account.disabled=number.disabled=body.disabled=false;}
  };
})();
