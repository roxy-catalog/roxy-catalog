'use strict';
const status=document.getElementById('status');
const installedVersion=chrome.runtime.getManifest().version;
document.getElementById('extensionHeading').textContent='Roxy → BC 订单助手 v'+installedVersion;
const reviewId=new URLSearchParams(location.search).get('review');
const reviewMode=!!reviewId;
const set=t=>status.textContent=t;
async function tab(){const [t]=await chrome.tabs.query({active:true,currentWindow:true});if(!t?.id)throw Error('找不到当前标签页');return t;}

function catalogUrl(value) {
  const url = new URL(value);
  return (url.origin === 'https://roxy-catalog.github.io' && url.pathname.startsWith('/roxy-catalog/')) ||
    (url.origin === 'https://raw.githack.com' && url.pathname.startsWith('/roxy-catalog/roxy-catalog/'));
}

document.getElementById('capture').onclick = async () => {
  try {
    const current = await tab();
    const candidates = (await chrome.tabs.query({ currentWindow: true })).filter(item => item.url && catalogUrl(item.url));
    const source = catalogUrl(current.url) ? current : candidates.length === 1 ? candidates[0] : null;
    if (!source) throw Error('请切到准备好的 Roxy Catalog，再点读取。');
    let result;
    try { result = await chrome.tabs.sendMessage(source.id, { type: 'ROXY_CATALOG_CAPTURE' }); }
    catch {
      await chrome.scripting.executeScript({ target: { tabId: source.id }, files: ['catalog.js'] });
      result = await chrome.tabs.sendMessage(source.id, { type: 'ROXY_CATALOG_CAPTURE' });
    }
    if (!result?.ok) throw Error(result?.error || '无法读取购物车。');
    await chrome.storage.session.set({ cart: { ...result, captureId: crypto.randomUUID() } });
    set('购物车已读取。请在 BC 标签页开始填写。');
    await render();
  } catch (error) { set('读取失败：' + error.message); }
};
const start = document.getElementById('start');
const stop = document.getElementById('stop');
const confirmWrite = document.getElementById('confirm');
const preview = document.getElementById('preview');
const summary = document.getElementById('cartSummary');
const runOutput = document.getElementById('runOutput');
const kind = document.getElementById('kind'), orderNumber = document.getElementById('orderNumber');
const orderLabel = document.getElementById('orderLabel'), documentTarget = document.getElementById('documentTarget');
const createOutput=document.getElementById('createOutput'), unlock=document.getElementById('unlock');
if(reviewMode){
  document.body.style.width='min(620px, calc(100% - 40px))';document.body.style.margin='24px auto';
  document.getElementById('extensionHeading').textContent='确认 BC 销售订单';
  kind.value='create';document.getElementById('capture').hidden=true;
  kind.closest('label').hidden=true;
  document.getElementById('reviewTarget').hidden=false;
  document.getElementById('preview').style.maxHeight='250px';
  document.getElementById('diagnostic').closest('details').hidden=true;
}
let pending = false;
let captureId;
const headerPanel=document.getElementById('headerPanel'), customerKind=document.getElementById('customerKind'), shipToSelection=document.getElementById('shipToSelection'), ttStores=document.getElementById('ttStores'), ranchStore=document.getElementById('ranchStore'), storeNumber=document.getElementById('storeNumber'), poNumber=document.getElementById('poNumber'), headerPreview=document.getElementById('headerPreview');
let lastStore='';
let completedCrv;
let crvRevision='', crvInitialized=false, crvCurrent;
const crvText=document.getElementById('crvRules'), crvSave=document.getElementById('crvSave'), crvPreview=document.getElementById('crvPreview'), crvCopy=document.getElementById('crvCopy'), crvCopyCompleted=document.getElementById('crvCopyCompleted'), crvFallback=document.getElementById('crvFallback');

const stages = {
  foreground: '等待 BC 回到前台', preflight: '预检', empty_row: '寻找空白行', type: '检查商品类型', item_lookup: '查找商品',
  selection: '核对商品选择', project:'核对 CRV-GL 项目代码', unit: '核对单位', quantity: '填写并校验数量', readback: '读取 BC 已保存的商品行', verified: '当前行已核对', done: '填写完成'
};

async function render() {
  const { cart, fillReport, creationReport, oneClickReview } = await chrome.storage.session.get(['cart', 'fillReport','creationReport','oneClickReview']);
  const validReview=!reviewMode||(oneClickReview?.id===reviewId&&oneClickReview.captureId===cart?.captureId&&Date.now()-oneClickReview.createdAt<=30*60*1000);
  if(reviewMode)document.getElementById('reviewTarget').textContent=validReview?'目标：Business Central / Production / '+oneClickReview.company+'。确认后自动切到 BC，填写中请不要切换标签页。':'确认页已失效，请回到 Catalog 重新点击 BC 一键下单。';
  const {pendingCreation}=await chrome.storage.local.get('pendingCreation');
  const {crvRules=''}=await chrome.storage.local.get('crvRules');
  let crvError='';
  try {
    const revision=roxyCrv.canonical(crvRules);
    if(!crvInitialized||revision!==crvRevision){crvText.value=revision;confirmWrite.checked=false;crvInitialized=true;crvRevision=revision;}
    crvCurrent=roxyCrv.plan((cart?.lines||[]).slice(0,50),revision);
    crvError=crvCurrent.errors.join('；');
  }catch(e){crvError=e.message;crvCurrent=null;}
  const dirty=crvText.value!==crvRevision;
  crvPreview.textContent=crvError||(!cart?.ok?'请先读取购物车。':[
    ...(crvCurrent?.lines||[]).map(l=>'CRV · G/L Account '+l.account+' × '+l.quantity+' CS ('+l.sources.join('、')+')'),
    crvCurrent?.missing.length?'尚未分类 '+crvCurrent.missing.length+' 个 SKU（不会猜测 CRV）：'+crvCurrent.missing.join('、'):'',
    !crvCurrent?.lines.length?'无已配置 CRV 附加行。':(kind.value==='quote'?'报价单测试仍只填商品；CRV 需手工核对。':'已配置 CRV 将自动添加 G/L Account 行，并核对对应商品及 CRV 的 CRV-GL 项目代码；价格沿用 BC。')
  ].filter(Boolean).join('\n'));
  crvCopy.hidden=kind.value!=='quote'||!crvCurrent?.lines?.length||!!crvError||dirty;
  document.getElementById('crvConfirm').textContent=kind.value==='quote'?'（报价单 CRV 行需手工添加）':'（已配置 CRV 自动录入；未分类商品仍需核对）';
  crvText.disabled=crvSave.disabled=fillReport?.state==='running'||creationReport?.state==='running';
  const running = fillReport?.state === 'running' || creationReport?.state === 'running';
  completedCrv=fillReport?.state==='done'&&!fillReport.crvAutomatic&&fillReport.crvPlan?.lines?.length?{number:fillReport.quote,lines:fillReport.crvPlan.lines}:null;
  crvCopyCompleted.hidden=!completedCrv||running;
  if(completedCrv)crvCopyCompleted.textContent='复制 '+completedCrv.number+' 的待添加 CRV';
  createOutput.textContent = creationReport ? ['上次新建记录 · '+(creationReport.extensionVersion?'v'+creationReport.extensionVersion:'旧版'),
    '客户编号 · '+(creationReport.customer||'未知'),
    creationReport.number?'订单编号 · '+creationReport.number:'',
    creationReport.stage,creationReport.error].filter(Boolean).join('\n') : '';
  unlock.hidden = !pendingCreation || running;
  if (captureId !== cart?.captureId) {
    confirmWrite.checked = false;
    customerKind.value=roxyOrderRules.classify(cart?.customerLabel,cart?.customerNumber);
    shipToSelection.value=cart?.shipToCode||'';
    poNumber.value=cart?.poNumber||'';storeNumber.value=roxyOrderRules.storeHint(cart?.customerLabel);lastStore=storeNumber.value;
  }
  captureId = cart?.captureId;
  summary.textContent = cart?.ok ? (cart.source==='po'?'PO '+cart.poNumber+' · ':'')+'客户 ' + cart.customerNumber + (cart.customerLabel?' · '+cart.customerLabel:'') + ' · ' + cart.lines.length + ' 行 · ' + roxyOrderRules.totals(cart.lines) + (kind.value==='quote'?' · Ship-to '+(cart.shipToCode||'未指定'):'') : '尚未读取购物车';
  preview.replaceChildren();
  for (const line of (cart?.lines || []).slice(0, 50)) {
    const row = document.createElement('li');
    row.textContent = line.sku + ' × ' + line.quantity + ' ' + line.unit;
    preview.append(row);
  }
  const order = ['order','resume'].includes(kind.value), create=kind.value==='create';
  headerPanel.hidden=!(order||create);
  const inferred=roxyOrderRules.classify(cart?.customerLabel,cart?.customerNumber);
  customerKind.disabled=running||inferred!=='ordinary';
  ttStores.hidden=customerKind.value!=='tt';ranchStore.hidden=customerKind.value!=='ranch';
  if(customerKind.value==='tt'){
    const choices=[['','请选择已知门店（也可手填其他准确 Code）'],...roxyOrderRules.stores.map(([code])=>[code,roxyOrderRules.storeLabel(code)])];
    ttStores.replaceChildren(...choices.map(([value,label])=>new Option(label,value)));ttStores.value=choices.some(([v])=>v===shipToSelection.value)?shipToSelection.value:'';
  }
  let header,headerError='';
  try {header=roxyOrderRules.resolve(cart||{}, {customerKind:customerKind.value,shipToSelection:shipToSelection.value,poNumber:poNumber.value,storeNumber:customerKind.value==='ranch'?storeNumber.value:''},kind.value);}
  catch(e){headerError=e.message;}
  const tt=header?.kind==='tt';
  const ship=header?.shipToCode;
  const destination=ship?(tt?roxyOrderRules.storeLabel(ship):ship):'默认送货地址';
  const previous=cart?.shipToCode?.trim();
  const changed=tt && previous && ship!==previous;
  const warning=document.getElementById('shipChange');
  warning.hidden=!changed;
  warning.textContent=changed?'门店已更改，请核对原单。原选择为 '+roxyOrderRules.storeLabel(previous)+'，本次将使用 '+destination+'。':'';
  headerPreview.textContent=headerError||(!header?'':['Ship-to：'+(ship?destination:'默认/现有地址'),header.externalDocumentNo?'External Document No.：'+header.externalDocumentNo:'',header.kind==='ranch'?'Customer Name：TAWA SUPERMARKET, INC.'+header.storeNumber:'',customerKind.value==='tt'?'ROBBEN 是承运方，不能代替最终门店 Ship-to。':''].filter(Boolean).join('\n'));
  shipToSelection.disabled=ttStores.disabled=poNumber.disabled=storeNumber.disabled=running;
  document.getElementById('reconcile').hidden=!order;
  document.getElementById('reconcileOutput').hidden=!order;
  orderLabel.hidden = !order;
  documentTarget.textContent = create ? ('新 Sales Order（'+(headerError?'请先核对单头':destination)+'）') : order ? (orderNumber.value.trim().toUpperCase() || '未指定订单') : 'Q00000109';
  kind.disabled = orderNumber.disabled = running;
  start.textContent=kind.value==='resume'?'核对并预览续填':create?'创建订单并填写':'开始自动填写';
  poNumber.readOnly=cart?.source==='po';
  const importPanel=document.getElementById('poImport');
  const importing=importPanel.open||!!importPanel.hasDraft;
  document.getElementById('draftWarning').hidden=!importPanel.hasDraft||importPanel.open;
  document.getElementById('capture').disabled=importing||running;
  start.disabled = importing || (cart?.source==='po' && !create) || !validReview || pending || running || dirty || !!crvError || !!headerError || !captureId || !confirmWrite.checked || (create && pendingCreation) || (order && !/^S\d{5,15}$/i.test(orderNumber.value.trim()));
  stop.hidden = !running;
  const report = fillReport;
  if (!report) { runOutput.textContent = ''; return; }
  const prefix = { running: '执行中', stopped: '已停止', failed: '填写失败', done: '填写完成' }[report.state];
  runOutput.textContent = [
    prefix + ' · ' + report.completed + '/' + report.total + ' 行已核对',
    report.sku && [report.sku, stages[report.stage]].filter(Boolean).join(' · '),
    report.error,
    report.state==='done'&&report.crvPlan?.lines?.length?(report.crvAutomatic?'商品及已配置 CRV 均已核对：':'商品已核对；仍需手工添加 CRV ')+report.crvPlan.lines.map(l=>l.account+' × '+l.quantity+' CS').join('、'):'',
    report.state==='done'&&report.crvPlan?.missing?.length?'未分类 SKU（CRV 待核对）：'+report.crvPlan.missing.join('、'):'',
    report.code && '错误代码 ' + report.code,
    report.attempted?.length && report.state !== 'done' && '有可能已写入的 SKU · ' + report.attempted.join('、') + '。请先在 BC 核对。'
  ].filter(Boolean).join('\n');
}

start.onclick = async () => {
  if (document.getElementById('poImport').open || document.getElementById('poImport').hasDraft || pending || !confirmWrite.checked) return;
  pending = true;
  try {
    const request = { type: reviewMode?'ROXY_REVIEW_START':kind.value==='create'?'ROXY_CREATE_START':'ROXY_FILL_START',reviewId, confirmed: true, captureId, kind:kind.value==='resume'?'order':kind.value,resume:kind.value==='resume', orderNumber:orderNumber.value, crvRevision, customerKind:customerKind.value,shipToSelection:shipToSelection.value,poNumber:poNumber.value,storeNumber:customerKind.value==='ranch'?storeNumber.value:'' };
    let response=await chrome.runtime.sendMessage(request);
    if(response?.preview){
      const {token,skip,remaining}=response.preview;
      const list=rows=>rows.map(l=>l.sku+' × '+l.quantity+' '+l.unit).join('、');
      if(!window.confirm(request.orderNumber+'\n跳过已核对行：'+list(skip)+'\n仅续填：'+list(remaining)+'\n请确认已刷新 BC、清除筛选且全部订单行可见。确认继续？'))return;
      response=await chrome.runtime.sendMessage({...request,token});
    }
    const prior=response?.deletedCandidate;
    if(!response?.ok && prior && ['ROXY_CREATE_START','ROXY_REVIEW_START'].includes(request.type)){
      const typed=window.prompt('同一购物车已有未完成订单 '+prior.number+'。插件无法自动确认删除。\n只有你已在 BC 删除该订单，才输入旧单号并确定新建一张订单。仍存在或不确定请取消。');
      if(typed===null){set('已取消，保留原订单防重记录。');return;}
      if(typed.trim().toUpperCase()!==prior.number)throw Error('单号不匹配，未新建。');
      response=await chrome.runtime.sendMessage({...request,replacement:{...prior,typed:typed.trim().toUpperCase(),confirmed:true}});
    }else if(!response?.ok&&['ROXY_CREATE_START','ROXY_REVIEW_START'].includes(request.type)&&response?.repeat&&window.confirm('同样商品的上一张无 PO 订单 '+response.repeat.number+' 已完成商品填写。只有确实要创建独立的新订单才继续。确认新建另一张相同订单？')){
      response=await chrome.runtime.sendMessage({...request,repeatReceiptId:response.repeat.id});
    }
    if (!response?.ok) throw Error(response?.error || '无法启动。');
    confirmWrite.checked = false;
    set('');
    if (response.needsFocus&&!reviewMode) window.close();
  } catch (error) { set(error.message); }
  finally { pending = false; await render(); }
};
stop.onclick = async () => {
  await chrome.runtime.sendMessage({ type: 'ROXY_FILL_STOP' });
  set('已请求停止，请等候 BC 返回结果。');
};
unlock.onclick=async()=>{
  if(!window.confirm('确认您已经在 BC 核对上一次新建结果。解锁不会删除任何订单，也不会解除相同 PO 或待核对购物车的防重记录。'))return;
  const r=await chrome.runtime.sendMessage({type:'ROXY_CREATE_UNLOCK',confirmed:true});
  set(r?.ok?'已解除待核对锁；如有订单，请使用已有空白订单模式。':r?.error||'无法解锁。');await render();
};
crvText.oninput=()=>{confirmWrite.checked=false;render();};
crvSave.onclick=async()=>{
  try{
    const revision=roxyCrv.canonical(crvText.value);
    await chrome.storage.local.set({crvRules:revision});
    crvText.value=revision;
    confirmWrite.checked=false;
    set('CRV 对照表已保存在此浏览器；重新核对预览。');
    await render();
  }catch(e){set(e.message);}
};
async function copyCrv(lines,label){
  const text=roxyCrv.tsv(lines);
  try{await navigator.clipboard.writeText(text);crvFallback.hidden=true;set('已复制 '+label+' 的 CRV 六列文本；在 BC 手工核对后添加。');}
  catch{crvFallback.value=text;crvFallback.hidden=false;crvFallback.focus();crvFallback.select();set('剪贴板不可用，请手工复制已选中的 '+label+' CRV 文本。');}
}
crvCopy.onclick=async()=>{
  if(!crvCurrent?.lines.length||crvCurrent.errors.length||crvText.value!==crvRevision)return;
  await copyCrv(crvCurrent.lines,'当前购物车预览');
};
crvCopyCompleted.onclick=async()=>{if(completedCrv)await copyCrv(completedCrv.lines,completedCrv.number);};
customerKind.onchange=()=>{confirmWrite.checked=false;if(customerKind.value!=='ranch'){storeNumber.value='';lastStore='';}render();};
ttStores.onchange=()=>{shipToSelection.value=ttStores.value;confirmWrite.checked=false;render();};
storeNumber.oninput=()=>{if(!shipToSelection.value||shipToSelection.value===lastStore)shipToSelection.value=storeNumber.value;lastStore=storeNumber.value;confirmWrite.checked=false;render();};
shipToSelection.oninput=poNumber.oninput=()=>{confirmWrite.checked=false;render();};
kind.onchange = orderNumber.oninput = () => { confirmWrite.checked = false; render(); };
confirmWrite.onchange = render;
chrome.storage.onChanged.addListener((changes, area) => {
  if ((area === 'session' && (changes.cart || changes.fillReport || changes.creationReport || changes.oneClickReview)) || (area==='local'&&changes.crvRules)) render();
});
chrome.runtime.sendMessage({ type: 'ROXY_FILL_STATUS' }).catch(() => {}).finally(render);

document.getElementById('reconcile').onclick=async()=>{
  const output=document.getElementById('reconcileOutput');
  output.textContent='正在只读核对 BC 商品行…';
  try {
    const result=await chrome.runtime.sendMessage({type:'ROXY_ORDER_RECONCILE',crvRevision,orderNumber:orderNumber.value.trim().toUpperCase()});
    if(!result?.ok)throw Error(result?.error||'只读核对失败');
    output.textContent='订单 '+result.number+' · 仅核对，不写入\n'+
      '已匹配：'+(result.matched.join('、')||'无')+'\n'+
      '缺少：'+(result.missing.join('、')||'无')+'\n'+
      '冲突：'+(result.conflicts.join('、')||'无')+'\n'+
      (result.unclassified.length?'CRV 未分类：'+result.unclassified.join('、')+'\n':'')+
      '注意：BC 可能只显示部分商品行；「缺少」仅表示当前未看到，不能直接补写。';
  }catch(e){output.textContent='未核对：'+e.message;}
};
