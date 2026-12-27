'use strict';
(() => {
  function parse(account,po,text){
    const customerNumber=account.trim(),poNumber=po.trim();
    if(!/^[a-z0-9-]{1,20}$/i.test(customerNumber))throw Error('请输入 BC 客户编号。');
    if(!/^[a-z0-9._/-]{1,35}$/i.test(poNumber))throw Error('请核对 PO 号码，不含门店后缀。');
    if(text.length>65536)throw Error('文件过大，请只导入当前 PO 明细。');
    const lines=[],seen=new Set();
    for(const [index,raw] of text.split(/\r\n?|\n/).entries()){
      const row=raw.trim();
      if(!row)continue;
      const cols=(row.includes(',')?row.split(','):row.includes('\t')?row.split('\t'):row.split(/ +/)).map(c=>c.trim());
      if(!lines.length && /^(sku|item no\.?|item|商品编号)$/i.test(cols[0]) && /^(qty|quantity|数量)$/i.test(cols[1]) && /^(unit|uom|单位)$/i.test(cols[2]) && cols.length===3)continue;
      const [sku,qty,unit]=cols;
      const where='第 '+(index+1)+' 行';
      if(cols.length!==3 || !/^[a-z0-9][a-z0-9._-]{0,19}$/i.test(sku) || /^(total|subtotal|unknown|null|missing|n\/a|sku)$/i.test(sku) ||
        !/^[1-9][0-9]{0,3}$/.test(qty) || !/^(CS|CASE|PCS)$/i.test(unit))
        throw Error(where+' 无法确认，请填写商品编号、正整数数量、CS 或 PCS。');
      const key=sku.toUpperCase();
      if(seen.has(key))throw Error(where+' 重复商品 '+key+'，请核对后合并。');
      seen.add(key);
      lines.push({sku:key,quantity:Number(qty),unit:unit.toUpperCase()});
    }
    if(!lines.length || lines.length>50)throw Error('每次导入 1 至 50 行，不能截断订单。');
    return {ok:true,source:'po',customerNumber,poNumber,lines,shipToCode:'',
      tsv:lines.map(l=>['Item','',l.sku,'',l.quantity,l.unit].join('\t')).join('\n')};
  }
  globalThis.roxyPO={parse};
})();
