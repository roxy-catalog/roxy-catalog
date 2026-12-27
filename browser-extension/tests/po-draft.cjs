const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const read=f=>fs.readFileSync(f,'utf8');
const session={},calls=[];
async function openPopup(id){
const nodes={};
for(const [,id] of read('popup.html').matchAll(/ id="([^"]+)"/g)){
 assert.ok(!nodes[id]);
 nodes[id]={value:'',checked:false,children:[],append(el){this.children.push(el)},replaceChildren(){this.children=[]}};
}

const ui=vm.createContext({AbortController,setTimeout,clearTimeout,TextDecoder,Option:function(name,value){this.text=name;this.value=value;},URLSearchParams,location:{search:''},document:{getElementById:id=>nodes[id],createElement:()=>({})},
 chrome:{runtime:{getManifest:()=>({version:'0.4.9'})},windows:{getCurrent:async()=>({id})},storage:{session:{get:async()=>session,set:async patch=>Object.assign(session,patch),remove:async k=>delete session[k]},local:{get:async()=>({})},onChanged:{addListener(){}}},
 runtime:{getManifest:()=>({version:'0.4.9'}),sendMessage:async req=>{
 calls.push(req.type);
 if(req.type==='ROXY_PO_STAGE')session.cart={...ui.roxyPO.parse(req.account,req.po,req.text),captureId:'new'};
 return {ok:true};
 }}}});
for(const file of ['crv.js','order-rules.js','popup.js','po.js','po-ui.js'])vm.runInContext(read(file),ui);
await new Promise(resolve=>setImmediate(resolve));
return {nodes,ui};
}
(async()=>{
 const first=await openPopup(8);
 const a=first.nodes;
 a.poAccount.value='00123';a.poId.value='PO-1';a.poRows.value='ABC 1 CS';
 await a.poRows.oninput();
 const manual=(await openPopup(8)).nodes;
 assert.equal(manual.poRows.value,'ABC 1 CS');
 assert.equal(manual.poAccount.value,'00123');
 assert.equal(manual.poId.value,'PO-1');
 assert.equal(manual.poImport.open,true);
 assert.equal((await openPopup(9)).nodes.poRows.value,'');
 first.ui.readPOFile=async()=>({tt:true,city:'Bellevue',dept:'Grocery',count:1,qty:3,split:false,note:'checked',pageNo:4,po:'PO-4',body:'XYZ 3 CS',text:'sensitive original',labels:['other orders']});
 a.poFile.files=[{name:'test.pdf'}];await a.poFile.onchange();
 a.poAccount.value='987';await a.poAccount.oninput();
 a.scanConfirm.checked=true;
 assert.doesNotMatch(JSON.stringify(session),/sensitive original|other orders/);
 const restored=(await openPopup(8)).nodes;
 assert.equal(restored.scanConfirm.checked,false);
 assert.equal(restored.confirm.checked,false);
 assert.equal(restored.poRows.value,'XYZ 3 CS');
 assert.match(restored.poDraft.textContent,/第 4 页/);
 await restored.poApply.onclick();assert.match(restored.poNotice.textContent,/勾选/);
 restored.scanConfirm.checked=true;
 restored.poRows.value='XYZ 2 CS';await restored.poApply.onclick();
 assert.match(restored.poNotice.textContent,/合计/);
 await restored.poReset.onclick();
 assert.equal((await openPopup(8)).nodes.poRows.value,'');
 assert.ok(calls.every(c=>c==='ROXY_FILL_STATUS'));
 console.log('PASS reopen manual and scan drafts, window isolation, no original, checks retained, discard');
})();
