'use strict';
// DOM-only inspection. No automated input, saving, or posting in this first safe build.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== 'ROXY_BC_INSPECT') return;
  const text = (document.body?.innerText || '').slice(0,20000);
  const quote = /Sales Quote|销售报价单/i.test(text);
  const order = /Sales Order|销售订单/i.test(text);
  const grids = document.querySelectorAll('[role="grid"],table').length;
  respond({ok:true,quote,order,grids,ready:quote && grids>0,location:location.pathname,note:'只读检查。BC 动态控件需要人工测试后才可启用自动填写。'});
});
