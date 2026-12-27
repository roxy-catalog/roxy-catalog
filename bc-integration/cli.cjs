'use strict';

const { umask } = require('node:process');
const { connectorConfig } = require('./config.cjs');
const { createBcClient } = require('./client.cjs');
const { createConnectedCatalog } = require('./service.cjs');

async function main() {
  const [command, documentType, argument, extra] = process.argv.slice(2);
  if (command === 'check-config' && documentType === 'quote' && !argument && !extra) {
    // Local-only diagnostic: never request a token, contact BC, or print credentials.
    const { guid } = require('./config.cjs');
    const fields = [
      ['ROXY_BC_TENANT_ID', 'guid'],
      ['ROXY_BC_COMPANY_ID', 'guid'],
      ['ROXY_BC_CLIENT_ID', 'guid'],
      ['ROXY_BC_ENVIRONMENT', 'environment'],
      ['ROXY_BC_CLIENT_SECRET', 'secret']
    ];
    const checks = fields.map(([key, kind]) => {
      const value = process.env[key];
      const valid = kind === 'guid' ? guid.test(value || '') :
        kind === 'environment' ? /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(value || '') :
        typeof value === 'string' && value.length > 0;
      return { field: key, status: valid ? 'configured' : 'missing_or_invalid' };
    });
    console.log(JSON.stringify({
      mode: 'local_config_only', networkRequests: 0, documentType: 'quote',
      readyForReadOnlyAttempt: checks.every(check => check.status === 'configured'),
      checks
    }, null, 2));
    return;
  }
  if (command === 'inspect' && argument && !extra) {
    const client = createBcClient(connectorConfig(process.env, documentType));
    const { header, lines } = await client.inspect(argument);
    const result = {
      documentType, number: header.number, customerNumber: header.customerNumber, status: header.status,
      lines: lines.map(line => ({
        type: line.lineType, sku: line.lineObjectNumber, quantity: line.quantity, unit: line.unitOfMeasureCode
      }))
    };
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (command === 'serve' && argument) {
    const config = connectorConfig(process.env, documentType, { write: true });
    const port = extra === undefined ? 8767 : Number(extra);
    umask(0o077);
    const server = createConnectedCatalog(config, argument);
    server.listen(port, '127.0.0.1', () => console.log('BC Sandbox Catalog http://127.0.0.1:' + server.address().port + '/'));
    return;
  }
  throw new Error('用法：node bc-integration/cli.cjs check-config quote 或 inspect quote <编号> 或 serve quote|order <数据库路径> [端口]。');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
