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

// Run a self-contained read-only probe in each permitted frame. No values, URLs or page text exported.
function probeBcFrame() {
  const norm=v=>String(v||'').replace(/\s+/g,' ').trim().toLowerCase();
  const patterns={
    type:/^(type|类型)$/,
    item:/^(no[.]?|number|item +no[.]?|item +number|商品编号)$/,
    quantity:/^(quantity|qty[.]?|数量)$/,
    unit:/^(unit +of +measure( +code)?|uom|单位)$/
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


// Highlight only the matching column header and first row cell; never focus, click, type or save.
function locateBcLineColumns() {
  const norm=v=>String(v||'').replace(/\s+/g,' ').trim().toLowerCase();
  const wanted={
    type:['type','类型'],
    item:['no.','no','item no.','item number','商品编号'],
    quantity:['quantity','qty.','数量'],
    unit:['unit of measure code','unit of measure','uom','单位']
  };
  const tables=[...document.querySelectorAll('table')];
  const diagnostics=[];
  const candidates=[];
  for(const [index,table] of tables.entries()){
    const heads=[...table.querySelectorAll('th,[role="columnheader"]')];
    const fields={},counts={};
    for(const [key,labels] of Object.entries(wanted)){
      const matches=heads.filter(h=>labels.includes(norm(h.getAttribute('aria-label')||h.textContent)));
      // Restrict to the physical TH in this table's own header row, not nested tables.
      const direct=matches.map(h=>h.closest('th')||h).filter(h=>h.closest('table')===table);
      const unique=[...new Set(direct)];
      const expected={type:2,item:4,quantity:8,unit:9};
      const atExpected=unique.filter(h=>h.cellIndex===expected[key]);
      counts[key]=unique.length;
      // Include indices only, never business data.
      if(!('indices' in counts))counts.indices={};
      counts.indices[key]=unique.map(h=>Number.isInteger(h.cellIndex)?h.cellIndex:null);
      if(atExpected.length===1)fields[key]=atExpected[0];
    }
    const score=Object.keys(fields).length;
    diagnostics.push({tableIndex:index,score,counts,headerCount:heads.length});
    if(score===4)candidates.push({table,index,fields});
  }
  if(candidates.length!==1)return {found:false,matchedTableCount:candidates.length,
    diagnostics:diagnostics.filter(d=>d.score>0).slice(0,8),readOnly:true};
  const {table,index,fields}=candidates[0];
  const positions={};
  const firstRow=[...table.querySelectorAll('tr')].find(tr=>tr.querySelector('td'));
  for(const [key,head] of Object.entries(fields)){
    const column=head.cellIndex;
    const cell=firstRow?.cells?.[column]||null;
    head.style.outline='3px solid #e0a100';
    positions[key]={cellIndex:column,firstRowCellFound:!!cell,
      firstRowEditorCount:cell?.querySelectorAll('input,textarea,[role="textbox"],[role="combobox"]')?.length||0};
  }
  return {found:true,tableIndex:index,positions,readOnly:true};
}
document.getElementById('locate').onclick=async()=>{
  set('正在检查 BC Lines 表格（只读）…');
  try{
    const t=await tab();
    if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC Sales Quote');
    const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:locateBcLineColumns});
    const matches=frames.filter(f=>f.result?.found);
    if(matches.length!==1){
      const details=frames.map(f=>({frameId:f.frameId,...f.result}));
      const diagnostic=JSON.stringify({schema:'roxy-bc-locator-debug-v2',mode:'read_only',frames:details},null,2);
      set('定位未成功，诊断结果：\n'+diagnostic);
      try{await navigator.clipboard.writeText(diagnostic)}catch(_){}
      return;
    }
    const result={schema:'roxy-bc-lines-locator-v1',frameId:matches[0].frameId,...matches[0].result};
    set('已高亮四个 Lines 列表头（只读）：\n'+JSON.stringify(result,null,2));
    try{await navigator.clipboard.writeText(JSON.stringify(result,null,2))}catch(_){}
  }catch(e){set('定位失败：'+e.message)}
};


// Read-only structural inspection. No cell values, focus, clicks or edits.
function probeBcLineRows(){
  const tables=[...document.querySelectorAll('table')];
  const table=tables[4];
  if(!table)return {found:false,tableCount:tables.length};
  const headers=[...table.querySelectorAll('th')];
  const expected={type:2,item:4,quantity:8,unit:9};
  const labels={type:'type',item:'no.',quantity:'quantity',unit:'unit of measure code'};
  const norm=x=>String(x||'').trim().toLowerCase().replace(/\s+/g,' ');
  const verified=Object.entries(expected).every(([k,i])=>headers.some(h=>h.cellIndex===i&&norm(h.getAttribute('aria-label')||h.textContent)===labels[k]));
  if(!verified)return {found:false,reason:'headers_not_verified',tableCount:tables.length};
  const describe=e=>({tag:e.tagName.toLowerCase(),role:e.getAttribute('role')||null,
    cellIndex:Number.isInteger(e.cellIndex)?e.cellIndex:null,
    childCount:e.children.length,
    editorCount:e.querySelectorAll('input,textarea,select,[contenteditable="true"],[role="textbox"],[role="combobox"]').length});
  const rows=[...table.querySelectorAll('tr,[role="row"]')].filter(e=>e.closest('table')===table);
  const summary=rows.slice(0,8).map((row,i)=>{
    const cells=[...row.querySelectorAll('td,[role="gridcell"],[role="cell"]')].filter(e=>e.closest('tr,[role="row"]')===row);
    return {rowIndex:i,role:row.getAttribute('role')||null,cellCount:cells.length,
      cells:cells.slice(0,15).map(describe)};
  });
  const td=[...table.querySelectorAll('td')].filter(e=>e.closest('table')===table);
  const roles=[...table.querySelectorAll('[role="row"],[role="gridcell"],[role="cell"]')].filter(e=>e.closest('table')===table);
  const editors=[...table.querySelectorAll('input,textarea,select,[contenteditable="true"],[role="textbox"],[role="combobox"]')].filter(e=>e.closest('table')===table);
  return {found:true,tableIndex:4,headerCount:headers.length,rowCount:rows.length,tdCount:td.length,
    roleCellCount:roles.length,editorCount:editors.length,rows:summary,readOnly:true};
}
document.getElementById('rowprobe').onclick=async()=>{
  set('正在检查 Lines 商品行结构（只读）…');
  try{
    const t=await tab();
    if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC Sales Quote');
    const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:probeBcLineRows});
    const result={schema:'roxy-bc-row-structure-v1',mode:'read_only',frames:frames.map(f=>({frameId:f.frameId,...f.result}))};
    const json=JSON.stringify(result,null,2);
    set('商品行结构诊断：\n'+json);
    try{await navigator.clipboard.writeText(json)}catch(_){}
  }catch(e){set('商品行结构诊断失败：'+e.message)}
};


// Inspect nearby DOM structure without collecting text, values, IDs, or attributes containing data.
function probeBcGridContainers(){
 const tables=[...document.querySelectorAll('table')],table=tables[4];
 if(!table)return {found:false,tableCount:tables.length};
 const heads=[...table.querySelectorAll('th')];
 const expected=[2,4,8,9];
 if(!expected.every(i=>heads.some(h=>h.cellIndex===i)))return {found:false,reason:'header_guard'};
 const selector='[role="row"],[role="gridcell"],[role="cell"],tr,td,input,textarea,select,[contenteditable="true"],[role="textbox"],[role="combobox"]';
 const brief=e=>({tag:e.tagName.toLowerCase(),role:e.getAttribute('role')||null,
   childCount:e.children.length,tableCount:e.querySelectorAll('table').length,
   rows:e.querySelectorAll('[role="row"],tr').length,
   cells:e.querySelectorAll('[role="gridcell"],[role="cell"],td').length,
   editors:e.querySelectorAll('input,textarea,select,[contenteditable="true"],[role="textbox"],[role="combobox"]').length});
 const chain=[];let e=table;
 for(let depth=0;e&&depth<7;depth++,e=e.parentElement){
   const children=[...e.children].slice(0,12).map(brief);
   chain.push({depth,self:brief(e),children});
 }
 const siblings=[...table.parentElement?.children||[]].slice(0,12).map(brief);
 return {found:true,readOnly:true,tableIndex:4,chain,siblings,
  note:'Only element tags, roles and counts; no content, values or identifiers.'};
}
document.getElementById('gridprobe').onclick=async()=>{
 set('正在检查 Lines 网格容器（只读）…');
 try{
  const t=await tab();
  if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC Sales Quote');
  const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:probeBcGridContainers});
  const result={schema:'roxy-bc-grid-container-v1',mode:'read_only',frames:frames.map(f=>({frameId:f.frameId,...f.result}))};
  const json=JSON.stringify(result,null,2);
  set('网格结构结果：\n'+json);
  try{await navigator.clipboard.writeText(json)}catch(_){}
 }catch(e){set('网格结构检查失败：'+e.message)}
};


// Map data row/cell indices inside the verified Lines grid; never inspect field values.
function probeBcGridRows(){
 const table=[...document.querySelectorAll('table')][4];
 const grid=table?.closest('[role="grid"]');
 if(!table||!grid)return {found:false,reason:'verified_grid_missing'};
 const norm=v=>String(v||'').trim().toLowerCase().replace(/\s+/g,' ');
 const labels={2:'type',4:'no.',8:'quantity',9:'unit of measure code'};
 const heads=[...table.querySelectorAll('th')];
 if(!Object.entries(labels).every(([index,label])=>heads.some(h=>h.cellIndex===Number(index)&&norm(h.getAttribute('aria-label')||h.textContent)===label)))
   return {found:false,reason:'header_guard'};
 const rowEls=[...grid.querySelectorAll('[role="row"]')].filter(e=>!table.contains(e));
 const rows=rowEls.slice(0,6).map((row,i)=>{
  const cells=[...row.querySelectorAll('[role="gridcell"],[role="cell"],td')].filter(c=>c.closest('[role="row"]')===row);
  return {rowIndex:i,cellCount:cells.length,
   cells:cells.slice(0,40).map((cell,j)=>({
    ordinal:j,role:cell.getAttribute('role')||null,tag:cell.tagName.toLowerCase(),
    ariaColIndex:cell.getAttribute('aria-colindex')||null,
    cellIndex:Number.isInteger(cell.cellIndex)?cell.cellIndex:null,
    editorCount:cell.querySelectorAll('input,textarea,select,[contenteditable="true"],[role="textbox"],[role="combobox"]').length
   }))};
 });
 return {found:true,readOnly:true,rowCount:rowEls.length,rows};
}
document.getElementById('rowmap').onclick=async()=>{
 set('正在映射 BC Lines 数据行（只读）…');
 try{
  const t=await tab();
  if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC Sales Quote');
  const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:probeBcGridRows});
  const result={schema:'roxy-bc-row-map-v1',mode:'read_only',frames:frames.map(f=>({frameId:f.frameId,...f.result}))};
  const json=JSON.stringify(result,null,2);
  set('商品行列映射：\n'+json);
  try{await navigator.clipboard.writeText(json)}catch(_){}
 }catch(e){set('商品行映射失败：'+e.message)}
};


// Inspect only target controls' structural attributes, never values or text.
function probeBcTargetEditors(){
 const table=[...document.querySelectorAll('table')][4],grid=table?.closest('[role="grid"]');
 if(!table||!grid)return {found:false,reason:'grid_missing'};
 const headers=[...table.querySelectorAll('th')];
 const norm=v=>String(v||'').trim().toLowerCase().replace(/\s+/g,' ');
 const fields={type:[2,'type'],item:[4,'no.'],quantity:[8,'quantity'],unit:[9,'unit of measure code']};
 if(!Object.values(fields).every(([i,label])=>headers.some(h=>h.cellIndex===i&&norm(h.getAttribute('aria-label')||h.textContent)===label)))
  return {found:false,reason:'header_guard'};
 const rows=[...grid.querySelectorAll('[role="row"]')].filter(r=>!table.contains(r));
 const dataRows=rows.filter(r=>[...r.querySelectorAll('td')].filter(c=>c.closest('[role="row"]')===r).length===63);
 const selector='input,textarea,select,[contenteditable="true"],[role="textbox"],[role="combobox"]';
 return {found:true,readOnly:true,dataRowCount:dataRows.length,rows:dataRows.slice(0,3).map((row,rowIndex)=>{
  const cells=[...row.querySelectorAll('td')].filter(c=>c.closest('[role="row"]')===row);
  const targets={};
  for(const [key,[index]] of Object.entries(fields)){
   const cell=cells.find(c=>c.cellIndex===index);
   const editors=cell?[...cell.querySelectorAll(selector)]:[];
   targets[key]={cellFound:!!cell,editorCount:editors.length,editors:editors.slice(0,3).map(e=>({
    tag:e.tagName.toLowerCase(),type:e.tagName==='INPUT'?e.type:null,role:e.getAttribute('role')||null,
    disabled:!!e.disabled,readOnly:!!e.readOnly,contentEditable:e.getAttribute('contenteditable')||null,
    visible:!!(e.getClientRects().length),ariaExpanded:e.getAttribute('aria-expanded')||null
   }))};
  }
  return {rowIndex,targets};
 })};
}
document.getElementById('editormap').onclick=async()=>{
 set('正在检查四列输入控件（只读）…');
 try{
  const t=await tab();
  if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC Sales Quote');
  const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:probeBcTargetEditors});
  const result={schema:'roxy-bc-target-editors-v1',mode:'read_only',frames:frames.map(f=>({frameId:f.frameId,...f.result}))};
  const json=JSON.stringify(result,null,2);
  set('四列输入控件结构：\n'+json);
  try{await navigator.clipboard.writeText(json)}catch(_){}
 }catch(e){set('输入控件检查失败：'+e.message)}
};


// Safe preflight: locate a single editable row and validate four real inputs.
// This function does not read values or dispatch any events.
function preflightBcEditableRow(){
 const table=[...document.querySelectorAll('table')][4],grid=table?.closest('[role="grid"]');
 if(!table||!grid)return {ready:false,reason:'grid_missing',readOnly:true};
 const norm=v=>String(v||'').trim().toLowerCase().replace(/\s+/g,' ');
 const columns={type:[2,'type'],item:[4,'no.'],quantity:[8,'quantity'],unit:[9,'unit of measure code']};
 const headers=[...table.querySelectorAll('th')];
 if(!Object.values(columns).every(([i,label])=>headers.some(h=>h.cellIndex===i&&norm(h.getAttribute('aria-label')||h.textContent)===label)))
  return {ready:false,reason:'header_guard',readOnly:true};
 const rows=[...grid.querySelectorAll('[role="row"]')].filter(r=>!table.contains(r));
 const candidates=[];
 for(const row of rows){
  const cells=[...row.querySelectorAll('td')].filter(c=>c.closest('[role="row"]')===row);
  if(cells.length!==63)continue;
  const inputs={};
  let valid=true;
  for(const [key,[index]] of Object.entries(columns)){
   const cell=cells.find(c=>c.cellIndex===index);
   const matches=cell?[...cell.querySelectorAll('input')].filter(e=>e.type==='text'&&!e.disabled&&!e.readOnly&&e.getClientRects().length>0):[];
   if(matches.length!==1){valid=false;break}
   inputs[key]=matches[0];
  }
  if(valid)candidates.push({row,inputs});
 }
 if(candidates.length!==1)return {ready:false,reason:'editable_row_not_unique',candidateCount:candidates.length,readOnly:true};
 const roles=Object.fromEntries(Object.entries(candidates[0].inputs).map(([k,e])=>[k,e.getAttribute('role')||null]));
 const expected={type:'combobox',item:'combobox',quantity:'textbox',unit:'combobox'};
 if(!Object.entries(expected).every(([k,role])=>roles[k]===role))
  return {ready:false,reason:'editor_role_mismatch',roles,readOnly:true};
 return {ready:true,readOnly:true,editableRowCount:1,fields:roles,
  note:'No values read, no input, focus, click or save.'};
}
document.getElementById('preflight').onclick=async()=>{
 set('正在验证可编辑商品行（不填写）…');
 try{
  const t=await tab();
  if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC Sales Quote');
  const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:preflightBcEditableRow});
  const ready=frames.filter(f=>f.result?.ready);
  const result={schema:'roxy-bc-editable-row-preflight-v1',mode:'read_only',
   ready:ready.length===1,frames:frames.map(f=>({frameId:f.frameId,...f.result}))};
  const json=JSON.stringify(result,null,2);
  set('可编辑行预检：\n'+json);
  try{await navigator.clipboard.writeText(json)}catch(_){}
 }catch(e){set('可编辑行预检失败：'+e.message)}
};


// Final read-only readiness gate: cart snapshot + unique BC editable row.
document.getElementById('workflowpreview').onclick=async()=>{
 set('正在生成只读订单流程预览…');
 try{
  const {cart}=await chrome.storage.session.get('cart');
  if(!cart?.ok||!Array.isArray(cart.lines)||cart.lines.length===0)
   throw Error('请先从 Roxy Catalog 读取非空购物车');
  const t=await tab();
  if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC Sales Quote');
  const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:preflightBcEditableRow});
  const matches=frames.filter(f=>f.result?.ready);
  const result={schema:'roxy-bc-workflow-preview-v1',mode:'read_only',
   ready:matches.length===1,cartRowCount:cart.lines.length,
   editableFrameCount:matches.length,fieldCount:matches.length===1?4:0,
   nextStep:'Test field interaction only on a separately authorized non-production quote.',
   noWritesPerformed:true};
  set('订单流程预览：\n'+JSON.stringify(result,null,2));
 }catch(e){set('预览失败：'+e.message)}
};


// Explicitly authorized, single-field test on Q00000109 only.
// Never blurs, presses Enter/Tab, saves, submits, or navigates.
function writeOneBcTestField(field,value){
 const quote='Q00000109';
 const visibleText=document.body?.innerText||'';
 if(!visibleText.includes(quote))return {ok:false,reason:'quote_not_visible'};
 const table=[...document.querySelectorAll('table')][4],grid=table?.closest('[role="grid"]');
 if(!table||!grid)return {ok:false,reason:'grid_missing'};
 const columns={type:[2,'type','combobox'],item:[4,'no.','combobox'],quantity:[8,'quantity','textbox'],unit:[9,'unit of measure code','combobox']};
 const norm=v=>String(v||'').trim().toLowerCase().replace(/\s+/g,' ');
 const heads=[...table.querySelectorAll('th')];
 if(!Object.values(columns).every(([i,label])=>heads.some(h=>h.cellIndex===i&&norm(h.getAttribute('aria-label')||h.textContent)===label)))
  return {ok:false,reason:'header_guard'};
 const rows=[...grid.querySelectorAll('[role="row"]')].filter(r=>!table.contains(r));
 const candidates=[];
 for(const row of rows){
  const cells=[...row.querySelectorAll('td')].filter(c=>c.closest('[role="row"]')===row);
  if(cells.length!==63)continue;
  const inputs={};let valid=true;
  for(const [key,[i,,role]] of Object.entries(columns)){
   const cell=cells.find(c=>c.cellIndex===i);
   const list=cell?[...cell.querySelectorAll('input')].filter(e=>e.type==='text'&&!e.disabled&&!e.readOnly&&e.getClientRects().length>0&&e.getAttribute('role')===role):[];
   if(list.length!==1){valid=false;break}inputs[key]=list[0];
  }
  if(valid)candidates.push(inputs);
 }
 if(candidates.length!==1)return {ok:false,reason:'editable_row_not_unique',count:candidates.length};
 const input=candidates[0][field];
 if(!input)return {ok:false,reason:'invalid_field'};
 // Avoid overwriting existing content; do not export its value.
 if(input.value.trim()!=='')return {ok:false,reason:'field_not_empty'};
 const nativeSetter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set;
 if(!nativeSetter)return {ok:false,reason:'native_setter_missing'};
 nativeSetter.call(input,value);
 input.dispatchEvent(new Event('input',{bubbles:true}));
 return {ok:true,field,action:'input_event_only',noSave:true,noSubmit:true};
}
document.getElementById('singlewrite').onclick=async()=>{
 try{
  const t=await tab();
  if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('必须打开 BC Q00000109');
  const field=document.getElementById('testfield').value;
  const value=document.getElementById('testvalue').value.trim();
  if(!value||value.length>60)throw Error('请输入 1–60 字符的测试值');
  if(!confirm('确认在生产报价单 Q00000109 的当前空白商品行填写 '+field+'？仅触发输入事件，不提交、不转换订单。'))return;
  const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:writeOneBcTestField,args:[field,value]});
  const successes=frames.filter(f=>f.result?.ok);
  set(JSON.stringify({schema:'roxy-bc-single-field-write-v1',successCount:successes.length,
   frames:frames.map(f=>({frameId:f.frameId,...f.result}))},null,2));
 }catch(e){set('单字段测试未执行：'+e.message)}
};


// Read-only BC lookup inspector. Does not click, focus, type or read other business fields.
function inspectBcItemLookup(expected){
 const quote='Q00000109';
 if(!(document.body?.innerText||'').includes(quote))return {ok:false,reason:'quote_not_visible'};
 const norm=s=>String(s||'').trim().replace(/\\s+/g,' ').toUpperCase();
 const selectors=['[role="listbox"]','[role="option"]','[role="grid"] [role="row"]','[role="dialog"]'];
 const visible=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
 const nodes=[...new Set(selectors.flatMap(s=>[...document.querySelectorAll(s)]))].filter(visible);
 const options=nodes.filter(e=>e.matches('[role="option"]')||e.closest('[role="listbox"]')&&e.matches('[role="row"]'));
 const exact=options.filter(e=>norm(e.textContent)===norm(expected));
 const containing=options.filter(e=>norm(e.textContent).includes(norm(expected)));
 return {ok:true,schema:'roxy-bc-lookup-inspect-v1',mode:'read_only',
  visibleListboxCount:nodes.filter(e=>e.matches('[role="listbox"]')).length,
  visibleOptionCount:options.length,exactMatchCount:exact.length,containingMatchCount:containing.length,
  visibleDialogCount:nodes.filter(e=>e.matches('[role="dialog"]')).length,
  sampleOptionRoles:options.slice(0,5).map(e=>({tag:e.tagName.toLowerCase(),role:e.getAttribute('role'),
   hasAriaSelected:e.hasAttribute('aria-selected'),hasDataId:e.hasAttribute('data-id')})),
  note:'No option text or business field values exported. No interaction performed.'};
}
document.getElementById('lookupprobe').onclick=async()=>{
 try{
  const t=await tab();
  if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC 报价单');
  const expected=document.getElementById('lookupvalue').value.trim();
  if(!/^[A-Za-z0-9._-]{1,40}$/.test(expected))throw Error('请输入有效的商品编号');
  const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:inspectBcItemLookup,args:[expected]});
  set(JSON.stringify({schema:'roxy-bc-lookup-frames-v1',frames:frames.map(f=>({frameId:f.frameId,...f.result}))},null,2));
 }catch(e){set('下拉检查失败：'+e.message)}
};


// Structural probe for BC's non-ARIA item dropdown, read-only.
function inspectBcLookupStructure(){
 if(!(document.body?.innerText||'').includes('Q00000109'))return {ok:false,reason:'quote_not_visible'};
 const visible=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
 const grids=[...document.querySelectorAll('table,[role="grid"],[role="listbox"],[role="dialog"]')].filter(visible);
 const tables=grids.filter(e=>e.tagName==='TABLE');
 const candidates=tables.map((t,i)=>{
  const headers=[...t.querySelectorAll('th')].map(h=>(h.innerText||h.textContent||'').trim().toLowerCase());
  const rows=[...t.querySelectorAll('tr')];
  const cells=rows.slice(0,8).map(r=>[...r.children].filter(c=>/^(TD|TH)$/.test(c.tagName)).length);
  return {index:i,headerCount:headers.length,rowCount:rows.length,
   hasItemNoHeader:headers.some(x=>x==='no.'||x.startsWith('no.')),
   hasDescriptionHeader:headers.some(x=>x.includes('description')),
   hasBaseUomHeader:headers.some(x=>x.includes('base unit of measure')),
   columnCounts:cells,role:t.getAttribute('role')||null,
   parentRole:t.parentElement?.getAttribute('role')||null};
 });
 return {ok:true,schema:'roxy-bc-lookup-structure-v2',mode:'read_only',
  visibleTableCount:tables.length,visibleGridCount:grids.filter(e=>e.getAttribute('role')==='grid').length,
  candidateTables:candidates.filter(x=>x.hasItemNoHeader&&x.hasDescriptionHeader).slice(0,8),
  note:'No item numbers, descriptions, prices, customer data or field values read or exported; no interaction.'};
}
document.getElementById('lookupstructure').onclick=async()=>{
 try{
  const t=await tab();
  if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC 报价单');
  const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:inspectBcLookupStructure});
  set(JSON.stringify({schema:'roxy-bc-lookup-structure-frames-v2',frames:frames.map(f=>({frameId:f.frameId,...f.result}))},null,2));
 }catch(e){set('下拉结构检查失败：'+e.message)}
};


// Inspect lookup row structure beneath the independently rendered 7-column header.
function inspectBcLookupRows(){
 if(!(document.body?.innerText||'').includes('Q00000109'))return {ok:false,reason:'quote_not_visible'};
 const visible=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
 const tables=[...document.querySelectorAll('table')].filter(visible);
 const norm=s=>String(s||'').trim().toLowerCase().replace(/\\s+/g,' ');
 const matches=tables.filter(t=>{
  const hs=[...t.querySelectorAll('th')].map(h=>norm(h.textContent));
  return hs.length===7&&hs.some(h=>h==='no.')&&hs.some(h=>h.includes('description'))&&hs.some(h=>h.includes('base unit of measure'));
 });
 return {ok:true,schema:'roxy-bc-lookup-rows-v3',mode:'read_only',headerTableCount:matches.length,
  candidates:matches.slice(0,3).map(t=>{
   const ancestors=[];let n=t;
   for(let depth=0;n&&depth<5;depth++,n=n.parentElement){
    const rows=[...n.querySelectorAll('[role="row"]')];
    ancestors.push({depth,tag:n.tagName.toLowerCase(),role:n.getAttribute('role'),
     rowCount:rows.length,rowCellCounts:rows.slice(0,8).map(r=>r.querySelectorAll('td').length),
     tableCount:n.querySelectorAll('table').length,
     clickableCount:n.querySelectorAll('a,button,[role="button"],[tabindex]').length});
   }
   return {ancestors};
  }),
  note:'Structural counts only. No product text or values exported. No clicks or changes.'};
}
document.getElementById('lookuprows').onclick=async()=>{
 try{
  const t=await tab();
  if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC 报价单');
  const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:inspectBcLookupRows});
  set(JSON.stringify({schema:'roxy-bc-lookup-row-frames-v3',frames:frames.map(f=>({frameId:f.frameId,...f.result}))},null,2));
 }catch(e){set('商品行结构检查失败：'+e.message)}
};


// Exact item-number matching within BC's separate lookup grid; never clicks.
function matchBcLookupItem(expected){
 if(!(document.body?.innerText||'').includes('Q00000109'))return {ok:false,reason:'quote_not_visible'};
 const norm=s=>String(s||'').trim().toUpperCase();
 const visible=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
 const headers=[...document.querySelectorAll('table')].filter(visible).filter(t=>{
  const hs=[...t.querySelectorAll('th')].map(h=>norm(h.textContent));
  return hs.length===7&&hs.some(h=>h==='NO.')&&hs.some(h=>h.includes('DESCRIPTION'))&&hs.some(h=>h.includes('BASE UNIT OF MEASURE'));
 });
 if(headers.length!==1)return {ok:false,reason:'lookup_header_not_unique',headerCount:headers.length};
 const grid=headers[0].closest('[role="grid"]');
 if(!grid)return {ok:false,reason:'lookup_grid_missing'};
 const hs=[...headers[0].querySelectorAll('th')];
 const noIndex=hs.find(h=>norm(h.textContent)==='NO.')?.cellIndex;
 if(!Number.isInteger(noIndex))return {ok:false,reason:'item_column_missing'};
 const rows=[...grid.querySelectorAll('[role="row"]')].filter(r=>!headers[0].contains(r));
 const data=rows.map(r=>({r,cells:[...r.querySelectorAll('td')].filter(c=>c.closest('[role="row"]')===r)})).filter(x=>x.cells.length===7&&visible(x.r));
 const matches=data.filter(x=>norm(x.cells.find(c=>c.cellIndex===noIndex)?.textContent)===norm(expected));
 return {ok:true,schema:'roxy-bc-lookup-exact-match-v4',mode:'read_only',
  dataRowCount:data.length,matchCount:matches.length,uniqueMatch:matches.length===1,
  matchCellIndex:noIndex,matchClickableCount:matches.length===1?matches[0].cells[noIndex]?.querySelectorAll('a,button,[role="button"],[tabindex]').length:0,
  note:'Only requested item number compared locally. No other product values exported. No click, focus, input or save.'};
}
document.getElementById('lookupmatch').onclick=async()=>{
 try{
  const t=await tab();
  if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC 报价单');
  const expected=document.getElementById('lookupvalue').value.trim();
  if(!/^[A-Za-z0-9._-]{1,40}$/.test(expected))throw Error('请输入有效商品编号');
  const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:matchBcLookupItem,args:[expected]});
  set(JSON.stringify({schema:'roxy-bc-lookup-exact-match-frames-v4',frames:frames.map(f=>({frameId:f.frameId,...f.result}))},null,2));
 }catch(e){set('精确匹配检查失败：'+e.message)}
};


// Explicitly authorized single item selection in Q00000109, no order actions.
function selectBcLookupItem(expected){
 const norm=s=>String(s||'').trim().toUpperCase();
 const visible=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
 if(!(document.body?.innerText||'').includes('Q00000109'))return {ok:false,reason:'quote_not_visible'};
 const headers=[...document.querySelectorAll('table')].filter(visible).filter(t=>{
  const hs=[...t.querySelectorAll('th')].map(h=>norm(h.textContent));
  return hs.length===7&&hs.some(h=>h==='NO.')&&hs.some(h=>h.includes('DESCRIPTION'))&&hs.some(h=>h.includes('BASE UNIT OF MEASURE'));
 });
 if(headers.length!==1)return {ok:false,reason:'lookup_header_not_unique',count:headers.length};
 const grid=headers[0].closest('[role="grid"]');
 const index=[...headers[0].querySelectorAll('th')].find(h=>norm(h.textContent)==='NO.')?.cellIndex;
 if(!grid||!Number.isInteger(index))return {ok:false,reason:'lookup_grid_invalid'};
 const rows=[...grid.querySelectorAll('[role="row"]')].filter(r=>!headers[0].contains(r)&&visible(r));
 const matches=rows.map(r=>({r,cells:[...r.querySelectorAll('td')].filter(c=>c.closest('[role="row"]')===r)}))
  .filter(x=>x.cells.length===7&&norm(x.cells.find(c=>c.cellIndex===index)?.textContent)===norm(expected));
 if(matches.length!==1)return {ok:false,reason:'item_match_not_unique',count:matches.length};
 const cell=matches[0].cells.find(c=>c.cellIndex===index);
 const targets=[...cell.querySelectorAll('a,button,[role="button"],[tabindex]')].filter(visible);
 if(targets.length!==1)return {ok:false,reason:'click_target_not_unique',count:targets.length};
 const target=targets[0];
 if(!cell.contains(target)||norm(target.textContent)!==norm(expected))
  return {ok:false,reason:'click_target_text_mismatch'};
 target.click();
 return {ok:true,schema:'roxy-bc-lookup-select-v1',itemMatched:true,clickDispatched:true,
  bcValidationNotConfirmed:true,noSubmit:true,noMakeOrder:true};
}
document.getElementById('lookupselect').onclick=async()=>{
 try{
  const t=await tab();
  if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC 报价单');
  const expected=document.getElementById('lookupvalue').value.trim();
  if(!/^[A-Za-z0-9._-]{1,40}$/.test(expected))throw Error('请输入有效商品编号');
  if(!confirm('生产报价单 Q00000109：仅在当前展开的商品列表中精确选择 '+expected+'。可能立即自动保存商品行。确认执行？'))return;
  const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:selectBcLookupItem,args:[expected]});
  set(JSON.stringify({schema:'roxy-bc-lookup-select-frames-v1',
   successCount:frames.filter(f=>f.result?.ok).length,frames:frames.map(f=>({frameId:f.frameId,...f.result}))},null,2));
 }catch(e){set('选择商品失败：'+e.message)}
};


// Single controlled selection attempt using pointer/mouse event sequence.
// BC may ignore synthetic events; postcondition checks distinguish dispatch from acceptance.
async function selectBcLookupWithVerification(expected){
 const norm=s=>String(s||'').trim().toUpperCase();
 const visible=e=>!!e?.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
 if(!(document.body?.innerText||'').includes('Q00000109'))return {ok:false,reason:'quote_not_visible'};
 const tables=[...document.querySelectorAll('table')].filter(visible);
 const lookup=tables.filter(t=>{
  const hs=[...t.querySelectorAll('th')].map(h=>norm(h.textContent));
  return hs.length===7&&hs.includes('NO.')&&hs.some(h=>h.includes('DESCRIPTION'))&&hs.some(h=>h.includes('BASE UNIT OF MEASURE'));
 });
 if(lookup.length!==1)return {ok:false,reason:'lookup_not_unique',count:lookup.length};
 const grid=lookup[0].closest('[role="grid"]');
 const index=[...lookup[0].querySelectorAll('th')].find(h=>norm(h.textContent)==='NO.')?.cellIndex;
 if(!grid||!Number.isInteger(index))return {ok:false,reason:'lookup_invalid'};
 const matches=[...grid.querySelectorAll('[role="row"]')].filter(visible).map(row=>{
  const cells=[...row.querySelectorAll('td')].filter(c=>c.closest('[role="row"]')===row);
  return {row,cells};
 }).filter(x=>x.cells.length===7&&norm(x.cells.find(c=>c.cellIndex===index)?.textContent)===norm(expected));
 if(matches.length!==1)return {ok:false,reason:'match_not_unique',count:matches.length};
 const cell=matches[0].cells.find(c=>c.cellIndex===index);
 const targets=[...cell.querySelectorAll('a,button,[role="button"],[tabindex]')].filter(visible);
 if(targets.length!==1||norm(targets[0].textContent)!==norm(expected))return {ok:false,reason:'target_invalid'};
 // Only proceed if the quote's editable line is blank, never overwrite an existing item.
 const quoteTables=tables.filter(t=>t.querySelectorAll('th').length===63);
 if(quoteTables.length!==1)return {ok:false,reason:'quote_header_not_unique'};
 const quoteGrid=quoteTables[0].closest('[role="grid"]');
 const editable=[...quoteGrid.querySelectorAll('[role="row"]')].map(r=>[...r.querySelectorAll('td')].filter(c=>c.closest('[role="row"]')===r))
  .filter(c=>c.length===63&&c.some(x=>x.cellIndex===4&&[...x.querySelectorAll('input')].some(i=>i.type==='text'&&!i.readOnly&&!i.disabled)));
 if(editable.length!==1)return {ok:false,reason:'editable_row_not_unique',count:editable.length};
 const itemCell=editable[0].find(c=>c.cellIndex===4);
 const input=itemCell?.querySelector('input[type="text"]');
 if(!input||input.value.trim())return {ok:false,reason:'item_field_not_empty'};
 const target=targets[0],rect=target.getBoundingClientRect();
 const opts={bubbles:true,cancelable:true,composed:true,clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2,button:0,buttons:1};
 try{
  if(typeof PointerEvent==='function')target.dispatchEvent(new PointerEvent('pointerdown',{...opts,pointerId:1,pointerType:'mouse',isPrimary:true}));
  target.dispatchEvent(new MouseEvent('mousedown',opts));
  if(typeof PointerEvent==='function')target.dispatchEvent(new PointerEvent('pointerup',{...opts,buttons:0,pointerId:1,pointerType:'mouse',isPrimary:true}));
  target.dispatchEvent(new MouseEvent('mouseup',{...opts,buttons:0}));
  target.dispatchEvent(new MouseEvent('click',{...opts,buttons:0}));
 }catch(e){return {ok:false,reason:'event_dispatch_error'};}
 await new Promise(resolve=>setTimeout(resolve,900));
 // Read only the expected line's No. and Description after the attempted selection.
 const itemText=norm(itemCell.textContent);
 const numberAccepted=norm(input.value)===norm(expected)||itemText===norm(expected);
 const descCell=editable[0].find(c=>c.cellIndex===5);
 const descriptionLoaded=!!descCell?.textContent?.trim()&&!descCell.textContent.includes('*');
 return {ok:numberAccepted&&descriptionLoaded,schema:'roxy-bc-lookup-verified-selection-v2',
  eventSequenceDispatched:true,numberAccepted,descriptionLoaded,
  reason:numberAccepted&&descriptionLoaded?'verified':'bc_selection_not_verified',
  noSubmit:true,noMakeOrder:true};
}
document.getElementById('lookupselectverified').onclick=async()=>{
 try{
  const t=await tab();
  if(new URL(t.url).hostname!=='businesscentral.dynamics.com')throw Error('请打开 BC 报价单');
  const expected=document.getElementById('lookupvalue').value.trim();
  if(!/^[A-Za-z0-9._-]{1,40}$/.test(expected))throw Error('商品编号格式不正确');
  if(!confirm('确认仅在 Q00000109 的空白商品行尝试选择 '+expected+' 一次？BC 可能自动保存。'))return;
  const frames=await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},func:selectBcLookupWithVerification,args:[expected]});
  set(JSON.stringify({schema:'roxy-bc-lookup-verified-frames-v2',frames:frames.map(f=>({frameId:f.frameId,...f.result}))},null,2));
 }catch(e){set('选择验证失败：'+e.message)}
};
