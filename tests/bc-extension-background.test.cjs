'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const url = 'https://businesscentral.dynamics.com/test-tenant/Production?page=41';
const popup = { id: 'extension', url: 'chrome-extension://extension/popup.html' };
const sender = documentId => ({ id: 'extension', tab: { id: 8 }, documentId });
const script = readFileSync(join(__dirname, '../browser-extension/background.js'), 'utf8');

function harness({ candidates = ['quote-frame'], activeUrl = url, sessionReport, initiallyFocused = true, shipping, shipToCode, docDetails = {}, createScenario, pendingCreation, savedShipping, crvRules, customerLabel, savedExternalDocumentNo, customerBaseName, savedCustomerName, initialLocal, oneClick=false, otherBcUrl, reloadScenario, savedReadStates=[] } = {}) {
  const tab = { id: 8, windowId: 3, active: true, url: activeUrl, title: 'Sales Quote - Q00000109 (LIVE)' };
  const catalog={id:7,windowId:3,active:oneClick,url:'https://raw.githack.com/roxy-catalog/roxy-catalog/fixture/index.html'};
  if(oneClick)tab.active=false;
  let reviewPage, extraList;
  const extra=otherBcUrl?{id:12,windowId:3,active:false,url:otherBcUrl}:null;
  const allTabs=()=>[tab,...(oneClick?[catalog]:[]),...([reviewPage,extraList,extra].filter(Boolean))];
  const session = { cart: {
    ok: true, captureId: 'cart-1', customerNumber: '100139', customerLabel, shipToCode, lines: [{ sku: '101001A', quantity: 2, unit: 'CS' },
      { sku: '105059A', quantity: 3, unit: 'PK' }]
  } };
  if (sessionReport) session.fillReport = sessionReport;
  const local = initialLocal ? structuredClone(initialLocal) : pendingCreation ? {pendingCreation} : {};
  if(crvRules!==undefined)local.crvRules=crvRules;
  const messages = [];
  const opened = [];
  const closed = [];
  let reader;
  let reloads=0;
  let reloadProbes=0;
  let onMessage;
  let onActivated;
  let complete;
  let focusChange;
  let focused = initiallyFocused;
  let started;
  const dispatched = new Promise(resolve => { started = resolve; });
  const storage = state => ({
    async get(key) { return Array.isArray(key)?Object.fromEntries(key.map(k=>[k,structuredClone(state[k])])):{ [key]: structuredClone(state[key]) }; },
    async set(data) { Object.assign(state, structuredClone(data)); }
  });
  const chrome = {
    runtime: { id: 'extension', getURL: id => 'chrome-extension://extension/' + id,
      onMessage: { addListener: fn => { onMessage = fn; } } },
    tabs: {
      async query(options={}) { return allTabs().filter(t=>!options.active||t.active); },
      async get(id) { return allTabs().find(t=>t.id===id)||reader; },
      async update(id,options){const target=allTabs().find(t=>t.id===id);if(options.active){allTabs().forEach(t=>t.active=t.id===id);onActivated?.({tabId:id,windowId:3});}return target;},
      async create(options) {
        opened.push(options);
        if(options.url.startsWith('chrome-extension://')){allTabs().forEach(t=>t.active=false);reviewPage={...options,id:10,status:'complete'};return reviewPage;}
        if(oneClick&&new URL(options.url).searchParams.get('page')==='9305'){extraList={...options,id:11,status:'complete'};return extraList;}
        reader = { ...options, id: 9, status: 'complete' };
        return reader;
      },
      async reload(id) { assert.equal(id,tab.id);reloads++; if(reloadScenario==='wrong-company')tab.url=tab.url.replace('Demo%20Company','Other%20Company');tab.status='complete'; },
      async remove(id) { closed.push(id); },
      onActivated: { addListener: fn => { onActivated = fn; } },
      onRemoved: { addListener() {} }, onUpdated: { addListener() {} },
      sendMessage(id, message, target) {
        messages.push({ id, message, target });
        if(message.type==='ROXY_CATALOG_CAPTURE')return Promise.resolve({...session.cart});
        if(message.type==='ROXY_CREATE_CLICK'){
          if(createScenario==='uncertain')return Promise.reject(Error('lost response'));
          tab.url=tab.url.replace('page=9305','page=42');
          return Promise.resolve({ok:true});
        }
        if(message.type==='ROXY_CREATE_CUSTOMER'){
          tab.url+='&bookmark=created';
          return Promise.resolve({ok:true,number:'S12345678',customerName:customerBaseName||docDetails.customerName});
        }
        if(message.type==='ROXY_CREATE_SHIP_TO'){
          if(createScenario==='ship-fail')return Promise.resolve({ok:false,error:'No exact Ship-to'});
          return Promise.resolve({ok:true,code:message.code});
        }
        if(message.type==='ROXY_CREATE_RANCH_NAME'){
          if(createScenario==='name-fail')return Promise.resolve({ok:false,error:'Name not editable'});
          return Promise.resolve({ok:true,value:message.value});
        }
        if(message.type==='ROXY_CREATE_EXTERNAL_DOC'){
          if(createScenario==='external-fail')return Promise.resolve({ok:false,error:'External no not editable'});
          return Promise.resolve({ok:true,value:message.value});
        }
        if (message.type === 'ROXY_FILL_CANCEL') return Promise.resolve({ ok: true });
        if (message.type === 'ROXY_FILL_READ_SAVED') return Promise.resolve({ state: savedReadStates.shift()||'verified' });
        started();
        return new Promise(resolve => { complete = resolve; });
      }
    },
    windows: { WINDOW_ID_NONE: -1, async get() { return { focused }; },
      onFocusChanged: { addListener: fn => { focusChange = fn; } } },
    storage: { session: storage(session), local: storage(local) },
    scripting: {
      async executeScript(options) {
        assert.equal(options.target.allFrames, true);
        if(options.files[0]==='create.js')return [{documentId:'new-frame',result:tab.url.includes('page=9305')?{listReady:true}:{blankReady:true}}];
        assert.deepEqual([...options.files], ['fill.js']);
        const readback=options.target.tabId===reader?.id||(options.target.tabId===tab.id&&reloads>0);
        if(reloads&&options.target.tabId===tab.id){reloadProbes++;if(reloadScenario==='delayed'&&reloadProbes<=3)return [];}
        const documents = options.target.tabId === reader?.id ? ['saved-frame'] : (reloads&&reloadScenario!=='stale-document'?candidates.map(x=>x+'-reloaded'):candidates);
        return documents.map(documentId => ({ documentId, result: { ready: true, blankRows: 1, projectReadable:true, customerNumber:'100139', shipping: readback && savedShipping ? savedShipping : shipping, ...docDetails, ...(readback&&savedExternalDocumentNo!==undefined?{externalDocumentNo:savedExternalDocumentNo}:{}), ...(readback&&savedCustomerName!==undefined?{customerName:savedCustomerName}:{}), ...(reloads&&reloadScenario==='wrong-order'?{documentNumber:'S99999999'}:{}) } }));
      }
    }
  };
  const context=vm.createContext({chrome,URL,crypto,TextEncoder,console,setTimeout:fn=>setTimeout(fn,2)});
  context.importScripts = (...names)=>{for(const name of names){assert.ok(['crv.js','order-rules.js'].includes(name));vm.runInContext(readFileSync(join(__dirname,'../browser-extension',name),'utf8'),context);}};
  vm.runInContext(script,context);
  function send(message, origin = popup) {
    return new Promise(resolve => {
      const wait = onMessage(message, origin, resolve);
      if (wait !== true) resolve(undefined);
    });
  }
  return { send, tab, catalog, get reviewPage(){return reviewPage;}, session, local, messages, opened, closed, get reloads(){return reloads;}, dispatched, finish: result => complete(result),
    activate: data => onActivated(data), focus: windowId => { focused = windowId === tab.windowId; focusChange(windowId); } };
}

const start = { type: 'ROXY_FILL_START', confirmed: true, first: true, captureId: 'cart-1' };
const gate = (runId, sku = '101001A') => ({ type: 'ROXY_FILL_GATE', runId, sku });

test('requires explicit confirmation, the authorized Quote, and exactly one frame', async () => {
  for (const [system, input] of [
    [harness(), { ...start, confirmed: false }],
    [harness(), { ...start, captureId: 'stale-cart' }],
    [harness({ activeUrl: url.replace('Production', 'Unknown') }), start],
    [harness({ candidates: ['frame1', 'frame2'] }), start]
  ]) {
    assert.equal((await system.send(input)).ok, false);
    assert.equal(system.messages.length, 0);
  }
});

test('only the pinned document can write, and a tab switch cancels it', async () => {
  const system = harness();
  assert.equal((await system.send(start)).ok, true);
  assert.equal((await system.send(start)).ok, false, 'a concurrent run must not start');
  await system.dispatched;
  const [{ message, target }] = system.messages;
  assert.equal(target.documentId, 'quote-frame');
  assert.deepEqual(JSON.parse(JSON.stringify(message.lines.map(l=>l.sku))),['101001A','105059A'],'legacy first=true must not truncate the cart');
  assert.equal(await system.send(gate(message.runId), sender('replacement-frame')), undefined);
  assert.equal((await system.send(gate(message.runId), sender('quote-frame'))).ok, true);
  assert.deepEqual(system.local.attemptedSkus, ['101001A']);
  assert.deepEqual(system.session.fillReport.attempted, ['101001A']);
  system.activate({ tabId: 9, windowId: 3 });
  assert.equal(system.messages.at(-1).message.type, 'ROXY_FILL_CANCEL');
  assert.equal((await system.send(gate(message.runId), sender('quote-frame'))).ok, false);
  system.finish({ ok: false, code: 'stopped', completed: 0 });
  await system.send({ type: 'ROXY_FILL_STATUS' });
  assert.equal(system.session.fillReport.state, 'stopped');
  assert.equal((await system.send(start)).ok, false, 'a touched SKU cannot be replayed after a stop');
});

test('reopening the popup recovers an orphaned progress report as stopped', async () => {
  const system = harness({ sessionReport: { state: 'running', completed: 1, total: 2, attempted: ['101001A'] } });
  await system.send({ type: 'ROXY_FILL_STATUS' });
  assert.equal(system.session.fillReport.state, 'stopped');
  assert.deepEqual(system.session.fillReport.attempted, ['101001A']);
});


test('popup focus does not trigger a write before the same quote returns to the foreground', async () => {
  const system = harness({ initiallyFocused: false });
  assert.deepEqual({ ...await system.send(start) }, { ok: true, needsFocus: true });
  assert.equal(system.session.fillReport.stage, 'foreground');
  assert.equal(system.messages.length, 0);
  system.focus(-1);
  system.focus(3);
  await system.dispatched;
  assert.equal(system.messages[0].message.type, 'ROXY_FILL_RUN');
  system.finish({ ok: true, completed: 2 });
  await system.send({ type: 'ROXY_FILL_STATUS' });
  assert.equal(system.session.fillReport.state, 'done');
});

test('changing windows during the focus handoff stops before any BC input', async () => {
  const system = harness({ initiallyFocused: false });
  assert.equal((await system.send(start)).needsFocus, true);
  system.focus(5);
  for (let retry = 0; system.session.fillReport.state === 'running' && retry < 150; retry += 1) {
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  assert.equal(system.session.fillReport.state, 'stopped');
  assert.equal(system.messages.some(({ message }) => message.type === 'ROXY_FILL_RUN'), false);
  assert.deepEqual(system.local, {});
});

test('reopens only a touched line in an inactive, independently pinned read-only view', async () => {
  const activeUrl = url + '&company=Demo%20Company&bookmark=item%2B1&mode=Edit';
  const system = harness({ activeUrl });
  assert.equal((await system.send(start)).ok, true);
  await system.dispatched;
  const { runId } = system.messages[0].message;
  const read = { type: 'ROXY_FILL_VERIFY_SAVED', runId, sku: '101001A' };
  assert.equal((await system.send(read, sender('quote-frame'))).state, 'unavailable');
  assert.equal((await system.send(gate(runId), sender('quote-frame'))).ok, true);
  assert.equal(await system.send(read, sender('untrusted-frame')), undefined);
  assert.equal(system.opened.length, 0);

  assert.equal((await system.send(read, sender('quote-frame'))).state, 'verified');
  assert.deepEqual(system.opened.map(options => ({ ...options })), [
    { url: url + '&company=Demo%20Company&bookmark=item%2B1&mode=View', windowId: 3, active: false }
  ]);
  assert.deepEqual(system.closed, [9]);
  const readerMessages = system.messages.filter(entry => entry.id === 9);
  assert.equal(readerMessages.length, 1);
  assert.equal(readerMessages[0].message.type, 'ROXY_FILL_READ_SAVED');
  assert.equal(readerMessages[0].target.documentId, 'saved-frame');
  assert.equal(readerMessages[0].message.line.quantity, 2);
  assert.equal(readerMessages[0].message.customer, '100139');
  system.finish({ ok: true, completed: 2 });
  await system.send({ type: 'ROXY_FILL_STATUS' });
});


test('explicit Ship-to must be an exact alternate shipping code before any write', async () => {
  for (const shipping of [undefined, {mode:'custom',code:'S01'}, {mode:'alternate',code:'S02'}, {mode:'alternate',code:null}]) {
    const system=harness({shipping, shipToCode:'S01'});
    assert.equal((await system.send(start)).ok,false);
    assert.equal(system.messages.length,0);
  }
  const ok=harness({shipping:{mode:'alternate',code:'s01'},shipToCode:'S01'});
  assert.equal((await ok.send(start)).ok,true);
  await ok.dispatched;
  assert.equal(ok.messages[0].message.shipToCode,'S01');
  ok.finish({ok:true,completed:2});
});


test('Sales Order mode rejects all but the explicitly numbered Open empty order', async () => {
  const activeUrl=url.replace('page=41','page=42')+'&company=Demo%20Company';
  const good={documentKind:'order',documentNumber:'S12345678',orderStatus:'open',emptyOrder:true,customerReadable:true};
  const orderStart={...start,kind:'order',orderNumber:'S12345678'};
  for (const patch of [{documentNumber:'S99999999'},{orderStatus:'released'},{emptyOrder:false},{customerReadable:false},{documentKind:'quote'}]) {
    const s=harness({activeUrl,docDetails:{...good,...patch}});
    assert.equal((await s.send(orderStart)).ok,false);
    assert.equal(s.messages.length,0);
  }
  const s=harness({activeUrl,docDetails:good});
  assert.equal((await s.send({...orderStart,orderNumber:''})).ok,false);
  assert.equal((await s.send(start)).ok,false);
  assert.equal((await s.send(orderStart)).ok,true);
  await s.dispatched;
  assert.deepEqual({...s.messages[0].message.target},{kind:'order',number:'S12345678'});
  const {runId}=s.messages[0].message;
  assert.equal((await s.send(gate(runId),sender('quote-frame'))).ok,true);
  assert.equal(s.local.attemptedSkus,undefined);
  assert.equal(s.local.attemptedOrderSkus.length,1);
  assert.ok(s.local.attemptedOrderSkus[0].endsWith('S12345678"]:101001A'));
  s.finish({ok:true,completed:2});
});

const createStart={...start,type:'ROXY_CREATE_START'};
const listUrl=url.replace('page=41','page=9305')+'&company=Demo%20Company';
const createdDetails={documentKind:'order',documentNumber:'S12345678',orderStatus:'open',emptyOrder:true,customerReadable:true};
test('automatic creation requires list, confirmation, valid shipping code and no unresolved creation',async()=>{
  for(const [config,message] of [
    [{activeUrl:listUrl},{...createStart,confirmed:false}],
    [{activeUrl:listUrl,shipToCode:'INVALID!'},createStart],
    [{activeUrl:listUrl,pendingCreation:{id:'prior'}},createStart],
    [{activeUrl:url},createStart]
  ]){
    const s=harness(config);assert.equal((await s.send(message)).ok,false);assert.equal(s.messages.length,0);
  }
});
test('automatic creation clicks once, selects exact cart customer, then hands off exact empty order',async()=>{
  const s=harness({activeUrl:listUrl,docDetails:createdDetails,shipping:{mode:'default'}});
  assert.equal((await s.send(createStart)).ok,true);
  await s.dispatched;
  assert.deepEqual(s.messages.map(m=>m.message.type),['ROXY_CREATE_CLICK','ROXY_CREATE_CUSTOMER','ROXY_FILL_RUN']);
  assert.equal(s.messages[1].message.customer,'100139');
  assert.equal(s.messages[2].message.target.number,'S12345678');
  assert.equal(s.local.pendingCreation,null);
  assert.equal(s.local.lastCreatedCaptureId,'cart-1');
  assert.equal(s.session.creationReport.number,'S12345678');
  s.finish({ok:true,completed:2});
});
test('uncertain response retains durable lock and cannot replay New',async()=>{
  const s=harness({activeUrl:listUrl,createScenario:'uncertain'});
  assert.equal((await s.send(createStart)).ok,true);
  for(let i=0;i<100&&s.session.creationReport.state==='running';i++)await new Promise(r=>setTimeout(r,2));
  assert.equal(s.session.creationReport.state,'failed');
  assert.equal(s.local.pendingCreation.customer,'100139');
  assert.equal((await s.send(createStart)).ok,false);
  assert.equal(s.messages.length,1);
  assert.equal((await s.send({type:'ROXY_CREATE_UNLOCK',confirmed:true})).ok,true);
  assert.equal(s.local.lastCreatedCaptureId,'cart-1');
  assert.equal((await s.send(createStart)).ok,false);
});

test('explicit Ship-to is selected, independently saved and handed to fill',async()=>{
  const s=harness({activeUrl:listUrl,docDetails:{...createdDetails,customerNumber:'100139'},shipToCode:'A01',shipping:{mode:'alternate',code:'A01'}});
  assert.equal((await s.send(createStart)).ok,true);
  await s.dispatched;
  assert.deepEqual(s.messages.map(m=>m.message.type),['ROXY_CREATE_CLICK','ROXY_CREATE_CUSTOMER','ROXY_CREATE_SHIP_TO','ROXY_FILL_RUN']);
  assert.equal(s.messages[2].message.code,'A01');
  assert.equal(s.messages[3].message.shipToCode,'A01');
  assert.equal(s.reloads,1);assert.equal(s.opened.length,0);assert.equal(s.local.pendingCreation,null);
  assert.equal(s.messages[3].target.documentId,'quote-frame-reloaded');
  s.finish({ok:true,completed:2});
});
test('missing Ship-to or wrong saved address stops before fill and retains order ID',async()=>{
  for(const scenario of [{createScenario:'ship-fail'},{savedShipping:{mode:'alternate',code:'A02'}},{reloadScenario:'stale-document'},{reloadScenario:'wrong-order'},{reloadScenario:'wrong-company'}]){
    const s=harness({activeUrl:listUrl,docDetails:{...createdDetails,customerNumber:'100139'},shipToCode:'A01',shipping:{mode:'alternate',code:'A01'},...scenario});
    assert.equal((await s.send(createStart)).ok,true);
    for(let i=0;i<150&&s.session.creationReport.state==='running';i++)await new Promise(r=>setTimeout(r,2));
    assert.equal(s.session.creationReport.state,'failed');
    assert.equal(s.local.pendingCreation.number,'S12345678');
    assert.equal(s.session.creationReport.number,'S12345678');
    assert.equal(s.messages.some(m=>m.message.type==='ROXY_FILL_RUN'),false);
  }
});

test('CRV rule version pinning, full-cart scope, and Quote manual-only CRV plan',async()=>{
  const s=harness({crvRules:'101001A 2018'});
  assert.equal((await s.send(start)).ok,false,'unconfirmed rule version must be blocked');
  assert.equal(s.messages.length,0);
  assert.equal((await s.send({...start,crvRevision:'101001A 2018'})).ok,true);
  await s.dispatched;
  assert.deepEqual(JSON.parse(JSON.stringify(s.messages[0].message.lines.map(l=>l.sku))),['101001A','105059A'],'both goods, no G/L lines on Quote');
  assert.equal(s.session.fillReport.crvPlan.lines[0].account,'2018');
  assert.equal(s.session.fillReport.crvPlan.lines[0].quantity,2);
  assert.deepEqual(s.session.fillReport.crvPlan.missing,['105059A']);
  s.finish({ok:true,completed:2});
});
test('mapped non-CS CRV aborts before creating new Production order',async()=>{
  const s=harness({activeUrl:listUrl,crvRules:'105059A 2018'});
  const result=await s.send({...createStart,first:false,crvRevision:'105059A 2018'});
  assert.equal(result.ok,false);assert.match(result.error,/CS/);assert.equal(s.messages.length,0);
});
test('CRV configuration allows only explicit account mapping, aggregates by account and never guesses',()=>{
  const context=vm.createContext({});
  vm.runInContext(readFileSync(join(__dirname,'../browser-extension/crv.js'),'utf8'),context);
  const {canonical,plan,tsv}=context.roxyCrv;
  assert.equal(canonical('B 2018\nA 2018\nC NONE'),'A 2018\nB 2018\nC NONE');
  assert.throws(()=>canonical('A 9999'));
  assert.throws(()=>canonical('A 2018\na NONE'));
  const result=plan([{sku:'A',unit:'CS',quantity:2},{sku:'B',unit:'CS',quantity:3},{sku:'C',unit:'CS',quantity:5},{sku:'D',unit:'CS',quantity:9}],'A 2018\nB 2018\nC NONE');
  assert.equal(result.lines.length,1);assert.equal(result.lines[0].quantity,5);
  assert.equal(result.missing.join(','),'D');assert.equal(result.errors.length,0);
  assert.equal(tsv(result.lines),'G/L Account\t\t2018\t\t5\tCS');
  assert.equal(plan([{sku:'A',unit:'PK',quantity:2}],'A 2018').errors.length,1);
  assert.equal(plan([{sku:'A',unit:'CS',quantity:9999},{sku:'B',unit:'CS',quantity:1}],'A 2018\nB 2018').errors.length,1);
});

test('T&T requires a complete explicit store code before any production creation',async()=>{
  const s=harness({activeUrl:listUrl,customerLabel:'T&T SUPERMARKET'});
  const r=await s.send(createStart);
  assert.equal(r.ok,false);assert.match(r.error,/Ship-to/);assert.equal(s.messages.length,0);
});
test('TAWA PO plus store is written only on new card, verified separately before lines',async()=>{
  const s=harness({activeUrl:listUrl,customerLabel:'TAWA SUPERMARKET, INC.1012',customerBaseName:'TAWA SUPERMARKET, INC.',docDetails:{...createdDetails,customerNumber:'100139',customerName:'TAWA SUPERMARKET, INC.1012',externalDocumentNo:'TESTPO #1012'},shipping:{mode:'alternate',code:'1012'}});
  assert.equal((await s.send({...createStart,customerKind:'ranch',poNumber:'TESTPO',storeNumber:'1012',shipToSelection:'1012'})).ok,true);
  await s.dispatched;
  assert.deepEqual(s.messages.map(m=>m.message.type),['ROXY_CREATE_CLICK','ROXY_CREATE_CUSTOMER','ROXY_CREATE_SHIP_TO','ROXY_CREATE_RANCH_NAME','ROXY_CREATE_EXTERNAL_DOC','ROXY_FILL_RUN']);
  assert.equal(s.messages[3].message.value,'TAWA SUPERMARKET, INC.1012');assert.equal(s.messages[4].message.value,'TESTPO #1012');assert.equal(s.messages[5].message.externalDocumentNo,'TESTPO #1012');
  assert.equal(s.reloads,1);assert.equal(s.opened.length,0);s.finish({ok:true,completed:2});
});
test('incorrect store suffix or saved External Document No. blocks product writes',async()=>{
  const config={activeUrl:listUrl,customerLabel:'TAWA SUPERMARKET, INC.1012',customerBaseName:'TAWA SUPERMARKET, INC.',docDetails:{...createdDetails,customerNumber:'100139',customerName:'TAWA SUPERMARKET, INC.1012',externalDocumentNo:'TESTPO #1012'},shipping:{mode:'alternate',code:'1012'}};
  const startRanch={...createStart,customerKind:'ranch',poNumber:'TESTPO',storeNumber:'1012',shipToSelection:'1012'};
  const bad=harness(config);
  assert.equal((await bad.send({...startRanch,storeNumber:'1013'})).ok,false);assert.equal(bad.messages.length,0);
  const s=harness({...config,savedExternalDocumentNo:'TESTPO #1013'});
  assert.equal((await s.send(startRanch)).ok,true);
  for(let i=0;i<150&&s.session.creationReport.state==='running';i++)await new Promise(r=>setTimeout(r,2));
  assert.equal(s.session.creationReport.state,'failed');assert.equal(s.local.pendingCreation.number,'S12345678');
  assert.equal(s.messages.some(m=>m.message.type==='ROXY_FILL_RUN'),false);
});
test('order rules preserve department suffix and leading zeros and never append store to ordinary PO',()=>{
  const ctx=vm.createContext({});
  vm.runInContext(readFileSync(join(__dirname,'../browser-extension/order-rules.js'),'utf8'),ctx);
  const r=ctx.roxyOrderRules;
  assert.equal(r.resolve({customerLabel:'T&T SUPERMARKET',shipToCode:'19630 002'},{poNumber:'POABC'},'order').shipToCode,'19630 002');
  assert.equal(r.resolve({customerLabel:'TAWA SUPERMARKET'},{poNumber:'PO123',storeNumber:'0012'},'create').externalDocumentNo,'PO123 #0012');
  assert.equal(r.resolve({customerLabel:'Example'}, {poNumber:'PO1'},'create').externalDocumentNo,'PO1');
  assert.throws(()=>r.resolve({customerLabel:'T&T SUPERMARKET'}, {customerKind:'ordinary'},'create'));
  assert.throws(()=>r.resolve({customerLabel:'TAWA SUPERMARKET'},{poNumber:'PO123',storeNumber:'1012',shipToSelection:'1013'},'create'));
  assert.equal(r.ranchName('TAWA SUPERMARKET, INC.','1035'),'TAWA SUPERMARKET, INC.1035');
  assert.throws(()=>r.ranchName('TAWA SUPERMARKET, INC.1012','1035'));
});

async function until(predicate){
  for(let i=0;i<150&&!predicate();i++)await new Promise(r=>setTimeout(r,2));
  assert.ok(predicate(),'expected state did not arrive');
}
const receipt=s=>Object.values(s.local.orderReceiptsV1||{})[0];
test('same raw PO stays blocked across recapture, changed quantities, address and worker restart',async()=>{
  const cfg={activeUrl:listUrl,docDetails:{...createdDetails,externalDocumentNo:'TESTPO'},shipping:{mode:'default'}};
  const s=harness(cfg);
  assert.equal((await s.send({...createStart,first:false,poNumber:'TESTPO'})).ok,true);
  await s.dispatched;
  assert.equal(receipt(s).number,'S12345678');
  assert.equal(receipt(s).state,'created');
  s.finish({ok:true,completed:2});
  await until(()=>receipt(s).state==='filled');
  const r=harness({...cfg,initialLocal:s.local});
  r.session.cart.captureId='cart-2';
  r.session.cart.lines[0].quantity=99;
  const blocked=await r.send({...createStart,captureId:'cart-2',poNumber:'testpo',shipToSelection:'A02'});
  assert.equal(blocked.ok,false);assert.match(blocked.error,/S12345678/);assert.equal(blocked.repeat,undefined);
  assert.equal(r.messages.length,0);
  const other=harness({...cfg,initialLocal:s.local,activeUrl:listUrl.replace('page=9305','page=42'),docDetails:{...createdDetails,documentNumber:'S99999999',externalDocumentNo:'TESTPO'}});
  other.session.cart.captureId='cart-2';
  assert.equal((await other.send({...start,captureId:'cart-2',kind:'order',orderNumber:'S99999999',poNumber:'TESTPO'})).ok,false);
  assert.equal(other.messages.length,0);
});
test('uncertain PO remains blocked on new capture even after general unlock',async()=>{
  const s=harness({activeUrl:listUrl,createScenario:'uncertain'});
  assert.equal((await s.send({...createStart,poNumber:'UNCERTAIN'})).ok,true);
  await until(()=>s.session.creationReport.state==='failed');
  assert.equal(receipt(s).state,'pending');
  assert.equal((await s.send({type:'ROXY_CREATE_UNLOCK',confirmed:true})).ok,true);
  assert.equal(receipt(s).state,'review');
  s.session.cart.captureId='cart-2';
  const blocked=await s.send({...createStart,captureId:'cart-2',poNumber:'uncertain'});
  assert.equal(blocked.ok,false);assert.match(blocked.error,/待核对/);assert.equal(blocked.repeat,undefined);
  assert.equal(s.messages.length,1);
});
test('no-PO identical complete cart requires separate explicit confirmation; partial cart cannot repeat',async()=>{
  for(const full of [true,false]){
    const cfg={activeUrl:listUrl,docDetails:createdDetails,shipping:{mode:'default'}};
    const s=harness(cfg);
    assert.equal((await s.send({...createStart,first:!full})).ok,true);
    await s.dispatched;
    s.finish({ok:true,completed:full?2:1});
    await until(()=>receipt(s).state===(full?'filled':'review'));
    assert.equal(s.session.fillReport.state,full?'done':'failed');
    const r=harness({...cfg,initialLocal:s.local});
    r.session.cart.captureId='cart-2';r.session.cart.lines.reverse();
    const request={...createStart,first:false,captureId:'cart-2'};
    const blocked=await r.send(request);
    assert.equal(blocked.ok,false);
    assert.equal(r.messages.length,0);
    if(full){
      assert.equal(blocked.repeat.number,'S12345678');
      assert.equal((await r.send({...request,repeatReceiptId:'wrong'})).ok,false);
      assert.equal((await r.send({...request,repeatReceiptId:blocked.repeat.id})).ok,true);
      await r.dispatched;
      assert.equal(r.messages.filter(m=>m.message.type==='ROXY_CREATE_CLICK').length,1);
      r.finish({ok:true,completed:2});
      await until(()=>receipt(r).state==='filled');
    }else assert.equal(blocked.repeat,undefined);
  }
});

test('confirmed TAWA account 2750 requires ranch fields even with no captured customer label',()=>{
  const ctx=vm.createContext({});
  vm.runInContext(readFileSync(join(__dirname,'../browser-extension/order-rules.js'),'utf8'),ctx);
  const r=ctx.roxyOrderRules;
  assert.equal(r.classify('', '2750'),'ranch');
  assert.throws(()=>r.resolve({customerNumber:'2750'},{customerKind:'ordinary'},'create'));
  const header=r.resolve({customerNumber:'2750'},{poNumber:'9909584630',storeNumber:'1035'},'create');
  assert.equal(header.externalDocumentNo,'9909584630 #1035');
  assert.equal(header.shipToCode,'1035');
});

const handoff=s=>s.send({type:'ROXY_CATALOG_HANDOFF'},{id:'extension',url:s.catalog.url,frameId:0,tab:s.catalog});
const reviewSender=s=>({id:'extension',url:s.reviewPage.url,tab:s.reviewPage});
const reviewRequest=s=>({type:'ROXY_REVIEW_START',confirmed:true,first:true,reviewId:s.session.oneClickReview.id,captureId:s.session.cart.captureId,customerKind:'tt',shipToSelection:'19630'});
test('Catalog one-click opens only trusted review, confirms exact target, then creates all rows',async()=>{
  const s=harness({oneClick:true,activeUrl:listUrl,customerLabel:'T&T SUPERMARKET',shipping:{mode:'alternate',code:'19630'},docDetails:createdDetails});
  assert.equal((await handoff(s)).ok,true);
  assert.equal(s.reviewPage.active,true);
  assert.equal(s.session.oneClickReview.company,'Demo Company');
  assert.deepEqual(s.messages.map(x=>x.message.type),['ROXY_CATALOG_CAPTURE']);
  const request=reviewRequest(s);
  assert.equal(await s.send(request,{id:'extension',url:s.catalog.url,tab:s.catalog}),undefined);
  assert.equal((await s.send({...request,confirmed:false},reviewSender(s))).ok,false);
  assert.equal((await s.send({...request,reviewId:'forged'},reviewSender(s))).ok,false);
  assert.equal(s.messages.length,1);
  assert.equal((await s.send(request,reviewSender(s))).ok,true);
  await s.dispatched;
  assert.equal(s.tab.active,true);
  assert.equal(s.messages.filter(x=>x.message.type==='ROXY_CREATE_CLICK').length,1);
  assert.equal(s.messages.find(x=>x.message.type==='ROXY_CREATE_SHIP_TO').message.code,'19630');
  assert.equal(s.messages.find(x=>x.message.type==='ROXY_FILL_RUN').message.lines.length,2);
  s.finish({ok:true,completed:2});await until(()=>receipt(s).state==='filled');
});
test('one-click rejects ambiguous company, stale cart or changed target without New',async()=>{
  const cfg={oneClick:true,activeUrl:listUrl,customerLabel:'T&T SUPERMARKET',shipping:{mode:'alternate',code:'19630'},docDetails:createdDetails};
  const many=harness({...cfg,otherBcUrl:listUrl.replace('Demo%20Company','Other%20Company')});
  assert.equal((await handoff(many)).ok,false);
  assert.equal(many.opened.length,0);
  for(const change of ['cart','company','sender']){
    const s=harness(cfg);assert.equal((await handoff(s)).ok,true);
    const request=reviewRequest(s);
    if(change==='cart')s.session.cart.captureId='new-cart';
    if(change==='company')s.tab.url=s.tab.url.replace('Demo%20Company','Other%20Company');
    const owner=reviewSender(s);if(change==='sender')owner.tab={...owner.tab,id:99};
    assert.equal((await s.send(request,owner)).ok,false);
    assert.equal(s.messages.filter(x=>x.message.type==='ROXY_CREATE_CLICK').length,0);
  }
});
test('one-click opens an independent Sales Orders list when only a BC card is open',async()=>{
  const s=harness({oneClick:true,activeUrl:url+'&company=Demo%20Company&bookmark=old&tenant=tenant1'});
  assert.equal((await handoff(s)).ok,true);
  assert.equal(s.opened[0].active,false);
  assert.equal(s.opened[0].url,'https://businesscentral.dynamics.com/test-tenant/Production?company=Demo%20Company&tenant=tenant1&page=9305');
  assert.equal(s.tab.url,url+'&company=Demo%20Company&bookmark=old&tenant=tenant1');
  assert.equal(s.session.oneClickReview.targetTabId,11);
  assert.equal(s.messages.length,1);
});

test('configured CRV is appended after products, project-tagged, and durably guarded separately from SKU',async()=>{
  const s=harness({activeUrl:listUrl,docDetails:createdDetails,shipping:{mode:'default'},crvRules:'101001A 2018\n105059A NONE'});
  const request={...createStart,first:false,crvRevision:'101001A 2018\n105059A NONE'};
  assert.equal((await s.send(request)).ok,true);
  await s.dispatched;
  const msg=s.messages.find(m=>m.message.type==='ROXY_FILL_RUN').message;
  assert.deepEqual(JSON.parse(JSON.stringify(msg.lines.map(l=>[l.sku,l.type||'Item',l.quantity,l.unit,l.project||'']))),[
    ['101001A','Item',2,'CS','CRV-GL'],['105059A','Item',3,'PK',''],['GL:2018','G/L Account',2,'CS','CRV-GL']
  ]);
  assert.equal(msg.lines[2].number,'2018');
  assert.equal(s.session.fillReport.total,3);
  assert.equal(s.session.fillReport.crvAutomatic,true);
  assert.equal((await s.send(gate(msg.runId,'GL:2018'),sender('quote-frame'))).ok,true);
  assert.ok(s.local.attemptedOrderSkus.some(k=>k.endsWith(':GL:2018')));
  s.finish({ok:true,completed:3});await until(()=>receipt(s).state==='filled');
});
test('configured CRV cannot write any rows when Project Code cannot be identified',async()=>{
  const s=harness({activeUrl:url.replace('page=41','page=42')+'&company=Demo%20Company',docDetails:{...createdDetails,projectReadable:false},crvRules:'101001A 2018'});
  const r=await s.send({...start,kind:'order',orderNumber:'S12345678',crvRevision:'101001A 2018'});
  assert.equal(r.ok,false);assert.match(r.error,/Project Code/);assert.equal(s.messages.length,0);
});
test('CRV line builder groups confirmed cartons and does not tag unknown or NONE products',()=>{
  const ctx=vm.createContext({});vm.runInContext(readFileSync(join(__dirname,'../browser-extension/crv.js'),'utf8'),ctx);
  const items=[{sku:'A',quantity:2,unit:'CS'},{sku:'B',quantity:3,unit:'CS'},{sku:'C',quantity:1,unit:'PK'},{sku:'D',quantity:1,unit:'CS'}];
  const plan=ctx.roxyCrv.plan(items,'A 2018\nB 2018\nC NONE');
  const rows=ctx.roxyCrv.orderLines(items,plan);
  assert.equal(rows.length,5);assert.equal(rows[0].project,'CRV-GL');assert.equal(rows[1].project,'CRV-GL');
  assert.equal(rows[2].project,undefined);assert.equal(rows[3].project,undefined);assert.equal(rows[4].quantity,5);assert.equal(rows[4].number,'2018');
});

test('slow foreground reload of the saved 2675 order still hands off without creating twice',async()=>{
  const s=harness({activeUrl:listUrl,docDetails:createdDetails,shipToCode:'2675',shipping:{mode:'alternate',code:'2675'},reloadScenario:'delayed'});
  assert.equal((await s.send({...createStart,first:false})).ok,true);
  await s.dispatched;
  assert.equal(s.reloads,1);
  assert.equal(s.messages.filter(m=>m.message.type==='ROXY_CREATE_CLICK').length,1);
  assert.equal(s.messages.find(m=>m.message.type==='ROXY_FILL_RUN').message.shipToCode,'2675');
  assert.equal(s.messages.find(m=>m.message.type==='ROXY_FILL_RUN').target.documentId,'quote-frame-reloaded');
  s.finish({ok:true,completed:2});await until(()=>receipt(s).state==='filled');
});

// The old first-row toggle was deliberately removed. A stale old caller must
// still verify the full cart, and a partial success response must never show done.
test('legacy first flag cannot hide incomplete results or shrink the full cart',async()=>{
  const s=harness();assert.equal((await s.send({...start,first:true})).ok,true);
  await s.dispatched;assert.equal(s.messages[0].message.lines.length,2);
  s.finish({ok:true,completed:1});await until(()=>s.session.fillReport.state==='failed');
  assert.equal(s.session.fillReport.code,'incomplete_result');assert.equal(s.session.fillReport.completed,1);
});
test('saved-row readback retries transient unavailable or invisible results without writing again',async()=>{
  const s=harness({activeUrl:url+'&company=Demo%20Company&bookmark=stored',savedReadStates:['unavailable','not_visible','verified']});
  assert.equal((await s.send(start)).ok,true);await s.dispatched;
  const {runId}=s.messages[0].message;assert.equal((await s.send(gate(runId),sender('quote-frame'))).ok,true);
  assert.equal((await s.send({type:'ROXY_FILL_VERIFY_SAVED',runId,sku:'101001A'},sender('quote-frame'))).state,'verified');
  assert.equal(s.opened.length,1);assert.equal(s.messages.filter(m=>m.message.type==='ROXY_FILL_RUN').length,1);
  assert.equal(s.messages.filter(m=>m.message.type==='ROXY_FILL_READ_SAVED').length,3);
  assert.deepEqual(s.closed,[9]);s.finish({ok:false,completed:1});
});
test('order reconciliation reports visible matches, missing and conflicts without any write',async()=>{
  const config={activeUrl:listUrl.replace('page=9305','page=42'),docDetails:{...createdDetails,emptyOrder:false,savedLines:[{sku:'101001A',type:'ITEM',quantity:2,unit:'CS'},{sku:'105059A',type:'ITEM',quantity:2,unit:'PK'},{sku:'2018',type:'G/L ACCOUNT',quantity:2,unit:'CS'}]}};
  const s=harness(config);const request={type:'ROXY_ORDER_RECONCILE',orderNumber:'S12345678'};
  const ok=await s.send(request);assert.equal(ok.ok,true,JSON.stringify(ok));assert.equal(ok.readOnly,true);assert.equal(ok.partial,true);
  assert.deepEqual(JSON.parse(JSON.stringify(ok.matched)),['101001A']);assert.ok(ok.conflicts.includes('105059A'));
  assert.ok(ok.conflicts.some(x=>x.includes('2018')));assert.equal(s.messages.length,0);
  assert.equal((await s.send({...request,orderNumber:'S99999999'})).ok,false);
  assert.equal(await s.send(request,{id:'extension',url:'https://example.com'}),undefined);assert.equal(s.messages.length,0);
  const hidden=harness({...config,docDetails:{...config.docDetails,savedLines:[config.docDetails.savedLines[0]]}});
  const r=await hidden.send(request);assert.equal(r.partial,true);assert.deepEqual(JSON.parse(JSON.stringify(r.missing)),['105059A']);assert.equal(hidden.messages.length,0);
});
