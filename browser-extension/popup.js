'use strict';
const status=document.getElementById('status');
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
const first = document.getElementById('first');
const preview = document.getElementById('preview');
const summary = document.getElementById('cartSummary');
const runOutput = document.getElementById('runOutput');
const kind = document.getElementById('kind'), orderNumber = document.getElementById('orderNumber');
const orderLabel = document.getElementById('orderLabel'), documentTarget = document.getElementById('documentTarget');
const createOutput=document.getElementById('createOutput'), unlock=document.getElementById('unlock');
let pending = false;
let captureId;
let completedCrv;
let crvRevision='', crvInitialized=false, crvCurrent;
const crvText=document.getElementById('crvRules'), crvSave=document.getElementById('crvSave'), crvPreview=document.getElementById('crvPreview'), crvCopy=document.getElementById('crvCopy'), crvCopyCompleted=document.getElementById('crvCopyCompleted'), crvFallback=document.getElementById('crvFallback');

const stages = {
  foreground: '等待 BC 回到前台', preflight: '预检', empty_row: '寻找空白行', type: '检查商品类型', item_lookup: '查找商品',
  selection: '核对商品选择', unit: '核对单位', quantity: '填写并校验数量', readback: '读取 BC 已保存的商品行', verified: '当前行已核对', done: '填写完成'
};

async function render() {
  const { cart, fillReport, creationReport } = await chrome.storage.session.get(['cart', 'fillReport','creationReport']);
  const {pendingCreation}=await chrome.storage.local.get('pendingCreation');
  const {crvRules=''}=await chrome.storage.local.get('crvRules');
  let crvError='';
  try {
    const revision=roxyCrv.canonical(crvRules);
    if(!crvInitialized||revision!==crvRevision){crvText.value=revision;confirmWrite.checked=false;crvInitialized=true;crvRevision=revision;}
    crvCurrent=roxyCrv.plan((cart?.lines||[]).slice(0,first.checked?1:50),revision);
    crvError=crvCurrent.errors.join('；');
  }catch(e){crvError=e.message;crvCurrent=null;}
  const dirty=crvText.value!==crvRevision;
  crvPreview.textContent=crvError||(!cart?.ok?'请先读取购物车。':[
    ...(crvCurrent?.lines||[]).map(l=>'CRV · G/L Account '+l.account+' × '+l.quantity+' CS ('+l.sources.join('、')+')'),
    crvCurrent?.missing.length?'尚未分类 '+crvCurrent.missing.length+' 个 SKU（不会猜测 CRV）：'+crvCurrent.missing.join('、'):'',
    !crvCurrent?.lines.length?'无已配置 CRV 附加行。':'CRV 行暂不自动写入 BC；商品完成后按预览手工添加，并核对 Project Code 和 BC 价格。'
  ].filter(Boolean).join('\n'));
  crvCopy.hidden=!crvCurrent?.lines?.length||!!crvError||dirty;
  crvText.disabled=crvSave.disabled=fillReport?.state==='running'||creationReport?.state==='running';
  const running = fillReport?.state === 'running' || creationReport?.state === 'running';
  completedCrv=fillReport?.state==='done'&&fillReport.crvPlan?.lines?.length?{number:fillReport.quote,lines:fillReport.crvPlan.lines}:null;
  crvCopyCompleted.hidden=!completedCrv||running;
  if(completedCrv)crvCopyCompleted.textContent='复制 '+completedCrv.number+' 的待添加 CRV';
  createOutput.textContent = creationReport ? ['新建订单 · '+(creationReport.number || creationReport.customer),creationReport.stage,creationReport.error].filter(Boolean).join('\n') : '';
  unlock.hidden = !pendingCreation || running;
  if (captureId !== cart?.captureId) confirmWrite.checked = false;
  captureId = cart?.captureId;
  summary.textContent = cart?.ok ? '客户 ' + cart.customerNumber + ' · ' + cart.lines.length + ' 行 · Ship-to: ' + (cart.shipToCode || '未指定（人工核对）') : '尚未读取购物车';
  preview.replaceChildren();
  for (const line of (cart?.lines || []).slice(0, first.checked ? 1 : 50)) {
    const row = document.createElement('li');
    row.textContent = line.sku + ' × ' + line.quantity + ' ' + line.unit;
    preview.append(row);
  }
  const order = kind.value === 'order', create=kind.value==='create';
  orderLabel.hidden = !order;
  documentTarget.textContent = create ? ('新 Sales Order（'+(cart?.shipToCode?.trim()?'Ship-to: '+cart.shipToCode.trim():'默认送货地址')+'）') : order ? (orderNumber.value.trim().toUpperCase() || '未指定订单') : 'Q00000109';
  kind.disabled = orderNumber.disabled = running;
  start.textContent=create?'创建订单并填写':'开始自动填写';
  start.disabled = pending || running || dirty || !!crvError || !captureId || !confirmWrite.checked || (create && pendingCreation) || (order && !/^S\d{5,15}$/i.test(orderNumber.value.trim()));
  first.disabled = running;
  stop.hidden = !running;
  const report = fillReport;
  if (!report) { runOutput.textContent = ''; return; }
  const prefix = { running: '执行中', stopped: '已停止', failed: '填写失败', done: '填写完成' }[report.state];
  runOutput.textContent = [
    prefix + ' · ' + report.completed + '/' + report.total + ' 行已核对',
    report.sku && [report.sku, stages[report.stage]].filter(Boolean).join(' · '),
    report.error,
    report.state==='done'&&report.crvPlan?.lines?.length?'商品已核对；仍需手工添加 CRV '+report.crvPlan.lines.map(l=>l.account+' × '+l.quantity+' CS').join('、'):'',
    report.code && '错误代码 ' + report.code,
    report.attempted?.length && report.state !== 'done' && '有可能已写入的 SKU · ' + report.attempted.join('、') + '。请先在 BC 核对。'
  ].filter(Boolean).join('\n');
}

start.onclick = async () => {
  if (pending || !confirmWrite.checked) return;
  pending = true;
  try {
    const response = await chrome.runtime.sendMessage({ type: kind.value==='create'?'ROXY_CREATE_START':'ROXY_FILL_START', confirmed: true, first: first.checked, captureId, kind:kind.value, orderNumber:orderNumber.value, crvRevision });
    if (!response?.ok) throw Error(response?.error || '无法启动。');
    confirmWrite.checked = false;
    set('');
    if (response.needsFocus) window.close();
  } catch (error) { set(error.message); }
  finally { pending = false; await render(); }
};
stop.onclick = async () => {
  await chrome.runtime.sendMessage({ type: 'ROXY_FILL_STOP' });
  set('已请求停止，请等候 BC 返回结果。');
};
unlock.onclick=async()=>{
  if(!window.confirm('确认您已经在 BC 核对上一次新建结果。解锁不会删除任何订单，且旧购物车快照仍禁止重建。'))return;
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
first.onchange = kind.onchange = orderNumber.oninput = () => { confirmWrite.checked = false; render(); };
confirmWrite.onchange = render;
chrome.storage.onChanged.addListener((changes, area) => {
  if ((area === 'session' && (changes.cart || changes.fillReport || changes.creationReport)) || (area==='local'&&changes.crvRules)) render();
});
chrome.runtime.sendMessage({ type: 'ROXY_FILL_STATUS' }).catch(() => {}).finally(render);
