'use strict';
// Read-only BC form discovery. No value extraction, clicks, input or network access.
// Uses only structural labels so customer/order information is not copied to the extension.
(function () {
  const FIELD_HINTS = [
    ['customer', /customer\s*(no\.?|number)|sell.to\s*customer|客户(编号|号码)/i],
    ['type', /^(type|类型)$/i],
    ['item', /^(no\.|number|item\s*(no\.?|number)|商品编号)$/i],
    ['quantity', /^(quantity|数量)$/i],
    ['unit', /unit\s*of\s*measure|^(uom|单位)$/i]
  ];
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const visible = el => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  };
  function labelFor(el) {
    const labels = [
      el.getAttribute('aria-label'),
      el.getAttribute('title'),
      el.getAttribute('placeholder'),
      el.getAttribute('data-field'),
      el.getAttribute('data-control-name'),
      el.labels && [...el.labels].map(label => label.textContent).join(' '),
      el.closest('[role="gridcell"]')?.getAttribute('aria-label'),
      el.closest('[role="row"]')?.querySelector('[role="rowheader"]')?.textContent
    ];
    return clean(labels.filter(Boolean).join(' '));
  }
  function inspect() {
    const bodyText = (document.body?.innerText || '').slice(0, 12000);
    const quote = /Sales Quote|销售报价单/i.test(bodyText);
    const order = /Sales Order|销售订单/i.test(bodyText);
    const controls = [...document.querySelectorAll('input,textarea,[role="textbox"],[role="combobox"],[contenteditable="true"]')]
      .filter(visible).slice(0, 300);
    const fields = Object.fromEntries(FIELD_HINTS.map(([key, regex]) => [
      key, controls.filter(el => regex.test(labelFor(el))).length
    ]));
    const grids = [...document.querySelectorAll('[role="grid"],table')].filter(visible);
    const headerLabels = [...document.querySelectorAll('[role="columnheader"],th')]
      .filter(visible).map(el => clean(el.textContent)).filter(Boolean).slice(0, 35);
    const typeCandidates = controls.filter(el => /^(type|类型)$/i.test(labelFor(el)));
    const frames = [...document.querySelectorAll('iframe')];
    const editableGrids = [...document.querySelectorAll('[role="grid"],[role="treegrid"]')].filter(visible);
    return {
      ok: true, mode: 'read_only_dom_discovery', quote, order,
      gridCount: grids.length, visibleControls: controls.length,
      matchedFieldCounts: fields, columnHeaders: headerLabels,
      typeCellCandidates: typeCandidates.length,
      iframeCount: frames.length,
      editableGridCount: editableGrids.length,
      frameInspectionLimitation: frames.length > 0 ? 'iframe 内容未检测；需要确认 BC 表格是否位于框架内' : null,
      canAutofill: false,
      note: '仅探测可见控件结构；未读取字段值、未填写、未保存。BC 页面可能有 iframe 或虚拟化控件。'
    };
  }
  // Structural-only column discovery: never reads cell values or field values.
  const TARGET_COLUMNS = {
    type: /^(type|类型)$/i,
    item: /^(no\\.?|number|item\\s*(no\\.?|number)|商品编号)$/i,
    quantity: /^(quantity|数量)$/i,
    unit: /^(unit\\s*of\\s*measure(?:\\s*code)?|uom|单位)$/i
  };
  function columnStructure() {
    const headers = [...document.querySelectorAll('th,[role="columnheader"]')].filter(visible);
    const result = {};
    for (const [field, regex] of Object.entries(TARGET_COLUMNS)) {
      const matched = headers.filter(h => regex.test(clean(h.getAttribute('aria-label') || h.textContent)));
      result[field] = {
        headerCount: matched.length,
        headers: matched.map(h => ({
          tag: h.tagName.toLowerCase(),
          role: h.getAttribute('role') || '',
          ariaColIndex: h.getAttribute('aria-colindex') || '',
          cellIndex: typeof h.cellIndex === 'number' ? h.cellIndex : null,
          gridAncestor: !!h.closest('table,[role="grid"],[role="treegrid"]')
        })),
        editorCount: [...document.querySelectorAll('input,textarea,[role="textbox"],[role="combobox"],[contenteditable="true"]')]
          .filter(visible).filter(el => regex.test(labelFor(el))).length
      };
    }
    return result;
  }
  function diagnostic() {
    return {
      ok: true, schema: 'roxy-bc-column-structure-v2', mode: 'read_only',
      columns: columnStructure(),
      tableCount: [...document.querySelectorAll('table')].filter(visible).length,
      gridCount: [...document.querySelectorAll('[role="grid"],[role="treegrid"]')].filter(visible).length,
      iframeCount: document.querySelectorAll('iframe').length,
      note: '只包含标签类型、列序号和匹配数量；不读取或导出客户、商品、数量、网址或控件值。'
    };
  }
  let highlighted = null;
  function locateField(key) {
    const entry = FIELD_HINTS.find(([name]) => name === key);
    if (!entry) return {ok:false,error:'未知字段'};
    if (highlighted?.isConnected) {
      highlighted.style.outline = highlighted.dataset.roxyPreviousOutline || '';
      delete highlighted.dataset.roxyPreviousOutline;
    }
    highlighted = null;
    const candidates = [...document.querySelectorAll('input,textarea,[role="textbox"],[role="combobox"],[contenteditable="true"]')]
      .filter(visible).filter(el => entry[1].test(labelFor(el)));
    if (candidates.length !== 1) return {ok:false,count:candidates.length,error:candidates.length ? '找到多个候选控件，拒绝猜测' : '没有找到可见控件'};
    const target = candidates[0];
    target.dataset.roxyPreviousOutline = target.style.outline;
    target.style.outline = '3px solid #e0a100';
    target.scrollIntoView({block:'center',behavior:'smooth'});
    highlighted = target;
    return {ok:true,count:1,note:'仅标记控件位置，没有输入或保存数据'};
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type === 'ROXY_BC_COLUMNS') {
      try { respond(diagnostic()); }
      catch (error) { respond({ok:false,error:'列结构诊断失败'}); }
      return;
    }
    if (message?.type === 'ROXY_BC_LOCATE') {
      try { respond(locateField(message.field)); }
      catch (error) { respond({ok:false,error:'控件定位失败'}); }
      return;
    }
    if (message?.type !== 'ROXY_BC_INSPECT') return;
    try { respond(inspect()); }
    catch (error) { respond({ok:false,error:'BC 页面结构检查失败',canAutofill:false}); }
  });
})();
