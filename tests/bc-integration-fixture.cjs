'use strict';

const assert = require('node:assert/strict');
const { connectorConfig } = require('../bc-integration/config.cjs');

const env = {
  ROXY_BC_TENANT_ID: '11111111-1111-1111-1111-111111111111',
  ROXY_BC_COMPANY_ID: '22222222-2222-2222-2222-222222222222',
  ROXY_BC_CLIENT_ID: '33333333-3333-3333-3333-333333333333',
  ROXY_BC_CLIENT_SECRET: 'mock-secret',
  ROXY_BC_ENVIRONMENT: 'Roxy_UAT',
  ROXY_BC_WRITE_SANDBOX: 'Roxy_UAT'
};
const documentId = '44444444-4444-4444-4444-444444444444';
const customerNumber = '000123';
const seedItems = [
  ['101103A', 3, 'CS'], ['105059A', 1, 'PK'], ['106032A', 2, 'CS'],
  ['116812A', 6, 'PK'], ['101104A', 4, 'PK']
];

function contractMock(config, { initial, loseResponse, persistLines, otherPage, blocked = false } = {}) {
  const calls = [];
  let saved = initial || null;
  const endpoint = config.documentType === 'quote' ? 'salesQuotes' : 'salesOrders';
  const linesKey = config.documentType === 'quote' ? 'salesQuoteLines' : 'salesOrderLines';
  const number = config.documentType === 'quote' ? 'Q-DEMO-1' : 'SO-DEMO-1';

  const fetchImpl = async (input, options) => {
    const url = new URL(input);
    const { method, headers, body } = options;
    calls.push({ method, url, headers, body });
    assert.equal(options.redirect, 'error');
    if (url.host === 'login.microsoftonline.com') {
      assert.equal(method, 'POST');
      assert.equal(url.pathname, '/' + config.tenant + '/oauth2/v2.0/token');
      assert.equal(body.get('client_secret'), env.ROXY_BC_CLIENT_SECRET);
      assert.equal(body.get('scope'), 'https://api.businesscentral.dynamics.com/.default');
      return Response.json({ access_token: 'mock-token', expires_in: 3600 });
    }
    assert.ok(url.href.startsWith(config.companyUrl), 'never contact any other target');
    assert.equal(headers.Authorization, 'Bearer mock-token');
    if (method === 'GET') assert.equal(headers['Data-Access-Intent'], config.write ? 'ReadWrite' : 'ReadOnly');
    const path = url.pathname.slice(new URL(config.companyUrl).pathname.length);
    if (path === 'customers') return Response.json({ value: [{ number: customerNumber, blocked: ' ' }] });
    if (path === 'items') {
      return Response.json({ value: seedItems.map(([number]) => ({ number, blocked })) });
    }
    if (path === endpoint && method === 'POST') {
      assert.equal(config.write, true);
      assert.equal(saved, null, 'the connector must not issue a second write');
      const document = JSON.parse(body);
      assert.equal(document.customerNumber, customerNumber);
      assert.match(document.externalDocumentNumber, /^RX-[0-9A-F]{32}$/);
      assert.equal(document[linesKey].length, 5);
      const { [linesKey]: items, ...header } = document;
      saved = { header: { id: documentId, number, status: 'Draft', ...header },
        lines: persistLines ? persistLines(items) : items };
      if (loseResponse) throw new Error('fake network interruption after commit');
      return Response.json(saved.header, { status: 201 });
    }
    if (path === endpoint) return Response.json({ value: saved ? [saved.header] : [] });
    if (path === endpoint + '(' + documentId + ')' && saved) return Response.json(saved.header);
    if (path === endpoint + '(' + documentId + ')/' + linesKey && saved) {
      if (otherPage) return Response.json({ value: [], '@odata.nextLink': otherPage });
      if (url.searchParams.has('$skiptoken')) return Response.json({ value: saved.lines.slice(2) });
      return Response.json({
        value: saved.lines.slice(0, 2),
        '@odata.nextLink': config.companyUrl + path + '?$skiptoken=page2'
      });
    }
    throw Error('Unexpected mock request: ' + method + ' ' + url.href);
  };

  return { calls, fetchImpl, getSaved: () => saved, number };
}

module.exports = { env, documentId, customerNumber, seedItems, contractMock, connectorConfig };
