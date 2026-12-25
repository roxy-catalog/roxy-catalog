'use strict';

const { readFileSync } = require('node:fs');

const apiOrigin = 'https://api.businesscentral.dynamics.com';
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireGuid(value, key) {
  if (typeof value !== 'string' || !guid.test(value)) throw new Error(key + ' 必须是 GUID。');
  return value.toLowerCase();
}

function connectorConfig(env, documentType, { write = false } = {}) {
  if (!['quote', 'order'].includes(documentType)) throw new Error('单据类型必须为 quote 或 order。');
  const tenant = requireGuid(env.ROXY_BC_TENANT_ID, 'ROXY_BC_TENANT_ID');
  const company = requireGuid(env.ROXY_BC_COMPANY_ID, 'ROXY_BC_COMPANY_ID');
  const clientId = requireGuid(env.ROXY_BC_CLIENT_ID, 'ROXY_BC_CLIENT_ID');
  const environment = env.ROXY_BC_ENVIRONMENT;
  if (!environment || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(environment)) {
    throw new Error('ROXY_BC_ENVIRONMENT 必须是 BC 环境名称。');
  }
  const clientSecret = env.ROXY_BC_CLIENT_SECRET;
  if (!clientSecret) throw new Error('请通过运行环境提供 ROXY_BC_CLIENT_SECRET。');

  if (write && (env.ROXY_BC_WRITE_SANDBOX !== environment ||
    !/sandbox|uat|test/i.test(environment) || /prod|live/i.test(environment))) {
    throw new Error('写入模式需要显式指定经批准的 Sandbox 环境。');
  }
  const mappingPath = write && env.ROXY_BC_SHIP_TO_MAP_FILE;
  const shipToMap = mappingPath ? JSON.parse(readFileSync(mappingPath, 'utf8')) : {};
  if (!shipToMap || typeof shipToMap !== 'object' || Array.isArray(shipToMap)) {
    throw new Error('Ship-to 映射必须是按客户编号索引的 JSON 对象。');
  }
  return {
    tenant, company, clientId, clientSecret, environment, documentType, write, shipToMap,
    companyUrl: apiOrigin + '/v2.0/' + tenant + '/' + environment + '/api/v2.0/companies(' + company + ')/'
  };
}

module.exports = { apiOrigin, connectorConfig, guid };
