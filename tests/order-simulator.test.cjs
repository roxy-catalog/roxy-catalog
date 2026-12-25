'use strict';

const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { demoCustomer, demoItems, openOrderStore } = require('../order-simulator/orders.cjs');
const { createSimulator } = require('../order-simulator/server.cjs');

function order() {
  return { requestId: randomUUID(), customerNumber: demoCustomer.no, shipToCode: demoCustomer.shipTo,
    lines: structuredClone(demoItems) };
}

test('rejects entire orders with invalid customer, address, SKU, UOM or quantity', t => {
  const store = openOrderStore(':memory:');
  t.after(() => store.close());
  const mutations = [
    input => { input.customerNumber = ''; },
    input => { input.shipToCode = 'OTHER'; },
    input => { input.lines[4].sku = 'UNKNOWN'; },
    input => { input.lines[4].unit = 'EA'; },
    input => { input.lines[4].quantity = 1.5; },
    input => { input.lines = []; }
  ];
  for (const mutate of mutations) {
    const input = order();
    mutate(input);
    assert.throws(() => store.create(input), { status: 422 });
  }
  assert.equal(store.create(order()).orderNumber, 'SIM-000001');
});

test('persists a complete draft and returns the same receipt after restart', t => {
  const dir = mkdtempSync(join(tmpdir(), 'roxy-simulator-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = join(dir, 'orders.sqlite');
  const input = order();
  const originalStore = openOrderStore(filename);
  const first = originalStore.create(input);
  originalStore.close();
  assert.equal(first.status, 'Draft');
  assert.equal(first.simulationOnly, true);
  assert.equal(first.replayed, false);
  assert.equal(first.customerNumber, demoCustomer.no);
  assert.deepEqual(first.lines.map(line => [line.lineObjectNumber, line.quantity, line.unitOfMeasureCode]),
    demoItems.map(line => [line.sku, line.quantity, line.unit]));

  const reopenedStore = openOrderStore(filename);
  try {
    assert.deepEqual(reopenedStore.create(input), { ...first, replayed: true });
    input.lines[0].quantity += 1;
    assert.throws(() => reopenedStore.create(input), { status: 409 });
    assert.equal(reopenedStore.create(order()).orderNumber, 'SIM-000002');
  } finally {
    reopenedStore.close();
  }
});

test('same-origin concurrent submissions create one order and cross-origin requests are rejected', async t => {
  const server = createSimulator(':memory:').listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const input = order();
  const submit = from => fetch(origin + '/api/simulated-orders', {
    method: 'POST', headers: { origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(input)
  });
  assert.equal((await submit('https://example.com')).status, 403);
  const results = await Promise.all(Array.from({ length: 6 }, () => submit(origin)));
  assert.equal(results.filter(result => result.status === 201).length, 1);
  assert.equal(results.filter(result => result.status === 200).length, 5);
  const receipts = await Promise.all(results.map(result => result.json()));
  assert.deepEqual([...new Set(receipts.map(receipt => receipt.orderNumber))], ['SIM-000001']);
});
