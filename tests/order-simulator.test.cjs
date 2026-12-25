'use strict';

const { DatabaseSync } = require('node:sqlite');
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

test('rejects entire orders with invalid customer, address, SKU, UOM or quantity', async t => {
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
    await assert.rejects(store.create(input), { status: 422 });
  }
  assert.equal((await store.create(order())).orderNumber, 'SIM-000001');
});

test('persists a complete draft and returns the same receipt after restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'roxy-simulator-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = join(dir, 'orders.sqlite');
  const input = order();
  const originalStore = openOrderStore(filename);
  const first = await originalStore.create(input);
  originalStore.close();
  assert.equal(first.status, 'Draft');
  assert.equal(first.simulationOnly, true);
  assert.equal(first.replayed, false);
  assert.equal(first.customerNumber, demoCustomer.no);
  assert.deepEqual(first.lines.map(line => [line.lineObjectNumber, line.quantity, line.unitOfMeasureCode]),
    demoItems.map(line => [line.sku, line.quantity, line.unit]));

  const reopenedStore = openOrderStore(filename);
  try {
    assert.deepEqual(await reopenedStore.create(input), { ...first, replayed: true });
    input.lines[0].quantity += 1;
    await assert.rejects(reopenedStore.create(input), { status: 409 });
    assert.equal((await reopenedStore.create(order())).orderNumber, 'SIM-000002');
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


test('recovers an order committed before the downstream response was lost, across a restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'roxy-reconcile-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = join(dir, 'orders.sqlite');
  const input = order();
  const first = openOrderStore(filename, { loseFirstReceipt: true });
  try {
    assert.equal((await first.create(input)).status, 'PendingVerification');
  } finally {
    first.close();
  }

  const reopened = openOrderStore(filename);
  try {
    const recovered = await reopened.check(input.requestId);
    assert.equal(recovered.status, 'Draft');
    assert.equal(recovered.orderNumber, 'SIM-000001');
    assert.equal(recovered.replayed, true);
    assert.equal((await reopened.create(input)).orderNumber, 'SIM-000001');
    assert.equal((await reopened.create(order())).orderNumber, 'SIM-000002');
  } finally {
    reopened.close();
  }
});

test('concurrent and unresolved requests can only reconcile; mismatched lookup needs review', async t => {
  let calls = 0;
  const input = order();
  let finishWrite;
  let found = null;
  const store = openOrderStore(':memory:', { gateway: {
    async create() {
      calls += 1;
      return new Promise((resolve, reject) => { finishWrite = reject; });
    },
    async find() { return found; }
  } });
  t.after(() => store.close());
  const outstanding = store.create(input);
  assert.equal((await store.create(input)).status, 'PendingVerification');
  finishWrite(new Error('ambiguous time-out'));
  assert.equal((await outstanding).status, 'PendingVerification');
  assert.equal((await store.check(input.requestId)).status, 'PendingVerification');
  assert.equal((await store.create(input)).status, 'PendingVerification');
  found = {
    orderNumber: 'SIM-OTHER',
    payload: JSON.stringify({
      customerNumber: input.customerNumber,
      shipToCode: input.shipToCode,
      lines: input.lines.map(({ sku, quantity, unit }, index) => ({
        lineType: 'Item', lineObjectNumber: sku, quantity: index === 0 ? 0 : quantity, unitOfMeasureCode: unit
      }))
    })
  };
  assert.equal((await store.check(input.requestId)).status, 'NeedsReview');
  assert.equal(calls, 1);
});

test('existing orders from the previous simulator remain available with the same numbering', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'roxy-legacy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = join(dir, 'orders.sqlite');
  const input = order();
  const legacy = new DatabaseSync(filename);
  legacy.exec('CREATE TABLE orders (id INTEGER PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, payload TEXT NOT NULL) STRICT');
  const payload = {
    customerNumber: input.customerNumber,
    shipToCode: input.shipToCode,
    lines: input.lines.map(({ sku, quantity, unit }) =>
      ({ lineType: 'Item', lineObjectNumber: sku, quantity, unitOfMeasureCode: unit }))
  };
  legacy.prepare('INSERT INTO orders (id, request_id, payload) VALUES (?, ?, ?)').run(7, input.requestId, JSON.stringify(payload));
  legacy.close();
  const store = openOrderStore(filename);
  try {
    assert.equal((await store.check(input.requestId)).orderNumber, 'SIM-000007');
    assert.equal((await store.create(input)).orderNumber, 'SIM-000007');
    assert.equal((await store.create(order())).orderNumber, 'SIM-000008');
  } finally {
    store.close();
  }
});


test('HTTP worker resumes a queued order on restart but leaves older ambiguous requests alone', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'roxy-resume-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = join(dir, 'orders.sqlite');
  const queuedOrder = order();
  const uncertain = order();
  const first = openOrderStore(filename, { gateway: {
    async create() { throw new Error('outcome unknown'); },
    async find() { return null; }
  } });
  try {
    assert.equal(first.enqueue(queuedOrder), queuedOrder.requestId);
    assert.equal((await first.check(queuedOrder.requestId)).status, 'Queued');
    assert.equal((await first.create(uncertain)).status, 'PendingVerification');
  } finally {
    first.close();
  }

  const server = createSimulator(filename).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const check = async request => (await fetch(origin + '/api/simulated-orders/' + request.requestId)).json();
    const resumed = await check(queuedOrder);
    assert.equal(resumed.orderNumber, 'SIM-000001');
    assert.equal(resumed.lines.length, 5);
    assert.equal((await check(uncertain)).status, 'PendingVerification');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
