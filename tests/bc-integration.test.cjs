'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { createBcClient, normalizeCart } = require('../bc-integration/client.cjs');
const { openOrderStore } = require('../order-simulator/orders.cjs');
const { env, documentId, customerNumber, seedItems, contractMock, connectorConfig } = require('./bc-integration-fixture.cjs');

const cart = () => ({
  requestId: randomUUID(), customerNumber, shipToCode: '',
  lines: seedItems.map(([sku, quantity, unit]) => ({ sku, quantity, unit }))
});

function connect(config, fake, file = ':memory:') {
  const client = createBcClient(config, fake);
  return openOrderStore(file, {
    gateway: client.gateway, normalizePayload: input => normalizeCart(input, config.shipToMap),
    scope: [config.tenant, config.environment, config.company, config.documentType].join(':')
  });
}
const writes = fake => fake.calls.filter(call => call.method === 'POST' && call.url.origin === 'https://api.businesscentral.dynamics.com');

test('Production quote inspection reads five rows across pages without a Business Central write', async () => {
  const production = { ...env, ROXY_BC_ENVIRONMENT: 'Production', ROXY_BC_WRITE_SANDBOX: 'Production' };
  assert.throws(() => connectorConfig(production, 'quote', { write: true }), /Sandbox/);
  assert.throws(() => connectorConfig({ ...env, ROXY_BC_WRITE_SANDBOX: 'OTHER' }, 'order', { write: true }), /Sandbox/);
  const config = connectorConfig(production, 'quote');
  const initial = { header: { number: 'Q-DEMO-001', id: documentId, customerNumber },
    lines: normalizeCart(cart(), {}).lines };
  const fake = contractMock(config, { initial });
  const inspected = await createBcClient(config, fake).inspect('Q-DEMO-001');
  assert.deepEqual(inspected, initial);
  assert.equal(writes(fake).length, 0);
  assert.ok(fake.calls.find(call => call.url.searchParams.get('$filter') === "number eq 'Q-DEMO-001'"));
  assert.equal(fake.calls.filter(call => call.url.host === 'login.microsoftonline.com').length, 1);
  assert.equal(fake.calls.filter(call => call.url.pathname.endsWith('/salesQuoteLines')).length, 2);
});

test('quote and order checkout send their own nested lines and recover an interrupted write without duplication', async t => {
  const workdir = mkdtempSync(join(tmpdir(), 'roxy-bc-contract-'));
  t.after(() => rmSync(workdir, { recursive: true, force: true }));
  for (const documentType of ['quote', 'order']) {
    const input = cart();
    const config = connectorConfig(env, documentType, { write: true });
    const fake = contractMock(config, { loseResponse: true });
    const file = join(workdir, documentType + '.sqlite');
    const first = connect(config, fake, file);
    try { assert.equal((await first.create(input)).status, 'PendingVerification'); }
    finally { first.close(); }
    const reopened = connect(config, fake, file);
    try {
      const saved = await reopened.check(input.requestId);
      assert.equal(saved.status, 'Draft');
      assert.equal(saved.orderNumber, fake.number);
      assert.equal(saved.simulationOnly, false);
      assert.deepEqual(saved.lines, normalizeCart(input, {}).lines);
      assert.equal((await reopened.create(input)).orderNumber, fake.number);
      assert.equal(writes(fake).length, 1);
      assert.equal(fake.calls.filter(call => call.url.pathname.endsWith('/customers')).length, 1);
      assert.equal(fake.calls.filter(call => call.url.pathname.endsWith('/items')).length, 1);
    } finally { reopened.close(); }
  }
});

test('blocked items and unknown ship-to codes fail before posting', async t => {
  const config = connectorConfig(env, 'order', { write: true });
  const fake = contractMock(config, { blocked: true });
  const store = connect(config, fake);
  t.after(() => store.close());
  await assert.rejects(store.create({ ...cart(), shipToCode: 'UNKNOWN' }), /地址映射/);
  const input = cart();
  const rejected = await store.create(input);
  assert.equal(rejected.status, 'Rejected');
  assert.match(rejected.error, /已冻结/);
  assert.deepEqual(await store.check(input.requestId), rejected);
  assert.equal(writes(fake).length, 0);
});

test('partial quantity and malicious pagination never count as verified receipt', async t => {
  const config = connectorConfig(env, 'order', { write: true });
  const fake = contractMock(config, { persistLines: lines => [{ ...lines[0], quantity: 0 }, ...lines.slice(1)] });
  const store = connect(config, fake);
  t.after(() => store.close());
  const input = cart();
  assert.equal((await store.create(input)).status, 'NeedsReview');
  assert.equal((await store.check(input.requestId)).status, 'NeedsReview');
  assert.equal(writes(fake).length, 1);

  const hostile = contractMock(config, { initial: fake.getSaved(), otherPage: 'https://outside.invalid/steal' });
  await assert.rejects(createBcClient(config, hostile).inspect('SO-DEMO-1'), /分页地址无效/);
  assert.ok(hostile.calls.every(call => call.url.hostname !== 'outside.invalid'));
});

test('configured ship-to is mapped to writable address fields and checked on readback', async t => {
  const config = connectorConfig(env, 'quote', { write: true });
  config.shipToMap[customerNumber] = { STORE1: { shipToName: 'Test branch', shipToAddressLine1: '123 Test Blvd', shipToCity: 'Test City' } };
  const fake = contractMock(config);
  const store = connect(config, fake);
  t.after(() => store.close());
  const input = { ...cart(), shipToCode: 'STORE1' };
  assert.equal((await store.create(input)).status, 'Draft');
  const wire = JSON.parse(writes(fake)[0].body);
  assert.equal(wire.shipToAddressLine1, '123 Test Blvd');
  assert.equal(wire.shipToCode, undefined);
});

test('one request journal cannot be reused for another company, environment, or document type', t => {
  const dir = mkdtempSync(join(tmpdir(), 'roxy-bc-target-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'orders.sqlite');
  const quote = connectorConfig(env, 'quote', { write: true });
  const order = connectorConfig(env, 'order', { write: true });
  connect(quote, contractMock(quote), file).close();
  assert.throws(() => connect(order, contractMock(order), file), /其他 BC 目标/);
});

test('offline config check reports readiness without exposing credential values or contacting BC', () => {
  const command = join(__dirname, '..', 'bc-integration', 'cli.cjs');
  const values = { ...env, ROXY_BC_CLIENT_SECRET: 'SENSITIVE-TEST-SECRET-DO-NOT-PRINT' };
  const ok = spawnSync(process.execPath, [command, 'check-config', 'quote'], {
    env: { PATH: process.env.PATH || '', ...values }, encoding: 'utf8', timeout: 5000
  });
  assert.equal(ok.status, 0, ok.stderr);
  const report = JSON.parse(ok.stdout);
  assert.equal(report.mode, 'local_config_only');
  assert.equal(report.networkRequests, 0);
  assert.equal(report.readyForReadOnlyAttempt, true);
  assert.equal(report.checks.length, 5);
  assert.ok(report.checks.every(check => check.status === 'configured'));
  assert.doesNotMatch(ok.stdout + ok.stderr, /SENSITIVE-TEST-SECRET|[0-9a-f]{8}-[0-9a-f]{4}/i);

  const missing = spawnSync(process.execPath, [command, 'check-config', 'quote'], {
    env: { PATH: process.env.PATH || '' }, encoding: 'utf8', timeout: 5000
  });
  assert.equal(missing.status, 0, missing.stderr);
  const absent = JSON.parse(missing.stdout);
  assert.equal(absent.readyForReadOnlyAttempt, false);
  assert.ok(absent.checks.every(check => check.status === 'missing_or_invalid'));
});
