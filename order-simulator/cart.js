/* Served only by the loopback order simulator. */
(function () {
  'use strict';
  const actions = document.getElementById('bcPreviewBtn').parentElement;
  const demo = document.createElement('section');
  demo.style.marginBlock = '10px';
  demo.innerHTML = '<div class="cart-actions"><button type="button" class="btn-main">创建模拟 Sales Order</button>' +
    '<button type="button" class="btn-soft" hidden>再建一张相同模拟订单</button></div>' +
    '<p role="status" style="font-size:13px">本地模拟 · 使用演示客户和商品。</p>';
  actions.before(demo);
  const [button, repeatButton] = demo.querySelectorAll('button');
  let confirmed;
  const status = demo.querySelector('[role=status]');
  const receiptsKey = 'roxy_simulator_request_ids';
  const activeKey = 'roxy_simulator_active_request';

  function cartOrder() {
    const customer = currentCustomer();
    return {
      customerNumber: customer?.no || '',
      shipToCode: customer?.shipTo || '',
      lines: orderRows().map(({ p, qty, unit }) => ({ sku: p.sku, quantity: qty, unit }))
    };
  }

  function prepareRequest(snapshot, priorRequestId) {
    return navigator.locks.request(receiptsKey, function () {
      const active = JSON.parse(localStorage.getItem(activeKey));
      // A changed cart cannot replace a request whose outcome is still unknown.
      if (active) return { requestId: active.requestId, sameCart: active.snapshot === snapshot };
      const ids = JSON.parse(localStorage.getItem(receiptsKey) || '{}');
      if (!Object.hasOwn(ids, snapshot) || (priorRequestId && ids[snapshot] === priorRequestId)) {
        ids[snapshot] = crypto.randomUUID();
        localStorage.setItem(receiptsKey, JSON.stringify(ids));
      }
      const requestId = ids[snapshot];
      localStorage.setItem(activeKey, JSON.stringify({ requestId, snapshot }));
      return { requestId, sameCart: true };
    });
  }

  function clearActiveRequest(requestId) {
    return navigator.locks.request(receiptsKey, function () {
      const active = JSON.parse(localStorage.getItem(activeKey));
      if (active?.requestId === requestId) localStorage.removeItem(activeKey);
    });
  }

  async function submit(order, requestId) {
    const response = await fetch('/api/simulated-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...order, requestId }),
      signal: AbortSignal.timeout(10000)
    });
    if (response.status >= 500) return { status: 'PendingVerification' };
    return response.json();
  }

  function awaitingReceipt(result) {
    return result.status === 'PendingVerification' || result.status === 'Queued';
  }

  async function checkReceipt(requestId) {
    status.textContent = '正在核对原订单…';
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 500));
      try {
        const response = await fetch('/api/simulated-orders/' + requestId, {
          signal: AbortSignal.timeout(2000)
        });
        if (!response.ok) continue;
        const result = await response.json();
        if (!awaitingReceipt(result)) return result;
      } catch {
        // A failed lookup can be repeated without sending another order.
      }
    }
    return { status: 'PendingVerification' };
  }

  function showResult(result) {
    if (result.status === 'Draft') {
      status.textContent = (result.replayed ? '已找到模拟订单 ' : '已创建模拟订单 ') +
        result.orderNumber + ' · ' + result.lines.length + ' 行 · 草稿';
    } else if (result.status === 'NeedsReview') {
      status.textContent = '找到的订单与原请求不一致，需核对。';
    } else {
      status.textContent = result.error || '模拟订单结果待核对。再次提交相同购物车可继续查询。';
    }
  }

  async function placeOrder({ repeat = false } = {}) {
    const order = cartOrder();
    const snapshot = JSON.stringify(order);
    if (repeat && confirmed?.snapshot !== snapshot) {
      repeatButton.hidden = true;
      status.textContent = '购物车已变化。确认当前内容后，用「创建模拟 Sales Order」提交。';
      return;
    }
    const priorRequestId = repeat ? confirmed.requestId : undefined;
    button.disabled = true;
    repeatButton.hidden = true;
    status.textContent = '正在创建模拟订单…';
    try {
      const { requestId, sameCart } = await prepareRequest(snapshot, priorRequestId);
      let result = { status: 'PendingVerification' };
      if (sameCart) {
        try { result = await submit(order, requestId); } catch {}
      }
      if (awaitingReceipt(result)) result = await checkReceipt(requestId);
      if (result.status === 'Draft' || result.error) await clearActiveRequest(requestId);
      showResult(result);
      confirmed = result.status === 'Draft' && sameCart ? { requestId, snapshot } : undefined;
      repeatButton.hidden = !confirmed || JSON.stringify(cartOrder()) !== snapshot;
      if (!sameCart) {
        status.textContent += result.status === 'Draft'
          ? ' 已核对上一张单，当前购物车尚未提交。'
          : ' 上一张单仍在核对，当前购物车尚未提交。';
      }
    } catch {
      status.textContent = '无法保留此购物车的请求编号，请检查浏览器存储权限。';
    } finally {
      button.disabled = false;
    }
  }

  button.addEventListener('click', () => placeOrder());
  repeatButton.addEventListener('click', () => placeOrder({ repeat: true }));
})();
