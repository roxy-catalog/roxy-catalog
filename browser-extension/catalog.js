'use strict';
// Reads the existing six-column export through the catalog's own export control.
// It never accesses credentials, cookies, or unrelated page data.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== 'ROXY_CATALOG_STATUS') return;
  const candidates = [...document.querySelectorAll('button')].filter(b => /复制.*(BC|商品|订单)|导出.*(BC|订单)/i.test(b.textContent || ''));
  respond({ok:true,title:document.title,exportButtons:candidates.map(b=>(b.textContent||'').trim()).slice(0,8),note:'此版本仅探测页面；不自动触发剪贴板或购物车操作。'});
});
