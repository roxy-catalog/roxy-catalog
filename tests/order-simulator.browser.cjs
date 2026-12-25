'use strict';

const { once } = require('node:events');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createSimulator } = require('../order-simulator/server.cjs');

(async () => {
  const server = createSimulator(':memory:', { loseFirstReceipt: true }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(origin);
    await page.locator('#cartBtn').click();
    assert.equal(await page.locator('#cartRows .cart-row').count(), 5);

    const submit = page.getByRole('button', { name: '创建模拟 Sales Order' });
    const unit = page.locator('#cartRows .unit-select').first();
    await unit.selectOption('PK');
    await submit.click();
    await page.getByText('第 1 行单位应为 CS。').waitFor();
    await unit.selectOption('CS');

    const requests = [];
    page.on('request', req => {
      if (req.url().startsWith(origin + '/api/simulated-orders')) requests.push(req.method());
    });
    const initial = page.waitForResponse(response => response.url() === origin + '/api/simulated-orders');
    await submit.click();
    assert.equal((await initial).status(), 202);
    await page.getByText('已找到模拟订单 SIM-000001 · 5 行 · 草稿').waitFor();
    assert.deepEqual(requests, ['POST', 'GET']);

    await page.reload();
    await page.locator('#cartBtn').click();
    await submit.click();
    await page.getByText('已找到模拟订单 SIM-000001 · 5 行 · 草稿').waitFor();

    const anotherTab = await context.newPage();
    await anotherTab.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await anotherTab.goto(origin);
    await anotherTab.locator('#cartBtn').click();
    await anotherTab.getByRole('button', { name: '创建模拟 Sales Order' }).click();
    await anotherTab.getByText('已找到模拟订单 SIM-000001 · 5 行 · 草稿').waitFor();

    await page.locator('#cartRows .qty-input').first().fill('8');
    await page.route(origin + '/api/simulated-orders', async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 201);
      assert.equal((await response.json()).orderNumber, 'SIM-000002');
      await route.abort();
    }, { times: 1 });
    requests.length = 0;
    await submit.click();
    await page.getByText('已找到模拟订单 SIM-000002 · 5 行 · 草稿').waitFor();
    assert.deepEqual(requests, ['POST', 'GET']);
    const statusRequests = origin + '/api/simulated-orders/**';
    // Hide the existing receipt until the user changes the cart. A changed cart may only check it.
    await page.locator('#cartRows .qty-input').first().fill('9');
    await page.route(origin + '/api/simulated-orders', async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 201);
      await route.abort();
    }, { times: 1 });
    await page.route(statusRequests, route => route.abort());
    await submit.click();
    await page.getByText('模拟订单结果待核对。').waitFor();
    await page.unroute(statusRequests);
    await page.locator('#cartRows .qty-input').first().fill('10');
    requests.length = 0;
    await submit.click();
    await page.getByText('已核对上一张单，当前购物车尚未提交。').waitFor();
    assert.deepEqual(requests, ['GET']);
    assert.match(await page.getByText('已找到模拟订单 SIM-000003').innerText(), /5 行/);
    await submit.click();
    await page.getByText('已创建模拟订单 SIM-000004 · 5 行 · 草稿').waitFor();
    // Concurrent repeats from tabs that show the same prior receipt share one new order.
    await anotherTab.reload();
    await anotherTab.locator('#cartBtn').click();
    await anotherTab.getByRole('button', { name: '创建模拟 Sales Order' }).click();
    await anotherTab.getByText('已找到模拟订单 SIM-000004 · 5 行 · 草稿').waitFor();
    const repeatOrder = tab => tab.getByRole('button', { name: '再建一张相同模拟订单' }).click();
    await Promise.all([repeatOrder(page), repeatOrder(anotherTab)]);
    await page.getByText('SIM-000005 · 5 行 · 草稿').waitFor();
    await anotherTab.getByText('SIM-000005 · 5 行 · 草稿').waitFor();
    await submit.click();
    await page.getByText('已找到模拟订单 SIM-000005 · 5 行 · 草稿').waitFor();
    assert.deepEqual(errors, []);
    console.log('Chromium passed: cart, unit validation, downstream timeout, browser response loss, read-only reconciliation');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
