'use strict';
importScripts('po.js','crv.js','order-rules.js');

const quote = 'Q00000109';
let active;
let creation;
const serial = { next: Promise.resolve() };
function ordered(work) {
  const result = serial.next.then(work);
  serial.next = result.catch(() => {});
  return result;
}

const extensionPopup = sender => sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL('popup.html');
const reviewUrl=id=>chrome.runtime.getURL('popup.html')+'?review='+id;
const extensionReview=sender=>sender.id===chrome.runtime.id&&typeof sender.url==='string'&&sender.url.startsWith(chrome.runtime.getURL('popup.html')+'?review=');
const extensionUI=sender=>extensionPopup(sender)||extensionReview(sender);
function isCatalog(value){
  try{const u=new URL(value);return (u.origin==='https://roxy-catalog.github.io'&&u.pathname.startsWith('/roxy-catalog/'))||(u.origin==='https://raw.githack.com'&&u.pathname.startsWith('/roxy-catalog/roxy-catalog/'));}
  catch{return false;}
}
function bcScope(tab){
  try{
    const u=new URL(tab.url);
    if(u.origin!=='https://businesscentral.dynamics.com'||!/\/Production\/?$/i.test(u.pathname)||!u.searchParams.get('company'))return null;
    return {key:JSON.stringify([u.origin,u.pathname,u.searchParams.get('tenant')||'',u.searchParams.get('company')]),company:u.searchParams.get('company'),url:u};
  }catch{return null;}
}
async function catalogReview(sender){
  if(active||creation)throw Error('已有订单任务在执行。');
  if(sender.id!==chrome.runtime.id||sender.frameId!==0||!sender.tab?.id||!isCatalog(sender.url))throw Error('来源不是 Catalog。');
  const source=await chrome.tabs.get(sender.tab.id);
  if(!source?.active||source.url!==sender.url||!isCatalog(source.url))throw Error('请在当前 Catalog 购物车点击下单。');
  const result=await chrome.tabs.sendMessage(source.id,{type:'ROXY_CATALOG_CAPTURE'},{frameId:0});
  if(!result?.ok)throw Error(result?.error||'购物车无法读取。');
  normalize(result,false);
  const tabs=await chrome.tabs.query({windowId:source.windowId});
  const eligible=tabs.map(tab=>({tab,scope:bcScope(tab)})).filter(item=>item.scope);
  const scopes=new Set(eligible.map(item=>item.scope.key));
  if(scopes.size!==1)throw Error(scopes.size?'此窗口打开多个 BC 公司，请仅保留目标公司的 BC 标签页。':'请先在同一 Chrome 窗口登录目标公司的 Production Business Central。');
  const selected=eligible.find(x=>x.scope.url.searchParams.get('page')==='9305')||eligible[0];
  const scope=selected.scope;
  let target=selected.tab;
  if(scope.url.searchParams.get('page')!=='9305'){
    // Only open a list, never navigate away from an existing order or click New.
    const fields=scope.url.search.slice(1).split('&').filter(x=>/^(tenant|company)=/i.test(x));
    const route=scope.url.origin+scope.url.pathname+'?'+fields.concat('page=9305').join('&');
    target=await chrome.tabs.create({windowId:source.windowId,url:route,active:false});
  }
  if(!(await chrome.tabs.get(source.id))?.active)throw Error('Catalog 已离开前台，请重新点击。');
  const captureId=crypto.randomUUID(), reviewId=crypto.randomUUID();
  const review={id:reviewId,captureId,sourceTabId:source.id,targetTabId:target.id,windowId:source.windowId,scope:scope.key,company:scope.company,createdAt:Date.now()};
  const cart={...result,captureId};
  await chrome.storage.session.set({cart,oneClickReview:review});
  const page=await chrome.tabs.create({windowId:source.windowId,url:reviewUrl(reviewId),active:true});
  await chrome.storage.session.set({oneClickReview:{...review,reviewTabId:page.id}});
  return {ok:true};
}
async function reviewCreation(message,sender){
  const {oneClickReview:review,cart}=await chrome.storage.session.get(['oneClickReview','cart']);
  if(!review||sender.url!==reviewUrl(review.id)||sender.tab?.id!==review.reviewTabId||sender.tab.windowId!==review.windowId||message.reviewId!==review.id||message.captureId!==review.captureId||cart?.captureId!==review.captureId||Date.now()-review.createdAt>30*60*1000)
    throw Error('确认页已过期或购物车已改变，请从 Catalog 重新打开。');
  const page=await chrome.tabs.get(review.reviewTabId);
  if(!page?.active||page.url!==reviewUrl(review.id))throw Error('请在确认页直接点击创建。');
  const target=await chrome.tabs.get(review.targetTabId);
  if(!target||target.windowId!==review.windowId||bcScope(target)?.key!==review.scope||new URL(target.url).searchParams.get('page')!=='9305')
    throw Error('BC 目标公司或订单列表已变化，请从 Catalog 重新打开。');
  // The trusted review page authorizes all rows; the web page never receives a write command.
  return prepareCreation({...message,first:false},target,async()=>{
    const fresh=await chrome.tabs.get(review.reviewTabId);
    if(!fresh?.active||fresh.url!==reviewUrl(review.id))throw Error('确认页已离开前台。');
    const switched=await chrome.tabs.update(target.id,{active:true});
    if(!switched?.active||switched.url!==target.url||bcScope(switched)?.key!==review.scope)throw Error('BC 目标已改变，停止。');
    const [current]=await chrome.tabs.query({active:true,windowId:review.windowId});
    if(current?.id!==target.id)throw Error('BC 标签页未选中，停止。');
    // The confirmation tab may still own window focus during this switch.
    // launchCreation waits for the BC window to regain focus before any write.
  });
}
const sameDocument = sender => active && sender.tab?.id === active.tabId && sender.documentId === active.documentId;
const runMessages = new Set(['ROXY_FILL_GATE', 'ROXY_FILL_PROGRESS', 'ROXY_FILL_VERIFY_SAVED']);

function authorizedTab(tab, target = {kind:'quote',number:quote}) {
  if (!tab?.url || !tab.active) return false;
  const url = new URL(tab.url);
  return url.origin === 'https://businesscentral.dynamics.com' &&
    /\/Production\/?$/i.test(url.pathname) && url.searchParams.get('page') === (target.kind === 'order' ? '42' : '41');
  // Exact quote identity comes from the pinned BC document's read-only probe.
}

function normalize(cart, first) {
  if (!cart?.ok || typeof cart.customerNumber !== 'string' || !/^[a-z0-9-]{1,20}$/i.test(cart.customerNumber) ||
    !Array.isArray(cart.lines) || cart.lines.length < 1 || cart.lines.length > 50) throw Error('请先读取有效的 Catalog 购物车。');
  const lines = (first ? cart.lines.slice(0, 1) : cart.lines).map(line => {
    if (typeof line?.sku !== 'string' || typeof line.unit !== 'string' ||
      !/^[a-z0-9._-]{1,20}$/i.test(line.sku) || !/^[a-z0-9-]{1,10}$/i.test(line.unit) ||
      !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 9999) throw Error('购物车存在无效商品数据。');
    return { sku: line.sku.toUpperCase(), quantity: line.quantity, unit: line.unit.toUpperCase() };
  });
  if (new Set(lines.map(line => line.sku)).size !== lines.length) throw Error('本次填写有重复 SKU，请先合并购物车中的相同行。');
  return lines;
}

async function verifiedCrvPlan(lines, message) {
  const {crvRules=''}=await chrome.storage.local.get('crvRules');
  const revision=roxyCrv.canonical(crvRules);
  if(revision!==(message.crvRevision||''))throw Error('CRV 对照表已变化，请重新查看预览并确认。');
  const plan=roxyCrv.plan(lines,revision);
  if(plan.errors.length)throw Error(plan.errors.join('；'));
  return {revision,plan};
}

const receiptStorage='orderReceiptsV1';
// A hash avoids retaining the full cart or PO in the receipt index. Customer and
// company scope, not captureId, define duplicate identity.
async function receiptIdentity(url,cart,header,message) {
  const po=String(message.poNumber||'').trim().toUpperCase();
  const scope=[url.origin,url.pathname,url.searchParams.get('tenant')||'',String(url.searchParams.get('company')||'').toUpperCase(),cart.customerNumber.toUpperCase()];
  const allLines=normalize(cart,false);
  const signature=po?['po',...scope,po]:['cart',...scope,header.shipToCode.toUpperCase(),allLines.map(l=>[l.sku,l.unit,l.quantity]).sort((a,b)=>a[0].localeCompare(b[0]))];
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(signature)));
  return {key:Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join(''),kind:po?'po':'cart',allCount:allLines.length};
}
async function receiptTable(){
  const data=(await chrome.storage.local.get(receiptStorage))[receiptStorage];
  if(data!==undefined&&(data===null||typeof data!=='object'||Array.isArray(data)))throw Error('本机防重记录异常；停止创建，请先核对。');
  return data||{};
}
// A deleted order cannot be inferred from a filtered BC list. Require a
// manual attestation for one exact unfinished cart, checked again before New.
function deletionCandidate(old,identity){
  if(identity.kind!=='cart'||old?.kind!=='cart'||!old.id||
     !['review','created'].includes(old.state)||!/^S[0-9]{5,15}$/.test(old.number))return null;
  return {key:identity.key,id:old.id,number:old.number,state:old.state};
}
function validateReplacement(old,identity,proof){
  const expected=deletionCandidate(old,identity);
  if(!expected || proof?.confirmed!==true || proof.typed!==expected.number ||
     Object.keys(expected).some(k=>proof[k]!==expected[k]))
    throw Error('旧订单编号或防重记录已变化，未新建。请重新读取购物车并核对。');
}
function duplicateReceiptError(record,identity){
  const detail=record.number?'已有订单 '+record.number:'此前已尝试创建，单号待核对';
  const error=Error((identity.kind==='po'?'该客户的 PO 已处理：':'相同购物车已经处理：')+detail+'。不要重复新建，请在 BC 核对原订单。');
  if(identity.kind==='cart'&&record.state==='filled'&&record.number&&record.id){
    // Only a known, completed prior ordinary cart can be intentionally repeated.
    // Never offer this for POs, incomplete fills, or uncertain creation.
    error.repeat={id:record.id,number:record.number};
  }
  error.deletedCandidate=deletionCandidate(record,identity);
  return error;
}
async function saveReceipt(run,patch,extra={}){
  const table=await receiptTable(), old=table[run.receiptKey];
  if(!old||old.id!==run.receiptId)throw Error('本机防重记录已变化；停止。');
  const record={...old,...patch};
  table[run.receiptKey]=record;
  await chrome.storage.local.set({[receiptStorage]:table,...extra});
}
async function reserveReceipt(run,existingNumber){
  const table=await receiptTable(), old=table[run.receiptKey];
  if(existingNumber){
    if(old?.number&&old.number!==existingNumber)throw duplicateReceiptError(old,{kind:run.receiptKind});
    // An existing order was explicitly selected by the user. Record its identity
    // only after preflight matched the actual customer, PO and requested address.
    const id=old?.id||crypto.randomUUID();
    run.receiptId=id;
    table[run.receiptKey]={...old,id,kind:run.receiptKind,number:existingNumber,state:old?.state==='filled'?'filled':'created',createdAt:old?.createdAt||Date.now()};
    await chrome.storage.local.set({[receiptStorage]:table});
    return;
  }
  if(run.replacement){
    validateReplacement(old,{key:run.receiptKey,kind:run.receiptKind},run.replacement);
    if((await chrome.storage.local.get('pendingCreation')).pendingCreation)throw Error('另一笔订单待核对。');
  }else if(old){
    if(run.receiptKind!=='cart'||old.state!=='filled'||!old.number||old.id!==run.repeatReceiptId)throw duplicateReceiptError(old,{kind:run.receiptKind});
  }else if(run.repeatReceiptId)throw Error('先前购物车记录已改变。请重新核对。');
  const pending={id:run.id,customer:run.customer,company:run.company,shipToCode:run.shipToCode,captureId:run.captureId,receiptKey:run.receiptKey,receiptId:run.receiptId};
  table[run.receiptKey]={id:run.receiptId,kind:run.receiptKind,state:'pending',createdAt:Date.now(),...(run.replacement?{deletionConfirmedAt:Date.now()}:{}),...(old?.number?{previousNumber:old.number}:{})};
  // This single storage update precedes New: a lost response or worker restart
  // keeps BOTH the general unresolved lock and the stable PO/cart identity.
  await chrome.storage.local.set({[receiptStorage]:table,pendingCreation:pending});
}

async function saveReport(patch) {
  active.report = { ...active.report, ...patch };
  await chrome.storage.session.set({ fillReport: active.report });
}

async function foreground(run) {
  const tab = await chrome.tabs.get(run.tabId);
  if (active !== run || run.cancelled || tab.url !== run.url || !authorizedTab(tab, run.target)) {
    throw Error(run.reason || 'BC 标签页已切换或导航。');
  }
  const windowInfo = await chrome.windows.get(run.windowId);
  return active === run && !run.cancelled && windowInfo.focused;
}

async function waitForForeground(run) {
  // The action popup can itself own focus. Closing it lets Chrome return focus
  // to BC without treating the handoff as permission to write in the background.
  for (let attempt = 0; attempt < 25; attempt += 1) {
    if (await foreground(run)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error(run.reason || 'BC 窗口没有回到前台，尚未填写。请切到 BC 后重试。');
}

function quoteViewUrl(value) {
  const url = new URL(value);
  if (!url.searchParams.get('bookmark')) return null;
  // BC expects the original percent-encoding of the company name. Rebuilding
  // the whole query with URLSearchParams can turn its spaces into plus signs.
  const fields = url.search.slice(1).split('&').filter(field => !/^mode=/i.test(field));
  return url.origin + url.pathname + '?' + fields.concat('mode=View').join('&');
}

async function verifySavedLine(run, sku, recovery=false) {
  const line = run.lines.find(entry => entry.sku === sku);
  const viewUrl = quoteViewUrl(run.url);
  if (!line || (!recovery && !run.touched.has(sku)) || !viewUrl || !await foreground(run)) return { state: 'unavailable' };
  const view = await chrome.tabs.create({ url: viewUrl, windowId: run.windowId, active: false });
  let lastState = 'unavailable';
  try {
    // A separate, read-only BC view must confirm the saved row. Never treat
    // loading, missing/virtualized rows, or an unfinished edit as verification.
    for (let attempt = 0; attempt < 60; attempt += 1) {
      if (!await foreground(run)) return { state: 'unavailable' };
      const tab = await chrome.tabs.get(view.id).catch(() => null);
      if (!tab || tab.active) return { state: 'unavailable' };
      if (tab.status === 'complete' && tab.url === viewUrl) {
        let frames = [];
        try {
          frames = await chrome.scripting.executeScript({
            target: { tabId: view.id, allFrames: true }, files: ['fill.js']
          });
        } catch { /* BC iframe may still be loading. */ }
        const candidates = frames.filter(frame => frame.result?.ready && frame.documentId);
        if (candidates.length === 1) {
          if(recovery){
            const state=candidates[0].result;
            if(!state.completeSnapshot || !state.savedLines?.length){await pause(250);continue;}
            const prefix=run.lines.slice(0,run.target.skip).map(l=>l.sku);
            resumePrefix(run.lines,state,prefix);
          }
          let receipt;
          try {
            receipt = await chrome.tabs.sendMessage(view.id, {
              type: 'ROXY_FILL_READ_SAVED', line, customer: run.customer,
              shipToCode: run.shipToCode, externalDocumentNo: run.externalDocumentNo,
              expectedCustomerName: run.expectedCustomerName, target: run.target
            }, { documentId: candidates[0].documentId });
          } catch { /* BC may replace the iframe during initialization. */ }
          if (receipt?.state === 'verified' || receipt?.state === 'mismatch' ||
              receipt?.state === 'duplicate' || attempt===59) return receipt;
          lastState = receipt?.state || 'unavailable';
        } else if (candidates.length > 1) {
          return { state: 'ambiguous_frames' };
        }
      }
      await pause(250);
    }
    return { state: lastState };
  } finally {
    const tab = await chrome.tabs.get(view.id).catch(() => null);
    if (tab && !tab.active) await chrome.tabs.remove(view.id).catch(() => {});
  }
}

async function launch(run) {
  try {
    await waitForForeground(run);
    if(run.target.skip){
      for(const line of run.lines.slice(0,run.target.skip)){
        const saved=await verifySavedLine(run,line.sku,true);
        if(saved.state!=='verified')throw Error(line.sku+' 未通过独立只读回查，未续填。');
      }
    }
    run.waitingForFocus = false;
    const result = await chrome.tabs.sendMessage(run.tabId, {
      type: 'ROXY_FILL_RUN', runId: run.id, lines: run.lines, customer: run.customer, shipToCode: run.shipToCode, externalDocumentNo:run.externalDocumentNo, expectedCustomerName:run.expectedCustomerName, target: run.target
    }, { documentId: run.documentId });
    await ordered(() => finish(run, result || { ok: false, error: '框架未返回结果。' }));
  } catch (error) {
    await ordered(() => finish(run, { ok: false, code: 'stopped', error: run.reason || error.message }));
  }
}

function resumePrefix(lines,state,attempts) {
  const rows=state.savedLines;
  if(!state.completeSnapshot || !rows?.length || rows.length>=lines.length || rows.length!==attempts.length ||
     rows.some((r,i)=>{
       const l=lines[i];
       return l.type || !attempts.includes(l.sku) || r.type!=='ITEM' || r.sku!==l.sku ||
         r.unit!==l.unit || r.quantity!==l.quantity || r.project!==(l.project||'');
     })) throw Error('订单行与本机尝试记录或购物车顺序不符，或没有剩余行。请刷新并核对完整 Lines，未续填。');
  return rows.length;
}

async function prepare(message,fromCreation=false) {
  if (active || creation) throw Error('已有任务在执行。');
  if (message.confirmed !== true) throw Error('请先确认生产单据测试。');
  const target = message.kind === 'order' ? {kind:'order',number:String(message.orderNumber||'').trim().toUpperCase()} : {kind:'quote',number:quote};
  if (target.kind === 'order' && !/^S\d{5,15}$/.test(target.number)) throw Error('请输入 BC 当前新空白 Sales Order 的准确编号。');
  const { cart } = await chrome.storage.session.get('cart');
  if (!cart?.captureId || cart.captureId !== message.captureId) throw Error('购物车预览已变化。请重新读取并确认。');
  if(cart.source==='po' && (!fromCreation || message.poNumber!==cart.poNumber))throw Error('导入 PO 仅允许按原 PO 号码新建。');
  const products = normalize(cart, false);
  const crv = await verifiedCrvPlan(products,message);
  const lines = target.kind==='order'?roxyCrv.orderLines(products,crv.plan):products;
  const header=roxyOrderRules.resolve(cart,message,target.kind);
  const {shipToCode,externalDocumentNo}=header;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!authorizedTab(tab,target)) throw Error('请打开已确认的 Production ' + target.number + ' 单据。');
  const u = new URL(tab.url);
  const identity=target.kind==='order'?await receiptIdentity(u,cart,header,message):null;
  if(identity){
    const old=(await receiptTable())[identity.key];
    if(old?.number&&old.number!==target.number)throw duplicateReceiptError(old,identity);
  }
  const attemptStorage = target.kind === 'order' ? 'attemptedOrderSkus' : 'attemptedSkus';
  const attemptPrefix = target.kind === 'order' ? JSON.stringify([u.origin,u.pathname,u.searchParams.get('company'),target.number])+':' : '';
  const attemptedSkus = (await chrome.storage.local.get(attemptStorage))[attemptStorage] || [];
  const blocked = lines.find(line => attemptedSkus.includes(attemptPrefix + line.sku));
  const resume=message.resume===true;
  if(resume){
    const receipt=identity && (await receiptTable())[identity.key];
    if(identity?.kind!=='cart'||!receipt?.id||receipt.number!==target.number||!['created','review'].includes(receipt.state)||!quoteViewUrl(tab.url))
      throw Error('仅可续填本机记录中同一购物车的未完成无 PO 订单。');
  }
  if (!resume && blocked) throw Error('SKU ' + blocked.sku + ' 之前已尝试。请在 BC 核对该行，扩展不会重写或补单。');
  // All frames are inspected read-only. The selected document ID is never replaced mid-run.
  const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['fill.js'] });
  const candidates = frames.filter(frame => frame.result?.ready && frame.documentId);
  if (candidates.length !== 1 || candidates[0].result.blankRows < 1) {
    throw Error('找不到唯一的报价单 Lines 网格及空白行。请检查诊断或 BC 的编辑状态。');
  }
  const result = candidates[0].result;
  if(lines.some(l=>l.project)&&!result.projectReadable)throw Error('BC Lines 缺少唯一的 Project Code 列；未写入商品或 CRV。');
  if (target.kind === 'order' && (result.documentKind !== 'order' || result.documentNumber !== target.number ||
        result.orderStatus !== 'open' || (!resume && result.emptyOrder !== true) || !result.customerReadable)) {
    throw Error('仅允许已核对单号、Open 状态、已选择客户的新空白 Sales Order。未写入任何数据。');
  }
  if (target.kind === 'quote' && result.documentKind && result.documentKind !== 'quote') throw Error('目标不是已授权报价单。');
  let expectedCustomerName='';
  if(target.kind==='order'){
    const actual=roxyOrderRules.classify(result.customerName);
    if(result.customerNumber!==cart.customerNumber)throw Error('BC 客户编号与购物车不符。');
    if(actual!=='ordinary'&&actual!==header.kind)throw Error('BC 客户名称识别为特殊客户，请先选择正确规则。');
    if(header.kind==='ranch'){
      expectedCustomerName=roxyOrderRules.ranchName(result.customerName,header.storeNumber);
      if(result.customerName!==expectedCustomerName)throw Error('BC Customer Name 缺少正确门店后缀；已有订单模式不改写单头。');
    }
    if((externalDocumentNo||result.externalDocumentNo)&&String(result.externalDocumentNo||'').trim()!==externalDocumentNo)throw Error('BC External Document No. 与确认号码不一致；已有订单模式不会改写单头。');
  }
  const shipping = result.shipping;
  if (shipToCode.trim() && (shipping?.mode !== 'alternate' || String(shipping?.code || '').trim().toUpperCase() !== shipToCode.trim().toUpperCase())) {
    throw Error('BC Ship-to 与购物车不匹配。请先在 BC 选择对应 Alternate Shipping Address，再开始填写。扩展未改动地址。');
  }
  if(resume){
    if(!shipToCode && shipping?.mode!=='default')throw Error('无法确认默认送货地址。');
    const attempts=attemptedSkus.filter(k=>k.startsWith(attemptPrefix)).map(k=>k.slice(attemptPrefix.length));
    target.skip=resumePrefix(lines,result,attempts);
    const token=JSON.stringify([tab.id,tab.url,candidates[0].documentId,cart.captureId,identity.key,header,lines,target.skip]);
    if(!message.token)return {preview:{token,skip:lines.slice(0,target.skip),remaining:lines.slice(target.skip)}};
    if(token!==message.token)throw Error('核对后订单或购物车已变化，请重新确认。');
  }
  active = { id: crypto.randomUUID(), tabId: tab.id, windowId: tab.windowId, url: tab.url,
    documentId: candidates[0].documentId, target, attemptStorage, attemptPrefix, lines, crvPlan:crv.plan, customer: cart.customerNumber, shipToCode, externalDocumentNo, expectedCustomerName, receiptKey:identity?.key, receiptKind:identity?.kind, allCount:identity?identity.allCount+lines.length-products.length:undefined, touched: new Set(), cancelled: false, waitingForFocus: true };
  const run = active;
  try {
    const needsFocus = !await foreground(run);
    if(run.receiptKey)await reserveReceipt(run,target.number);
    await saveReport({ state: 'running', quote: target.number, documentKind:target.kind, total: lines.length, completed: 0, productCount:products.length,crvCount:lines.length-products.length,crvAutomatic:target.kind==='order',crvPlan:crv.plan, externalDocumentNo, shipToCode,
      stage: needsFocus ? 'foreground' : 'preflight' });
    return { run, needsFocus };
  } catch (error) {
    await finish(run, { ok: false, error: error.message });
    throw error;
  }
}

async function finish(run, result) {
  if (active !== run) return;
  // Full-cart mode cannot report success unless every expected row was verified.
  if(result.ok&&result.completed!==run.lines.length){
    result={...result,ok:false,code:'incomplete_result',error:'未核对全部商品及 CRV 行；已停止，请核对 BC，不要重复新建。'};
  }
  try {
    if(run.receiptKey&&run.receiptId){
      const old=(await receiptTable())[run.receiptKey];
      if(old?.id===run.receiptId&&old.state!=='filled')await saveReceipt(run,{state:result.ok&&!run.cancelled&&result.completed===run.allCount?'filled':'review',updatedAt:Date.now()});
    }
    await saveReport({ ...result, state: run.cancelled || result.code === 'stopped' ? 'stopped'
      : result.ok ? 'done' : 'failed', attempted: [...run.touched] });
  } finally {
    active = undefined;
  }
}


const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function creationGate(run, page) {
  const tab = await chrome.tabs.get(run.tabId);
  const u = new URL(tab.url);
  if (creation !== run || run.cancelled || !tab.active || u.origin !== run.origin ||
      u.pathname !== run.path || u.searchParams.get('company') !== run.company || (u.searchParams.get('tenant')||'')!==run.tenant ||
      !['9305','42'].includes(u.searchParams.get('page')) ||
      (page && u.searchParams.get('page') !== page)) throw Error(run.reason || '订单页面身份已改变。');
  const win=await chrome.windows.get(run.windowId);
  if(win.state==='minimized')return false;
  if(win.focused)return true;
  // macOS action popups can make windows.get().focused false while the
  // selected BC document remains visible. Verify the document directly.
  const visible=await chrome.scripting.executeScript({
    target:{tabId:run.tabId,frameIds:[0]},
    func:()=>document.visibilityState==='visible'
  }).catch(()=>[]);
  const current=await chrome.tabs.get(run.tabId);
  return creation===run&&!run.cancelled&&current.active&&current.url===tab.url&&visible[0]?.result===true;
}
async function creationReport(run, patch) {
  run.report = {...run.report,...patch,extensionVersion:chrome.runtime.getManifest().version};
  await chrome.storage.session.set({ creationReport: run.report });
}
async function prepareCreation(message, selectedTab, activateTarget) {
  if (active || creation) throw Error('已有任务在执行。');
  if (message.confirmed !== true) throw Error('请先确认新建订单和送货地址。');
  const {cart} = await chrome.storage.session.get('cart');
  if (!cart?.captureId || cart.captureId !== message.captureId) throw Error('请重新读取购物车。');
  if(cart.source==='po' && message.poNumber!==cart.poNumber)throw Error('PO 号码已变化，请重新导入。');
  const crv=await verifiedCrvPlan(normalize(cart,false),message);
  const header=roxyOrderRules.resolve(cart,message,'create');
  const {shipToCode,externalDocumentNo}=header;
  if ((await chrome.storage.local.get('pendingCreation')).pendingCreation) throw Error('上一次创建结果待核对，禁止再次新建。');
  if ((await chrome.storage.local.get('lastCreatedCaptureId')).lastCreatedCaptureId === cart.captureId) throw Error('此购物车已创建过订单。如已删除，请从 Catalog 重新读取后再核对旧单号。');
  const tab = selectedTab || (await chrome.tabs.query({active:true,currentWindow:true}))[0];
  const u = new URL(tab?.url || 'about:blank');
  if (!tab || (!selectedTab&&!tab.active) || u.origin !== 'https://businesscentral.dynamics.com' || !/\/Production\/?$/i.test(u.pathname) ||
      u.searchParams.get('page') !== '9305' || !u.searchParams.get('company')) throw Error('请打开 Production 的 Sales Orders 列表。');
  const identity=await receiptIdentity(u,cart,header,message);
  const prior=(await receiptTable())[identity.key];
  const repeatReceiptId=message.repeatReceiptId||'';
  const replacement=message.replacement;
  if(replacement){
    if(repeatReceiptId)throw Error('不能同时指定重复创建和删除后重建。');
    validateReplacement(prior,identity,replacement);
  }else if(prior&&(identity.kind!=='cart'||prior.state!=='filled'||!prior.number||prior.id!==repeatReceiptId))throw duplicateReceiptError(prior,identity);
  if(!prior&&repeatReceiptId)throw Error('先前购物车记录已改变，请重新确认。');
  if(activateTarget)await activateTarget();
  const run = {id:crypto.randomUUID(),receiptKey:identity.key,receiptKind:identity.kind,receiptId:crypto.randomUUID(),repeatReceiptId,replacement,tabId:tab.id,windowId:tab.windowId,origin:u.origin,path:u.pathname,
    company:u.searchParams.get('company'),tenant:u.searchParams.get('tenant')||'',customer:cart.customerNumber,shipToCode,externalDocumentNo,customerKind:header.kind,poNumber:message.poNumber||'',storeNumber:message.storeNumber||'',crvRevision:crv.revision,captureId:cart.captureId,first:false,waiting:true};
  creation=run;
  try { await creationReport(run,{state:'running',stage:'等待 BC 回到前台',customer:run.customer}); }
  catch(e){ creation=undefined; throw e; }
  return run;
}
async function creationFrames(run) {
  return chrome.scripting.executeScript({target:{tabId:run.tabId,allFrames:true}, files:['create.js']});
}

// Reload the actual freshly saved order once, in the same foreground tab.
// BC's background mode=View page may not render Shipping controls or may
// redirect before the read-only probe. A fresh document of the exact saved
// order is a server readback, not reliance on the old edit controls.
async function verifyCreatedHeader(run,number,priorDocumentId) {
  const original=await chrome.tabs.get(run.tabId);
  const bookmark=new URL(original.url).searchParams.get('bookmark');
  if(!bookmark||!priorDocumentId||!await creationGate(run,'42'))throw Error('新订单缺少已保存书签或已离开前台；未写商品。');
  await chrome.tabs.reload(run.tabId);
  let previous=null,stable=0,last='等待新订单页面加载';
  for(let i=0;i<120;i++){
    if(!await creationGate(run,'42'))throw Error('复核时 BC 已离开前台；未写商品。');
    const tab=await chrome.tabs.get(run.tabId);
    if(tab.status==='complete'){
      const frames=await chrome.scripting.executeScript({target:{tabId:run.tabId,allFrames:true},files:['fill.js']}).catch(()=>[]);
      const matches=frames.filter(f=>f.documentId&&f.documentId!==priorDocumentId&&f.result?.documentKind==='order'&&f.result.documentNumber===number);
      if(matches.length>1)throw Error('重新加载后出现多个相同订单框架；未写商品。');
      if(matches.length===1){
        const frame=matches[0],r=frame.result;
        if(r.orderStatus!=='open')last='订单 Open 状态不可核对';
        else if(r.customerNumber!==run.customer)last='客户编号不可核对或不一致';
        else if(!run.shipToCode?r.shipping?.mode!=='default':r.shipping?.mode!=='alternate'||String(r.shipping.code||'').trim().toUpperCase()!==run.shipToCode.toUpperCase())last='已保存 Ship-to 不可核对或不一致';
        else if(String(r.externalDocumentNo||'').trim()!==String(run.externalDocumentNo||'').trim())last='已保存 External Document No. 不可核对或不一致';
        else if(run.expectedCustomerName&&r.customerName!==run.expectedCustomerName)last='已保存 Customer Name 不可核对或不一致';
        else if(!r.ready||!r.emptyOrder||r.blankRows<1)last='重新加载后未识别唯一空白 Lines';
        else {
          const fingerprint=JSON.stringify([frame.documentId,r.documentNumber,r.customerNumber,r.shipping,r.externalDocumentNo,r.customerName,r.blankRows]);
          if(fingerprint===previous)stable++;else {previous=fingerprint;stable=1;}
          if(stable>=2)return true;
          last='等待已保存单头稳定';
          await pause(250);continue;
        }
      } else last='尚未读取到重新加载后的准确订单号';
    }
    previous=null;stable=0;
    await pause(250);
  }
  throw Error('重新加载订单 '+number+' 后：'+last+'；禁止写入商品。');
}

async function launchCreation(run) {
  let number;
  try {
    // The action popup can temporarily own focus on macOS. Ask Chrome to
    // focus the already selected BC window after the response closes it.
    if(chrome.windows.update)await chrome.windows.update(run.windowId,{focused:true}).catch(()=>{});
    let focused=false;
    for(let i=0;i<100;i++){
      if(await creationGate(run,'9305')){
        await pause(250);
        if(await creationGate(run,'9305')){focused=true;break;}
      }
      await pause(100);
    }
    if(!focused)throw Error('BC 窗口未获得焦点。请切回 BC 后重试。');
    run.waiting=false;
    let list=[],probes=[];
    for(let i=0;i<40;i++){
      if(!await creationGate(run,'9305'))throw Error('BC 未在前台。');
      const frames=await creationFrames(run).catch(()=>[]);
      probes=frames.map(f=>f.result?.listProbe).filter(Boolean);
      list=frames.filter(f=>f.documentId && f.result?.listReady);
      if(list.length)break;
      await pause(250);
    }
    if(list.length!==1) throw Error('没有唯一的 Sales Orders 新建按钮。只读诊断 '+JSON.stringify(probes.slice(0,8))+'。请复制此信息。');
    run.documentId=list[0].documentId;
    if(!await creationGate(run,'9305')) throw Error('BC 未在前台。');
    // Persist BEFORE the first mutation. A lost response or worker restart cannot replay New.
    await reserveReceipt(run);
    await creationReport(run,{stage:'新建订单（仅一次）'});
    if(!await creationGate(run,'9305')) throw Error('BC 未在前台。');
    const clicked=await chrome.tabs.sendMessage(run.tabId,{type:'ROXY_CREATE_CLICK',runId:run.id},{documentId:run.documentId});
    if(!clicked?.ok) throw Error(clicked?.error || '新建结果不明确。');
    let blank;
    for(let i=0;i<60;i++){
      if(!await creationGate(run)) throw Error('BC 未在前台。');
      const tab=await chrome.tabs.get(run.tabId), u=new URL(tab.url);
      // Some BC navigation updates the card before or after updating the outer URL.
      if(u.searchParams.get('page')==='42'){
        const frames=await creationFrames(run).catch(()=>[]);
        const matches=frames.filter(f=>f.documentId&&f.result?.blankReady);
        if(matches.length>1||frames.some(f=>f.result?.number||f.result?.customerPresent))throw Error('新卡片不唯一或已包含客户/单号。');
        if(matches.length===1){blank=matches[0];break;}
      }
      await pause(250);
    }
    if(!blank)throw Error('未找到新建空白订单，请在 BC 核对。');
    run.documentId=blank.documentId;
    await creationReport(run,{stage:'精确选择客户'});
    if(!await creationGate(run,'42'))throw Error('BC 未在前台。');
    const result=await chrome.tabs.sendMessage(run.tabId,{type:'ROXY_CREATE_CUSTOMER',runId:run.id,customer:run.customer,shipToCode:run.shipToCode},{documentId:run.documentId});
    if(!result?.ok || !/^S\d{5,15}$/.test(result.number||''))throw Error(result?.error || '客户选择结果不明确。');
    number=result.number;
    await saveReceipt(run,{number,state:'created'},{pendingCreation:{id:run.id,customer:run.customer,company:run.company,shipToCode:run.shipToCode,captureId:run.captureId,receiptKey:run.receiptKey,receiptId:run.receiptId,number}});
    const actualKind=roxyOrderRules.classify(result.customerName);
    if(actualKind!=='ordinary'&&actualKind!==run.customerKind)throw Error('BC 客户名称确认是特殊客户，但未选择对应规则；请人工核对。');
    if(run.shipToCode){
      await creationReport(run,{number,stage:'精确选择 Ship-to 地址'});
      if(!await creationGate(run,'42'))throw Error('BC 未在前台。');
      const ship=await chrome.tabs.sendMessage(run.tabId,{type:'ROXY_CREATE_SHIP_TO',runId:run.id,number,customer:run.customer,code:run.shipToCode},{documentId:run.documentId});
      if(!ship?.ok||String(ship.code||'').toUpperCase()!==run.shipToCode.toUpperCase())throw Error(ship?.error||'Ship-to 选择结果不明确。');
    }
    if(!await creationGate(run,'42'))throw Error('BC 未在前台。');
    if(run.customerKind==='ranch'){
      run.expectedCustomerName=roxyOrderRules.ranchName(result.customerName,run.storeNumber);
      await creationReport(run,{number,stage:'为大华订单 Customer Name 添加门店号'});
      if(!await creationGate(run,'42'))throw Error('BC 未在前台。');
      const named=await chrome.tabs.sendMessage(run.tabId,{type:'ROXY_CREATE_RANCH_NAME',runId:run.id,number,customer:run.customer,value:run.expectedCustomerName,original:result.customerName,store:run.storeNumber},{documentId:run.documentId});
      if(!named?.ok||named.value!==run.expectedCustomerName)throw Error(named?.error||'大华 Customer Name 未核对。');
    }
    if(run.externalDocumentNo){
      await creationReport(run,{number,stage:'填写 External Document No.'});
      if(!await creationGate(run,'42'))throw Error('BC 未在前台。');
      const doc=await chrome.tabs.sendMessage(run.tabId,{type:'ROXY_CREATE_EXTERNAL_DOC',runId:run.id,number,customer:run.customer,value:run.externalDocumentNo},{documentId:run.documentId});
      if(!doc?.ok||doc.value!==run.externalDocumentNo)throw Error(doc?.error||'External Document No. 填写结果不明确。');
    }
    // Ensure the bookmark exists and a separate lines probe recognizes the exact new card.
    const tab=await chrome.tabs.get(run.tabId);
    if(!new URL(tab.url).searchParams.get('bookmark'))throw Error('新订单编号已识别，但尚无保存书签。');
    const checks=await chrome.scripting.executeScript({target:{tabId:run.tabId,allFrames:true},files:['fill.js']});
    const exact=checks.filter(f=>f.documentId&&f.result?.ready&&f.result.documentKind==='order'&&f.result.documentNumber===number&&f.result.orderStatus==='open'&&f.result.emptyOrder===true&&f.result.customerReadable&&f.result.customerNumber===run.customer&&(!run.expectedCustomerName||f.result.customerName===run.expectedCustomerName)&&(!run.externalDocumentNo||f.result.externalDocumentNo===run.externalDocumentNo)&&(!run.shipToCode?f.result.shipping?.mode==='default':f.result.shipping?.mode==='alternate'&&String(f.result.shipping?.code||'').trim().toUpperCase()===run.shipToCode.toUpperCase()));
    if(exact.length!==1)throw Error('新订单未通过空白行及所确认送货地址检查。');
    if(run.shipToCode||run.externalDocumentNo){
      await creationReport(run,{number,stage:'重新加载同一订单，核对已保存的单头'});
      await verifyCreatedHeader(run,number,exact[0].documentId);
    }
    await saveReceipt(run,{state:'created',number},{pendingCreation:null,lastCreatedCaptureId:run.captureId});
    await creationReport(run,{state:'created',number,stage:'订单已创建；转入商品填写'});
    await ordered(async()=>{
      if(creation!==run || run.cancelled)throw Error(run.reason||'任务已停止。');
      creation=undefined;
      const next=await prepare({confirmed:true,kind:'order',orderNumber:number,first:false,captureId:run.captureId,crvRevision:run.crvRevision,customerKind:run.customerKind,shipToSelection:run.shipToCode,poNumber:run.poNumber,storeNumber:run.storeNumber},true);
      launch(next.run).catch(console.error);
    });
  } catch(e) {
    await creationReport(run,{state:'failed',number,error:e.message,stage:'已停止；请核对 BC，不要重复新建'}).catch(()=>{});
  } finally {if(creation===run)creation=undefined;}
}
function cancelCreation(reason){
  if(!creation)return;
  creation.cancelled=true;creation.reason=reason;
}

function cancel(reason) {
  if (!active || active.cancelled) return;
  active.cancelled = true;
  active.reason = reason;
  chrome.tabs.sendMessage(active.tabId, { type: 'ROXY_FILL_CANCEL' }, { documentId: active.documentId }).catch(() => {});
}

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  if (creation && windowId === creation.windowId && tabId !== creation.tabId) cancelCreation('已切换标签页。');
  if (active && windowId === active.windowId && tabId !== active.tabId) cancel('已切换标签页。');
});
chrome.windows.onRemoved?.addListener(id=>{
  chrome.storage.session.remove('poDraftV1_'+id).catch(()=>{});
});
chrome.windows.onFocusChanged.addListener(windowId => {
  if (creation && windowId !== creation.windowId && windowId !== chrome.windows.WINDOW_ID_NONE) cancelCreation('BC 窗口离开前台。');
  if (!active || windowId === active.windowId) return;
  if (active.waitingForFocus && windowId === chrome.windows.WINDOW_ID_NONE) return;
  cancel('BC 窗口离开前台。');
});
chrome.tabs.onRemoved.addListener(tabId => {
  if (creation?.tabId === tabId) cancelCreation('BC 标签页已关闭。');
  if (active?.tabId === tabId) cancel('BC 标签页已关闭。');
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (active?.tabId === tabId && (change.status === 'loading' || (change.url && change.url !== active.url))) {
    cancel('BC 页面已导航或重新加载。');
  }
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const type = message?.type;
  if(type==='ROXY_PO_STAGE' && extensionPopup(sender)){
    ordered(async()=>{
      if(active||creation)throw Error('任务执行中，请稍后导入。');
      const draft=roxyPO.parse(message.account,message.po,message.text);
      if(message.tt===true){
        if(roxyOrderRules.classify('',draft.customerNumber)==='ranch')
          throw Error('识别到 T&T 采购单，但填写的是大华客户编号，请核对。');
        draft.customerLabel='T&T';
        if(message.store && roxyOrderRules.stores.some(([code])=>code===message.store))draft.shipToCode=message.store;
      }
      const update={cart:{...draft,captureId:crypto.randomUUID()},oneClickReview:null};
      if(message.draftKey){
        const current=await chrome.windows.getCurrent();
        if(message.draftKey!=='poDraftV1_'+current.id)throw Error('窗口已切换，请返回原窗口重试。');
        update[message.draftKey]=null;
      }
      await chrome.storage.session.set(update);
      return {ok:true};
    }).then(respond,e=>respond({ok:false,error:e.message}));
    return true;
  }
  if(type==='ROXY_ORDER_RECONCILE'&&extensionUI(sender)){
    ordered(async()=>{
      if(active||creation)throw Error('有订单任务执行中，无法核对。');
      const {cart}=await chrome.storage.session.get('cart');
      if(!cart?.captureId)throw Error('请先读取 Catalog 购物车。');
      const expected=normalize(cart,false);
      const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
      if(!authorizedTab(tab,{kind:'order'}))throw Error('请先打开目标 BC Sales Order 详情页。');
      const frames=await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},files:['fill.js']});
      const found=frames.filter(f=>f.documentId&&f.result?.ready&&f.result.documentKind==='order');
      if(found.length!==1)throw Error('无法唯一识别 Sales Order 和 Lines。');
      const state=found[0].result;
      if(!/^S[0-9]{5,15}$/.test(message.orderNumber||'')||state.documentNumber!==message.orderNumber)
        throw Error('BC 当前订单编号与插件输入的订单编号不一致，停止核对。');
      if(state.orderStatus!=='open'||state.customerNumber!==cart.customerNumber)throw Error('订单不是 Open 或客户编号不匹配。');
      if(!Array.isArray(state.savedLines)||state.savedLines.length>=100)throw Error('商品行可能被截断，停止核对。');
      const matched=[],missing=[],conflicts=[];
      const seen=new Set();
      for(const line of expected){
        const sku=String(line.sku).trim().toUpperCase();
        if(seen.has(sku))throw Error('购物车含重复 SKU，需人工核对。');
        seen.add(sku);
        const rows=state.savedLines.filter(row=>row.sku===sku&&row.type==='ITEM');
        if(!rows.length){missing.push(sku);continue;}
        if(rows.length!==1||rows[0].quantity!==line.quantity||rows[0].unit!==String(line.unit).trim().toUpperCase())conflicts.push(sku);
        else matched.push(sku);
      }
      const unknown=state.savedLines.filter(row=>row.type==='ITEM'&&!seen.has(row.sku));
      if(unknown.length)conflicts.push('订单另有商品 '+unknown.map(row=>row.sku).join('、'));
      // BC virtualizes the Lines grid. A missing DOM row is NOT proof that
      // the saved order lacks the item. Never authorize a write from this probe.
      const nonItem=state.savedLines.filter(row=>row.type!=='ITEM');
      if(nonItem.length)conflicts.push('订单含其他类型行，须核对 CRV / G/L Account：'+nonItem.map(row=>row.sku).join('、'));
      return {ok:true,number:state.documentNumber,matched,missing,conflicts,unclassified:(await verifiedCrvPlan(expected,message)).plan.missing,
        partial:true,readOnly:true,observedRows:state.savedLines.length};
    }).then(respond,e=>respond({ok:false,error:e.message}));return true;
  }
  if(type==='ROXY_CATALOG_HANDOFF'&&sender.id===chrome.runtime.id&&isCatalog(sender.url)){
    ordered(()=>catalogReview(sender)).then(respond,e=>respond({ok:false,error:e.message}));return true;
  }
  if(type==='ROXY_REVIEW_START'&&extensionReview(sender)){
    ordered(()=>reviewCreation(message,sender)).then(run=>{respond({ok:true,needsFocus:true});launchCreation(run).catch(console.error);},e=>respond({ok:false,error:e.message,repeat:e.repeat,deletedCandidate:e.deletedCandidate}));return true;
  }
  if(extensionPopup(sender)&&type==='ROXY_CREATE_START'){
    ordered(()=>prepareCreation(message)).then(run=>{respond({ok:true,needsFocus:true});launchCreation(run).catch(console.error);},e=>respond({ok:false,error:e.message,repeat:e.repeat,deletedCandidate:e.deletedCandidate}));
    return true;
  }
  if(extensionUI(sender)&&type==='ROXY_CREATE_UNLOCK'){
    ordered(async()=>{
      if(active||creation||message.confirmed!==true)throw Error('请先停止任务并人工核对 BC。');
      const {pendingCreation}=await chrome.storage.local.get('pendingCreation');
      if(pendingCreation){
        const extra={pendingCreation:null,lastCreatedCaptureId:pendingCreation.captureId};
        if(pendingCreation.receiptKey&&pendingCreation.receiptId){
          const old=(await receiptTable())[pendingCreation.receiptKey];
          await saveReceipt(pendingCreation,{state:old?.state==='filled'?'filled':'review',updatedAt:Date.now()},extra);
        }
        else await chrome.storage.local.set(extra);
      }
      return {ok:true};
    }).then(respond,e=>respond({ok:false,error:e.message}));
    return true;
  }
  if(type==='ROXY_CREATE_GATE'&&creation&&sender.tab?.id===creation.tabId&&sender.documentId===creation.documentId&&message.runId===creation.id){
    creationGate(creation,message.page).then(ok=>respond({ok}),()=>respond({ok:false}));return true;
  }
  if (extensionPopup(sender) && type === 'ROXY_FILL_START') {
    ordered(() => prepare(message)).then(({ run, needsFocus, preview }) => {
      if(preview)return respond({ok:true,preview});
      respond({ ok: true, needsFocus });
      launch(run).catch(console.error);
    }, error => respond({ ok: false, error: error.message }));
    return true;
  }
  if (extensionUI(sender) && type === 'ROXY_FILL_STATUS') {
    ordered(async () => {
      const {creationReport:report}=await chrome.storage.session.get('creationReport');
      if(!creation&&report?.state==='running')await chrome.storage.session.set({creationReport:{...report,state:'failed',error:'扩展进程已中断；请核对是否已有订单。'}});
      const { fillReport } = await chrome.storage.session.get('fillReport');
      if (!active && fillReport?.state === 'running') {
        await chrome.storage.session.set({ fillReport: {
          ...fillReport, state: 'stopped', error: '扩展进程已中断。请核对 BC 中已尝试的商品。'
        } });
      }
    }).then(() => respond({ ok: true }), () => respond({ ok: false }));
    return true;
  }
  if (extensionUI(sender) && type === 'ROXY_FILL_STOP') {
    cancelCreation('用户停止。');
    cancel('用户停止。');
    respond({ ok: true });
    return;
  }
  if (!runMessages.has(type) || !sameDocument(sender) || message.runId !== active.id) return;
  if (type === 'ROXY_FILL_VERIFY_SAVED') {
    verifySavedLine(active, message.sku).then(respond, () => respond({ state: 'unavailable' }));
    return true;
  }
  ordered(async () => {
    if (!sameDocument(sender) || message.runId !== active.id) return { ok: false };
    if (type === 'ROXY_FILL_PROGRESS') {
      await saveReport(message.progress);
      return { ok: !active.cancelled };
    }
    if (type !== 'ROXY_FILL_GATE' || active.waitingForFocus || !await foreground(active)) return { ok: false };
    if (message.sku && !active.touched.has(message.sku)) {
      if (!active.lines.some(line => line.sku === message.sku)) return { ok: false };
      const storage = active.attemptStorage;
      const attemptKey = active.attemptPrefix + message.sku;
      const attemptedSkus = (await chrome.storage.local.get(storage))[storage] || [];
      if (attemptedSkus.includes(attemptKey)) return { ok: false };
      await chrome.storage.local.set({ [storage]: [...attemptedSkus, attemptKey] });
      active.touched.add(message.sku);
      await saveReport({ attempted: [...active.touched] });
    }
    return { ok: !active.cancelled };
  }).then(respond, () => respond({ ok: false }));
  return true;
});
