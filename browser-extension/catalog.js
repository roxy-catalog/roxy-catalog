'use strict';
// User-triggered bridge to the Catalog's own validateExport() logic.
// No injected executable script and no credential access.
if (!globalThis.roxyCatalogBridge) {
  globalThis.roxyCatalogBridge = true;
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.type !== 'ROXY_CATALOG_CAPTURE') return;
    let finished = false;
    let timer;
    const finish = result => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      document.removeEventListener('roxy-bc-extension-response', onResult);
      respond(result);
    };
    const onResult = event => {
      const data = event.detail;
      if (!data?.ok) return finish({ok:false,error:data?.error||'购物车未准备好'});
      if (typeof data.customerNumber !== 'string' || !/^[a-z0-9-]{1,20}$/i.test(data.customerNumber) ||
          (data.shipToCode != null && (typeof data.shipToCode !== 'string' || !/^[a-z0-9 ._-]{0,20}$/i.test(data.shipToCode.trim()))) ||
          !Array.isArray(data.lines) || data.lines.length < 1 || data.lines.length > 50 ||
          data.lines.some(l => typeof l?.sku !== 'string' || typeof l.unit !== 'string' || !/^[a-z0-9._-]{1,20}$/i.test(l.sku) || !Number.isInteger(l.quantity) ||
            l.quantity < 1 || l.quantity > 9999 || !/^[a-z0-9-]{1,10}$/i.test(l.unit))) {
        return finish({ok:false,error:'购物车数据校验未通过'});
      }
      const selected=document.getElementById('customerSelect')?.selectedOptions?.[0]?.textContent||'';
      const prefix=data.customerNumber+' · ';
      // Only the selected option whose visible account matches the captured account.
      const customerLabel=selected.startsWith(prefix)?selected.slice(prefix.length).trim().slice(0,200):'';
      finish({ok:true,customerNumber:data.customerNumber,customerLabel,shipToCode:(data.shipToCode||'').trim(),lines:data.lines,
        tsv:data.lines.map(l=>['Item','',l.sku,'',l.quantity,l.unit].join('\t')).join('\n')});
    };
    document.addEventListener('roxy-bc-extension-response',onResult);
    timer=setTimeout(()=>finish({ok:false,error:'当前 Catalog 不支持扩展读取，请刷新测试版网页'}),3000);
    document.dispatchEvent(new Event('roxy-bc-extension-request'));
    return true;
  });
}
