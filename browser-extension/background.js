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
const runMessages = new Set(['ROXY_FILL_GATE', 'ROXY_FILL_PROGRESS']);

function authorizedTab(tab) {
  if (!tab?.url || !tab.active) return false;
  const url = new URL(tab.url);
  return url.origin === 'https://businesscentral.dynamics.com' &&
    /\/Production\/?$/i.test(url.pathname) && url.searchParams.get('page') === '41' &&
    /^Sales Quote\s*[-–—]\s*Q00000109(?:\s|$)/i.test(tab.title || '');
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

async function runnable() {
  const tab = await chrome.tabs.get(active.tabId);
  return !active.cancelled && tab.url === active.url && authorizedTab(tab) &&
    (await chrome.windows.get(tab.windowId)).focused;
}

async function prepare(message) {
  if (active) throw Error('已有任务在执行。');
  if (message.confirmed !== true) throw Error('请先确认生产报价单测试。');
  const { cart } = await chrome.storage.session.get('cart');
  if (!cart?.captureId || cart.captureId !== message.captureId) throw Error('购物车预览已变化。请重新读取并确认。');
  const lines = normalize(cart, message.first === true);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!authorizedTab(tab) || !(await chrome.windows.get(tab.windowId)).focused) {
    throw Error('请打开生产环境 Sales Quote Q00000109，并把 BC 窗口置于前台。');
  }
  const { attemptedSkus = [] } = await chrome.storage.local.get('attemptedSkus');
  const blocked = lines.find(line => attemptedSkus.includes(line.sku));
  if (blocked) throw Error('SKU ' + blocked.sku + ' 之前已尝试。请在 BC 核对该行，扩展不会重写或补单。');
  // All frames are inspected read-only. The selected document ID is never replaced mid-run.
  const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['fill.js'] });
  const candidates = frames.filter(frame => frame.result?.ready && frame.documentId);
  if (candidates.length !== 1 || candidates[0].result.blankRows < 1) {
    throw Error('找不到唯一的报价单 Lines 网格及空白行。请检查诊断或 BC 的编辑状态。');
  }
  active = { id: crypto.randomUUID(), tabId: tab.id, windowId: tab.windowId, url: tab.url,
    documentId: candidates[0].documentId, lines, touched: new Set(), cancelled: false };
  const run = active;
  try {
    await saveReport({ state: 'running', quote, total: lines.length, completed: 0, stage: 'preflight' });
    if (!await runnable()) throw Error('BC 标签页在启动前发生变化。');
  } catch (error) {
    await finish(run, { ok: false, error: error.message });
    throw error;
  }
  return { run, cartCustomer: cart.customerNumber };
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
  if (active && windowId !== active.windowId) cancel('BC 窗口离开前台。');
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
    ordered(() => prepare(message)).then(({ run, cartCustomer }) => {
      // Let the targeted content script own the run. The popup may close without losing the report.
      const task = chrome.tabs.sendMessage(run.tabId, {
        type: 'ROXY_FILL_RUN', runId: run.id, lines: run.lines, customer: cartCustomer
      }, { documentId: run.documentId });
      task.then(result => ordered(() => finish(run, result || { ok: false, error: '框架未返回结果。' })),
        () => ordered(() => finish(run, { ok: false, code: 'stopped',
          error: run.reason || 'BC 框架已切换或卸载。请核对已尝试行。' }))).catch(console.error);
      respond({ ok: true });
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
  ordered(async () => {
    if (!sameDocument(sender) || message.runId !== active.id) return { ok: false };
    if (type === 'ROXY_FILL_PROGRESS') {
      await saveReport(message.progress);
      return { ok: !active.cancelled };
    }
    if (type !== 'ROXY_FILL_GATE' || !await runnable()) return { ok: false };
    if (message.sku && !active.touched.has(message.sku)) {
      if (!active.lines.some(line => line.sku === message.sku)) return { ok: false };
      const { attemptedSkus = [] } = await chrome.storage.local.get('attemptedSkus');
      if (attemptedSkus.includes(message.sku)) return { ok: false };
      await chrome.storage.local.set({ attemptedSkus: [...attemptedSkus, message.sku] });
      active.touched.add(message.sku);
      await saveReport({ attempted: [...active.touched] });
    }
    return { ok: !active.cancelled };
  }).then(respond, () => respond({ ok: false }));
  return true;
});
