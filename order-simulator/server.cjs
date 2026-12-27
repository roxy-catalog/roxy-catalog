'use strict';

const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { demoCustomer, demoItems, openOrderStore, OrderError } = require('./orders.cjs');

function createCatalogServer(store, checkout) {
  const catalog = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
  const checkoutJson = JSON.stringify(checkout).replaceAll('<', '\\u003c');
  const setup = '<script id="orderCheckout" type="application/json">' + checkoutJson + '</script>' +
    (checkout.simulationOnly ? '<script src="/order-seed.js"></script>' : '');
  const html = catalog
    .replace('<head>', '<head>' + setup)
    .replace('</body>', '<script src="/order-cart.js" defer></script></body>');
  const assets = new Map([
    ['/', ['text/html; charset=utf-8', html]],
    ['/index.html', ['text/html; charset=utf-8', html]],
    ['/bc-order-preview.js', ['text/javascript; charset=utf-8', readFileSync(join(__dirname, '..', 'bc-order-preview.js'))]],
    ['/order-seed.js', ['text/javascript; charset=utf-8', readFileSync(join(__dirname, 'seed.js'))]],
    ['/order-cart.js', ['text/javascript; charset=utf-8', readFileSync(join(__dirname, 'cart.js'))]]
  ]);

  const server = createServer(async (request, response) => {
    response.setHeader('Content-Security-Policy', "connect-src 'self'; form-action 'self'; frame-ancestors 'none'");
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');

    const host = '127.0.0.1:' + server.address().port;
    if (request.headers.host !== host) {
      response.writeHead(403).end();
      return;
    }
    const pathname = request.url.split('?')[0];
    const asset = assets.get(pathname);
    if (request.method === 'GET' && asset) {
      response.writeHead(200, { 'Content-Type': asset[0] }).end(asset[1]);
      return;
    }
    const apiPath = checkout.apiPath;
    const statusPath = pathname.startsWith(apiPath + '/') ? pathname.slice(apiPath.length + 1) : '';
    const isStatus = request.method === 'GET' && statusPath;
    const isSubmission = request.method === 'POST' && pathname === apiPath;
    if (!isSubmission && !isStatus) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    try {
      if (isStatus) {
        if (['same-site', 'cross-site'].includes(request.headers['sec-fetch-site'])) {
          throw new OrderError(403, '请求来自其他网站。');
        }
        const receipt = await store.check(statusPath);
        response.writeHead(receipt.status === 'Draft' ? 200 : 202).end(JSON.stringify(receipt));
        return;
      }
      if (request.headers.origin !== 'http://' + host) throw new OrderError(403, '请求来自其他网站。');
      if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
        throw new OrderError(415, '请发送 JSON。');
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 65536) {
          request.resume();
          throw new OrderError(413, '订单内容过大。');
        }
        chunks.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { throw new OrderError(400, '订单 JSON 无效。'); }
      const receipt = await store.create(input);
      const status = receipt.status === 'Draft' ? (receipt.replayed ? 200 : 201)
        : receipt.status === 'Rejected' ? 422 : 202;
      response.writeHead(status).end(JSON.stringify(receipt));
    } catch (error) {
      const status = error instanceof OrderError ? error.status : 500;
      const message = status === 500 ? '服务暂时不可用，请用同一份购物车重试。' : error.message;
      response.writeHead(status).end(JSON.stringify({ error: message }));
    }
  });
  let workerTimer;
  let runningQueue;
  function resumeQueue() {
    if (runningQueue) return;
    runningQueue = store.resumeQueued()
      .catch(error => console.error('模拟订单队列处理失败', error.message))
      .finally(() => { runningQueue = undefined; });
  }
  server.once('listening', () => {
    resumeQueue();
    workerTimer = setInterval(resumeQueue, 2000);
    workerTimer.unref();
  });
  server.once('close', () => {
    clearInterval(workerTimer);
    if (runningQueue) runningQueue.finally(() => store.close());
    else store.close();
  });
  return server;
}

function createSimulator(database, options) {
  return createCatalogServer(openOrderStore(database, options), {
    simulationOnly: true, documentLabel: 'Sales Order', apiPath: '/api/simulated-orders',
    demoCustomer, demoItems
  });
}

if (require.main === module) {
  const database = process.argv[2] || join(__dirname, 'orders.sqlite');
  const port = process.argv[3] === undefined ? 8765 : Number(process.argv[3]);
  const server = createSimulator(database, { loseFirstReceipt: process.env.ROXY_SIMULATOR_LOSE_FIRST_RECEIPT === '1' });
  server.listen(port, '127.0.0.1', () => console.log('Roxy 模拟下单 http://127.0.0.1:' + server.address().port + '/'));
}

module.exports = { createSimulator, createCatalogServer };
