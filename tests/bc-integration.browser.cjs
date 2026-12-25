'use strict';

const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createConnectedCatalog } = require('../bc-integration/service.cjs');
const { env, documentId, seedItems, customerNumber, contractMock, connectorConfig } = require('./bc-integration-fixture.cjs');

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'roxy-bc-browser-'));
  let browser;
  try {
    browser = await chromium.launch();
    for (const kind of ['quote', 'order']) {
      const config = connectorConfig(env, kind, { write: true });
      const fake = contractMock(config);
      const server = createConnectedCatalog(config, join(dir, kind + '.sqlite'), fake).listen(0, '127.0.0.1');
      await once(server, 'listening');
      const origin = 'http://127.0.0.1:' + server.address().port;
      const page = await browser.newPage();
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
        await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await page.addInitScript(({ origin, seedItems, customerNumber }) => {
          if (location.origin !== origin) return;
          localStorage.setItem('roxy_customers', JSON.stringify({
            currentId: 'fixture', customers: [{ id: 'fixture', no: customerNumber, name: '契约测试客户', shipTo: '' }]
          }));
          localStorage.setItem('roxy_quantities', JSON.stringify(Object.fromEntries(seedItems.map(([sku, qty]) => [sku, qty]))));
          localStorage.setItem('roxy_units', JSON.stringify(Object.fromEntries(seedItems.map(([sku, , unit]) => [sku, unit]))));
        }, { origin, seedItems, customerNumber });
        await page.goto(origin);
        await page.locator('#cartBtn').click();
        assert.equal(await page.locator('#cartRows .cart-row').count(), 5);
        assert.equal(await page.getByRole('button', { name: '创建模拟 Sales Order' }).count(), 0);
        const label = kind === 'quote' ? 'Sales Quote' : 'Sales Order';
        const checkout = page.getByRole('button', { name: '创建 BC ' + label });
        await checkout.click();
        await page.getByText('已创建 BC ' + label + ' ' + fake.number + ' · 5 行 · 草稿').waitFor();
        await checkout.click();
        await page.getByText('已找到 BC ' + label + ' ' + fake.number + ' · 5 行 · 草稿').waitFor();
        assert.equal(fake.calls.filter(call => call.method === 'POST' &&
          call.url.origin === 'https://api.businesscentral.dynamics.com').length, 1);
        assert.ok(fake.calls.some(call => call.method === 'GET' && call.url.pathname.endsWith('(' + documentId + ')')));
        assert.deepEqual(fake.getSaved().lines.map(line => [line.lineObjectNumber, line.quantity, line.unitOfMeasureCode]).sort(),
          seedItems.map(line => [...line]).sort());
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
        await new Promise(resolve => server.close(resolve));
      }
    }
    console.log('Chromium passed: Roxy cart through the BC connector for Sales Quote and Sales Order');
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { force: true, recursive: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
