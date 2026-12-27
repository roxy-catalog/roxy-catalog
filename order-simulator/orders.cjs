'use strict';

const { DatabaseSync } = require('node:sqlite');

const demoCustomer = { id: 'roxy-demo', no: '000ROXY-DEMO', name: 'Roxy 模拟客户', shipTo: 'DEMO-WH' };
const demoItems = [
  { sku: '101103A', quantity: 2, unit: 'CS' },
  { sku: '101104A', quantity: 3, unit: 'PK' },
  { sku: '105059A', quantity: 1, unit: 'CS' },
  { sku: '106032A', quantity: 4, unit: 'PK' },
  { sku: '116812A', quantity: 5, unit: 'CS' }
];

const demoUnits = new Map(demoItems.map(({ sku, unit }) => [sku, unit]));

class OrderError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function orderPayload(input) {
  if (input?.customerNumber !== demoCustomer.no) throw new OrderError(422, '请选择 Roxy 模拟客户。');
  if (input.shipToCode !== demoCustomer.shipTo) throw new OrderError(422, '模拟客户的 Ship-to Code 应为 DEMO-WH。');
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 50) {
    throw new OrderError(422, '订单必须包含 1–50 行商品。');
  }
  const lines = input.lines.map((line, index) => {
    const row = index + 1;
    const expectedUnit = demoUnits.get(line?.sku);
    if (!expectedUnit) throw new OrderError(422, '第 ' + row + ' 行 SKU 不在模拟目录中。');
    if (line.unit !== expectedUnit) throw new OrderError(422, '第 ' + row + ' 行单位应为 ' + expectedUnit + '。');
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 9999) {
      throw new OrderError(422, '第 ' + row + ' 行数量必须为 1–9999 的整数。');
    }
    return {
      lineType: 'Item',
      lineObjectNumber: line.sku,
      quantity: line.quantity,
      unitOfMeasureCode: line.unit
    };
  });
  return { customerNumber: input.customerNumber, shipToCode: input.shipToCode, lines };
}

function requestIdOf(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)) {
    throw new OrderError(400, '订单请求编号无效。');
  }
  return value;
}

function openOrderStore(filename, {
  gateway, loseFirstReceipt = false, normalizePayload = orderPayload, scope = 'simulator'
} = {}) {
  const simulationOnly = scope === 'simulator';
  if (!simulationOnly && !gateway) throw new Error('BC 请求日志需要 BC 连接。');
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      payload TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS order_requests (
      request_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      order_number TEXT,
      rejection TEXT,
      dispatch_started INTEGER NOT NULL DEFAULT 1 CHECK (dispatch_started IN (0, 1))
    ) STRICT;
    -- Original simulator databases contain completed orders without request rows.
    INSERT INTO order_requests (request_id, payload, order_number)
      SELECT request_id, payload, printf('SIM-%06d', id) FROM orders WHERE true
      ON CONFLICT(request_id) DO NOTHING;
  `);
  const columns = db.prepare('PRAGMA table_info(order_requests)').all().map(column => column.name);
  if (!columns.includes('dispatch_started')) {
    // Older undecided requests may have reached the downstream system.
    db.exec('ALTER TABLE order_requests ADD COLUMN dispatch_started INTEGER NOT NULL DEFAULT 1 CHECK (dispatch_started IN (0, 1))');
  }
  if (!columns.includes('rejection')) db.exec('ALTER TABLE order_requests ADD COLUMN rejection TEXT');
  db.exec('CREATE TABLE IF NOT EXISTS journal_target (id INTEGER PRIMARY KEY CHECK (id = 1), scope TEXT NOT NULL) STRICT');
  const bound = db.prepare('SELECT scope FROM journal_target WHERE id = 1').get();
  if ((bound && bound.scope !== scope) ||
    (!bound && !simulationOnly && db.prepare('SELECT 1 FROM order_requests LIMIT 1').get())) {
    db.close();
    throw new Error('请求日志已用于其他 BC 目标或模拟环境。请使用独立数据库。');
  }
  db.prepare('INSERT INTO journal_target (id, scope) VALUES (1, ?) ON CONFLICT(id) DO NOTHING').run(scope);
  db.exec(`
    CREATE INDEX IF NOT EXISTS order_requests_queue ON order_requests (dispatch_started) WHERE order_number IS NULL;
    COMMIT;
  `);
  const reserve = db.prepare(`
    INSERT INTO order_requests (request_id, payload, dispatch_started) VALUES (?, ?, 0)
    ON CONFLICT(request_id) DO NOTHING
  `);
  const find = db.prepare('SELECT payload, order_number, rejection, dispatch_started FROM order_requests WHERE request_id = ?');
  const claim = db.prepare(`
    UPDATE order_requests SET dispatch_started = 1
    WHERE request_id = ? AND dispatch_started = 0 AND order_number IS NULL
    RETURNING payload
  `);
  const queued = db.prepare(`
    SELECT request_id FROM order_requests
    WHERE dispatch_started = 0 AND order_number IS NULL ORDER BY rowid LIMIT 20
  `);
  const recordReceipt = db.prepare('UPDATE order_requests SET order_number = ? WHERE request_id = ? AND order_number IS NULL');

  const recordRejection = db.prepare('UPDATE order_requests SET rejection = ? WHERE request_id = ? AND order_number IS NULL');

  if (!gateway) {
    const insertOrder = db.prepare('INSERT INTO orders (request_id, payload) VALUES (?, ?) RETURNING id');
    const findOrder = db.prepare('SELECT id, payload FROM orders WHERE request_id = ?');
    const resultOf = row => ({ orderNumber: 'SIM-' + String(row.id).padStart(6, '0'), payload: row.payload });
    gateway = {
      async create(requestId, payload) {
        // This insert commits independently of the request journal update.
        const order = insertOrder.get(requestId, payload);
        if (loseFirstReceipt) {
          loseFirstReceipt = false;
          throw new Error('Simulated timeout after downstream commit');
        }
        return resultOf({ ...order, payload });
      },
      async find(requestId) {
        const row = findOrder.get(requestId);
        return row ? resultOf(row) : null;
      }
    };
  }

  function receipt(requestId, row, replayed) {
    return {
      requestId,
      orderNumber: row.order_number,
      status: 'Draft',
      simulationOnly,
      replayed,
      ...JSON.parse(row.payload)
    };
  }

  function pending(requestId, status = 'PendingVerification') {
    return { requestId, status, simulationOnly };
  }

  function confirm(requestId, row, downstream, replayed) {
    if (!downstream) return pending(requestId);
    if (downstream.payload !== row.payload || !downstream.orderNumber) {
      return { ...pending(requestId, 'NeedsReview'), ...(downstream.orderNumber ? { orderNumber: downstream.orderNumber } : {}) };
    }
    recordReceipt.run(downstream.orderNumber, requestId);
    const saved = find.get(requestId);
    if (saved.order_number !== downstream.orderNumber) return pending(requestId, 'NeedsReview');
    return receipt(requestId, saved, replayed || downstream.replayed === true);
  }

  async function reconcile(requestId, row) {
    if (row.order_number) return receipt(requestId, row, true);
    if (row.rejection) return { ...pending(requestId, 'Rejected'), error: row.rejection };
    if (!row.dispatch_started) return pending(requestId, 'Queued');
    let downstream;
    try { downstream = await gateway.find(requestId, row.payload); }
    catch { return pending(requestId); }
    return confirm(requestId, row, downstream, true);
  }

  function enqueue(input) {
    const requestId = requestIdOf(input?.requestId);
    const payload = JSON.stringify(normalizePayload(input));
    reserve.run(requestId, payload);
    if (find.get(requestId).payload !== payload) throw new OrderError(409, '同一个请求编号已经用于另一份订单。');
    return requestId;
  }

  async function dispatch(requestId) {
    const row = claim.get(requestId);
    if (!row) return reconcile(requestId, find.get(requestId));

    // Persist the claim before crossing into the downstream system.
    let downstream;
    try { downstream = await gateway.create(requestId, row.payload); }
    catch (error) {
      // Only explicit preflight rejection proves that no write was attempted.
      if (!(error instanceof OrderError) || error.status !== 422) return pending(requestId);
      recordRejection.run(error.message, requestId);
      return reconcile(requestId, find.get(requestId));
    }
    return confirm(requestId, row, downstream, false);
  }

  return {
    enqueue,
    async create(input) { return dispatch(enqueue(input)); },
    async resumeQueued() {
      for (const { request_id: requestId } of queued.all()) {
        await dispatch(requestId);
      }
    },
    async check(value) {
      const requestId = requestIdOf(value);
      const row = find.get(requestId);
      if (!row) throw new OrderError(404, '未找到此订单请求。');
      return reconcile(requestId, row);
    },
    close() { db.close(); }
  };
}

module.exports = { demoCustomer, demoItems, openOrderStore, requestIdOf, OrderError };
