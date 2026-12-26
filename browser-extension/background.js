'use strict';

const quote = 'Q00000109';
let active;
const serial = { next: Promise.resolve() };
function ordered(work) {
  const result = serial.next.then(work);
  serial.next = result.catch(() => {});
  return result;
}

const extensionPopup = sender => sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL('popup.html');
const sameDocument = sender => active && sender.tab?.id === active.tabId && sender.documentId === active.documentId;
const runMessages = new Set(['ROXY_FILL_GATE', 'ROXY_FILL_PROGRESS', 'ROXY_FILL_VERIFY_SAVED']);

function authorizedTab(tab, target = {kind:'quote',number:quote}) {
  if (!tab?.url || !tab.active) return false;
  const url = new URL(tab.url);
  return url.origin === 'https://businesscentral.dynamics.com' &&
    /\/Production\/?$/i.test(url.pathname) && url.searchParams.get('page') === (target.kind === 'order' ? '42' : '41');
  // Exact quote identity comes from the pinned BC document's read-only probe.
}

function normalize(cart, first) {
  if (!cart?.ok || typeof cart.customerNumber !== 'string' || !/^[a-z0-9-]{1,20}$/i.test(cart.customerNumber) ||
    !Array.isArray(cart.lines) || cart.lines.length < 1 || cart.lines.length > 50) throw Error('请先读取有效的 Catalog 购物车。');
  const lines = (first ? cart.lines.slice(0, 1) : cart.lines).map(line => {
    if (typeof line?.sku !== 'string' || typeof line.unit !== 'string' ||
      !/^[a-z0-9._-]{1,20}$/i.test(line.sku) || !/^[a-z0-9-]{1,10}$/i.test(line.unit) ||
      !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 9999) throw Error('购物车存在无效商品数据。');
    return { sku: line.sku.toUpperCase(), quantity: line.quantity, unit: line.unit.toUpperCase() };
  });
  if (new Set(lines.map(line => line.sku)).size !== lines.length) throw Error('本次填写有重复 SKU，请先合并购物车中的相同行。');
  return lines;
}

async function saveReport(patch) {
  active.report = { ...active.report, ...patch };
  await chrome.storage.session.set({ fillReport: active.report });
}

async function foreground(run) {
  const tab = await chrome.tabs.get(run.tabId);
  if (active !== run || run.cancelled || tab.url !== run.url || !authorizedTab(tab, run.target)) {
    throw Error(run.reason || 'BC 标签页已切换或导航。');
  }
  const windowInfo = await chrome.windows.get(run.windowId);
  return active === run && !run.cancelled && windowInfo.focused;
}

async function waitForForeground(run) {
  // The action popup can itself own focus. Closing it lets Chrome return focus
  // to BC without treating the handoff as permission to write in the background.
  for (let attempt = 0; attempt < 25; attempt += 1) {
    if (await foreground(run)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error(run.reason || 'BC 窗口没有回到前台，尚未填写。请切到 BC 后重试。');
}

function quoteViewUrl(value) {
  const url = new URL(value);
  if (!url.searchParams.get('bookmark')) return null;
  // BC expects the original percent-encoding of the company name. Rebuilding
  // the whole query with URLSearchParams can turn its spaces into plus signs.
  const fields = url.search.slice(1).split('&').filter(field => !/^mode=/i.test(field));
  return url.origin + url.pathname + '?' + fields.concat('mode=View').join('&');
}

async function verifySavedLine(run, sku) {
  const line = run.lines.find(entry => entry.sku === sku);
  const viewUrl = quoteViewUrl(run.url);
  if (!line || !run.touched.has(sku) || !viewUrl || !await foreground(run)) return { state: 'unavailable' };
  const view = await chrome.tabs.create({ url: viewUrl, windowId: run.windowId, active: false });
  try {
    // Read only from a newly opened document. Never dispatch a filling command
    // there, overwrite a line, or repeat the original mutation.
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (!await foreground(run)) return { state: 'unavailable' };
      const tab = await chrome.tabs.get(view.id);
      if (tab.active) return { state: 'unavailable' };
      if (tab.status === 'complete' && tab.url === viewUrl) {
        let frames;
        try {
          frames = await chrome.scripting.executeScript({
            target: { tabId: view.id, allFrames: true }, files: ['fill.js']
          });
        } catch { frames = []; }
        const candidates = frames.filter(frame => frame.result?.ready && frame.documentId);
        if (candidates.length === 1) {
          return await chrome.tabs.sendMessage(view.id, {
            type: 'ROXY_FILL_READ_SAVED', line, customer: run.customer, shipToCode: run.shipToCode, target: run.target
          }, { documentId: candidates[0].documentId }) || { state: 'unavailable' };
        }
        if (candidates.length > 1) return { state: 'unavailable' };
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    return { state: 'unavailable' };
  } finally {
    // If the user deliberately activated the view, leave that tab open.
    const tab = await chrome.tabs.get(view.id).catch(() => null);
    if (tab && !tab.active) await chrome.tabs.remove(view.id).catch(() => {});
  }
}

async function launch(run) {
  try {
    await waitForForeground(run);
    run.waitingForFocus = false;
    const result = await chrome.tabs.sendMessage(run.tabId, {
      type: 'ROXY_FILL_RUN', runId: run.id, lines: run.lines, customer: run.customer, shipToCode: run.shipToCode, target: run.target
    }, { documentId: run.documentId });
    await ordered(() => finish(run, result || { ok: false, error: '框架未返回结果。' }));
  } catch (error) {
    await ordered(() => finish(run, { ok: false, code: 'stopped', error: run.reason || error.message }));
  }
}

async function prepare(message) {
  if (active) throw Error('已有任务在执行。');
  if (message.confirmed !== true) throw Error('请先确认生产单据测试。');
  const target = message.kind === 'order' ? {kind:'order',number:String(message.orderNumber||'').trim().toUpperCase()} : {kind:'quote',number:quote};
  if (target.kind === 'order' && !/^S\d{5,15}$/.test(target.number)) throw Error('请输入 BC 当前新空白 Sales Order 的准确编号。');
  const { cart } = await chrome.storage.session.get('cart');
  if (!cart?.captureId || cart.captureId !== message.captureId) throw Error('购物车预览已变化。请重新读取并确认。');
  const lines = normalize(cart, message.first === true);
  const shipToCode = cart.shipToCode == null ? '' : cart.shipToCode;
  if (typeof shipToCode !== 'string' || !/^[a-z0-9 ._-]{0,20}$/i.test(shipToCode.trim())) throw Error('Ship-to Code 格式无效。');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!authorizedTab(tab,target)) throw Error('请打开已确认的 Production ' + target.number + ' 单据。');
  const u = new URL(tab.url);
  const attemptStorage = target.kind === 'order' ? 'attemptedOrderSkus' : 'attemptedSkus';
  const attemptPrefix = target.kind === 'order' ? JSON.stringify([u.origin,u.pathname,u.searchParams.get('company'),target.number])+':' : '';
  const attemptedSkus = (await chrome.storage.local.get(attemptStorage))[attemptStorage] || [];
  const blocked = lines.find(line => attemptedSkus.includes(attemptPrefix + line.sku));
  if (blocked) throw Error('SKU ' + blocked.sku + ' 之前已尝试。请在 BC 核对该行，扩展不会重写或补单。');
  // All frames are inspected read-only. The selected document ID is never replaced mid-run.
  const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['fill.js'] });
  const candidates = frames.filter(frame => frame.result?.ready && frame.documentId);
  if (candidates.length !== 1 || candidates[0].result.blankRows < 1) {
    throw Error('找不到唯一的报价单 Lines 网格及空白行。请检查诊断或 BC 的编辑状态。');
  }
  const result = candidates[0].result;
  if (target.kind === 'order' && (result.documentKind !== 'order' || result.documentNumber !== target.number ||
        result.orderStatus !== 'open' || result.emptyOrder !== true || !result.customerReadable)) {
    throw Error('仅允许已核对单号、Open 状态、已选择客户的新空白 Sales Order。未写入任何数据。');
  }
  if (target.kind === 'quote' && result.documentKind && result.documentKind !== 'quote') throw Error('目标不是已授权报价单。');
  const shipping = result.shipping;
  if (shipToCode.trim() && (shipping?.mode !== 'alternate' || String(shipping?.code || '').trim().toUpperCase() !== shipToCode.trim().toUpperCase())) {
    throw Error('BC Ship-to 与购物车不匹配。请先在 BC 选择对应 Alternate Shipping Address，再开始填写。扩展未改动地址。');
  }
  active = { id: crypto.randomUUID(), tabId: tab.id, windowId: tab.windowId, url: tab.url,
    documentId: candidates[0].documentId, target, attemptStorage, attemptPrefix, lines, customer: cart.customerNumber, shipToCode: shipToCode.trim(), touched: new Set(), cancelled: false, waitingForFocus: true };
  const run = active;
  try {
    const needsFocus = !await foreground(run);
    await saveReport({ state: 'running', quote: target.number, documentKind:target.kind, total: lines.length, completed: 0,
      stage: needsFocus ? 'foreground' : 'preflight' });
    return { run, needsFocus };
  } catch (error) {
    await finish(run, { ok: false, error: error.message });
    throw error;
  }
}

async function finish(run, result) {
  if (active !== run) return;
  try {
    await saveReport({ ...result, state: run.cancelled || result.code === 'stopped' ? 'stopped'
      : result.ok ? 'done' : 'failed', attempted: [...run.touched] });
  } finally {
    active = undefined;
  }
}

function cancel(reason) {
  if (!active || active.cancelled) return;
  active.cancelled = true;
  active.reason = reason;
  chrome.tabs.sendMessage(active.tabId, { type: 'ROXY_FILL_CANCEL' }, { documentId: active.documentId }).catch(() => {});
}

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  if (active && windowId === active.windowId && tabId !== active.tabId) cancel('已切换标签页。');
});
chrome.windows.onFocusChanged.addListener(windowId => {
  if (!active || windowId === active.windowId) return;
  if (active.waitingForFocus && windowId === chrome.windows.WINDOW_ID_NONE) return;
  cancel('BC 窗口离开前台。');
});
chrome.tabs.onRemoved.addListener(tabId => {
  if (active?.tabId === tabId) cancel('BC 标签页已关闭。');
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (active?.tabId === tabId && (change.status === 'loading' || (change.url && change.url !== active.url))) {
    cancel('BC 页面已导航或重新加载。');
  }
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const type = message?.type;
  if (extensionPopup(sender) && type === 'ROXY_FILL_START') {
    ordered(() => prepare(message)).then(({ run, needsFocus }) => {
      respond({ ok: true, needsFocus });
      launch(run).catch(console.error);
    }, error => respond({ ok: false, error: error.message }));
    return true;
  }
  if (extensionPopup(sender) && type === 'ROXY_FILL_STATUS') {
    ordered(async () => {
      const { fillReport } = await chrome.storage.session.get('fillReport');
      if (!active && fillReport?.state === 'running') {
        await chrome.storage.session.set({ fillReport: {
          ...fillReport, state: 'stopped', error: '扩展进程已中断。请核对 BC 中已尝试的商品。'
        } });
      }
    }).then(() => respond({ ok: true }), () => respond({ ok: false }));
    return true;
  }
  if (extensionPopup(sender) && type === 'ROXY_FILL_STOP') {
    cancel('用户停止。');
    respond({ ok: true });
    return;
  }
  if (!runMessages.has(type) || !sameDocument(sender) || message.runId !== active.id) return;
  if (type === 'ROXY_FILL_VERIFY_SAVED') {
    verifySavedLine(active, message.sku).then(respond, () => respond({ state: 'unavailable' }));
    return true;
  }
  ordered(async () => {
    if (!sameDocument(sender) || message.runId !== active.id) return { ok: false };
    if (type === 'ROXY_FILL_PROGRESS') {
      await saveReport(message.progress);
      return { ok: !active.cancelled };
    }
    if (type !== 'ROXY_FILL_GATE' || active.waitingForFocus || !await foreground(active)) return { ok: false };
    if (message.sku && !active.touched.has(message.sku)) {
      if (!active.lines.some(line => line.sku === message.sku)) return { ok: false };
      const storage = active.attemptStorage;
      const attemptKey = active.attemptPrefix + message.sku;
      const attemptedSkus = (await chrome.storage.local.get(storage))[storage] || [];
      if (attemptedSkus.includes(attemptKey)) return { ok: false };
      await chrome.storage.local.set({ [storage]: [...attemptedSkus, attemptKey] });
      active.touched.add(message.sku);
      await saveReport({ attempted: [...active.touched] });
    }
    return { ok: !active.cancelled };
  }).then(respond, () => respond({ ok: false }));
  return true;
});
