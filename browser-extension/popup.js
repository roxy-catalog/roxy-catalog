'use strict';
const status=document.getElementById('status');
const set=t=>status.textContent=t;
async function tab(){const [t]=await chrome.tabs.query({active:true,currentWindow:true});if(!t?.id)throw Error('找不到当前标签页');return t;}

// On extension reload, already-open BC tabs may lack the current content script.
// Retry once by injecting our packaged read-only script in the main frame.
async function sendBcMessage(t, message) {
  try { return await chrome.tabs.sendMessage(t.id, message); }
  catch (error) {
    if (!/Receiving end does not exist|Could not establish connection/i.test(String(error?.message))) throw error;
    await chrome.scripting.executeScript({target:{tabId:t.id},files:['bc.js']});
    return chrome.tabs.sendMessage(t.id, message);
  }
}
document.getElementById('capture').onclick=async()=>{
  try {
    const t=await tab(), host=new URL(t.url).hostname;
    if(!['roxy-catalog.github.io','raw.githack.com'].includes(host))throw Error('请打开 Roxy Catalog 测试版');
    const result=await chrome.tabs.sendMessage(t.id,{type:'ROXY_CATALOG_CAPTURE'});
    if(!result?.ok)throw Error(result?.error||'无法读取');
    await chrome.storage.session.set({cart:result});
    set('已读取 '+result.lines.length+' 行商品，客户 '+result.customerNumber+'。\n现在打开 BC Sales Quote 页面。');
  }catch(e){set('读取失败：'+e.message)}
};
document.getElementById('inspect').onclick=async()=>{
  try {
    const t=await tab();
    if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 Business Central');
    const r=await sendBcMessage(t,{type:'ROXY_BC_INSPECT'});
    const {cart}=await chrome.storage.session.get('cart');
    set(JSON.stringify({...r,cartRows:cart?.lines?.length||0},null,2));
  }catch(e){set('检查失败：'+e.message)}
};
document.getElementById('copy').onclick=async()=>{
  try {
    const {cart}=await chrome.storage.session.get('cart');
    if(!cart?.ok)throw Error('请先从 Roxy 读取购物车');
    await navigator.clipboard.writeText(cart.tsv);
    set('已复制 '+cart.lines.length+' 行。请在 BC Sales Quote 的 Type 单元格粘贴。');
  }catch(e){set('复制失败：'+e.message)}
};

document.getElementById('diagnostic').onclick=async()=>{
  try {
    const t=await tab();
    if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请先打开 BC Sales Quote');
    const r=await sendBcMessage(t,{type:'ROXY_BC_INSPECT'});
    if(!r?.ok)throw Error(r?.error||'诊断失败');
    // Whitelist structural metadata only. Never include URL, customer numbers, field values, tokens or cart.
    const safe={
      schema:'roxy-bc-dom-diagnostic-v1',mode:r.mode,
      quote:!!r.quote,order:!!r.order,gridCount:r.gridCount,
      visibleControls:r.visibleControls,matchedFieldCounts:r.matchedFieldCounts,
      typeCellCandidates:r.typeCellCandidates,iframeCount:r.iframeCount,
      editableGridCount:r.editableGridCount,
      // Header labels may contain business data in customized tenants; omit them from export.
      columnHeaderCount:Array.isArray(r.columnHeaders)?r.columnHeaders.length:0
    };
    await navigator.clipboard.writeText(JSON.stringify(safe,null,2));
    set('已复制不含字段值和网址的页面结构诊断。可将结果发给开发者，用于定位 BC 表单。');
  }catch(e){set('诊断失败：'+e.message)}
};

document.getElementById('locate').onclick=async()=>{
  try {
    const t=await tab();
    if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC Sales Quote');
    const result=await sendBcMessage(t,{type:'ROXY_BC_LOCATE',field:'type'});
    set(result?.ok?'已在 BC 页面高亮 Type 输入框。没有填写或保存数据。':'无法可靠定位：'+(result?.error||'未知错误')+'（候选数：'+(result?.count??'?')+'）');
  }catch(e){set('定位失败：'+e.message)}
};

// Run a self-contained read-only probe in each permitted frame. No values, URLs or page text exported.
function probeBcFrame() {
  const norm=v=>String(v||'').replace(/\\s+/g,' ').trim().toLowerCase();
  const patterns={
    type:/^(type|类型)$/,
    item:/^(no\\.?|number|item\\s*(no\\.?|number)|商品编号)$/,
    quantity:/^(quantity|qty\\.?|数量)$/,
    unit:/^(unit\\s*of\\s*measure(?:\\s*code)?|uom|单位)$/
  };
  const visible=el=>{
    const r=el.getBoundingClientRect(),s=getComputedStyle(el);
    return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden';
  };
  const roots=[],seen=new Set();
  function walk(root,depth){
    if(!root||seen.has(root)||depth>5)return;
    seen.add(root);roots.push(root);
    for(const el of root.querySelectorAll('*'))if(el.shadowRoot)walk(el.shadowRoot,depth+1);
  }
  walk(document,0);
  const all=roots.flatMap(r=>[...r.querySelectorAll('th,[role="columnheader"],[role="gridcell"],[role="cell"],input,textarea,[role="textbox"],[role="combobox"]')]).filter(visible);
  const headers=all.filter(el=>el.matches('th,[role="columnheader"]'));
  const editors=all.filter(el=>el.matches('input,textarea,[role="textbox"],[role="combobox"]'));
  // Header metadata only: never read a grid cell's text or any input value.
  const headerMeta=h=>({
    tag:h.tagName.toLowerCase(),role:h.getAttribute('role')||'',
    cellIndex:Number.isInteger(h.cellIndex)?h.cellIndex:null,
    ariaColIndex:h.getAttribute('aria-colindex')||'',
    label:norm(h.getAttribute('aria-label')||h.textContent).slice(0,65),
    tableIndex:[...document.querySelectorAll('table')].indexOf(h.closest('table')),
    rowIndex:Number.isInteger(h.parentElement?.rowIndex)?h.parentElement.rowIndex:null
  });
  const columns={};
  for(const [key,re] of Object.entries(patterns)){
    const matches=headers.filter(h=>re.test(headerMeta(h).label));
    const controls=editors.filter(e=>re.test(norm(e.getAttribute('aria-label')||e.getAttribute('title')||e.getAttribute('placeholder'))));
    columns[key]={headerCount:matches.length,headers:matches.slice(0,8).map(headerMeta),editorCount:controls.length};
  }
  // Only export labels from a likely Lines grid. Never export cell content or field values.
  const lineTables=[...document.querySelectorAll('table')].filter(visible).map((table,i)=>{
    const hs=[...table.querySelectorAll('th,[role="columnheader"]')].filter(visible);
    const names=hs.map(h=>headerMeta(h).label);
    return {index:i,headerCount:hs.length,score:names.filter(n=>Object.values(patterns).some(re=>re.test(n))).length,
      headers:hs.slice(0,32).map(headerMeta)};
  }).filter(t=>t.score>=2).sort((a,b)=>b.score-a.score).slice(0,2);
  return {columns,lineTables,
    tableCount:roots.reduce((n,r)=>n+r.querySelectorAll('table').length,0),
    gridCount:roots.reduce((n,r)=>n+r.querySelectorAll('[role="grid"],[role="treegrid"]').length,0),
    iframeCount:roots.reduce((n,r)=>n+r.querySelectorAll('iframe').length,0),
    shadowRootCount:roots.length-1,visibleHeaderCount:headers.length,
    visibleEditorCount:editors.length,
    visibleCellCount:all.filter(e=>e.matches('[role="gridcell"],[role="cell"]')).length};
}
document.getElementById('columns').onclick=async()=>{
  try {
    const t=await tab();
    if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC Sales Quote');
    const frames=await chrome.scripting.executeScript({
      target:{tabId:t.id,allFrames:true},
      func:probeBcFrame
    });
    const safe={
      ok:true,schema:'roxy-bc-column-structure-v4',mode:'read_only',
      inspectedFrameCount:frames.length,
      frames:frames.map(({frameId,result})=>({frameId,...result})),
      note:'每个可访问框架单独诊断。仅包含可能的 Lines 表头文字与列索引，不包含单元格内容、网址或输入值；请分享前检查自定义表头是否敏感。'
    };
    await navigator.clipboard.writeText(JSON.stringify(safe,null,2));
    set('已复制 '+frames.length+' 个可访问框架的匿名结构诊断。请粘贴到聊天中。');
  }catch(e){set('列结构诊断失败：'+e.message)}
};
