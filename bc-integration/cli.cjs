'use strict';

const { umask } = require('node:process');
const { connectorConfig } = require('./config.cjs');
const { createBcClient } = require('./client.cjs');
const { createConnectedCatalog } = require('./service.cjs');

async function main() {
  const [command, documentType, argument, extra] = process.argv.slice(2);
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
  throw new Error('用法：node bc-integration/cli.cjs inspect quote <编号> 或 serve quote|order <数据库路径> [端口]。');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
