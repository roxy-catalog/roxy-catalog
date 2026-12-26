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
let pending = false;
let captureId;

const stages = {
  foreground: '等待 BC 回到前台', preflight: '预检', empty_row: '寻找空白行', type: '检查商品类型', item_lookup: '查找商品',
  selection: '核对商品选择', unit: '核对单位', quantity: '填写并校验数量', readback: '读取 BC 已保存的商品行', verified: '当前行已核对', done: '填写完成'
};

async function render() {
  const { cart, fillReport } = await chrome.storage.session.get(['cart', 'fillReport']);
  const running = fillReport?.state === 'running';
  if (captureId !== cart?.captureId) confirmWrite.checked = false;
  captureId = cart?.captureId;
  summary.textContent = cart?.ok ? '客户 ' + cart.customerNumber + ' · ' + cart.lines.length + ' 行 · Ship-to: ' + (cart.shipToCode || '未指定（人工核对）') : '尚未读取购物车';
  preview.replaceChildren();
  for (const line of (cart?.lines || []).slice(0, first.checked ? 1 : 50)) {
    const row = document.createElement('li');
    row.textContent = line.sku + ' × ' + line.quantity + ' ' + line.unit;
    preview.append(row);
  }
  const order = kind.value === 'order';
  orderLabel.hidden = !order;
  documentTarget.textContent = order ? (orderNumber.value.trim().toUpperCase() || '未指定订单') : 'Q00000109';
  kind.disabled = orderNumber.disabled = running;
  start.disabled = pending || running || !captureId || !confirmWrite.checked || (order && !/^S\d{5,15}$/i.test(orderNumber.value.trim()));
  first.disabled = running;
  stop.hidden = !running;
  const report = fillReport;
  if (!report) { runOutput.textContent = ''; return; }
  const prefix = { running: '执行中', stopped: '已停止', failed: '填写失败', done: '填写完成' }[report.state];
  runOutput.textContent = [
    prefix + ' · ' + report.completed + '/' + report.total + ' 行已核对',
    report.sku && [report.sku, stages[report.stage]].filter(Boolean).join(' · '),
    report.error,
    report.code && '错误代码 ' + report.code,
    report.attempted?.length && report.state !== 'done' && '有可能已写入的 SKU · ' + report.attempted.join('、') + '。请先在 BC 核对。'
  ].filter(Boolean).join('\n');
}

start.onclick = async () => {
  if (pending || !confirmWrite.checked) return;
  pending = true;
  try {
    const response = await chrome.runtime.sendMessage({ type: 'ROXY_FILL_START', confirmed: true, first: first.checked, captureId, kind:kind.value, orderNumber:orderNumber.value });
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
first.onchange = kind.onchange = orderNumber.oninput = () => { confirmWrite.checked = false; render(); };
confirmWrite.onchange = render;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && (changes.cart || changes.fillReport)) render();
});
chrome.runtime.sendMessage({ type: 'ROXY_FILL_STATUS' }).catch(() => {}).finally(render);
