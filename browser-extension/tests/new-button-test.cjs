const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const src=fs.readFileSync('create.js','utf8').split('  function listNew(){')[1].split('  function totalZero')[0];
let forms=[],newCard=null;
const element=(name,extra={})=>({innerText:name,getAttribute:k=>extra[k]||null,matches:()=>false,closest:()=>null,querySelector:()=>null,...extra});
const context={URL,location:{href:'https://businesscentral.dynamics.com/test/Production?page=9305'},production:()=>true,all:(root)=>root===context.document?forms:root.children||[],upper:v=>String(v||'').trim().toUpperCase(),one:xs=>xs.length===1?xs[0]:null,newForm:()=>newCard,document:{}};
const find=vm.runInNewContext('(function(){'+src+')',context);
for(const label of ['New','新建','新增']){
 const button=element(label);
 forms=[element('',{'aria-label':'Sales Orders:',children:[button]})];
 assert.equal(find(),button);
}
forms=[element('',{'aria-label':'销售订单',children:[element('新建'),element('New')]})];assert.equal(find(),null);
forms=[element('',{'aria-label':'Sales Orders',children:[element('New',{matches:()=>true})]})];assert.equal(find(),null);
context.location.href=context.location.href.replace('9305','42');assert.equal(find(),null);
console.log('PASS localized New, ambiguity, disabled and wrong page');
