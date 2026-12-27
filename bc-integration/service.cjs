'use strict';

const { openOrderStore } = require('../order-simulator/orders.cjs');
const { createCatalogServer } = require('../order-simulator/server.cjs');
const { createBcClient, normalizeCart } = require('./client.cjs');

function createConnectedCatalog(config, filename, clientOptions) {
  if (!config.write) throw new Error('请先用已批准的 Sandbox 配置启用写入。');
  if (!filename || filename === ':memory:') throw new Error('BC 连接需要独立的持久化请求日志。');
  const scope = ['bc', config.tenant, config.environment, config.company, config.documentType].join(':');
  const client = createBcClient(config, clientOptions);
  const store = openOrderStore(filename, {
    gateway: client.gateway,
    normalizePayload: input => normalizeCart(input, config.shipToMap),
    scope
  });
  return createCatalogServer(store, {
    simulationOnly: false,
    documentLabel: config.documentType === 'quote' ? 'Sales Quote' : 'Sales Order',
    apiPath: '/api/bc-documents',
    environment: config.environment,
    scope
  });
}

module.exports = { createConnectedCatalog };
