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

function openOrderStore(filename, { gateway, loseFirstReceipt = false } = {}) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      payload TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS order_requests (
      request_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      order_number TEXT
    ) STRICT;
    -- Original simulator databases contain completed orders without request rows.
    INSERT INTO order_requests (request_id, payload, order_number)
      SELECT request_id, payload, printf('SIM-%06d', id) FROM orders WHERE true
      ON CONFLICT(request_id) DO NOTHING;
  `);
  const reserve = db.prepare(`
    INSERT INTO order_requests (request_id, payload) VALUES (?, ?)
    ON CONFLICT(request_id) DO NOTHING RETURNING request_id
  `);
  const find = db.prepare('SELECT payload, order_number FROM order_requests WHERE request_id = ?');
  const recordReceipt = db.prepare('UPDATE order_requests SET order_number = ? WHERE request_id = ? AND order_number IS NULL');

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
      simulationOnly: true,
      replayed,
      ...JSON.parse(row.payload)
    };
  }

  function pending(requestId, status = 'PendingVerification') {
    return { requestId, status, simulationOnly: true };
  }

  function confirm(requestId, row, downstream, replayed) {
    if (!downstream) return pending(requestId);
    if (downstream.payload !== row.payload || !downstream.orderNumber) {
      return pending(requestId, 'NeedsReview');
    }
    recordReceipt.run(downstream.orderNumber, requestId);
    const saved = find.get(requestId);
    if (saved.order_number !== downstream.orderNumber) return pending(requestId, 'NeedsReview');
    return receipt(requestId, saved, replayed);
  }

  async function reconcile(requestId, row) {
    if (row.order_number) return receipt(requestId, row, true);
    let downstream;
    try { downstream = await gateway.find(requestId); }
    catch { return pending(requestId); }
    return confirm(requestId, row, downstream, true);
  }

  return {
    async create(input) {
      const requestId = requestIdOf(input?.requestId);
      const payload = JSON.stringify(orderPayload(input));
      const inserted = reserve.get(requestId, payload);
      const row = find.get(requestId);
      if (row.payload !== payload) throw new OrderError(409, '同一个请求编号已经用于另一份订单。');
      if (!inserted) return reconcile(requestId, row);

      // After reservation only this caller may write. An uncertain outcome permits lookup only.
      let downstream;
      try { downstream = await gateway.create(requestId, payload); }
      catch { return pending(requestId); }
      return confirm(requestId, row, downstream, false);
    },
    async check(value) {
      const requestId = requestIdOf(value);
      const row = find.get(requestId);
      if (!row) throw new OrderError(404, '未找到此模拟订单请求。');
      return reconcile(requestId, row);
    },
    close() { db.close(); }
  };
}

module.exports = { demoCustomer, demoItems, openOrderStore, OrderError };
