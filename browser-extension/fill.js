'use strict';

// Injected in the isolated world. Evaluating this file only discovers the target.
(() => {
  if (globalThis.roxyQuoteFill) return globalThis.roxyQuoteFill.inspect();

  const quote = 'Q00000109';
  const heading = 'h1,h2,h3,h4,[role="heading"]';
  const gridSelector = '[role="grid"],[role="treegrid"]';
  const rowSelector = 'tr,[role="row"]';
  const cellSelector = 'td,[role="gridcell"],[role="cell"]';
  const editorSelector = 'input:not([type="hidden"]),textarea,select';
  const aliases = {
    type: ['type', '类型'],
    item: ['no.', 'no', 'item no.', 'item number', '商品编号'],
    description: ['description', '描述', '说明'],
    quantity: ['quantity', 'qty.', '数量'],
    unit: ['unit of measure code', 'unit of measure', 'uom', '单位', '计量单位代码']
  };
  const projectAliases={project:['project code','project no.','项目代码','项目编号']};
  const glAccounts=new Set(['2013','2015','2016','2017','2018']);
  const lineType=line=>line.type==='G/L Account'?'G/L ACCOUNT':'ITEM';
  const lineNumber=line=>line.type==='G/L Account'?line.number:line.sku;
  const clean = value => String(value ?? '').replace(/[\s\u200b]+/g, ' ').trim();
  const key = value => clean(value).toUpperCase();
  const visible = el => Boolean(el?.getClientRects().length) && getComputedStyle(el).visibility !== 'hidden' &&
    !el.closest('[aria-hidden="true"],[inert]');
  const shown = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  const one = list => list.length === 1 ? list[0] : null;
  const matches = (text, options) => options.includes(clean(text).toLowerCase());
  const problem = (code, message) => Object.assign(new Error(message), { code });

  function ownHeaders(table) {
    return [...new Set(shown(table, 'th,[role="columnheader"]').map(node => node.closest('th') || node))]
      .filter(node => node.closest('table') === table);
  }

  function columns(table, definitions) {
    const headers = ownHeaders(table);
    const fields = {};
    for (const [field, names] of Object.entries(definitions)) {
      const head = one(headers.filter(node =>
        [node.getAttribute('aria-label'), node.innerText, node.querySelector('button,[title]')?.getAttribute('title')]
          .some(label => matches(label, names))));
      if (!head) return null;
      fields[field] = head;
    }
    return fields;
  }

  function cell(row, head) {
    if (!head) return null;
    const cells = [...row.querySelectorAll(cellSelector)].filter(node => node.closest(rowSelector) === row);
    const index = head.getAttribute('aria-colindex');
    return (index && one(cells.filter(node => node.getAttribute('aria-colindex') === index))) ||
      cells.find(node => Number.isInteger(head.cellIndex) && node.cellIndex === head.cellIndex) ||
      cells[[...head.parentElement.children].indexOf(head)] || null;
  }

  function editor(element) {
    return element && one(shown(element, editorSelector).filter(input => !input.disabled && !input.readOnly &&
      input.getAttribute('aria-readonly') !== 'true' && input.getAttribute('aria-disabled') !== 'true'));
  }

  function value(element) {
    if (!element) return null;
    const input = one(shown(element, editorSelector));
    const raw = clean(input instanceof HTMLSelectElement ? input.selectedOptions[0]?.text : input ? input.value : element.innerText);
    return raw === '(Blank)' || raw === '(空白)' ? '' : raw;
  }

  const quoteTarget = { kind: 'quote', number: quote };
  function documentCard(target) {
    if (location.origin !== 'https://businesscentral.dynamics.com' || !/\/Production\/?$/i.test(location.pathname)) return null;
    const candidates = shown(document, heading).flatMap(el => {
      const title = clean(el.innerText);
      const number = title.match(/^(S\d{5,15})(?:\s*[∙·]\s*.*)?$/i)?.[1];
      const identity = title === quote ? quoteTarget : number ? {kind:'order',number:key(number)} : null;
      if (!identity || (target && (identity.kind !== target.kind || identity.number !== target.number))) return [];
      const scope = el.closest('[id$="_form"],[role="dialog"],form');
      const titles = identity.kind === 'order' ? ['sales order','销售订单'] : ['sales quote','销售报价单','销售报价'];
      return scope && shown(scope, heading).some(h => matches(h.innerText, titles)) ? [{...identity,scope}] : [];
    });
    return one(candidates);
  }
  function card(target = quoteTarget) { return documentCard(target)?.scope || null; }

  function orderStatus(scope) {
    const caption = one(shown(scope, '[id$="lbl"]').filter(el => matches(el.textContent, ['status','状态'])));
    const control = caption && document.getElementById(caption.id.slice(0,-3)+'ee');
    if (!visible(control) || !scope.contains(control)) return 'unknown';
    const status = key(control.matches(editorSelector) ? control.value : control.innerText);
    return ['OPEN','打开','开放'].includes(status) ? 'open' : ['RELEASED','已发布','已释放'].includes(status) ? 'released' : 'unknown';
  }

  function findGrid(scope) {
    const candidates = shown(scope, 'table').map(table => ({
      table,
      grid: table.closest(gridSelector) || table,
      fields: columns(table, aliases)
    })).filter(entry => entry.fields);
    const found=one(candidates);
    if(found){const project=columns(found.table,projectAliases);if(project)Object.assign(found.fields,project);}
    return found;
  }

  function dataRows(grid) {
    return shown(grid, rowSelector).filter(row =>
      row.querySelector(cellSelector) && (!row.closest(gridSelector) || row.closest(gridSelector) === grid));
  }

  function readRow({ fields }, row) {
    return Object.fromEntries(Object.entries(fields).map(([field, head]) => [field, value(cell(row, head))]));
  }

  function blank(context, row, intendedType='ITEM') {
    const { item, type, description, quantity, unit } = readRow(context, row);
    return item === '' && description === '' && unit === '' &&
      (quantity === '' || /^0(?:[.,]0+)?$/.test(quantity || '')) && (type === '' || key(type) === 'ITEM'|| key(type)===intendedType);
  }

  function customer(scope) {
    const inputs = shown(scope, editorSelector);
    const labels = ['customer no.', 'customer number', 'sell-to customer no.', '客户编号', '客户号码'];
    const labelled = inputs.filter(input => {
      const ids = (input.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
      const companion = input.id.endsWith('ee') ? document.getElementById(input.id.slice(0, -2) + 'lbl') : null;
      const labelsFor = [...(input.labels || []), ...ids.map(id => document.getElementById(id)), companion];
      return matches(input.getAttribute('aria-label'), labels) || labelsFor.some(label => matches(label?.textContent, labels));
    });
    const controls = new Set(labelled);
    for (const label of shown(scope, '[id$="lbl"]')) {
      if (!matches(label.textContent, labels)) continue;
      const control = document.getElementById(label.id.slice(0, -3) + 'ee');
      if (visible(control) && scope.contains(control)) controls.add(control);
    }
    const control = one([...controls]);
    return clean(control?.matches(editorSelector) ? control.value : control?.innerText);
  }

  function exactHeader(scope,name) {
    if(!scope)return null;
    const label=one(shown(scope,'[id$="lbl"]').filter(el=>key(el.textContent)===key(name)));
    const control=label&&document.getElementById(label.id.slice(0,-3)+'ee');
    return visible(control)&&scope.contains(control)?clean(control.matches(editorSelector)?control.value:control.innerText):null;
  }

  // Read only. Scope the Code control to the Shipping band, never Bill-to or Shipment Method.
  function shipping(scope) {
    if (!scope) return { mode: 'unknown', code: null };
    const label = input => clean((input.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
      .map(id => document.getElementById(id)?.textContent || '').join(' ') ||
      input.getAttribute('aria-label') || [...(input.labels || [])].map(el => el.textContent).join(' '));
    const select = one(shown(scope, 'select').filter(input => matches(label(input), ['ship-to', '送货至'])));
    if (!select) return { mode: 'unknown', code: null };
    const name = clean(select.selectedOptions[0]?.textContent).toLowerCase();
    const mode = name === 'alternate shipping address' ? 'alternate' :
      name === 'default (sell-to address)' ? 'default' : name === 'custom address' ? 'custom' : 'unknown';
    if (mode !== 'alternate') return { mode, code: null };
    const band = select.closest('.ms-nav-band-container');
    if (!band || !scope.contains(band)) return { mode, code: null };
    const caption = one(shown(band, '[id$="lbl"]').filter(el => matches(el.textContent, ['code', '代码'])));
    const control = caption && document.getElementById(caption.id.slice(0, -3) + 'ee');
    if (!visible(control) || !band.contains(control)) return { mode, code: null };
    const code = clean(control.matches(editorSelector) ? control.value : control.innerText);
    return { mode, code: code && !/^\((blank|空白)\)$/i.test(code) ? code : null };
  }

  const shippingMatches = (scope, expected) => {
    if (!expected) return true; // Existing manual address workflow; never assume a blank cart code means default.
    const actual = shipping(scope);
    return actual.mode === 'alternate' && key(actual.code) === key(expected);
  };

  function inspect() {
    const identified = documentCard();
    const scope = identified?.scope;
    const context = scope && findGrid(scope);
    const rows = context ? dataRows(context.grid) : [];
    return {
      confirmedQuote: identified?.kind === 'quote',
      documentKind: identified?.kind || null,
      documentNumber: identified?.number || null,
      orderStatus: identified?.kind === 'order' ? orderStatus(scope) : null,
      emptyOrder: identified?.kind === 'order' && rows.length > 0 && rows.every(row => blank(context,row)),
      customerReadable: Boolean(scope && customer(scope)),
      customerNumber: scope ? customer(scope) : null,
      customerName:exactHeader(scope,'Customer Name'),
      externalDocumentNo:exactHeader(scope,'External Document No.'),
      ready: Boolean(context),
      projectReadable:Boolean(context?.fields.project),
      blankRows: context ? dataRows(context.grid).filter(row => blank(context, row)).length : 0,
      shipping: shipping(scope),
      // Read-only snapshot for recovery diagnostics. Never include prices or
      // unrelated order fields; only the line identity needed to detect duplicates.
      completeSnapshot: Boolean(context && rows.length<100 &&
        (!context.grid.hasAttribute('aria-rowcount') ||
         [rows.length, rows.length + shown(context.grid, '[role="row"]').filter(r=>r.querySelector('[role="columnheader"]') && !rows.includes(r)).length].includes(Number(context.grid.getAttribute('aria-rowcount')))) &&
        !context.grid.querySelector('[aria-busy="true"]')),
      savedLines: context ? rows.filter(row => !blank(context,row)).map(row => {
        const data=readRow(context,row);
        return { type:key(data.type), sku:key(data.item), quantity:numericQuantity(data.quantity),
          unit:key(data.unit), project:key(data.project) };
      }).slice(0,100) : [],
      childIframeCount: document.querySelectorAll('iframe').length,
      readOnly: true
    };
  }

  function numericQuantity(value) {
    const raw = clean(value);
    return /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(raw) ? Number(raw.replaceAll(',', '')) : null;
  }

  function readSavedLine(line, expectedCustomer, expectedShipTo, target = quoteTarget, expectedExternalDoc, expectedCustomerName) {
    const scope = card(target);
    const context = scope && findGrid(scope);
    if (!context) return { state: 'unavailable' };
    if (target.kind === 'order' && orderStatus(scope) !== 'open') return {state:'order_not_open'};
    if (customer(scope) !== expectedCustomer) return { state: 'customer_unverified' };
    if ((target.skip && !expectedShipTo && shipping(scope).mode!=='default') || !shippingMatches(scope, expectedShipTo)) return { state: 'ship_to_unverified' };
    if((expectedExternalDoc||target.skip)&&exactHeader(scope,'External Document No.')!==expectedExternalDoc)return {state:'external_doc_unverified'};
    if(expectedCustomerName&&exactHeader(scope,'Customer Name')!==expectedCustomerName)return {state:'customer_name_unverified'};
    const rows = dataRows(context.grid).filter(row => {const data=readRow(context,row);return key(data.item)===key(lineNumber(line))&&key(data.type)===lineType(line);});
    if (rows.length > 1) return { state: 'duplicate' };
    if (!rows.length) return { state: 'not_visible' };
    const quantityCell = cell(rows[0], context.fields.quantity);
    if (!quantityCell || shown(quantityCell, '[contenteditable="true"],' + editorSelector).some(input =>
      !input.disabled && !input.readOnly && input.getAttribute('aria-readonly') !== 'true' &&
      input.getAttribute('aria-disabled') !== 'true')) return { state: 'unavailable' };
    const saved = readRow(context, rows[0]);
    const quantity = numericQuantity(saved.quantity);
    const matches = key(saved.type) === lineType(line) && saved.description && quantity === line.quantity && key(saved.unit) === key(line.unit)&&(!line.project||key(saved.project)===key(line.project));
    return matches ? { state: 'verified' } : { state: 'mismatch', quantity, unitMatches: key(saved.unit) === key(line.unit),projectMatches:!line.project||key(saved.project)===key(line.project) };
  }

  function itemPickerTable(table) {
    const heads = ownHeaders(table);
    if (heads.length !== 7 || !heads.some(head => /base unit of measure|基本计量单位/i.test(clean(head.innerText)))) return null;
    return columns(table, { item: aliases.item, description: aliases.description })?.item || null;
  }

  function unitPickerTable(table) {
    return columns(table, { code: ['code', 'unit of measure code', '代码', '计量单位代码'], description: aliases.description })?.code || null;
  }

  function accountPickerTable(table){
    return (columns(table,{number:aliases.item,name:['name','description','名称','描述']})||{}).number||null;
  }
  function projectPickerTable(table){
    return (columns(table,{code:['code','no.','project code','project no.','代码','编号'],name:['name','description','名称','描述']})||{}).code||null;
  }
  function pickers(context, field, input) {
    const roots = new Set();
    const linkIds = ['aria-controls', 'aria-owns'].flatMap(name => (input.getAttribute(name) || '').split(/\s+/)).filter(Boolean);
    for (const id of linkIds) {
      const root = document.getElementById(id);
      if (visible(root) && !context.grid.contains(root)) roots.add(root);
    }
    // BC's item lookup has a separate seven-column table plus a virtualized row container.
    const tables = shown(document, 'table').filter(table => !context.grid.contains(table));
    const matching = tables.map(table => {
      const head = (field==='account'?accountPickerTable:field==='project'?projectPickerTable:field==='item'?itemPickerTable:unitPickerTable)(table);
      return head && { root: table.closest(gridSelector) || table, head };
    }).filter(Boolean);
    if (roots.size) {
      const linked = matching.filter(entry => [...roots].some(root => root.contains(entry.root) || entry.root.contains(root)));
      return linked.length ? linked : [...roots].filter(root => root.matches('[role="listbox"]'))
        .map(root => ({ root, head: null }));
    }
    // Accounting and project selectors must be linked to the exact current editor.
    // Never search an unrelated grid or accept typed text without an exact match.
    return ['account','project'].includes(field)?[]:matching;
  }

  function optionsFor(picker, expected) {
    if (!picker.head) {
      return shown(picker.root, '[role="option"]').filter(node => key(node.innerText) === key(expected));
    }
    return dataRows(picker.root).map(row => cell(row, picker.head)).filter(node => value(node) !== null &&
      key(value(node)) === key(expected));
  }

  function clickExact(option, expected) {
    const targets = shown(option, 'button,a,[role="button"],[tabindex]').filter(node =>
      key(node.innerText || node.getAttribute('aria-label')) === key(expected));
    const target = targets.length ? one(targets) : option;
    if (!target) throw problem('lookup_target_ambiguous', '匹配项内有多个可点击控件。');
    const box = target.getBoundingClientRect();
    const opts = { bubbles: true, cancelable: true, composed: true,
      clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, button: 0 };
    const pointer = { ...opts, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    target.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }));
    if (!target.isConnected) return;
    target.dispatchEvent(new MouseEvent('mousedown', { ...opts, buttons: 1 }));
    if (!target.isConnected) return;
    target.dispatchEvent(new PointerEvent('pointerup', { ...pointer, buttons: 0 }));
    if (!target.isConnected) return;
    target.dispatchEvent(new MouseEvent('mouseup', { ...opts, buttons: 0 }));
    if (target.isConnected) target.dispatchEvent(new MouseEvent('click', { ...opts, buttons: 0 }));
  }

  function setInput(input, next) {
    const prototype = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement)) {
      throw problem('unsupported_editor', '无法安全写入此编辑控件。');
    }
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, next);
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  }

  function enterQuantity(input, quantity) {
    const text = String(quantity);
    // Prefer the browser editing pipeline: BC can distinguish a typed change
    // from a JavaScript property assignment. This command never uses the clipboard.
    input.select();
    let inserted = false;
    try { inserted = document.execCommand('insertText', false, text); } catch {}
    if (!inserted || input.value !== text) {
      setInput(input, text);
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  async function fill(lines, cartCustomer, gate, report, aborted, timing = {}, readBack, expectedShipTo, target = quoteTarget, expectedExternalDoc, expectedCustomerName) {
    const waitMs = timing.waitMs ?? 6500;
    const stableMs = timing.stableMs ?? 500;
    const pollMs = timing.pollMs ?? 70;
    const startedAt = location.href;
    const scope = card(target);
    const context = scope && findGrid(scope);
    const baselineAlerts = new Set(shown(document, '[role="alert"],[role="alertdialog"]')
      .map(node => clean(node.innerText)).filter(Boolean));
    let stage = 'preflight';
    let completed = 0;
    let current;

    function check(row) {
      if (aborted() || document.visibilityState !== 'visible') throw problem('stopped', '已停止填写。');
      if (startedAt !== location.href || !context || card(target) !== scope || !context.grid.isConnected ||
        findGrid(scope)?.table !== context.table) throw problem('frame_changed', '报价单或 Lines 网格已变更。');
      if (target.kind === 'order' && (orderStatus(scope) !== 'open' || customer(scope) !== cartCustomer)) throw problem('order_header_changed','订单必须保持 Open 状态并匹配购物车客户。');
      if(expectedCustomerName&&exactHeader(scope,'Customer Name')!==expectedCustomerName)throw problem('customer_name_mismatch','Customer Name 门店后缀已变化。');
      if((expectedExternalDoc||target.skip)&&exactHeader(scope,'External Document No.')!==expectedExternalDoc)throw problem('external_doc_mismatch','External Document No. 已变化。');
      if ((target.skip && !expectedShipTo && shipping(scope).mode!=='default') || !shippingMatches(scope, expectedShipTo)) throw problem('ship_to_mismatch', '报价单 Ship-to 与购物车不匹配；未自动更改地址。');
      if (shown(document, '[role="dialog"],[role="alertdialog"]').some(node => !node.contains(context.grid))) {
        throw problem('bc_dialog', 'BC 打开了对话框，需人工核对。');
      }
      const alert = shown(document, '[role="alert"],[role="alertdialog"]').some(node => {
        const text = clean(node.innerText);
        return text && !baselineAlerts.has(text);
      });
      if (alert || (row && shown(row, '[aria-invalid="true"],.validation-error,.error-message').length)) {
        throw problem('bc_validation', 'BC 拒绝校验当前商品行，请查看页面提示。');
      }
    }

    async function guarded(action, sku) {
      if (!await gate(sku)) throw problem('stopped', '标签页不再处于当前确认的运行中。');
      check();
      return action();
    }

    async function until(read, code, message, validate) {
      let previous = '';
      let since = 0;
      const deadline = Date.now() + waitMs;
      do {
        check(validate?.());
        const result = read();
        const fingerprint = result && result.fingerprint;
        if (fingerprint && fingerprint === previous && Date.now() - since >= stableMs) return result;
        if (fingerprint !== previous) { previous = fingerprint; since = Date.now(); }
        await pause(pollMs);
      } while (Date.now() < deadline);
      throw problem(code, message);
    }

    function beginEditor(row, field) {
      const target = cell(row, context.fields[field]);
      if (!target || !row.isConnected) throw problem('row_changed', '目标商品行已变化。');
      const initial = editor(target);
      if (initial) initial.focus();
      else {
        const display = one(shown(target, '[role="textbox"],[role="combobox"],input'));
        (display || target).click();
      }
      return editor(target);
    }

    function owned(row, field, input) {
      return row.isConnected && editor(cell(row, context.fields[field])) === input && document.activeElement === input;
    }

    async function choose(row, field, input, expected, sku, pickerField=field, intendedType='ITEM') {
      if (pickers(context, pickerField, input).length) throw problem('lookup_already_open', '请先关闭当前下拉列表。');
      await guarded(() => {
        if (!owned(row, field, input) || (field === 'item' && !blank(context, row,intendedType))) {
          throw problem('row_changed', '下拉输入框已离开当前待填行。');
        }
        setInput(input, expected);
      }, sku);
      let seen = false;
      let matched;
      try {
        matched = await until(() => {
          if (!owned(row, field, input) || key(input.value) !== key(expected)) {
            throw problem('lookup_focus_lost', '下拉列表已失去当前输入框的焦点。');
          }
          const active = pickers(context, pickerField, input);
          if (active.length > 1) throw problem('lookup_ambiguous', '存在多个下拉列表。');
          if (!active.length || active[0].root.closest('[aria-busy="true"]') ||
            shown(active[0].root, '[aria-busy="true"]').length) return null;
          seen = true;
          const hits = optionsFor(active[0], expected);
          if (hits.length > 1) throw problem('lookup_duplicate', '商品或单位编号存在多个精确匹配。');
          return hits.length ? { fingerprint: key(value(hits[0])), option: hits[0], picker: active[0].root } : null;
        }, 'lookup_timeout', '等待 BC 下拉列表超时。', () => row);
      } catch (error) {
        if (error.code === 'lookup_timeout' && seen) throw problem('lookup_no_match', '加载的下拉列表中没有找到精确匹配。');
        throw error;
      }
      await guarded(() => {
        const active = one(pickers(context, pickerField, input));
        if (!owned(row, field, input) || active?.root !== matched.picker ||
          one(optionsFor(active, expected)) !== matched.option) {
          throw problem('lookup_changed', '下拉选项在选择前发生变化。');
        }
        clickExact(matched.option, expected);
      }, sku);
    }

    const bySku=new Map(lines.map(l=>[l.sku,l]));
    function rowsFor(sku) {
      const line=bySku.get(sku);if(!line)return [];
      return dataRows(context.grid).filter(row=>{const data=readRow(context,row);return key(data.item)===key(lineNumber(line))&&key(data.type)===lineType(line);});
    }

    try {
      check();
      if(lines.some(l=>l.project)&&!context.fields.project)throw problem('project_column_missing','无法识别唯一 Project Code 列。');
      if(lines.some(l=>(l.type&&l.type!=='G/L Account')||(l.type==='G/L Account'&&(target.kind!=='order'||!glAccounts.has(l.number)||l.sku!=='GL:'+l.number||l.unit!=='CS'||l.project!=='CRV-GL'))||(l.project&&l.project!=='CRV-GL')))throw problem('crv_invalid','CRV 行或项目代码无效。');
      if (customer(scope) !== cartCustomer) throw problem('customer_mismatch', '报价单客户编号与购物车不匹配，或无法安全读取。');
      if (!target.skip && target.kind === 'order' && !dataRows(context.grid).every(row => blank(context,row))) throw problem('order_not_empty','测试模式只允许填写新空白订单。');
      // Never rely on an order-wide empty flag alone: a virtualized BC grid
      // can conceal existing rows. Keep a per-SKU duplicate guard before writes.
      function checkPrefix(){
        if(!target.skip)return;
        const state=inspect();
        if(!state.completeSnapshot || state.savedLines.length!==completed ||
          lines.slice(0,completed).some((l,i)=>state.savedLines[i].sku!==lineNumber(l) ||
            state.savedLines[i].project!==(l.project||'') ||
            readSavedLine(l,cartCustomer,expectedShipTo,target,expectedExternalDoc,expectedCustomerName).state!=='verified'))
          throw problem('resume_changed','已核对商品行发生变化或不可读，停止续填。');
      }
      completed=target.skip||0;
      checkPrefix();
      const remaining=lines.slice(completed);
      const duplicates = remaining.filter(line => rowsFor(line.sku).length);
      if (duplicates.length) throw problem('existing_item', '报价单已出现购物车 SKU ' + duplicates[0].sku + '，为防重复已停止。');

      for (const line of remaining) {
        checkPrefix();
        current = line.sku;
        const intendedType=lineType(line),pickerField=intendedType==='G/L ACCOUNT'?'account':'item';
        stage = 'empty_row';
        await report({ stage, completed, sku: current });
        check();
        if (rowsFor(current).length) throw problem('existing_item', '该 SKU 已出现在报价单。');
        const rows = dataRows(context.grid);
        const lastItem = rows.findLastIndex(row => Boolean(readRow(context, row).item));
        const blanks = rows.slice(lastItem + 1).filter(row => blank(context, row));
        const row = blanks.find(row => editor(cell(row, context.fields.item))) || blanks[0];
        if (!row) throw problem('no_empty_row', '没有找到已有商品之后的空白商品行。');
        if (!editor(cell(row, context.fields.item))) {
          await guarded(() => {
            if (!blank(context, row)) throw problem('row_changed', '目标商品行已非空白。');
            // Activate the No. cell, not Type: Type may already be Item and
            // clicking it opens a dropdown without activating the item editor.
            beginEditor(row, 'item');
          }, current);
          await until(() => {
            if (!row.isConnected) throw problem('row_changed', 'BC 重新渲染了空白行，请重新预检。');
            if (!blank(context, row)) throw problem('row_changed', '目标商品行已非空白。');
            const input = editor(cell(row, context.fields.item));
            return input ? { fingerprint: 'active-empty-row' } : null;
          }, 'row_activation_timeout', 'BC 没有激活指定的 No. 商品输入框。');
        }

        stage = 'type';
        if (key(readRow(context, row).type) !== intendedType) {
          await guarded(() => {
            if (!blank(context, row)) throw problem('row_changed', '目标商品行已非空白。');
            const input = beginEditor(row, 'type');
            if (!input || !owned(row, 'type', input)) throw problem('type_editor', '找不到 Type 编辑控件。');
            const itemOption = input instanceof HTMLSelectElement
              ? one([...input.options].filter(option => !option.disabled&&key(option.text) === intendedType)) : null;
            if (input instanceof HTMLSelectElement && !itemOption) throw problem('type_editor', 'Type 列没有唯一所需类型选项。');
            setInput(input, itemOption ? itemOption.value : intendedType==='ITEM'?'Item':'G/L Account');
            input.dispatchEvent(new Event('change', { bubbles: true }));
          }, current);
        }

        stage = 'item_lookup';
        await report({ stage, completed, sku: current });
        const itemInput = await guarded(() => {
          if (!blank(context, row,intendedType)) throw problem('row_changed', '目标商品行已非空白。');
          const input = beginEditor(row, 'item');
          const type = readRow(context, row).type;
          const typeEditor = editor(cell(row, context.fields.type));
          const selectedText = typeEditor instanceof HTMLSelectElement ? typeEditor.selectedOptions[0]?.text : '';
          if (!input || (key(type) !== intendedType && key(selectedText) !== intendedType)) {
            throw problem('type_unverified', '无法确认 Type 或找到 No. 编辑控件。');
          }
          return input;
        }, current);
        await choose(row, 'item', itemInput, lineNumber(line), current,pickerField,intendedType);

        stage = 'selection';
        const selected = await until(() => {
          const accepted = one(rowsFor(current));
          const description = accepted && readRow(context, accepted).description;
          const unit = accepted && readRow(context, accepted).unit;
          return description && (unit||intendedType==='G/L ACCOUNT') && !pickers(context, pickerField, itemInput).length
            ? { fingerprint: JSON.stringify([description, unit]), row: accepted } : null;
        }, 'selection_unverified', 'BC 未确认商品选择。No.、新描述、默认单位或下拉关闭状态不完整。', () => one(rowsFor(current)));

        stage = 'unit';
        await report({ stage, completed, sku: current });
        if (key(readRow(context, selected.row).unit) !== key(line.unit)) {
          const input = await guarded(() => {
            if (one(rowsFor(current)) !== selected.row) throw problem('row_changed', '商品选择后目标行变化。');
            return beginEditor(selected.row, 'unit');
          }, current);
          if (!input) throw problem('unit_editor', '找不到单位输入框。');
          if (input instanceof HTMLSelectElement) {
            await guarded(() => {
              const option = one([...input.options].filter(option => !option.disabled &&
                (key(option.text) === key(line.unit) || key(option.value) === key(line.unit))));
              if (!option || !owned(selected.row, 'unit', input)) throw problem('unit_no_match', '单位列表没有唯一精确匹配。');
              setInput(input, option.value);
              input.dispatchEvent(new Event('change', { bubbles: true }));
            }, current);
          } else {
            await choose(selected.row, 'unit', input, line.unit, current);
          }
          await until(() => {
            const found = one(rowsFor(current));
            return found && key(readRow(context, found).unit) === key(line.unit) && !pickers(context, 'unit', input).length
              ? { fingerprint: key(line.unit) } : null;
          }, 'unit_unverified', 'BC 没有接受购物车单位。', () => one(rowsFor(current)));
        }

        if(line.project){
          stage='project';
          await report({stage,completed,sku:current});
          const found=one(rowsFor(current));
          if(!found)throw problem('row_changed','无法确认待写 Project Code 的目标行。');
          const existing=key(readRow(context,found).project);
          if(existing&&existing!==key(line.project))throw problem('project_existing','BC 已有不同 Project Code，不覆盖。');
          if(existing!==key(line.project)){
            const input=await guarded(()=>{
              if(one(rowsFor(current))!==found)throw problem('row_changed','Project Code 目标行已变更。');
              return beginEditor(found,'project');
            },current);
            if(!input)throw problem('project_editor','Project Code 不可编辑。');
            if(input instanceof HTMLSelectElement){
              await guarded(()=>{
                const option=one([...input.options].filter(o=>!o.disabled&&(key(o.text)===key(line.project)||key(o.value)===key(line.project))));
                if(!option||!owned(found,'project',input))throw problem('project_no_match','Project Code 无唯一精确匹配。');
                setInput(input,option.value);input.dispatchEvent(new Event('change',{bubbles:true}));
              },current);
            }else await choose(found,'project',input,line.project,current);
            await until(()=>{
              const row=one(rowsFor(current));
              return row&&key(readRow(context,row).project)===key(line.project)&&!pickers(context,'project',input).length?{fingerprint:key(line.project)}:null;
            },'project_unverified','BC 未确认 CRV-GL Project Code。',()=>one(rowsFor(current)));
          }
        }

        stage = 'quantity';
        await report({ stage, completed, sku: current });
        const input = await guarded(() => {
          const found = one(rowsFor(current));
          if (!found || key(readRow(context, found).unit) !== key(line.unit) || (line.project&&key(readRow(context,found).project)!==key(line.project))) throw problem('row_changed', '写数量前无法确认商品和单位。');
          const quantity = beginEditor(found, 'quantity');
          if (!quantity || !owned(found, 'quantity', quantity)) throw problem('quantity_editor', '数量列不可编辑。');
          enterQuantity(quantity, line.quantity);
          return quantity;
        }, current);

        await guarded(() => {
          const found = one(rowsFor(current));
          if (!found) throw problem('row_changed', '数量校验期间目标行已变化。');
          check(found);
          if (owned(found, 'quantity', input)) {
            // The web client can validate Qty on Tab, before it moves focus.
            // A synthetic Tab has no native navigation; keep any fallback
            // focus move within the same verified line and never dispatch it globally.
            const tabKey = { key: 'Tab', code: 'Tab', keyCode: 9, which: 9, bubbles: true, cancelable: true };
            input.dispatchEvent(new KeyboardEvent('keydown', tabKey));
            if (input.isConnected) input.dispatchEvent(new KeyboardEvent('keyup', tabKey));
            if (owned(found, 'quantity', input)) editor(cell(found, context.fields.unit))?.focus();
          }
        }, current);

        try {
          await until(() => {
            const found = one(rowsFor(current));
            return found && document.activeElement !== input &&
              numericQuantity(readRow(context, found).quantity) === line.quantity
              ? { fingerprint: 'quantity-exited' } : null;
          }, 'quantity_unverified', 'BC 未能退出数量编辑框并保留填写的值。', () => one(rowsFor(current)));

          await guarded(() => {
            const found = one(rowsFor(current));
            if (!found) throw problem('row_changed', '数量校验期间目标行已变化。');
            check(found);
            const rows = dataRows(context.grid);
            const next = rows.slice(rows.indexOf(found) + 1).find(candidate => blank(context, candidate));
            if (next) beginEditor(next, 'item');
            if (document.activeElement === input) input.blur();
          }, current);

          await until(() => {
            const found = one(rowsFor(current));
            if (!found) return null;
            const data = readRow(context, found);
            // A read-only cell after leaving the row is stronger evidence than our own input value.
            const displayQty = !editor(cell(found, context.fields.quantity))&&(!line.project||!editor(cell(found,context.fields.project)));
            const recorded = numericQuantity(data.quantity) === line.quantity;
            const busy = shown(scope, '[aria-busy="true"],[role="status"],[aria-live]').some(node =>
              node.getAttribute('aria-busy') === 'true' || /^(saving|not saved|正在保存|未保存)[.…]*$/i.test(clean(node.innerText)));
            return displayQty && recorded && !busy && data.description && key(data.type) === intendedType && key(data.unit) === key(line.unit) && (!line.project||key(data.project)===key(line.project))
              ? { fingerprint: JSON.stringify(data) } : null;
          }, 'quantity_unverified', '未能在退出商品行后确认数量、单位和 BC 校验结果。', () => one(rowsFor(current)));
        } catch (error) {
          if (error.code !== 'quantity_unverified' || !readBack) throw error;
          stage = 'readback';
          await report({ stage, completed, sku: current });
          const receipt = await readBack(current);
          check();
          if (receipt?.state === 'mismatch') {
            const saved = receipt.quantity === null ? '空白' : String(receipt.quantity);
            const unit = receipt.unitMatches ? '' : '，单位也与购物车不一致';
            const project=receipt.projectMatches===false?'，Project Code 不一致':'';
            throw problem('saved_line_mismatch', '独立只读视图读回数量 ' + saved + unit + project + '。已停止，请核对该行。');
          }
          if (receipt?.state !== 'verified') {
            throw problem('readback_unverified', '独立只读视图未能唯一核对已保存行。请先在 BC 查看，勿重填。');
          }
        }
        if(target.skip && stage!=="readback"){
          stage="readback";
          await report({stage,completed,sku:current});
          const receipt=await readBack(current);
          check();
          if(receipt?.state!=="verified")throw problem("readback_unverified","续填行未通过独立回查，已停止。");
        }
        completed += 1;
        await report({ stage: 'verified', completed, sku: current });
      }
      return { ok: true, stage: 'done', completed };
    } catch (error) {
      return { ok: false, stage, completed, sku: current, code: error.code || 'unexpected', error: error.message };
    }
  }

  let stop;
  function receive(message, sender, respond) {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === 'ROXY_FILL_CANCEL') {
      stop?.();
      respond({ ok: true });
      return;
    }
    if (message?.type === 'ROXY_FILL_READ_SAVED') {
      respond(readSavedLine(message.line, message.customer, message.shipToCode, message.target, message.externalDocumentNo, message.expectedCustomerName));
      return;
    }
    if (message?.type !== 'ROXY_FILL_RUN') return;
    if (stop) { respond({ ok: false, error: '当前框架已有填写任务。' }); return; }
    let cancelled = false;
    stop = () => { cancelled = true; };
    const onHuman = event => { if (event.isTrusted) stop?.(); };
    window.addEventListener('pagehide', stop);
    document.addEventListener('pointerdown', onHuman, true);
    document.addEventListener('keydown', onHuman, true);
    const send = info => chrome.runtime.sendMessage({ ...info, runId: message.runId });
    fill(message.lines, message.customer, async sku => (await send({ type: 'ROXY_FILL_GATE', sku }))?.ok,
      progress => send({ type: 'ROXY_FILL_PROGRESS', progress }), () => cancelled, undefined,
      sku => send({ type: 'ROXY_FILL_VERIFY_SAVED', sku }), message.shipToCode, message.target, message.externalDocumentNo, message.expectedCustomerName)
      .then(respond)
      .finally(() => {
        window.removeEventListener('pagehide', stop);
        document.removeEventListener('pointerdown', onHuman, true);
        document.removeEventListener('keydown', onHuman, true);
        stop = null;
      });
    return true;
  }

  chrome.runtime.onMessage.addListener(receive);
  globalThis.roxyQuoteFill = { inspect, fill };
  return inspect();
})();
