// Run: node --test tests/bc-order-preview.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const script = fs.readFileSync(path.join(__dirname, '..', 'bc-order-preview.js'), 'utf8');

function run(customer, rows) {
  let click;
  const button = { addEventListener(event, handler) { if (event === 'click') click = handler; } };
  const panel = { hidden: true, scrollIntoView() {} };
  const summary = { textContent: '' };
  const output = { value: '' };
  const details = { textContent: '', style: {} };
  const paste = { value: '' };
  const copy = { disabled: true, addEventListener() {} };
  const copyStatus = { textContent: '' };
  const nodes = { bcPreviewBtn: button, bcPreviewPanel: panel, bcPreviewSummary: summary, bcPreviewJson: output, bcPreviewDetails: details, bcPreviewPaste: paste, bcPreviewCopy: copy, bcPreviewCopyStatus: copyStatus };
  const window = {};
  const context = {
    window,
    document: { getElementById(id) { return nodes[id] || null; } },
    currentCustomer() { return customer; },
    orderRows() { return rows; },
    console
  };
  vm.runInNewContext(script, context, { timeout: 1000 });
  assert.equal(typeof click, 'function', 'preview button must register click handler');
  click();
  return { panel, summary, details, paste, copy, copyStatus, output, window, result: JSON.parse(output.value) };
}
const item = (sku = '105059A', qty = 24, unit = 'PK') => ({ p: { sku, name_en: 'Sample' }, qty, unit });

test('valid cart previews BC sales quote without writing', () => {
  const { panel, result, summary } = run({ no: '100139', name: 'T&T' }, [item()]);
  assert.equal(panel.hidden, false);
  assert.equal(result.valid, true);
  assert.equal(result.preview.simulationOnly, true);
  assert.equal(result.preview.documentType, 'Sales Quote');
  assert.equal(result.preview.customerNumber, '100139');
  assert.equal(result.preview.lines[0].itemNumber, '105059A');
  assert.equal(result.preview.lines[0].quantity, 24);
  assert.equal(result.preview.lines[0].unitOfMeasureCode, 'PK');
  assert.match(summary.textContent, /报价单校验通过/);
});
test('missing customer number is rejected', () => {
  const { result } = run(null, [item()]);
  assert.equal(result.valid, false);
  assert.match(result.errors.join(' '), /客户编号/);
});
test('empty cart is rejected', () => {
  const { result } = run({ no: '100139' }, []);
  assert.equal(result.valid, false);
  assert.match(result.errors.join(' '), /购物车/);
});
test('invalid SKU quantity and UOM are rejected', () => {
  const { result } = run({ no: '100139' }, [item('', 0, '123'), item('ABC', 1.5, 'CS')]);
  assert.equal(result.valid, false);
  assert.equal(result.errors.length, 4);
});
test('CS unit and ship-to code are preserved in preview', () => {
  const { result } = run({ no: '100139', shipTo: 'STORE01' }, [item('106032A', 1, 'CS')]);
  assert.equal(result.valid, true);
  assert.equal(result.preview.shipToCode, 'STORE01');
  assert.equal(result.preview.lines[0].unitOfMeasureCode, 'CS');
});

test('index.html wires the preview and retains six-column BC paste export', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  for (const id of ['bcPreviewBtn', 'bcPreviewPanel', 'bcPreviewJson', 'cartCopyPasteMain']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing ' + id);
  }
  assert.ok(html.includes('<script src="bc-order-preview.js" defer></script>'));
  assert.ok(html.includes("['Item','',p.sku,'',qty,unit||unitOf(p.sku)].join('\\t')"), 'six-column paste export changed');
});

test('catalog base UOM other than CS/PK is supported', () => {
  const { result } = run({ no: '100139' }, [item('105059A', 2, 'EA')]);
  assert.equal(result.valid, true);
  assert.equal(result.preview.lines[0].unitOfMeasureCode, 'EA');
});
test('quantity over cart maximum is rejected', () => {
  const { result } = run({ no: '100139' }, [item('105059A', 10000, 'CS')]);
  assert.equal(result.valid, false);
  assert.match(result.errors.join(' '), /9999/);
});

test('human-readable preview includes customer and lines', () => {
  const { details } = run({ no: '100139', name: 'T&T', shipTo: 'STORE01' }, [item()]);
  assert.match(details.textContent, /100139/);
  assert.match(details.textContent, /STORE01/);
  assert.match(details.textContent, /105059A/);
  assert.match(details.textContent, /24 PK/);
});
test('preview treats untrusted names as text rather than HTML', () => {
  const { details } = run({ no: '100139', name: '<img src=x onerror=alert(1)>' }, [item()]);
  assert.match(details.textContent, /<img src=x/);
  assert.equal(details.style.whiteSpace, 'pre-wrap');
});

test('rejects multiline identifiers before BC integration', () => {
  const customerNo = ['100139', 'SECOND'].join(String.fromCharCode(10));
  const sku = ['105059A', 'X'].join(String.fromCharCode(9));
  const { result } = run({ no: customerNo }, [item(sku)]);
  assert.equal(result.valid, false);
  assert.equal(result.errors.filter(e => /换行或制表符/.test(e)).length, 2);
});

test('changing cart or customer can invalidate a previous preview', () => {
  const { panel, summary, details, output, window } = run({ no: '100139' }, [item()]);
  assert.equal(panel.hidden, false);
  assert.equal(typeof window.roxyInvalidateBcPreview, 'function');
  window.roxyInvalidateBcPreview();
  assert.equal(panel.hidden, true);
  assert.equal(output.value, '');
  assert.equal(summary.textContent, '');
  assert.equal(details.textContent, '');
});
test('cart and customer re-render invalidate stale preview', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /function renderCart\(\)\{\s*if\(window\.roxyInvalidateBcPreview\)/);
  assert.match(html, /function renderCustomers\(\)\{\s*if\(window\.roxyInvalidateBcPreview\)/);
});

test('preview script has no network or BC write capabilities', () => {
  for (const name of ['fetch(', 'XMLHttpRequest(', 'WebSocket(', 'sendBeacon(', 'window.open(']) {
    assert.equal(script.includes(name), false, 'unexpected network API: ' + name);
  }
});
test('missing optional readable-details element does not prevent preview', () => {
  let click;
  const panel = { hidden: true, scrollIntoView() {} };
  const summary = { textContent: '' };
  const output = { value: '' };
  const nodes = {
    bcPreviewBtn: { addEventListener(_, handler) { click = handler; } },
    bcPreviewPanel: panel, bcPreviewSummary: summary, bcPreviewJson: output
  };
  vm.runInNewContext(script, {
    window: {}, document: { getElementById(id) { return nodes[id] || null; } },
    currentCustomer() { return { no: '100139' }; },
    orderRows() { return [item()]; }, console
  }, { timeout: 1000 });
  click();
  assert.equal(JSON.parse(output.value).valid, true);
});

test('quantity edits and UOM edits invalidate an existing preview', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /function setQty\(sku, qty\)\{\s*if\(window\.roxyInvalidateBcPreview\)/);
  const unitHandler = html.match(/rowsEl\.addEventListener\('change', e=>\{ const sel=e\.target\.closest\('\.unit-select'\);[^\n]+/);
  assert.ok(unitHandler, 'missing cart UOM change handler');
  assert.match(unitHandler[0], /window\.roxyInvalidateBcPreview\(\)/);
});

test('mixed-unit order summary does not label every quantity as boxes', () => {
  const { result, summary } = run({ no: '100139' }, [item('105059A', 24, 'PK'), item('106032A', 2, 'EA')]);
  assert.equal(result.valid, true);
  assert.match(summary.textContent, /2 行；数量：2 EA、24 PK/);
  assert.doesNotMatch(summary.textContent, /26 箱/);
});

test('same-unit quantities are combined in the preview summary', () => {
  const { summary, result } = run({ no: '100139' }, [item('105059A', 3, 'CS'), item('106032A', 7, 'CS')]);
  assert.equal(result.valid, true);
  assert.match(summary.textContent, /2 行；数量：10 CS/);
});

test('actual control characters in customer and SKU are rejected', () => {
  const customerNo = ['100139', 'SECOND'].join(String.fromCharCode(10));
  const sku = ['105059A', 'EXTRA'].join(String.fromCharCode(9));
  const { result } = run({ no: customerNo }, [item(sku, 1, 'CS')]);
  assert.equal(result.valid, false);
  assert.equal(result.errors.filter(e => /换行或制表符/.test(e)).length, 2);
});

test('missing ship-to code warns but does not block valid preview', () => {
  const { result, summary } = run({ no: '100139', name: 'T&T' }, [item()]);
  assert.equal(result.valid, true);
  assert.equal(result.preview.shipToCode, '');
  assert.match(result.warnings.join(' '), /Ship-to Code/);
  assert.match(summary.textContent, /确认收货地址/);
});
test('selected ship-to code suppresses address warning', () => {
  const { result, summary } = run({ no: '100139', shipTo: 'STORE01' }, [item()]);
  assert.equal(result.valid, true);
  assert.equal(result.warnings.length, 0);
  assert.doesNotMatch(summary.textContent, /确认收货地址/);
});

test('validated preview generates exact six-column BC paste rows', () => {
  const { paste, result } = run({ no: '100139' }, [item('105059A', 3, 'CS'), item('106032A', 2, 'EA')]);
  assert.equal(result.valid, true);
  assert.equal(paste.value, [['Item', '', '105059A', '', 3, 'CS'].join(String.fromCharCode(9)), ['Item', '', '106032A', '', 2, 'EA'].join(String.fromCharCode(9))].join(String.fromCharCode(10)));
});
test('invalid preview cannot expose BC paste rows', () => {
  const { paste, result } = run({ no: '' }, [item()]);
  assert.equal(result.valid, false);
  assert.equal(paste.value, '');
});

test('copy button enables only after valid order preview', () => {
  const valid = run({ no: '100139' }, [item()]);
  const invalid = run({ no: '' }, [item()]);
  assert.equal(valid.copy.disabled, false);
  assert.equal(invalid.copy.disabled, true);
  valid.window.roxyInvalidateBcPreview();
  assert.equal(valid.copy.disabled, true);
  assert.equal(valid.paste.value, '');
});

test('duplicate SKU and unit are warned but kept as separate lines', () => {
  const { result, paste } = run({ no: '100139' }, [item('105059A', 2, 'CS'), item('105059A', 3, 'CS')]);
  assert.equal(result.valid, true);
  assert.equal(result.preview.lines.length, 2);
  assert.match(result.warnings.join(' '), /SKU 与单位相同/);
  assert.equal(paste.value.split(String.fromCharCode(10)).length, 2);
});
test('same SKU with different units does not trigger duplicate warning', () => {
  const { result } = run({ no: '100139' }, [item('105059A', 2, 'CS'), item('105059A', 3, 'EA')]);
  assert.equal(result.valid, true);
  assert.doesNotMatch(result.warnings.join(' '), /SKU 与单位相同/);
});
