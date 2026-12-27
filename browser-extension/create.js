'use strict';

// Isolated content script. Initialization and inspect are read-only.
// Creation and header selection are separate, explicitly authorized messages.
(() => {
  if (globalThis.roxyCreateDraft) return globalThis.roxyCreateDraft.inspect();
  const clean=v=>String(v??'').replace(/\s+/g,' ').trim();
  const upper=v=>clean(v).toUpperCase();
  const shown=e=>Boolean(e?.getClientRects().length)&&getComputedStyle(e).visibility!=='hidden'&&!e.closest('[aria-hidden="true"],[inert]');
  const all=(root,selector)=>[...root.querySelectorAll(selector)].filter(shown);
  const one=xs=>xs.length===1?xs[0]:null;
  const heading='h1,h2,h3,h4,[role="heading"]';
  const production=()=>location.origin==='https://businesscentral.dynamics.com'&&/\/Production\/?$/i.test(location.pathname);
  const caption=(form,name)=>one(all(form,'[id$="lbl"]').filter(e=>upper(e.textContent)===upper(name)));
  function control(form,name){
    const label=caption(form,name);
    const e=label&&document.getElementById(label.id.slice(0,-3)+'ee');
    return shown(e)&&form.contains(e)?e:null;
  }
  const text=e=>clean(e?.matches('input,textarea,select')?e.value:e?.innerText);
  const number=form=>{
    const heads=all(form,heading).map(e=>clean(e.innerText).match(/^(S\d{5,15})(?:\s*[∙·]\s*.*)?$/i)?.[1]).filter(Boolean);
    return heads.length===1?upper(heads[0]):null;
  };
  const newForm=()=>one(all(document,'form').filter(f=>/^(新建\s*-\s*Sales Order|New\s*-\s*Sales Order)$/i.test(clean(f.getAttribute('aria-label')))));
  function listNew(){
    const forms=all(document,'form').filter(f=>upper(f.getAttribute('aria-label'))==='SALES ORDERS');
    if(forms.length!==1||newForm())return null;
    return one(all(forms[0],'[role="menuitem"]').filter(e=>['NEW','新建'].includes(upper(e.innerText))&&!e.closest('[aria-disabled="true"]')));
  }
  function totalZero(form){return text(control(form,'Total Item Lines Entered'))==='0';}
  function state(form){
    if(!form)return null;
    const ship=control(form,'Ship-to')||one(all(form,'select').filter(e=>upper((e.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent||'').join(' '))==='SHIP-TO'));
    return {number:number(form),customer:text(control(form,'Customer No.')),customerName:text(control(form,'Customer Name')),
      open:['OPEN','打开','开放'].includes(upper(text(control(form,'Status')))),zero:totalZero(form),
      defaultShip:ship?.tagName==='SELECT'&&upper(ship.selectedOptions[0]?.textContent)==='DEFAULT (SELL-TO ADDRESS)'};
  }
  function inspect(){
    if(!production())return {readOnly:true,listReady:false,blankReady:false};
    const form=newForm(),s=state(form);
    return {readOnly:true,listReady:Boolean(listNew()),blankReady:Boolean(s&& !s.number&&!s.customer&&s.open&&s.zero&&s.defaultShip),
      number:s?.number||null,customerPresent:!!s?.customer,open:!!s?.open,zero:!!s?.zero,defaultShip:!!s?.defaultShip};
  }
  function click(target){
    const r=target.getBoundingClientRect(),init={bubbles:true,cancelable:true,composed:true,clientX:r.x+r.width/2,clientY:r.y+r.height/2,button:0};
    target.dispatchEvent(new PointerEvent('pointerdown',{...init,pointerId:1,pointerType:'mouse',isPrimary:true,buttons:1}));
    if(target.isConnected)target.dispatchEvent(new MouseEvent('mousedown',{...init,buttons:1}));
    if(target.isConnected)target.dispatchEvent(new PointerEvent('pointerup',{...init,pointerId:1,pointerType:'mouse',isPrimary:true,buttons:0}));
    if(target.isConnected)target.dispatchEvent(new MouseEvent('mouseup',{...init,buttons:0}));
    if(target.isConnected)target.dispatchEvent(new MouseEvent('click',init));
  }
  function setInput(e,v){
    e.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);
    e.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
  }
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  function lookup(input,expected){
    const ids=['aria-owns','aria-controls'].flatMap(a=>(input.getAttribute(a)||'').split(/\s+/)).filter(Boolean);
    const root=one([...new Set(ids.map(id=>document.getElementById(id)).filter(shown))]);
    if(!root)return null;
    const header=one(all(root,'th,[role="columnheader"]').filter(x=>[x.innerText,x.getAttribute('aria-label'),x.querySelector('button,[title]')?.getAttribute('title')].some(v=>upper(v)==='NO.')));
    if(!header||!Number.isInteger(header.cellIndex))return null;
    const table=header.closest('table');
    if(!all(table,'th,[role="columnheader"]').some(x=>upper(x.innerText)==='NAME'))return null;
    const rows=all(root,'tr,[role="row"]').filter(r=>r.querySelector('td,[role="gridcell"]'));
    const options=rows.map(r=>[...r.querySelectorAll('td,[role="gridcell"]')].find(c=>c.closest('tr,[role="row"]')===r&&c.cellIndex===header.cellIndex))
      .filter(c=>c&&upper(c.innerText)===upper(expected));
    if(options.length>1)throw Error('客户下拉出现重复匹配，停止。');
    const option=options[0];
    if(!option)return null;
    return one(all(option,'button,a,[role="button"]').filter(e=>upper(e.innerText)===upper(expected)))||option;
  }
  let running=false;
  async function gate(runId,page){if(!(await chrome.runtime.sendMessage({type:'ROXY_CREATE_GATE',runId,page}))?.ok)throw Error('任务已停止或页面身份已改变。');}
  async function selectCustomer(expected,runId){
    if(running||!production()||document.visibilityState!=='visible')throw Error('新建订单不在前台。');
    if(!/^[a-z0-9-]{1,20}$/i.test(expected))throw Error('客户编号格式无效。');
    const form=newForm(),initial=state(form);
    if(!inspect().blankReady||!form||initial.number)throw Error('新建订单不再是无单号的空白卡片。');
    const input=control(form,'Customer No.');
    if(!(input instanceof HTMLInputElement)||input.disabled||input.readOnly)throw Error('Customer No. 不可编辑。');
    let cancelled=false;
    const cancel=e=>{if(e.isTrusted)cancelled=true;};
    const ensure=()=>{if(cancelled||document.visibilityState!=='visible'||!form.isConnected||newForm()!==form)throw Error('页面或焦点已改变，停止；请人工核对是否已有订单。');};
    running=true;
    document.addEventListener('keydown',cancel,true);
    document.addEventListener('pointerdown',cancel,true);
    try{
      ensure();await gate(runId,'42');ensure();setInput(input,expected);
      let option=null;
      for(let i=0;i<100;i++){ensure();if(input.value!==expected)throw Error('客户输入发生变化。');option=lookup(input,expected);if(option)break;await sleep(80);}
      if(!option||lookup(input,expected)!==option)throw Error('没有唯一精确的客户编号。');
      ensure();await gate(runId,'42');ensure();if(lookup(input,expected)!==option)throw Error('客户选项发生变化。');click(option);
      let previous='',stable=0;
      for(let i=0;i<125;i++){
        ensure();const s=state(form);
        if(s.number&&s.customer===expected&&s.customerName&&s.open&&s.zero&&s.defaultShip&&input.getAttribute('aria-expanded')!=='true'){
          if(s.number===previous)stable++;else{previous=s.number;stable=0;}
          if(stable>=4)return {ok:true,number:s.number};
        }else stable=0;
        await sleep(100);
      }
      throw Error('未能独立核对生成的订单号及客户；请检查 BC，切勿再次创建。');
    }finally{running=false;document.removeEventListener('keydown',cancel,true);document.removeEventListener('pointerdown',cancel,true);}
  }
  let clicked=false;
  chrome.runtime.onMessage.addListener((m,sender,respond)=>{
    if(sender.id!==chrome.runtime.id)return;
    if(m?.type==='ROXY_CREATE_CLICK'){
      (async()=>{try{
        await gate(m.runId,'9305');
        if(clicked||!production()||document.visibilityState!=='visible')throw Error('当前订单列表不能创建。');
        const target=listNew();
        if(!target)throw Error('未找到唯一 Sales Orders 新建入口。');
        clicked=true;click(target);respond({ok:true});
      }catch(e){respond({ok:false,error:e.message});}})();
      return true;
    }
    if(m?.type==='ROXY_CREATE_CUSTOMER'){
      selectCustomer(m.customer,m.runId).then(respond,e=>respond({ok:false,error:e.message}));
      return true;
    }
  });
  globalThis.roxyCreateDraft={inspect};
  return inspect();
})();
