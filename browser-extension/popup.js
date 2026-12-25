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

// Copy only allowlisted structural metadata; no BC cell content or values.
document.getElementById('columns').onclick=async()=>{
  try {
    const t=await tab();
    if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC Sales Quote');
    const r=await sendBcMessage(t,{type:'ROXY_BC_COLUMNS'});
    if(!r?.ok)throw Error(r?.error||'诊断失败');
    await navigator.clipboard.writeText(JSON.stringify(r,null,2));
    set('已复制 Type、No.、Quantity、Unit of Measure 的匿名结构诊断。请粘贴到聊天中。');
  }catch(e){set('列结构诊断失败：'+e.message)}
};
