const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setContent(`
      <button id="bcPreviewBtn">Preview</button>
      <section id="bcPreviewPanel" hidden>
        <p id="bcPreviewSummary"></p>
        <div id="bcPreviewDetails"></div>
        <textarea id="bcPreviewJson"></textarea>
      </section>
    `);
    await page.evaluate(() => {
      window.currentCustomer = () => ({ no: '100139', name: 'Browser Test', shipTo: 'STORE01' });
      window.orderRows = () => [{ p: { sku: '105059A', name_en: 'Sample' }, qty: 3, unit: 'CS' }];
    });
    await page.addScriptTag({ path: path.join(__dirname, '..', 'bc-order-preview.js') });
    await page.locator('#bcPreviewBtn').click();
    assert.equal(await page.locator('#bcPreviewPanel').isVisible(), true);
    assert.match(await page.locator('#bcPreviewSummary').innerText(), /3 CS/);
    assert.match(await page.locator('#bcPreviewDetails').innerText(), /105059A/);
    const result = JSON.parse(await page.locator('#bcPreviewJson').inputValue());
    assert.equal(result.valid, true);
    assert.equal(result.preview.simulationOnly, true);
    await page.evaluate(() => window.roxyInvalidateBcPreview());
    assert.equal(await page.locator('#bcPreviewPanel').isVisible(), false);
    assert.deepEqual(errors, []);
    console.log('Chromium smoke test passed: preview, data, invalidation, no page errors');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
