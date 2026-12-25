const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setContent(`
      <button id="bcPreviewBtn">Preview</button>
      <section id="bcPreviewPanel" hidden>
        <p id="bcPreviewSummary"></p>
        <div id="bcPreviewDetails"></div>
        <textarea id="bcPreviewJson"></textarea>
        <textarea id="bcPreviewPaste"></textarea>
        <button id="bcPreviewCopy" disabled>Copy</button>
        <button id="bcPreviewCopyCustomer" disabled>Copy Customer</button>
        <p id="bcPreviewCopyStatus"></p>
        <p id="bcPreviewNextStep"></p>
        <div id="bcPreviewChecklist"></div>
      </section>
    `);
    await page.evaluate(() => {
      window.currentCustomer = () => ({ no: '100139', name: 'Browser Test', shipTo: 'STORE01' });
      window.orderRows = () => [{ p: { sku: '105059A', name_en: 'Sample' }, qty: 3, unit: 'CS' }];
    });
    await page.evaluate(() => {
      window.__copied = '';
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__copied = text; } } });
    });
    await page.addScriptTag({ path: path.join(__dirname, '..', 'bc-order-preview.js') });
    await page.locator('#bcPreviewBtn').click();
    assert.equal(await page.locator('#bcPreviewPanel').isVisible(), true);
    assert.match(await page.locator('#bcPreviewSummary').innerText(), /3 CS/);
    assert.match(await page.locator('#bcPreviewDetails').innerText(), /105059A/);
    const result = JSON.parse(await page.locator('#bcPreviewJson').inputValue());
    assert.equal(result.valid, true);
    assert.equal(result.preview.simulationOnly, true);
    assert.match(await page.locator('#bcPreviewNextStep').innerText(), /第 1 步/);
    assert.match(await page.locator('#bcPreviewChecklist').innerText(), /商品行数：1/);
    assert.equal(await page.locator('#bcPreviewCopyCustomer').isEnabled(), true);
    await page.locator('#bcPreviewCopyCustomer').click();
    assert.equal(await page.evaluate(() => window.__copied), '100139');
    assert.match(await page.locator('#bcPreviewCopyStatus').innerText(), /已复制客户编号/);
    assert.match(await page.locator('#bcPreviewNextStep').innerText(), /第 2 步/);
    assert.equal(await page.locator('#bcPreviewCopy').isEnabled(), true);
    await page.locator('#bcPreviewCopy').click();
    assert.equal(await page.evaluate(() => window.__copied), ['Item', '', '105059A', '', 3, 'CS'].join(String.fromCharCode(9)));
    assert.match(await page.locator('#bcPreviewCopyStatus').innerText(), /已复制/);
    assert.match(await page.locator('#bcPreviewNextStep').innerText(), /第 3 步/);
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } }));
    await page.locator('#bcPreviewCopy').click();
    assert.match(await page.locator('#bcPreviewCopyStatus').innerText(), /手动选择并复制/);
    await page.evaluate(() => window.roxyInvalidateBcPreview());
    assert.equal(await page.locator('#bcPreviewPanel').isVisible(), false);
    assert.equal(await page.locator('#bcPreviewCopy').isDisabled(), true);
    // A delayed clipboard permission result must not revive an invalidated preview.
    await page.evaluate(() => {
      window.currentCustomer = () => ({ no: '100139', name: 'Browser Test', shipTo: 'STORE01' });
      window.orderRows = () => [{ p: { sku: '105059A' }, qty: 3, unit: 'CS' }];
      window.__releaseClipboard = null;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: () => new Promise(resolve => { window.__releaseClipboard = resolve; })
      } });
    });
    await page.locator('#bcPreviewBtn').click();
    await page.locator('#bcPreviewCopy').click();
    assert.equal(await page.locator('#bcPreviewCopy').isDisabled(), true);
    await page.evaluate(() => {
      window.roxyInvalidateBcPreview();
      window.__releaseClipboard();
    });
    assert.equal(await page.locator('#bcPreviewCopy').isDisabled(), true);
    assert.equal(await page.locator('#bcPreviewCopyCustomer').isDisabled(), true);
    assert.equal(await page.locator('#bcPreviewPaste').inputValue(), '');
    assert.equal(await page.locator('#bcPreviewCopyStatus').innerText(), '');
    // Invalid input must not appear as a successful BC order preview.
    await page.evaluate(() => {
      window.currentCustomer = () => ({ no: '' });
      window.orderRows = () => [{ p: { sku: '105059A' }, qty: 0, unit: 'CS' }];
    });
    await page.locator('#bcPreviewBtn').click();
    const invalid = JSON.parse(await page.locator('#bcPreviewJson').inputValue());
    assert.equal(invalid.valid, false);
    assert.match(await page.locator('#bcPreviewSummary').innerText(), /请修正/);
    assert.match(await page.locator('#bcPreviewNextStep').innerText(), /请先修正/);
    assert.equal(invalid.preview.simulationOnly, true);
    assert.equal(await page.locator('#bcPreviewChecklist').innerText(), '');
    assert.equal(await page.locator('#bcPreviewCopy').isDisabled(), true);
    assert.equal(await page.locator('#bcPreviewPaste').inputValue(), '');
    assert.equal(await page.locator('#bcPreviewChecklist').innerText(), '');
    // Mixed UOM values must not be added together as if they shared a unit.
    await page.evaluate(() => {
      window.currentCustomer = () => ({ no: '100139' });
      window.orderRows = () => [
        { p: { sku: '105059A' }, qty: 24, unit: 'PK' },
        { p: { sku: '106032A' }, qty: 2, unit: 'EA' }
      ];
    });
    await page.locator('#bcPreviewBtn').click();
    assert.match(await page.locator('#bcPreviewSummary').innerText(), /2 EA、24 PK/);
    // Duplicate rows should be flagged without being merged or dropped.
    await page.evaluate(() => {
      window.currentCustomer = () => ({ no: '100139', name: 'Browser Test' });
      window.orderRows = () => [
        { p: { sku: '105059A' }, qty: 2, unit: 'CS' },
        { p: { sku: '105059A' }, qty: 3, unit: 'CS' }
      ];
    });
    await page.locator('#bcPreviewBtn').click();
    assert.match(await page.locator('#bcPreviewSummary').innerText(), /SKU 与单位相同/);
    assert.match(await page.locator('#bcPreviewSummary').innerText(), /5 CS/);
    assert.equal((await page.locator('#bcPreviewPaste').inputValue()).split(String.fromCharCode(10)).length, 2);
    // Delayed clipboard completion must not restore a stale copy button or status.
    await page.evaluate(() => {
      window.__releaseCopy = null;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: () => new Promise(resolve => { window.__releaseCopy = resolve; })
      } });
    });
    await page.locator('#bcPreviewCopy').click({ noWaitAfter: true });
    await page.waitForFunction(() => typeof window.__releaseCopy === 'function');
    await page.evaluate(() => window.roxyInvalidateBcPreview());
    await page.evaluate(() => window.__releaseCopy());
    assert.equal(await page.locator('#bcPreviewCopy').isDisabled(), true);
    assert.equal(await page.locator('#bcPreviewPaste').inputValue(), '');
    assert.equal(await page.locator('#bcPreviewCopyStatus').innerText(), '');
    // A pending customer-number copy must also stay invalid after a cart/customer change.
    await page.evaluate(() => {
      window.currentCustomer = () => ({ no: '100139', name: 'Browser Test' });
      window.orderRows = () => [{ p: { sku: '105059A' }, qty: 1, unit: 'CS' }];
    });
    await page.locator('#bcPreviewBtn').click();
    await page.evaluate(() => {
      window.__releaseCustomerCopy = null;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: () => new Promise(resolve => { window.__releaseCustomerCopy = resolve; })
      } });
    });
    await page.locator('#bcPreviewCopyCustomer').click({ noWaitAfter: true });
    await page.waitForFunction(() => typeof window.__releaseCustomerCopy === 'function');
    await page.evaluate(() => window.roxyInvalidateBcPreview());
    await page.evaluate(() => window.__releaseCustomerCopy());
    assert.equal(await page.locator('#bcPreviewCopyCustomer').isDisabled(), true);
    assert.equal(await page.locator('#bcPreviewCopyStatus').innerText(), '');
    assert.match(await page.locator('#bcPreviewNextStep').innerText(), /操作顺序/);
    // Load the real catalog HTML, not only the isolated fixture.
    const fs = require('node:fs');
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const fullPage = await browser.newPage();
    fullPage.setDefaultTimeout(10000);
    fullPage.setDefaultNavigationTimeout(15000);
    const fullPageErrors = [];
    fullPage.on('pageerror', e => fullPageErrors.push(e.message));
    // Avoid external network or BC access; the script is loaded explicitly below.
    await fullPage.route('**/*', route => route.abort());
    // Keep the actual page markup but remove all executable scripts from this integration fixture.
    // The production inline script is large and may perform unrelated startup work.
    const isolatedHtml = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    await fullPage.setContent(isolatedHtml, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await fullPage.addScriptTag({ path: path.join(__dirname, '..', 'bc-order-preview.js') });
    assert.equal(await fullPage.locator('#bcPreviewBtn').count(), 1);
    await fullPage.evaluate(() => {
      window.currentCustomer = () => ({ no: '100139', name: 'Integration Test' });
      window.orderRows = () => [{ p: { sku: '105059A', name_en: 'Product' }, qty: 1, unit: 'CS' }];
    });
    await fullPage.locator('#bcPreviewBtn').evaluate(el => el.click());
    const fullResult = JSON.parse(await fullPage.locator('#bcPreviewJson').inputValue());
    assert.equal(fullResult.valid, true);
    assert.equal(fullResult.preview.simulationOnly, true);
    assert.match(await fullPage.locator('#bcPreviewChecklist').innerText(), /客户编号：100139/);
    assert.match(await fullPage.locator('#bcPreviewChecklist').innerText(), /商品行数：1/);
    assert.match(await fullPage.locator('#bcPreviewChecklist').innerText(), /未提供 Ship-to Code/);
    assert.equal(await fullPage.locator('#bcPreviewCopy').isEnabled(), true);
    assert.equal(await fullPage.locator('#bcPreviewCopyCustomer').isEnabled(), true);
    assert.equal(await fullPage.locator('#bcPreviewPaste').inputValue(), ['Item', '', '105059A', '', 1, 'CS'].join(String.fromCharCode(9)));
    await fullPage.evaluate(() => {
      window.__fullCopied = '';
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async value => { window.__fullCopied = value; }
      } });
    });
    await fullPage.locator('#bcPreviewCopyCustomer').evaluate(el => el.click());
    await fullPage.waitForFunction(() => window.__fullCopied === '100139');
    assert.match(await fullPage.locator('#bcPreviewNextStep').innerText(), /第 2 步/);
    assert.match(await fullPage.locator('#bcPreviewCopyStatus').innerText(), /客户编号/);
    await fullPage.locator('#bcPreviewCopy').evaluate(el => el.click());
    await fullPage.waitForFunction(() => window.__fullCopied !== '');
    assert.equal(await fullPage.evaluate(() => window.__fullCopied), await fullPage.locator('#bcPreviewPaste').inputValue());
    assert.match(await fullPage.locator('#bcPreviewCopyStatus').innerText(), /已复制/);
    assert.match(await fullPage.locator('#bcPreviewNextStep').innerText(), /第 3 步/);
    await fullPage.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: async () => { throw new Error('permission denied'); } }
    }));
    await fullPage.locator('#bcPreviewCopyCustomer').evaluate(el => el.click());
    await fullPage.waitForFunction(() => document.getElementById('bcPreviewCopyStatus').textContent.includes('手动复制'));
    assert.match(await fullPage.locator('#bcPreviewCopyStatus').innerText(), /手动复制/);
    await fullPage.evaluate(() => window.roxyInvalidateBcPreview());
    assert.equal(await fullPage.locator('#bcPreviewCopy').isDisabled(), true);
    assert.equal(await fullPage.locator('#bcPreviewPaste').inputValue(), '');
    assert.equal(await fullPage.locator('#bcPreviewChecklist').innerText(), '');
    await fullPage.close();
    assert.deepEqual(errors, []);
    console.log('Chromium smoke test passed: preview, data, invalidation, no page errors');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
