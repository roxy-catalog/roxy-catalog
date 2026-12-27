'use strict';

// Isolated content script. Initialization and inspect are read-only.
// Creation and header selection are separate, explicitly authorized messages.
(() => {
  if (globalThis.roxyCreateDraft) return globalThis.roxyCreateDraft.inspect();
  const clean=v=>String(v??'').replace(/\s+/g,' ').trim();
  const upper=v=>clean(v).toUpperCase();
  const shown=e=>Boolean(e?.getClientRects().length)&&getComputedStyle(e).visibility!=='hidden'&&!e.closest('[aria-hidden="true"],[inert]');
  const laidOut=e=>Boolean(e?.getClientRects().length)&&getComputedStyle(e).visibility!=='hidden';
  const all=(root,selector,covered=false)=>[...root.querySelectorAll(selector)].filter(covered?laidOut:shown);
  const one=xs=>xs.length===1?xs[0]:null;
  const heading='h1,h2,h3,h4,[role="heading"]';
  const production=()=>location.origin==='https://businesscentral.dynamics.com'&&/\/Production\/?$/i.test(location.pathname);
  const caption=(form,name,covered=false)=>one(all(form,'[id$="lbl"]',covered).filter(e=>upper(e.textContent)===upper(name)));
  function control(form,name,covered=false){
    const label=caption(form,name,covered);
    const e=label&&document.getElementById(label.id.slice(0,-3)+'ee');
    return (covered?laidOut(e):shown(e))&&form.contains(e)?e:null;
  }
  const text=e=>clean(e?.matches('input,textarea,select')?e.value:e?.innerText);
  const number=(form,covered=false)=>{
    const heads=all(form,heading,covered).map(e=>clean(e.innerText).match(/^(S\d{5,15})(?:\s*[∙·]\s*.*)?$/i)?.[1]).filter(Boolean);
    return heads.length===1?upper(heads[0]):null;
  };
  const newForm=()=>one(all(document,'form').filter(f=>/^(新建\s*-\s*Sales Order|New\s*-\s*Sales Order)$/i.test(clean(f.getAttribute('aria-label')))));
  function listNew(){
    const url=new URL(location.href);
    if(!production()||url.searchParams.get('page')!=='9305')return null;
    const listNames=['SALES ORDERS','销售订单','销售订单列表','銷售訂單'];
    if(newForm())return null;
    const forms=all(document,'form').filter(f=>listNames.includes(upper(f.getAttribute('aria-label')).replace(/[:：]$/,'')));
    if(forms.length>1)return null;
    // BC can render its command bar outside the page form. Only accept
    // exact New labels in a toolbar or the identified Sales Orders form.
    const scopes=[...forms,...all(document,'[role="toolbar"],.ms-nav-commandbar,.ms-nav-command-bar')];
    const candidates=[...new Set(scopes.flatMap(scope=>all(scope,'[role="menuitem"],button,[role="button"],a')))].filter(e=>{
      if(e.matches(':disabled')||e.closest('[aria-disabled="true"],[inert],[role="dialog"]'))return false;
      const labels=[e.innerText,e.getAttribute('aria-label'),e.getAttribute('title')].map(upper).filter(Boolean);
      return labels.some(v=>['NEW','新建','新增','新增訂單','新建订单'].includes(v)) &&
        !e.querySelector('button,[role="menuitem"],[role="button"],a');
    });
    return one(candidates);
  }
  function totalZero(form){return text(control(form,'Total Item Lines Entered'))==='0';}
  function shippingControl(form){return control(form,'Ship-to')||one(all(form,'select').filter(e=>upper((e.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent||'').join(' '))==='SHIP-TO'));}
  function shipping(form){
    const select=shippingControl(form);
    if(!(select instanceof HTMLSelectElement))return {mode:'unknown'};
    const name=upper(select.selectedOptions[0]?.textContent);
    const mode=name==='DEFAULT (SELL-TO ADDRESS)'?'default':name==='ALTERNATE SHIPPING ADDRESS'?'alternate':name==='CUSTOM ADDRESS'?'custom':'unknown';
    const band=select.closest('.ms-nav-band-container');
    const input=mode==='alternate'&&band&&form.contains(band)?control(band,'Code'):null;
    return {mode,select,input,code:text(input)};
  }
  function state(form){
    if(!form)return null;
    const ship=shipping(form);
    return {number:number(form),customer:text(control(form,'Customer No.')),customerName:text(control(form,'Customer Name')),
      open:['OPEN','打开','开放'].includes(upper(text(control(form,'Status')))),zero:totalZero(form),
      defaultShip:ship.mode==='default',shipping:ship.mode,shipToCode:ship.code||''};
  }
  function inspect(){
    if(!production())return {readOnly:true,listReady:false,blankReady:false};
    const form=newForm(),s=state(form);
    const buttons=all(document,'button,[role="button"],[role="menuitem"],a').filter(e=>
      [e.innerText,e.getAttribute('aria-label'),e.getAttribute('title')].some(v=>['NEW','新建','新增','新增訂單','新建订单'].includes(upper(v))));
    return {readOnly:true,listReady:Boolean(listNew()),listProbe:{
      page: new URL(location.href).searchParams.get('page')==='9305',
      newButtons:buttons.length,
      toolbarButtons:buttons.filter(e=>!!e.closest('[role="toolbar"],.ms-nav-commandbar,.ms-nav-command-bar')).length,
      forms:all(document,'form').filter(f=>['SALES ORDERS','销售订单','销售订单列表','銷售訂單'].includes(upper(f.getAttribute('aria-label')).replace(/[:：]$/,''))).length
    },blankReady:Boolean(s&& !s.number&&!s.customer&&s.open&&s.zero&&s.defaultShip),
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
  function lookup(input,expected,field='NO.') {
    const ids=['aria-owns','aria-controls'].flatMap(a=>(input.getAttribute(a)||'').split(/\s+/)).filter(Boolean);
    const root=one([...new Set(ids.map(id=>document.getElementById(id)).filter(shown))]);
    if(!root)return null;
    const header=one(all(root,'th,[role="columnheader"]').filter(x=>[x.innerText,x.getAttribute('aria-label'),x.querySelector('button,[title]')?.getAttribute('title')].some(v=>upper(v)===field)));
    if(!header||!Number.isInteger(header.cellIndex))return null;
    const table=header.closest('table');
    if(!table||!all(table,'th,[role="columnheader"]').some(x=>['NAME','ADDRESS'].includes(upper(x.innerText))))return null;
    const rows=all(root,'tr,[role="row"]').filter(r=>r.querySelector('td,[role="gridcell"]'));
    const options=rows.map(r=>[...r.querySelectorAll('td,[role="gridcell"]')].find(c=>c.closest('tr,[role="row"]')===r&&c.cellIndex===header.cellIndex))
      .filter(c=>c&&upper(c.innerText)===upper(expected));
    if(options.length>1)throw Error('下拉列表出现重复精确匹配，停止。');
    const option=options[0];
    if(!option)return null;
    return one(all(option,'button,a,[role="button"]').filter(e=>upper(e.innerText)===upper(expected)))||option;
  }
  let running=false;
  async function gate(runId,page){if(!(await chrome.runtime.sendMessage({type:'ROXY_CREATE_GATE',runId,page}))?.ok)throw Error('任务已停止或页面身份已改变。');}
  async function selectCustomer(expected,runId,shipToCode){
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
        if(s.number&&s.customer===expected&&s.customerName&&s.open&&s.zero&&(shipToCode?['default','alternate','custom'].includes(s.shipping):s.defaultShip)&&input.getAttribute('aria-expanded')!=='true'){
          if(s.number===previous)stable++;else{previous=s.number;stable=0;}
          if(stable>=4)return {ok:true,number:s.number,customerName:s.customerName};
        }else stable=0;
        await sleep(100);
      }
      throw Error('未能独立核对生成的订单号及客户；请检查 BC，切勿再次创建。');
    }finally{running=false;document.removeEventListener('keydown',cancel,true);document.removeEventListener('pointerdown',cancel,true);}
  }

  function shipDialog(customer){
    const dialogs=all(document,'[role="dialog"]').map(dialog=>{
      const title=clean((dialog.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent||'').join(' ')||dialog.getAttribute('aria-label')||one(all(dialog,heading))?.innerText);
      return {dialog,title};
    }).filter(x=>/Ship-to Address List/i.test(x.title));
    if(!dialogs.length)return null;
    if(dialogs.length!==1)throw Error('存在多个 Ship-to 地址窗口。');
    const {dialog,title}=dialogs[0];
    const match=title.match(/^(?:(?:选择|Select)\s*-\s*)?Ship-to Address List\s*-\s*([a-z0-9-]+)(?:\s*[∙·]\s*.*)?$/i);
    if(!match||upper(match[1])!==upper(customer))throw Error('地址弹窗客户与已确认订单不一致。');
    return dialog;
  }
  function dialogRow(dialog,expected){
    const grid=one(all(dialog,'[role="grid"]'));
    if(!grid)return null;
    const headers=all(grid,'th,[role="columnheader"]');
    const code=one(headers.filter(x=>[x.innerText,x.getAttribute('aria-label'),x.querySelector('a[title],button[title]')?.getAttribute('title')].some(v=>upper(v)==='CODE')));
    if(!code||!Number.isInteger(code.cellIndex)||!headers.some(x=>upper(x.innerText)==='NAME'))return null;
    const matches=all(grid,'tr,[role="row"]').map(row=>{
      const cell=[...row.querySelectorAll('td,[role="gridcell"]')].find(c=>c.closest('tr,[role="row"]')===row&&c.cellIndex===code.cellIndex);
      return {row,cell};
    }).filter(x=>x.cell&&upper(x.cell.innerText)===upper(expected));
    if(matches.length>1)throw Error('地址列表出现重复精确 Code，停止。');
    return matches[0]||null;
  }
  // BC can cover the pinned card with a modal on selecting Alternate Shipping Address.
  // Verify the underlying card without treating aria-hidden from this exact dialog as navigation.
  function coveredCard(form,customer,orderNumber){
    return form?.isConnected&&number(form,true)===orderNumber&&upper(text(control(form,'Customer No.',true)))===upper(customer)&&
      ['OPEN','打开','开放'].includes(upper(text(control(form,'Status',true))))&&text(control(form,'Total Item Lines Entered',true))==='0';
  }
  // All address mutations remain confined to the newly created and numbered card.
  async function selectShipTo(expected,customer,orderNumber,runId){
    if(running||!production()||document.visibilityState!=='visible'||!expected||!/^[a-z0-9 ._-]{1,20}$/i.test(expected))throw Error('Ship-to 请求不合法。');
    const form=newForm();
    let cancelled=false;
    const cancel=e=>{if(e.isTrusted)cancelled=true;};
    const ensure=()=>{
      const s=state(form);
      if(cancelled||document.visibilityState!=='visible'||!form?.isConnected||newForm()!==form||s?.number!==orderNumber||upper(s.customer)!==upper(customer)||!s.open||!s.zero)
        throw Error('新订单身份或状态已改变，停止地址选择。');
      return shipping(form);
    };
    const permit=async()=>{ensure();await gate(runId,'42');return ensure();};
    const modalGate=async dialog=>{
      if(cancelled||document.visibilityState!=='visible'||shipDialog(customer)!==dialog||!coveredCard(form,customer,orderNumber))throw Error('地址弹窗或订单身份已改变。');
      await gate(runId,'42');
      if(cancelled||shipDialog(customer)!==dialog||!coveredCard(form,customer,orderNumber))throw Error('地址弹窗或订单身份已改变。');
    };
    const readSelected=async()=>{
      let stable=0;
      for(let i=0;i<125;i++){
        if(shipDialog(customer)){await sleep(100);continue;}
        const ship=ensure();
        if(ship.mode==='alternate'&&upper(ship.code)===upper(expected)&&ship.input&&ship.input.getAttribute('aria-expanded')!=='true'&&!lookup(ship.input,expected,'CODE')){
          if(++stable>=4)return {ok:true,code:expected};
        }else stable=0;
        await sleep(100);
      }
      throw Error('无法核对已选择的 Ship-to Code；停止商品填写。');
    };
    const chooseDialog=async dialog=>{
      let match;
      for(let i=0;i<100;i++){
        await modalGate(dialog);match=dialogRow(dialog,expected);if(match)break;await sleep(100);
      }
      if(!match)throw Error('完整 Ship-to Address List 中没有唯一精确门店 Code。');
      if(match.row.getAttribute('aria-selected')!=='true'){
        await modalGate(dialog);if(dialogRow(dialog,expected)?.cell!==match.cell)throw Error('门店选项已变化。');
        click(match.cell);
      }
      for(let i=0;i<100;i++){
        if(!shipDialog(customer))return await readSelected();
        await modalGate(dialog);
        const selected=dialogRow(dialog,expected);
        if(selected?.row.getAttribute('aria-selected')==='true'){
          const ok=one(all(dialog,'button,[role="button"]').filter(e=>['确定','OK'].includes(upper(e.innerText))&&!e.disabled&&e.getAttribute('aria-disabled')!=='true'));
          if(!ok)throw Error('没有唯一可用的地址确认按钮。');
          await modalGate(dialog);if(dialogRow(dialog,expected)?.row.getAttribute('aria-selected')!=='true')throw Error('已选门店发生变化。');
          click(ok);return await readSelected();
        }
        await sleep(100);
      }
      throw Error('未能确认选中的门店行。');
    };
    running=true;document.addEventListener('keydown',cancel,true);document.addEventListener('pointerdown',cancel,true);
    try{
      let ship=await permit();
      if(ship.mode==='alternate'&&upper(ship.code)===upper(expected))return {ok:true,code:expected};
      if(!['default','alternate','custom'].includes(ship.mode)||ship.select.disabled||ship.select.getAttribute('aria-disabled')==='true')throw Error('Ship-to 模式不可编辑。');
      if(ship.mode!=='alternate'){
        const option=one([...ship.select.options].filter(o=>upper(o.textContent)==='ALTERNATE SHIPPING ADDRESS'&&!o.disabled));
        if(!option)throw Error('没有唯一 Alternate Shipping Address 选项。');
        const {select}=await permit();
        if(select!==ship.select||!option.isConnected)throw Error('Ship-to 控件已改变。');
        select.focus();
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,option.value);
        select.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
        select.dispatchEvent(new Event('change',{bubbles:true,composed:true}));
      }
      let input,ready=0;
      for(let i=0;i<100;i++){
        const dialog=shipDialog(customer);if(dialog)return await chooseDialog(dialog);
        ship=ensure();
        if(ship.mode==='alternate'&&ship.input instanceof HTMLInputElement&&!ship.input.disabled&&!ship.input.readOnly){input=ship.input;if(++ready>=4)break;}else ready=0;
        await sleep(100);
      }
      if(!input)throw Error('未找到 Shipping 区域可编辑的 Code。');
      if(upper(text(input))===upper(expected))return {ok:true,code:expected};
      if((await permit()).input!==input)throw Error('Shipping Code 控件已改变。');
      setInput(input,expected);
      let option;
      for(let i=0;i<100;i++){
        const dialog=shipDialog(customer);if(dialog)return await chooseDialog(dialog);
        ship=ensure();
        if(ship.mode!=='alternate'||ship.input!==input||upper(input.value)!==upper(expected))throw Error('Ship-to 输入发生变化。');
        option=lookup(input,expected,'CODE');
        if(option)break;
        await sleep(80);
      }
      if(!option)throw Error('找不到唯一、精确的 Ship-to Code；未开始商品填写。');
      if((await permit()).input!==input||lookup(input,expected,'CODE')!==option)throw Error('Ship-to 下拉选项发生变化。');
      click(option);
      const dialog=shipDialog(customer);if(dialog)return await chooseDialog(dialog);
      return await readSelected();
    }finally{running=false;document.removeEventListener('keydown',cancel,true);document.removeEventListener('pointerdown',cancel,true);}
  }


  async function setExternalDocument(expected,customer,orderNumber,runId){
    if(running||!production()||document.visibilityState!=='visible'||typeof expected!=='string'||!/^[a-z0-9._/ -]+(?: #[0-9]{1,8})?$/i.test(expected)||expected.length>35)throw Error('External Document No. 请求无效。');
    const form=newForm();
    let cancelled=false;
    const cancel=e=>{if(e.isTrusted)cancelled=true;};
    const ensure=()=>{
      const s=state(form);
      if(cancelled||document.visibilityState!=='visible'||!form?.isConnected||newForm()!==form||s.number!==orderNumber||upper(s.customer)!==upper(customer)||!s.open||!s.zero)
        throw Error('订单身份已变化，停止单头写入。');
      return control(form,'External Document No.');
    };
    running=true;document.addEventListener('keydown',cancel,true);document.addEventListener('pointerdown',cancel,true);
    try{
      let input=ensure();
      if(!input)throw Error('未找到唯一的 External Document No. 字段，请展开 General。');
      if(text(input)===expected)return {ok:true,value:expected};
      if(text(input))throw Error('External Document No. 已有不同内容，不覆盖。');
      if(!(input instanceof HTMLInputElement)||input.disabled||input.readOnly||(input.maxLength>=0&&expected.length>input.maxLength))throw Error('External Document No. 不可编辑或超长。');
      await gate(runId,'42');
      if(ensure()!==input||text(input))throw Error('External Document No. 控件已改变。');
      setInput(input,expected);
      input.dispatchEvent(new Event('change',{bubbles:true,composed:true}));
      input.blur();
      let stable=0;
      for(let i=0;i<100;i++){
        if(text(ensure())===expected&&document.activeElement!==input){if(++stable>=4)return {ok:true,value:expected};}
        else stable=0;
        await sleep(100);
      }
      throw Error('未能核对 External Document No.；禁止继续商品填写。');
    }finally{running=false;document.removeEventListener('keydown',cancel,true);document.removeEventListener('pointerdown',cancel,true);}
  }


  // This edits only the sell-to name field on the newly created order.
  // Never open the customer master or choose a different Customer No.
  async function setRanchName(expected,original,store,customer,orderNumber,runId){
    const base=String(original||'').trim().match(/^(TAWA SUPERMARKET,?\s*INC\.?)([0-9]{1,8})?$/i);
    if(running||!production()||document.visibilityState!=='visible'||!base||!/^\d{1,8}$/.test(store)||
      base[2]&&base[2]!==store||base[1].replace(/\.?$/,'.')+store!==expected)throw Error('大华 Customer Name 请求无效。');
    const form=newForm();
    let cancelled=false;
    const cancel=e=>{if(e.isTrusted)cancelled=true;};
    const ensure=()=>{
      const s=state(form);
      if(cancelled||document.visibilityState!=='visible'||!form?.isConnected||newForm()!==form||s.number!==orderNumber||upper(s.customer)!==upper(customer)||!s.open||!s.zero)
        throw Error('大华订单身份已改变；停止修改名称。');
      return control(form,'Customer Name');
    };
    running=true;document.addEventListener('keydown',cancel,true);document.addEventListener('pointerdown',cancel,true);
    try{
      let input=ensure();
      if(!input)throw Error('未找到 Customer Name 字段。');
      if(text(input)===expected)return {ok:true,value:expected};
      if(text(input)!==original||!(input instanceof HTMLInputElement)||input.disabled||input.readOnly)throw Error('Customer Name 已变化或不可编辑，不覆盖。');
      await gate(runId,'42');
      if(ensure()!==input||text(input)!==original)throw Error('Customer Name 控件已变化。');
      setInput(input,expected);
      input.dispatchEvent(new Event('change',{bubbles:true,composed:true}));
      input.blur();
      let stable=0;
      for(let i=0;i<100;i++){
        const field=ensure();
        if(text(field)===expected&&document.activeElement!==field&&field.getAttribute('aria-expanded')!=='true'){
          if(++stable>=4)return {ok:true,value:expected};
        }else stable=0;
        await sleep(100);
      }
      throw Error('Customer Name 未接受门店后缀；请人工核对，不会重选客户。');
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
    if(m?.type==='ROXY_CREATE_RANCH_NAME'){
      setRanchName(m.value,m.original,m.store,m.customer,m.number,m.runId).then(respond,e=>respond({ok:false,error:e.message}));return true;
    }
    if(m?.type==='ROXY_CREATE_EXTERNAL_DOC'){
      setExternalDocument(m.value,m.customer,m.number,m.runId).then(respond,e=>respond({ok:false,error:e.message}));return true;
    }
    if(m?.type==='ROXY_CREATE_SHIP_TO'){
      selectShipTo(m.code,m.customer,m.number,m.runId).then(respond,e=>respond({ok:false,error:e.message}));
      return true;
    }
    if(m?.type==='ROXY_CREATE_CUSTOMER'){
      selectCustomer(m.customer,m.runId,m.shipToCode).then(respond,e=>respond({ok:false,error:e.message}));
      return true;
    }
  });
  globalThis.roxyCreateDraft={inspect};
  return inspect();
})();
