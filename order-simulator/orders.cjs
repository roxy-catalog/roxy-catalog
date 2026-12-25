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

function openOrderStore(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      payload TEXT NOT NULL
    ) STRICT;
  `);
  const insert = db.prepare(`
    INSERT INTO orders (request_id, payload) VALUES (?, ?)
    ON CONFLICT(request_id) DO NOTHING RETURNING id
  `);
  const find = db.prepare('SELECT id, payload FROM orders WHERE request_id = ?');

  return {
    create(input) {
      const requestId = input?.requestId;
      if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)) {
        throw new OrderError(400, '订单请求编号无效。');
      }
      const order = orderPayload(input);
      const payload = JSON.stringify(order);
      const added = insert.get(requestId, payload);
      const saved = added || find.get(requestId);
      if (!added && saved.payload !== payload) {
        throw new OrderError(409, '同一个请求编号已经用于另一份订单。');
      }
      return {
        requestId,
        orderNumber: 'SIM-' + String(saved.id).padStart(6, '0'),
        status: 'Draft',
        simulationOnly: true,
        replayed: !added,
        ...order
      };
    },
    close() { db.close(); }
  };
}

module.exports = { demoCustomer, demoItems, openOrderStore, OrderError };
