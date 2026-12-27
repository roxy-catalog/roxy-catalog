const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const read=f=>fs.readFileSync(f,'utf8');
const nodes={};
for(const [,id] of read('popup.html').matchAll(/ id="([^"]+)"/g)){
 assert.ok(!nodes[id]);
 nodes[id]={value:'',checked:false,children:[],append(el){this.children.push(el)},replaceChildren(){this.children=[]}};
}
const session={};const calls=[];
const ui=vm.createContext({TextDecoder,Option:function(name,value){this.text=name;this.value=value;},URLSearchParams,location:{search:''},document:{getElementById:id=>nodes[id],createElement:()=>({})},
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
 nodes.poImport.open=true;
 ui.readPOFile=async(f,page)=>({labels:['One','Two'],pages:2,po:'PO-'+page,body:'ITEM'+page+',2,CS',tt:true,count:1,qty:2,split:page===2});
 nodes.poFile.files=[{name:'test.pdf'}];
 await nodes.poFile.onchange();
 assert.equal(nodes.poId.value,'PO-1');
 nodes.scanConfirm.checked=true;nodes.scanPage.value='2';
 await nodes.scanPage.onchange();
 assert.equal(nodes.poId.value,'PO-2');
 assert.equal(nodes.poRows.value,'ITEM2,2,CS');
 assert.equal(nodes.scanConfirm.checked,false);
 nodes.scanConfirm.checked=true;
 await nodes.poApply.onclick();
 assert.match(nodes.poNotice.textContent,/合并/);
 nodes.poImport.open=false;
 await ui.render();
 assert.equal(nodes.start.disabled,true);
 assert.equal(nodes.draftWarning.hidden,false);
 nodes.poImport.open=true;
 assert.equal(nodes.poManual.open,true);
 for(const ext of ['csv','TSV','txt']){
   const unsupported={name:'next.'+ext};
   nodes.poFile.files=[unsupported];
   await nodes.poFile.onchange();
   nodes.poImport.ondrop({preventDefault(){},dataTransfer:{files:[unsupported]}});
   assert.match(nodes.poNotice.textContent,/手动粘贴/);
   assert.equal(nodes.poId.value,'PO-2');
   assert.equal(nodes.poRows.value,'ITEM2,2,CS');
 }
 assert.doesNotMatch(read('popup.html'),/csv|tsv|txt/i);
 nodes.poReset.onclick();await ui.render();
 assert.equal(nodes.poRows.value,'');
 assert.equal(nodes.poManual.open,false);
 assert.equal(nodes.poNumber.value,'TEST-1');
 assert.equal(nodes.confirm.checked,false);
 assert.deepEqual(calls,['ROXY_FILL_STATUS','ROXY_PO_STAGE']);
 console.log('PASS page switch, duplicate PO pages, unsupported files rejected, cancel restores confirmed preview');
 console.log('PASS popup mock, duplicate error, preview, confirm gate, no BC calls');
})();
