const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const read=f=>fs.readFileSync(f,'utf8');
const nodes={};
for(const [,id] of read('popup.html').matchAll(/ id="([^"]+)"/g)){
 assert.ok(!nodes[id]);
 nodes[id]={value:'',checked:false,children:[],append(el){this.children.push(el)},replaceChildren(){this.children=[]}};
}
const session={};const calls=[];
const ui=vm.createContext({URLSearchParams,location:{search:''},document:{getElementById:id=>nodes[id],createElement:()=>({})},
 chrome:{storage:{session:{get:async()=>session},local:{get:async()=>({})},onChanged:{addListener(){}}},
 runtime:{sendMessage:async req=>{
 calls.push(req.type);
 if(req.type==='ROXY_PO_STAGE')session.cart={...ui.roxyPO.parse(req.account,req.po,req.text),captureId:'new'};
 return {ok:true};
 }}}});
for(const file of ['crv.js','order-rules.js','popup.js','po.js','po-ui.js'])vm.runInContext(read(file),ui);
(async()=>{
 await ui.render();
 nodes.poImport.open=true;
 nodes.poAccount.value='00123';nodes.poId.value='TEST-1';
 nodes.poRows.value='X 2 CS\nx 1 CS';
 await nodes.poApply.onclick();
 assert.match(nodes.poNotice.textContent,/重复/);
 nodes.poRows.value='X 2 CS\nY 1 PCS';
 await nodes.poApply.onclick();
 assert.equal(nodes.poNumber.value,'TEST-1');
 assert.equal(nodes.preview.children.length,2);
 assert.equal(nodes.start.disabled,true);
 nodes.confirm.checked=true;await ui.render();
 assert.equal(nodes.start.disabled,false);
 assert.deepEqual(calls,['ROXY_FILL_STATUS','ROXY_PO_STAGE']);
 console.log('PASS popup mock, duplicate error, preview, confirm gate, no BC calls');
})();
