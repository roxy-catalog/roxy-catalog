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
    assert.equal(await page.locator('#bcPreviewNextStep').innerText(), '');
    // Exercise the shipped HTML and all of its scripts at a secure localhost origin.
    const context = await browser.newContext();
    const origin = 'http://localhost:8123';
    const files = new Map([
      ['/index.html', 'text/html'],
      ['/bc-order-preview.js', 'application/javascript']
    ]);
    const externalNavigations = [];
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      const type = files.get(url.pathname);
      if (url.origin === origin && type) {
        return route.fulfill({ path: path.join(__dirname, '..', url.pathname), contentType: type });
      }
      if (route.request().isNavigationRequest()) externalNavigations.push(url.href);
      return route.abort();
    });
    const items = [
      ['105059A', 3, 'CS'], ['106032A', 2, 'PK'], ['116812A', 5, 'CS'],
      ['101103A', 1, 'CS'], ['101104A', 4, 'PK']
    ];
    await context.addInitScript(({ origin, items }) => {
      if (location.origin !== origin) return;
      const bySku = column => Object.fromEntries(items.map(row => [row[0], row[column]]));
      localStorage.setItem('roxy_selected', JSON.stringify(items.map(row => row[0])));
      localStorage.setItem('roxy_quantities', JSON.stringify(bySku(1)));
      localStorage.setItem('roxy_units', JSON.stringify(bySku(2)));
      localStorage.setItem('roxy_customers', JSON.stringify({
        currentId: 'test',
        customers: [{ id: 'test', no: '001234', name: 'Browser Test', shipTo: 'TEST-STORE' }]
      }));
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async value => { window.__fullCopied = value; }
      } });
    }, { origin, items });
    const fullPage = await context.newPage();
    fullPage.setDefaultTimeout(10000);
    fullPage.on('pageerror', e => errors.push(e.message));
    fullPage.on('dialog', dialog => dialog.accept());
    const openPreview = async () => {
      await fullPage.locator('#cartBtn').click();
      await fullPage.locator('#bcPreviewBtn').click();
    };
    await fullPage.goto(origin + '/index.html');
    await openPreview();
    const resultOnPage = JSON.parse(await fullPage.locator('#bcPreviewJson').inputValue());
    assert.equal(resultOnPage.valid, true);
    assert.equal(resultOnPage.preview.documentType, 'Sales Quote');
    assert.equal(resultOnPage.preview.simulationOnly, true);
    assert.match(await fullPage.locator('#bcPreviewChecklist').textContent(), /商品行数：5/);
    assert.match(await fullPage.locator('#bcPreviewChecklist').textContent(), /TEST-STORE/);
    await fullPage.locator('#bcPreviewCopyCustomer').click();
    await fullPage.waitForFunction(() => window.__fullCopied === '001234');
    assert.match(await fullPage.locator('#bcPreviewNextStep').innerText(), /第 2 步/);
    await fullPage.locator('#bcPreviewCopy').click();
    const pasteText = await fullPage.locator('#bcPreviewPaste').inputValue();
    await fullPage.waitForFunction(value => window.__fullCopied === value, pasteText);
    assert.deepEqual(pasteText.split('\n').sort(), items.map(([sku, quantity, unit]) =>
      ['Item', '', sku, '', quantity, unit].join('\t')).sort());
    await fullPage.evaluate(() => { window.__fullCopied = ''; });
    await fullPage.locator('#cartExportBtn').click();
    await fullPage.locator('#cartCopyPasteMain').click();
    await fullPage.waitForFunction(value => window.__fullCopied === value, pasteText);

    const link = fullPage.locator('#bcOpenWorkspace');
    assert.equal(await link.isHidden(), true);
    await fullPage.getByText('配置 BC 报价单入口').click();
    const urlInput = fullPage.locator('#bcWorkspaceUrl');
    await urlInput.fill('https://businesscentral.dynamics.com.example.com/Sandbox');
    await fullPage.getByRole('button', { name: '保存入口' }).click();
    assert.equal(await link.isHidden(), true);
    await urlInput.fill('https://businesscentral.dynamics.com/api/v2.0');
    await fullPage.getByRole('button', { name: '保存入口' }).click();
    assert.equal(await link.isHidden(), true);
    await urlInput.fill('https://businesscentral.dynamics.com/SampleTenant/Sandbox?company=Sample%20Company&page=41&mode=Create&bookmark=discard&filter=discard#discard');
    await fullPage.getByRole('button', { name: '保存入口' }).click();
    const expectedLink = 'https://businesscentral.dynamics.com/SampleTenant/Sandbox?company=Sample+Company&page=9300&mode=View';
    assert.equal(await link.getAttribute('href'), expectedLink);
    assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
    assert.deepEqual(externalNavigations, []);
    const [popup] = await Promise.all([context.waitForEvent('page'), link.click()]);
    assert.deepEqual(externalNavigations, [expectedLink]);
    await popup.close();
    await fullPage.reload();
    await openPreview();
    assert.equal(await link.getAttribute('href'), expectedLink);
    await fullPage.getByText('配置 BC 报价单入口').click();
    await fullPage.locator('#bcWorkspaceClear').click();
    assert.equal(await link.getAttribute('href'), null);
    assert.equal(await fullPage.evaluate(() => localStorage.getItem('roxy_bc_quotes_url')), null);

    await fullPage.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: async () => { throw new Error('permission denied'); } }
    }));
    await fullPage.locator('#bcPreviewCopyCustomer').click();
    assert.equal(await fullPage.locator('#bcCustomerText').evaluate(el =>
      el === document.activeElement && el.value.slice(el.selectionStart, el.selectionEnd)), '001234');
    await fullPage.locator('#bcPreviewCopy').click();
    assert.equal(await fullPage.locator('#bcPreviewPaste').evaluate(el =>
      el === document.activeElement && el.value.slice(el.selectionStart, el.selectionEnd)), pasteText);
    await fullPage.locator('#cartRows .qty-input').first().fill('8');
    assert.equal(await fullPage.locator('#bcPreviewPanel').isHidden(), true);
    assert.equal(await fullPage.locator('#bcCustomerText').inputValue(), '');
    assert.equal(await fullPage.locator('#bcPreviewPaste').inputValue(), '');
    await context.close();
    assert.deepEqual(errors, []);
    console.log('Chromium smoke test passed: preview, data, invalidation, no page errors');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
