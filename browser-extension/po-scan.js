'use strict';
(()=>{
  function layout(items){
    const rows=[];
    for(const item of items){
      if(!item.str?.trim())continue;
      const y=item.transform[5];
      let row=rows.find(r=>Math.abs(r.y-y)<3);
      if(!row)rows.push(row={y,cols:[]});
      row.cols.push([item.transform[4],item.str]);
    }
    return rows.sort((a,b)=>b.y-a.y).map(r=>r.cols.sort((a,b)=>a[0]-b[0]).map(c=>c[1]).join(' ')).join('\n');
  }
  function extract(text,ocr=false){
    const raw=text.toUpperCase(),flat=raw.replace(/\s/g,'');
    const tt=flat.includes('VENDORITEM#')&&flat.includes('SIZE/PACK')&&/T&T|TETSUPERMARKET/.test(flat);
    const po=ocr?'':raw.match(/\bPO\s*NO[.: ]+([0-9]{9})\b/)?.[1]||'';
    if(!tt)return {body:text,po:'',note:'未识别模板，请从原文整理三列。',tt:false};
    const store=flat.match(/BILLTO:([A-Z]+)STORE-/)?.[1];
    const city=({BELLEVUE:'Bellevue',LYNNWOOD:'Lynnwood',SANJOSE:'San Jose',SANFRANCISCO:'San Francisco',CHINOHILLS:'Chino Hills'})[store];
    const dept=flat.includes('GROCERY')&&!flat.includes('DAIRY')?'Grocery':flat.includes('DAIRY')&&!flat.includes('GROCERY')?'Dairy':'';
    
    const totals=raw.split('\n').find(l=>l.replace(/\s/g,'').includes('TOTALNUMBEROFITEMCOUNT'))?.match(/:\s*(\d+)\s+([\d,]+)\.00\b/);
    const rows=[];
    let sum=0;
    for(const line of raw.split('\n')){
      if(!/^\s*\d{6}\s/.test(line))continue;
      const match=line.match(/\s(\d(?: *\d){5} *[A-Z])\s+[^/]+\/\s*\d+\.00\s+([1-9]\d{0,3})\.00\s+[\d,]+\.\d\d\s+[\d,]+\.\d\d\s*$/);
      if(!match){rows.push('?,?,CS');continue;}
      rows.push(match[1].replace(/ /g,'')+','+match[2]+',CS');
      sum+=Number(match[2]);
    }
    const count=Number(totals?.[1]),qty=Number(totals?.[2]?.replace(/,/g,''));
    const verified=count>0 && rows.length===count && sum===qty && !rows.some(r=>r.includes('?'));
    return {tt:true,po,city,dept,count,qty,verified,body:rows.join('\n'),
      note:['T&T',city,dept,rows.length+' 行',sum+' 箱',verified?'行数及数量与原单一致':'合计不符或不可读，需补正',ocr?'请手填 PO 号码并逐项核对 OCR':''].filter(Boolean).join(' · ')};
  }
  globalThis.roxyScan={layout,extract};
})();
