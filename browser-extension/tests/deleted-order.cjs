const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const read=f=>fs.readFileSync(f,'utf8');
const tab={id:1,windowId:2,active:true,url:'https://businesscentral.dynamics.com/test/Production?company=Roxy&page=42&bookmark=test'};
const lines='TEST1 TEST2'.split(' ').map(sku=>({sku,quantity:1,unit:'CS'}));
const cart={ok:true,customerNumber:'9999',captureId:'x',lines}, number='S12345678';
const state={ready:true,blankRows:1,customerReadable:true,customerNumber:'9999',documentKind:'order',documentNumber:number,orderStatus:'open',shipping:{mode:'default'},externalDocumentNo:'',completeSnapshot:true,savedLines:[{...lines[0],project:'',type:'ITEM'}]};
const local={attemptedOrderSkus:[JSON.stringify([new URL(tab.url).origin,'/test/Production','Roxy',number])+':TEST1']};
let writes=0,listener;
const event={addListener(){}};
global.importScripts=(...files)=>files.forEach(f=>vm.runInThisContext(read(f)));
global.chrome={runtime:{id:'x',getURL:f=>f,onMessage:{addListener:f=>listener=f}},storage:{session:{get:async()=>({cart}),set:async()=>writes++},local:{get:async()=>local,set:async()=>writes++}},tabs:{onActivated:event,onUpdated:event,onRemoved:event,query:async()=>[tab],get:async()=>tab},windows:{onFocusChanged:event,get:async()=>({focused:true})},scripting:{executeScript:async()=>[{documentId:'d',result:state}]}};
vm.runInThisContext(read('background.js'));
(async()=>{
tab.url=tab.url.replace('page=42','page=9305');
const req={type:'ROXY_CREATE_START',confirmed:true,captureId:'x'};
const id=await receiptIdentity(new URL(tab.url),cart,{shipToCode:''},req);
const old={id:'prior',kind:'cart',number,state:'review'};
const other={id:'other',kind:'po',number:'S33333333',state:'review'};
local.orderReceiptsV1={[id.key]:old,other};
const send=m=>new Promise(resolve=>listener(m,{id:'x',url:'popup.html'},resolve));
const r=await send(req);
assert.equal(r.ok,false);assert.equal(r.deletedCandidate.number,number);
const proof={...r.deletedCandidate,typed:number,confirmed:true};
for(const change of [{typed:'S99999999'},{id:'changed'},{state:'created'},{key:'other'},{confirmed:false}]){
 await assert.rejects(prepareCreation({...req,replacement:{...proof,...change}}));
}
for(const state of ['pending','filled','unknown']){
 assert.equal(deletionCandidate({...old,state},id),null);
}
assert.equal(deletionCandidate(old,{...id,kind:'po'}),null);
assert.equal(deletionCandidate({...old,number:''},id),null);
const valid={...req,replacement:proof};
local.lastCreatedCaptureId='x';
await assert.rejects(prepareCreation(valid));
delete local.lastCreatedCaptureId;
await assert.rejects(prepareCreation({...valid,repeatReceiptId:'prior'}));
assert.equal(writes,0);
chrome.storage.local.set=async patch=>Object.assign(local,patch);
const run=await prepareCreation(valid);
old.state='filled';await assert.rejects(reserveReceipt(run));
old.state='review';local.pendingCreation={id:'unrelated'};
await assert.rejects(reserveReceipt(run));delete local.pendingCreation;
await reserveReceipt(run);
assert.equal(local.orderReceiptsV1[id.key].previousNumber,number);
assert.ok(local.orderReceiptsV1[id.key].deletionConfirmedAt);
assert.equal(local.pendingCreation.receiptId,run.receiptId);
assert.deepEqual(local.orderReceiptsV1.other,other);
assert.equal(local.attemptedOrderSkus.length,1);
await assert.rejects(reserveReceipt(run));
console.log('PASS exact replacement, stale confirmation, PO, pending, other records, replay');
})()
