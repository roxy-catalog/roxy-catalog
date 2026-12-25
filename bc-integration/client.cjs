'use strict';

const { apiOrigin, guid } = require('./config.cjs');
const { OrderError, requestIdOf } = require('../order-simulator/orders.cjs');

const paths = {
  order: { documents: 'salesOrders', lines: 'salesOrderLines' },
  quote: { documents: 'salesQuotes', lines: 'salesQuoteLines' }
};
const addressFields = [
  'shipToName', 'shipToAddressLine1', 'shipToAddressLine2',
  'shipToCity', 'shipToState', 'shipToPostCode', 'shipToCountry'
];

function code(value, field, maxLength) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) throw new OrderError(422, field + ' 无效。');
  const normalized = value.trim().toUpperCase();
  if (!normalized || normalized.length > maxLength) throw new OrderError(422, field + ' 无效。');
  return normalized;
}

function normalizeCart(input, shipToMap) {
  const customerNumber = code(input?.customerNumber, '客户编号', 20);
  const shipToValue = input.shipToCode ?? '';
  const shipToCode = shipToValue === '' ? '' : code(shipToValue, 'Ship-to Code', 10);
  const customerAddresses = shipToMap[customerNumber];
  const address = shipToCode && customerAddresses && Object.hasOwn(customerAddresses, shipToCode)
    ? customerAddresses[shipToCode] : undefined;
  if (shipToCode && !address?.shipToAddressLine1) {
    throw new OrderError(422, '此客户的 Ship-to Code 缺少已批准的地址映射。');
  }
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 50) {
    throw new OrderError(422, '单据必须包含 1–50 行商品。');
  }
  const lines = input.lines.map((line, index) => {
    const label = '第 ' + (index + 1) + ' 行';
    if (!Number.isInteger(line?.quantity) || line.quantity < 1 || line.quantity > 9999) {
      throw new OrderError(422, label + '数量必须为 1–9999 的整数。');
    }
    return {
      lineType: 'Item',
      lineObjectNumber: code(line.sku, label + ' SKU', 20),
      quantity: line.quantity,
      unitOfMeasureCode: code(line.unit, label + '单位', 10)
    };
  });
  const payload = { customerNumber, shipToCode, lines };
  if (address) payload.address = Object.fromEntries(addressFields.map(field => [field, String(address[field] || '').trim()]));
  return payload;
}

function filterCode(value) {
  return "'" + value.replaceAll("'", "''") + "'";
}

function externalReference(requestId) {
  return 'RX-' + requestIdOf(requestId).replaceAll('-', '').toUpperCase();
}

function createBcClient(config, { fetchImpl = fetch, now = Date.now } = {}) {
  const { documents, lines } = paths[config.documentType];
  let token;
  let tokenExpiresAt = 0;
  let acquiring;

  async function fetchToken() {
    if (token && now() < tokenExpiresAt) return token;
    if (!acquiring) {
      acquiring = (async () => {
        const response = await fetchImpl('https://login.microsoftonline.com/' + config.tenant + '/oauth2/v2.0/token', {
          method: 'POST',
          redirect: 'error',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'client_credentials',
            client_id: config.clientId,
            client_secret: config.clientSecret,
            scope: apiOrigin + '/.default'
          }),
          signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) throw new Error('Microsoft Entra 认证失败（HTTP ' + response.status + '）。');
        const body = await response.json();
        if (!body.access_token || !Number.isFinite(Number(body.expires_in))) throw new Error('Entra 返回的令牌无效。');
        token = body.access_token;
        tokenExpiresAt = now() + Math.max(0, Number(body.expires_in) - 60) * 1000;
        return token;
      })().finally(() => { acquiring = undefined; });
    }
    return acquiring;
  }

  function collectionUrl(path, query = {}) {
    const url = new URL(path, config.companyUrl);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    return url;
  }

  async function request(method, url, body) {
    if (url.origin !== apiOrigin || !url.pathname.startsWith(new URL(config.companyUrl).pathname)) {
      throw new Error('BC 目标地址不在配置的公司范围。');
    }
    if (method !== 'GET' && (!config.write || method !== 'POST' || url.href !== collectionUrl(documents).href)) {
      throw new Error('当前连接不允许写入此 BC 地址。');
    }
    const headers = { Accept: 'application/json', Authorization: 'Bearer ' + await fetchToken() };
    if (method === 'GET') headers['Data-Access-Intent'] = config.write ? 'ReadWrite' : 'ReadOnly';
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetchImpl(url, {
      method, headers, redirect: 'error', signal: AbortSignal.timeout(30000),
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    if (!response.ok) {
      if (response.status === 401) tokenExpiresAt = 0;
      const error = new Error('Business Central 请求失败（HTTP ' + response.status + '）。');
      error.httpStatus = response.status;
      throw error;
    }
    return response.json();
  }

  async function collection(path, query, limit = 1000) {
    const first = collectionUrl(path, query);
    let next = first;
    const rows = [];
    const visited = new Set();
    do {
      if (next.origin !== first.origin || decodeURIComponent(next.pathname) !== decodeURIComponent(first.pathname) ||
        next.username || next.password || visited.has(next.href) || visited.size >= 50) {
        throw new Error('BC 返回的分页地址无效。');
      }
      visited.add(next.href);
      const response = await request('GET', next);
      if (!Array.isArray(response.value)) throw new Error('BC 返回的列表无效。');
      rows.push(...response.value);
      if (rows.length >= limit) return rows;
      next = response['@odata.nextLink'] ? new URL(response['@odata.nextLink'], next) : null;
    } while (next);
    return rows;
  }

  async function readLines(id) {
    if (!guid.test(id || '')) throw new Error('BC 返回的单据 ID 无效。');
    return collection(documents + '(' + id + ')/' + lines, { $orderby: 'sequence' });
  }

  async function locate(field, value) {
    const found = await collection(documents, { $filter: field + ' eq ' + filterCode(value), $top: 2 }, 2);
    if (found.length > 1) return { duplicate: true };
    if (found.length === 0) return null;
    return { header: found[0], lines: await readLines(found[0].id) };
  }

  async function inspect(number) {
    const searched = code(number, 'BC 单据编号', 20);
    const found = await locate('number', searched);
    if (found?.duplicate) throw new OrderError(409, 'BC 返回多个匹配单据。');
    if (found?.header.number !== searched) throw new OrderError(404, 'BC 中未找到此单据。');
    return found;
  }

  async function preflight(payload) {
    const customers = await collection('customers', {
      $filter: 'number eq ' + filterCode(payload.customerNumber), $select: 'number,blocked', $top: 2
    }, 2);
    if (customers.length !== 1 || customers[0].number !== payload.customerNumber ||
      !['', '_x0020_'].includes(String(customers[0].blocked ?? 'Unknown').trim())) {
      throw new OrderError(422, 'BC 客户不存在、无法唯一匹配，或客户已冻结。');
    }
    const items = [...new Set(payload.lines.map(line => line.lineObjectNumber))];
    // BC allows OR over the same property. Keep each URL short on orders with many items.
    for (let offset = 0; offset < items.length; offset += 10) {
      const group = items.slice(offset, offset + 10);
      const found = await collection('items', {
        $filter: group.map(item => 'number eq ' + filterCode(item)).join(' or '), $select: 'number,blocked'
      });
      const available = new Set(found.filter(item => item.blocked === false).map(item => item.number));
      const invalid = group.find(item => !available.has(item));
      if (invalid) throw new OrderError(422, 'BC 商品不存在或已冻结：' + invalid);
    }
  }

  async function create(requestId, payload) {
    if (!config.write) throw new Error('当前连接只读。');
    const reference = externalReference(requestId);
    const existing = await locate('externalDocumentNumber', reference);
    if (existing) return { ...existing, replayed: true };
    await preflight(payload);
    const created = await request('POST', collectionUrl(documents), {
      customerNumber: payload.customerNumber,
      externalDocumentNumber: reference,
      ...payload.address,
      [lines]: payload.lines
    });
    if (!guid.test(created?.id || '')) return locate('externalDocumentNumber', reference);
    const header = await request('GET', collectionUrl(documents + '(' + created.id + ')'));
    return { header, lines: await readLines(created.id) };
  }

  function match(requestId, actual, expected) {
    if (!actual) return null;
    const { header, lines: actualLines, duplicate } = actual;
    if (duplicate || !header?.number || header.externalDocumentNumber !== externalReference(requestId) ||
      header.customerNumber !== expected?.customerNumber || !['Draft', 'Open'].includes(header.status) ||
      actualLines.length !== expected.lines.length ||
      actualLines.some((line, i) => Object.entries(expected.lines[i]).some(([key, value]) => value !== line[key])) ||
      (expected.address && addressFields.some(key => expected.address[key] !== String(header[key] || '').trim()))) {
      return { orderNumber: header?.number || null, payload: null };
    }
    return { orderNumber: header.number, payload: JSON.stringify(expected), replayed: actual.replayed };
  }

  return {
    inspect,
    gateway: {
      async create(requestId, json) {
        const payload = JSON.parse(json);
        return match(requestId, await create(requestId, payload), payload);
      },
      async find(requestId, json) {
        return match(requestId, await locate('externalDocumentNumber', externalReference(requestId)), JSON.parse(json));
      }
    }
  };
}

module.exports = { createBcClient, normalizeCart };
