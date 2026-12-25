/* Roxy BC Sales Quote preview — local simulation only; no network calls. */
(function () {
  'use strict';
  const btn = document.getElementById('bcPreviewBtn');
  const panel = document.getElementById('bcPreviewPanel');
  const output = document.getElementById('bcPreviewJson');
  const summary = document.getElementById('bcPreviewSummary');
  const details = document.getElementById('bcPreviewDetails');
  const paste = document.getElementById('bcPreviewPaste');
  const copy = document.getElementById('bcPreviewCopy');
  const copyCustomer = document.getElementById('bcPreviewCopyCustomer');
  const customerFallback = document.getElementById('bcCustomerFallback');
  const customerText = document.getElementById('bcCustomerText');
  let validatedCustomerNo = '';
  let pendingCopy = false;
  const copyStatus = document.getElementById('bcPreviewCopyStatus');
  const nextStep = document.getElementById('bcPreviewNextStep');
  const checklist = document.getElementById('bcPreviewChecklist');
  if (!btn || !panel || !output || !summary) return;
  let previewRevision = 0;

  const workspaceForm = document.getElementById('bcWorkspaceForm');
  const workspaceLink = document.getElementById('bcOpenWorkspace');
  const workspaceInput = document.getElementById('bcWorkspaceUrl');
  const workspaceStatus = document.getElementById('bcWorkspaceStatus');
  const workspaceClear = document.getElementById('bcWorkspaceClear');
  const workspaceKey = 'roxy_bc_quotes_url';

  function salesQuotesUrl(value) {
    try {
      const source = new URL(value);
      if (source.protocol !== 'https:' || source.host !== 'businesscentral.dynamics.com'
        || source.username || source.password || !/^\/(?:[\w.-]+(?:\/[\w.-]+)?\/?)?$/.test(source.pathname)) return '';
      // Keep environment routing only. Bookmark, mode, filter and record parameters are discarded.
      if (source.pathname.split('/').some(segment => /^(api|odata|odataV4|ws)$/i.test(segment))) return '';
      const link = new URL(source.origin + source.pathname);
      for (const key of ['tenant', 'company']) {
        const value = source.searchParams.get(key);
        if (value) link.searchParams.set(key, value);
      }
      link.searchParams.set('page', '9300');
      link.searchParams.set('mode', 'View');
      return link.href;
    } catch {
      return '';
    }
  }

  function setWorkspace(link) {
    workspaceInput.value = link;
    workspaceLink.hidden = !link;
    if (link) workspaceLink.href = link;
    else workspaceLink.removeAttribute('href');
    workspaceStatus.textContent = link ? '已配置 Sales Quotes 列表入口。'
      : '也可在 BC 按 Alt+Q 搜索 Sales Quotes。';
  }

  if (workspaceForm && workspaceLink && workspaceInput && workspaceStatus && workspaceClear) {
    let savedLink = '';
    try { savedLink = salesQuotesUrl(localStorage.getItem(workspaceKey)); } catch {}
    setWorkspace(savedLink);
    workspaceForm.addEventListener('submit', function (event) {
      event.preventDefault();
      const link = salesQuotesUrl(workspaceInput.value);
      if (!link) {
        workspaceStatus.textContent = '请输入 businesscentral.dynamics.com 的 BC 网页链接。';
        return;
      }
      setWorkspace(link);
      try { localStorage.setItem(workspaceKey, link); }
      catch { workspaceStatus.textContent = '入口仅在当前页面可用，刷新后需重新配置。'; }
    });
    workspaceClear.addEventListener('click', function () {
      setWorkspace('');
      try { localStorage.removeItem(workspaceKey); }
      catch { workspaceStatus.textContent = '入口已从当前页面移除，浏览器未允许清除已保存的设置。'; }
    });
  }

  function updateCopyButtons() {
    if (copyCustomer) copyCustomer.disabled = pendingCopy || !validatedCustomerNo;
    if (copy) copy.disabled = pendingCopy || !paste || !paste.value;
  }

  function clearCopyData() {
    previewRevision += 1;
    validatedCustomerNo = '';
    if (paste) paste.value = '';
    if (customerText) customerText.value = '';
    if (customerFallback) customerFallback.hidden = true;
    if (copyStatus) copyStatus.textContent = '';
    updateCopyButtons();
  }

  function buildPreview(customer, rows) {
    const errors = [];
    const warnings = [];
    const shipToCode = String(customer && (customer.shipTo || '') || '').trim();
    if (!shipToCode) warnings.push('未填写 Ship-to Code；请在 BC 中确认收货地址。');
    const customerNo = String(customer && customer.no || '').trim();
    if (!customerNo) errors.push('请选择有客户编号的客户。');
    if (/[\x09\x0A\x0D]/.test(customerNo)) errors.push('客户编号不能包含换行或制表符。');
    if (!rows.length) errors.push('购物车没有有效商品行。');
    const lines = rows.map(function (entry, i) {
      const sku = String(entry.p && entry.p.sku || '').trim();
      const quantity = Number(entry.qty);
      const uom = String(entry.unit || '').trim().toUpperCase();
      if (!sku) errors.push('第 ' + (i + 1) + ' 行缺少 SKU。');
      if (/[\x09\x0A\x0D]/.test(sku)) errors.push('第 ' + (i + 1) + ' 行 SKU 不能包含换行或制表符。');
      if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 9999) errors.push('第 ' + (i + 1) + ' 行数量必须为 1–9999 的整数。');
      if (!/^[A-Z]{1,4}$/.test(uom)) errors.push('第 ' + (i + 1) + ' 行单位必须是 1–4 位英文字母。');
      return { lineNo: i + 1, itemNumber: sku, description: String(entry.p && (entry.p.name_en || entry.p.name) || ''), quantity: quantity, unitOfMeasureCode: uom };
    });
    const seenItems = Object.create(null);
    lines.forEach(function (line) {
      const key = JSON.stringify([line.itemNumber.toUpperCase(), line.unitOfMeasureCode]);
      if (line.itemNumber && line.unitOfMeasureCode) {
        if (seenItems[key]) warnings.push('第 ' + seenItems[key] + ' 行和第 ' + line.lineNo + ' 行的 SKU 与单位相同，请确认是否需要重复下单。');
        else seenItems[key] = line.lineNo;
      }
    });
    return { valid: errors.length === 0, errors: errors, warnings: warnings, preview: {
      simulationOnly: true, documentType: 'Sales Quote', customerNumber: customerNo,
      customerName: String(customer && (customer.name || '') || ''),
      shipToCode: shipToCode,
      lines: lines
    }};
  }

  // Clear an old preview when cart contents or the selected customer change.
  window.roxyInvalidateBcPreview = function () {
    clearCopyData();
    panel.hidden = true;
    output.value = '';
    summary.textContent = '';
    if (details) details.textContent = '';
    if (checklist) checklist.textContent = '';
    if (nextStep) nextStep.textContent = '';
  };

  btn.addEventListener('click', function () {
    clearCopyData();
    try {
      const result = buildPreview(currentCustomer(), orderRows());
      const itemCount = result.preview.lines.length;
      const totals = {};
      result.preview.lines.forEach(function (line) {
        if (Number.isInteger(line.quantity) && line.quantity > 0 && line.quantity <= 9999 && /^[A-Z]{1,4}$/.test(line.unitOfMeasureCode)) {
          totals[line.unitOfMeasureCode] = (totals[line.unitOfMeasureCode] || 0) + line.quantity;
        }
      });
      const quantitySummary = Object.keys(totals).sort().map(function (unit) {
        return totals[unit] + ' ' + unit;
      }).join('、');
      panel.hidden = false;
      summary.textContent = result.valid
        ? '报价单校验通过：' + itemCount + ' 行；数量：' + quantitySummary + '。'
        : '请修正：' + result.errors.join('；');
      if (result.warnings.length) summary.textContent += ' 提醒：' + result.warnings.join('；');
      if (details) {
        const p = result.preview;
        const customerLabel = [p.customerNumber, p.customerName].filter(Boolean).join(' · ');
        const lines = p.lines.map(function (line) {
          return line.lineNo + '. ' + line.itemNumber + ' — ' + line.description + ' × ' + line.quantity + ' ' + line.unitOfMeasureCode;
        });
        // textContent keeps customer/product names inert, even when they contain HTML.
        details.textContent = '客户：' + customerLabel
          + (p.shipToCode ? '\nShip-to Code：' + p.shipToCode : '')
          + '\n商品明细：\n' + lines.join('\n');
        details.style.whiteSpace = 'pre-wrap';
      }
      if (paste) paste.value = result.valid ? result.preview.lines.map(function (line) {
        return ['Item', '', line.itemNumber, '', line.quantity, line.unitOfMeasureCode].join('\t');
      }).join('\n') : '';
      if (checklist) checklist.textContent = result.valid
        ? ['客户编号：' + result.preview.customerNumber,
          '商品行数：' + itemCount,
          '数量（按单位分别统计）：' + quantitySummary,
          '收货地址：' + (result.preview.shipToCode ? '核对 Ship-to Code ' + result.preview.shipToCode : '未提供 Ship-to Code，必须在 BC 核对'),
          '逐行核对 SKU、数量和单位。',
          '核对 BC 带出的价格与折扣。'].join('\n')
        : '';
      validatedCustomerNo = result.valid ? result.preview.customerNumber : '';
      updateCopyButtons();
      if (nextStep) nextStep.textContent = result.valid
        ? '第 1 步：复制客户编号。打开 BC Sales Quotes（或在 BC 按 Alt+Q 搜索），在获准的报价单中选择客户。'
        : '请先修正报价单信息。';
      output.value = JSON.stringify(result, null, 2);
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      panel.hidden = false;
      summary.textContent = '预览失败，请检查客户及购物车数据。';
      output.value = '';
      clearCopyData();
      if (nextStep) nextStep.textContent = '请先修正报价单信息。';
      if (details) details.textContent = '';
      if (checklist) checklist.textContent = '';
      console.error('BC preview failed', err);
    }
  });
  function selectForManualCopy(field) {
    const section = field.closest('details');
    if (section) section.open = true;
    field.focus();
    field.select();
  }

  async function copyValue(text, onDenied, success, instruction) {
    const revision = previewRevision;
    pendingCopy = true;
    updateCopyButtons();
    try {
      await navigator.clipboard.writeText(text);
      if (revision !== previewRevision) return;
      if (copyStatus) copyStatus.textContent = success;
      if (nextStep) nextStep.textContent = instruction;
    } catch {
      if (revision === previewRevision) onDenied();
    } finally {
      pendingCopy = false;
      updateCopyButtons();
    }
  }

  if (copyCustomer) copyCustomer.addEventListener('click', function () {
    if (copyCustomer.disabled) return;
    copyValue(validatedCustomerNo, function () {
      if (customerFallback && customerText) {
        customerFallback.hidden = false;
        customerText.value = validatedCustomerNo;
        selectForManualCopy(customerText);
      }
      if (copyStatus) copyStatus.textContent = '自动复制失败，请手动复制客户编号。';
    }, '已复制客户编号。', '第 2 步：在 BC 报价单的 Customer 字段选择客户，再返回此页复制商品行。');
  });

  if (copy && paste) copy.addEventListener('click', function () {
    if (copy.disabled) return;
    copyValue(paste.value, function () {
      selectForManualCopy(paste);
      if (copyStatus) copyStatus.textContent = '自动复制失败，请手动选择并复制六列内容。';
    }, '已复制六列商品行。', '第 3 步：在 BC 商品行第一格（Type）粘贴，核对客户、收货地址和商品行。');
  });
})();
