/* Served only by the loopback order simulator. */
(function () {
  'use strict';
  const actions = document.getElementById('bcPreviewBtn').parentElement;
  const demo = document.createElement('section');
  demo.style.marginBlock = '10px';
  demo.innerHTML = '<div class="cart-actions"><button type="button" class="btn-main">创建模拟 Sales Order</button></div>' +
    '<p role="status" style="font-size:13px">本地模拟 · 使用演示客户和商品。</p>';
  actions.before(demo);
  const button = demo.querySelector('button');
  const status = demo.querySelector('[role=status]');
  const receiptsKey = 'roxy_simulator_request_ids';

  function cartOrder() {
    const customer = currentCustomer();
    return {
      customerNumber: customer?.no || '',
      shipToCode: customer?.shipTo || '',
      lines: orderRows().map(({ p, qty, unit }) => ({ sku: p.sku, quantity: qty, unit }))
    };
  }

  async function requestIdFor(snapshot) {
    // Serialize across tabs so two clicks on the same cart use the same request ID.
    return navigator.locks.request(receiptsKey, function () {
      const ids = JSON.parse(localStorage.getItem(receiptsKey) || '{}');
      if (!Object.hasOwn(ids, snapshot)) {
        ids[snapshot] = crypto.randomUUID();
        localStorage.setItem(receiptsKey, JSON.stringify(ids));
      }
      return ids[snapshot];
    });
  }

  button.addEventListener('click', async function () {
    const order = cartOrder();
    const snapshot = JSON.stringify(order);
    button.disabled = true;
    status.textContent = '正在创建模拟订单…';
    try {
      const requestId = await requestIdFor(snapshot);
      const response = await fetch('/api/simulated-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...order, requestId }),
        signal: AbortSignal.timeout(10000)
      });
      const receipt = await response.json();
      if (!response.ok) {
        status.textContent = receipt.error;
        return;
      }
      status.textContent = (receipt.replayed ? '已找到模拟订单 ' : '已创建模拟订单 ') +
        receipt.orderNumber + ' · ' + receipt.lines.length + ' 行 · 草稿';
    } catch {
      status.textContent = '未收到模拟结果。再次提交相同购物车可查询原结果。';
    } finally {
      button.disabled = false;
    }
  });
})();
