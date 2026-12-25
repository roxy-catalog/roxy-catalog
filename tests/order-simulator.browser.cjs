'use strict';

const { once } = require('node:events');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createSimulator } = require('../order-simulator/server.cjs');

(async () => {
  const server = createSimulator(':memory:').listen(0, '127.0.0.1');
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

    await page.route(origin + '/api/simulated-orders', async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 201);
      assert.equal((await response.json()).orderNumber, 'SIM-000001');
      await route.abort();
    }, { times: 1 });
    await submit.click();
    await page.getByText('未收到模拟结果。').waitFor();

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
    await submit.click();
    await page.getByText('已创建模拟订单 SIM-000002 · 5 行 · 草稿').waitFor();
    assert.deepEqual(errors, []);
    console.log('Chromium passed: cart, unit validation, lost response, retry after reload and across tabs, new order');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
