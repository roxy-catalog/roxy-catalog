/* Roxy BC Sales Order preview — local simulation only; no network calls. */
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
  let validatedCustomerNo = '';
  const copyStatus = document.getElementById('bcPreviewCopyStatus');
  const nextStep = document.getElementById('bcPreviewNextStep');
  const checklist = document.getElementById('bcPreviewChecklist');
  if (!btn || !panel || !output || !summary) return;
  let previewRevision = 0;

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
      simulationOnly: true, documentType: 'Sales Order', customerNumber: customerNo,
      customerName: String(customer && (customer.name || '') || ''),
      shipToCode: shipToCode,
      lines: lines
    }};
  }

  // Clear an old preview when cart contents or the selected customer change.
  window.roxyInvalidateBcPreview = function () {
    previewRevision += 1;
    panel.hidden = true;
    output.value = '';
    summary.textContent = '';
    if (details) details.textContent = '';
    if (checklist) checklist.textContent = '';
    if (paste) paste.value = '';
    if (copy) copy.disabled = true;
    if (copyCustomer) copyCustomer.disabled = true;
    validatedCustomerNo = '';
    if (copyStatus) copyStatus.textContent = '';
    if (nextStep) nextStep.textContent = '操作顺序：先复制客户编号并填入 BC，再复制商品行并粘贴到 Type 列。';
  };

  btn.addEventListener('click', function () {
    previewRevision += 1;
    if (copy) copy.disabled = true;
    if (copyCustomer) copyCustomer.disabled = true;
    validatedCustomerNo = '';
    if (paste) paste.value = '';
    if (copyStatus) copyStatus.textContent = '';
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
        ? '模拟订单校验通过：' + itemCount + ' 行；数量：' + quantitySummary + '。没有创建 BC 订单。'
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
          + '\n订单明细：\n' + lines.join('\n');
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
          '确认无误后再由你决定是否保存或提交 BC 订单。'].join('\n')
        : '';
      if (copy) copy.disabled = !result.valid || !paste || !paste.value;
      validatedCustomerNo = result.valid ? result.preview.customerNumber : '';
      if (copyCustomer) copyCustomer.disabled = !validatedCustomerNo;
      if (copyStatus) copyStatus.textContent = '';
      if (nextStep) nextStep.textContent = result.valid ? '第 1 步：复制客户编号，在 BC 选择对应客户。' : '请先修正订单信息。';
      output.value = JSON.stringify(result, null, 2);
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      panel.hidden = false;
      summary.textContent = '预览失败，请检查客户及购物车数据。';
      output.value = '';
      if (paste) paste.value = '';
      if (copy) copy.disabled = true;
      if (copyCustomer) copyCustomer.disabled = true;
      validatedCustomerNo = '';
      if (copyStatus) copyStatus.textContent = '';
      if (nextStep) nextStep.textContent = '请先修正订单信息。';
      if (details) details.textContent = '';
      if (checklist) checklist.textContent = '';
      console.error('BC preview failed', err);
    }
  });
  if (copyCustomer) copyCustomer.addEventListener('click', async function () {
    if (copyCustomer.disabled || !validatedCustomerNo) return;
    const revision = previewRevision;
    const customerNo = validatedCustomerNo;
    copyCustomer.disabled = true;
    try {
      await navigator.clipboard.writeText(customerNo);
      if (revision === previewRevision && copyStatus) copyStatus.textContent = '已复制客户编号：' + customerNo + '。请在 BC 客户字段粘贴。';
      if (revision === previewRevision && nextStep) nextStep.textContent = '第 2 步：在 BC 填入客户编号后，返回这里复制商品行。';
    } catch (err) {
      if (revision === previewRevision && copyStatus) copyStatus.textContent = '无法自动复制客户编号，请从预览明细中手动复制。';
    } finally {
      if (revision === previewRevision && validatedCustomerNo === customerNo) copyCustomer.disabled = false;
    }
  });
  if (copy && paste) copy.addEventListener('click', async function () {
    if (copy.disabled || !paste.value) return;
    const revision = previewRevision;
    const text = paste.value;
    copy.disabled = true;
    try {
      await navigator.clipboard.writeText(text);
      if (revision === previewRevision && copyStatus) copyStatus.textContent = '已复制。请在 BC 商品行第一格（Type）粘贴并核对。';
      if (revision === previewRevision && nextStep) nextStep.textContent = '第 3 步：在 BC 商品行 Type 列粘贴，核对行数、数量、单位和收货地址。';
    } catch (err) {
      if (revision === previewRevision && copyStatus) copyStatus.textContent = '浏览器未允许自动复制。请展开六列内容手动选择并复制。';
    } finally {
      if (revision === previewRevision && paste.value === text) copy.disabled = false;
    }
  });
})();
