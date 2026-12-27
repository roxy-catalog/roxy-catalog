'use strict';
(() => {
  // Store suggestions, never a customer-account override. Actual customer and exact code
  // are verified against the current cart and BC's own customer/address records.
  const stores=[
    ['12620','Bellevue'],['12620 002','Bellevue'],
    ['13021','Chino Hills'],['13021 002','Chino Hills'],
    ['1600','San Jose'],['1600 002','San Jose'],
    ['19630','Lynnwood / Grocery'],['19630 002','Lynnwood / Dairy'],['2675','San Francisco / Grocery'],['2675 002','San Francisco / Dairy']
  ];
  function storeLabel(code){
    const match=stores.find(([id])=>id===code);
    if(!match)return code;
    const city=match[1].split(' / ')[0];
    return city+' / '+(code.endsWith(' 002')?'Dairy':'Grocery')+' · '+code;
  }
  function totals(lines){
    const units=new Map();
    for(const line of lines){
      const unit=line.unit.toUpperCase();
      units.set(unit,(units.get(unit)||0)+line.quantity);
    }
    return [...units].map(([unit,qty])=>qty+' '+unit).join(' · ');
  }
  const clean=v=>typeof v==='string'?v.trim():'';
  function classify(label,customerNumber){
    if(clean(customerNumber)==='2750')return 'ranch';
    const name=clean(label).toUpperCase();
    if(/\bTAWA\b|99\s*RANCH|大华|大華/.test(name))return 'ranch';
    if(/\bT\s*&\s*T\b|大统华|大統華/.test(name))return 'tt';
    return 'ordinary';
  }
  function storeHint(label){
    if(classify(label)!=='ranch')return '';
    return clean(label).match(/(?:[.#\s])([0-9]{3,8})$/)?.[1]||'';
  }
  function ranchName(label,store){
    const match=clean(label).match(/^(TAWA SUPERMARKET,?\s*INC\.?)([0-9]{1,8})?$/i);
    if(!match||!/^[0-9]{1,8}$/.test(store)||match[2]&&match[2]!==store)
      throw Error('无法确认大华 Customer Name 的原始名称或门店后缀。');
    return match[1].replace(/\.?$/,'.')+store;
  }
  function resolve(cart,message,mode){
    const raw=cart?.shipToCode==null?'':cart.shipToCode;
    if(typeof raw!=='string'||!/^[a-z0-9 ._-]{0,20}$/i.test(raw.trim()))throw Error('Ship-to Code 格式无效。');
    if(mode==='quote')return {kind:'ordinary',shipToCode:raw.trim(),externalDocumentNo:''};
    const inferred=classify(cart?.customerLabel,cart?.customerNumber);
    if(cart.source==='po' && classify(cart.customerLabel)==='tt' && inferred==='ranch')
      throw Error('T&T 采购单与大华客户编号冲突，请核对客户编号。');
    const kind=message.customerKind||inferred;
    if(!['ordinary','tt','ranch'].includes(kind)||inferred!=='ordinary'&&kind!==inferred)throw Error('客户类型与当前 Catalog 客户名称不匹配。');
    const code=message.shipToSelection==null?raw.trim():message.shipToSelection;
    if(typeof code!=='string'||!/^[a-z0-9 ._-]{0,20}$/i.test(code.trim()))throw Error('请输入准确的 Ship-to Code。');
    let shipToCode=code.trim();
    const po=message.poNumber==null?'':message.poNumber;
    const store=message.storeNumber==null?'':message.storeNumber;
    if(typeof po!=='string'||!/^[a-z0-9._/-]{0,35}$/i.test(po.trim()))throw Error('PO 号码格式无效；请填写原始号码，不含 # 门店后缀。');
    if(typeof store!=='string'||!/^[0-9]{0,8}$/.test(store.trim()))throw Error('门店号必须为数字，保留前导零。');
    let externalDocumentNo=po.trim();
    if(kind==='tt'&&!shipToCode)throw Error('T&T 必须选择最终门店及部门的完整 Ship-to Code，不能使用默认地址或承运方地址。');
    if(kind==='ranch'){
      if(!po.trim()||!store.trim())throw Error('大华订单必须填写 PO 号码和门店号。');
      const hint=storeHint(cart?.customerLabel);
      if(hint&&hint!==store.trim())throw Error('门店号与 Catalog 客户名称中的门店号不匹配，请核对。');
      if(!shipToCode)shipToCode=store.trim();
      if(shipToCode!==store.trim())throw Error('大华 Ship-to Code 必须与 # 门店号一致；若为例外请在 BC 手工核对。');
      externalDocumentNo=po.trim()+' #'+store.trim();
    }else if(store.trim())throw Error('只有大华订单附加 # 门店号。');
    if(externalDocumentNo.length>35)throw Error('External Document No. 超过 35 字符。');
    return {kind,shipToCode,externalDocumentNo,storeNumber:kind==='ranch'?store.trim():''};
  }
  globalThis.roxyOrderRules={stores,storeLabel,totals,classify,storeHint,ranchName,resolve};
})();
