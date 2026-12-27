'use strict';
(()=>{
  const el=id=>document.getElementById(id);
  const panel=el('poImport'),body=el('poRows'),notice=el('poNotice'),file=el('poFile');
  if(reviewMode){panel.hidden=true;return;}
  panel.ontoggle=()=>{confirmWrite.checked=false;render();};
  el('poPrompt').onclick=async()=>{
    try{
      await navigator.clipboard.writeText('请从这张采购单全部页面按原顺序提取每一条商品行。只输出三列 CSV，每行商品编号,数量,单位。使用供应商商品编号，保留前导零和字母，单位按原文。不要输出标题、价格、金额、说明或代码框。不可推测、换算、合并、遗漏。若任一字段不清楚或缺失，填 ?。若页面不全，输出 ?。');
      notice.textContent='已复制提取指令。把识别结果粘贴到明细框。';
    }catch{notice.textContent='复制失败，请按示例整理明细。';}
  };
  async function loadFile(f){
    body.value='';el('poApply').disabled=true;
    try{
      if(!f||!/[.](csv|tsv|txt)$/i.test(f.name)||f.size>65536)throw Error('仅支持 64 KB 以内的 CSV、TSV、TXT。图片或 PDF 请先识别为文字。');
      body.value=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());
      notice.textContent='已读取，请核对行数与原 PO。';
    }catch(e){notice.textContent=e.message;}
    finally{file.value='';el('poApply').disabled=false;}
  }
  file.onchange=()=>loadFile(file.files[0]);
  panel.ondragover=e=>e.preventDefault();
  panel.ondrop=e=>{
    e.preventDefault();
    if(!el('poApply').disabled)loadFile(e.dataTransfer.files.length===1?e.dataTransfer.files[0]:null);
  };
  el('poApply').onclick=async()=>{
    try{
      const draft=roxyPO.parse(el('poAccount').value,el('poId').value,body.value);
      const result=await chrome.runtime.sendMessage({type:'ROXY_PO_STAGE',account:draft.customerNumber,po:draft.poNumber,text:body.value});
      if(!result?.ok)throw Error(result?.error||'导入失败。');
      kind.value='create';confirmWrite.checked=false;
      panel.open=false;notice.textContent='';
      set('已载入 PO 预览，未写入 BC。请对照原单核对商品行、客户规则及送货地址。');
      await render();
    }catch(e){notice.textContent=e.message;}
  };
})();
