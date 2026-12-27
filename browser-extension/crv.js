'use strict';

// Local configuration only. No Catalog product data or external access.
// Each rule classifies an exact SKU as one previously observed CRV G/L account or NONE.
(() => {
  const allowed = new Set(['2013','2015','2016','2017','2018']);
  function parse(text) {
    if (typeof text !== 'string' || text.length > 25000) throw Error('CRV 对照表格式无效或过长。');
    const rules = new Map();
    for (const [index, raw] of text.split(/\r?\n/).entries()) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const parts = line.split(/[\s,]+/);
      const sku = (parts[0] || '').toUpperCase(), account = (parts[1] || '').toUpperCase();
      if (parts.length !== 2 || !/^[A-Z0-9._-]{1,20}$/.test(sku) || !(allowed.has(account) || account === 'NONE'))
        throw Error('CRV 对照表第 '+(index+1)+' 行：格式应为 SKU 账户编号（2013/2015/2016/2017/2018 或 NONE）。');
      if (rules.has(sku)) throw Error('CRV 对照表存在重复 SKU：'+sku);
      rules.set(sku,account);
      if(rules.size>500)throw Error('CRV 对照表最多 500 条。');
    }
    return rules;
  }
  const canonical = text => [...parse(text)].sort(([a],[b])=>a.localeCompare(b)).map(([sku,account])=>sku+' '+account).join('\n');
  function plan(lines,text) {
    const rules=parse(text), byAccount=new Map(), missing=[], errors=[];
    for(const input of lines){
      const sku=String(input.sku||'').toUpperCase();
      const account=rules.get(sku);
      if(!account){missing.push(sku);continue;}
      if(account==='NONE')continue;
      if(String(input.unit||'').toUpperCase()!=='CS'){
        errors.push(sku+' 的单位不是 CS；CRV 箱数无法确定，请人工核对。');continue;
      }
      if(!Number.isInteger(input.quantity)||input.quantity<1||input.quantity>9999){
        errors.push(sku+' 的箱数无效。');continue;
      }
      const aggregate=byAccount.get(account)||{type:'G/L Account',account,quantity:0,unit:'CS',sources:[]};
      aggregate.quantity+=input.quantity;aggregate.sources.push(sku);
      if(aggregate.quantity>9999)errors.push('CRV 账户 '+account+' 合计超过 9999 箱。');
      byAccount.set(account,aggregate);
    }
    return {lines:[...byAccount.values()].sort((a,b)=>a.account.localeCompare(b.account)),missing,errors};
  }
  // Configured accounts are appended after the goods; assign the confirmed
  // CRV-GL project only to the mapped goods and associated G/L rows.
  function orderLines(items,planned){
    if(planned.errors.length)throw Error(planned.errors.join('；'));
    const mapped=new Set(planned.lines.flatMap(l=>l.sources));
    return [...items.map(l=>mapped.has(l.sku)?{...l,project:'CRV-GL'}:l),...planned.lines.map(l=>({sku:'GL:'+l.account,number:l.account,type:'G/L Account',quantity:l.quantity,unit:'CS',project:'CRV-GL'}))];
  }
  function tsv(lines){return lines.map(l=>[l.type,'',l.account,'',l.quantity,l.unit].join('\t')).join('\n');}
  globalThis.roxyCrv={canonical,plan,orderLines,tsv};
})();
