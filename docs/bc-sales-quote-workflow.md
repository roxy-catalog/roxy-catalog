# Roxy Catalog → Business Central Sales Quote

## 首次配置

1. 在公司允许的浏览器打开 [Roxy 分支预览](https://raw.githack.com/roxy-catalog/roxy-catalog/feature/bc-order-preview-safe/index.html)。
2. 选好客户和商品，在购物车点 **准备 BC 报价单**。展开 **配置 BC 报价单入口**，粘贴从 BC 地址栏复制的公司网页链接，再点 **保存入口**。
3. 点 **打开 BC Sales Quotes**，在新标签页核对公司和环境。入口指向 Sales Quotes 列表（标准页 9300、View 模式）。链接只保留环境路径、tenant 和 company。浏览器会在当前站点保存入口，**清除入口**可移除它。共享电脑上可改用 BC 的 **Alt+Q → Sales Quotes** 或公司已有的收藏夹。

- 如直接链接被租户策略、角色权限或定制页面限制，使用 **Alt+Q → Sales Quotes**。BC 的角色中心也可以收藏此入口。[Web client URL](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-web-client-urls) · [Sales Quotes 页面](https://learn.microsoft.com/en-us/dynamics365/business-central/application/base-application/page/microsoft.sales.document.sales-quotes) · [角色中心收藏](https://learn.microsoft.com/en-us/dynamics365/business-central/ui-bookmarks)
- 分支预览由第三方公共 CDN 提供。涉及公司数据的使用遵循企业对网站、浏览器和剪贴板的规定，配置输入框只接受 BC 网页地址。

## 每张报价单

1. 在 Roxy 确认客户、SKU、数量和单位，点 **准备 BC 报价单 → 复制客户编号**。如果已经在 BC 打开了 Sales Quotes，可直接切换标签页。
2. 在公司允许操作的 Sales Quote 页面，用 **Customer** 字段粘贴并选择对应客户。核对客户编号与收货地址。有 Ship-to Code 时，用预览中的代码复核。
3. 切回 Roxy，点 **复制六列商品行**。在 BC 报价单行网格中，从第一条空白行的第一格 **Type** 按 **Ctrl+V**。六列顺序是 Type、空列、No.、空列、Quantity、Unit of Measure Code，且没有表头。
4. 按预览核对行数、逐行 SKU、数量、单位、价格和折扣。如果部分行已写入，先查清哪些行成功，再决定如何处理剩余行，避免整批重贴造成重复。

剪贴板权限被拒绝时，Roxy 会选中客户编号或展开并选中六列文本。按 **Ctrl+C** 后切回 BC 粘贴。如果 BC 当前角色的网格列与六列不一致，先核对公司允许的布局。无法对齐时，按预览逐行录入 **Item No.、Quantity 和 UOM**。BC 的批量粘贴要求列数和顺序完全对应，并会校验各行。[Microsoft 的报价单流程](https://learn.microsoft.com/en-us/dynamics365/business-central/sales-how-make-offers) · [复制粘贴说明](https://learn.microsoft.com/en-us/dynamics365/business-central/faq-copy-paste)

## 验证范围

- 最近一次在 Production 只读查看现有报价单时，行网格显示 **Variant Code** 位于 Description 和 Quantity 之间。使用六列模板前，请核对当前角色和页面的实际列顺序。该次检查没有执行粘贴。

- 用户已在 Production Sales Quote 完成一次五行 TSV 粘贴，确认 SKU、数量和单位匹配。本次使用模拟客户和实际目录 SKU 测试 Catalog。公司页面的入口、权限及导航仍需在已登录会话中只读确认。
- CI 在 Chromium 运行完整 Catalog 页面，覆盖原购物车导出、五行 TSV、客户号、导航地址和剪贴板拒绝后的选择。外部请求被测试拦截。第三方 CDN 的缓存和可达性独立检查。
- 该流程停在报价单核对。打开列表与粘贴是两种操作，BC 填写需要用户在获准的环境操作，并可能自动保存。验收时仅用导航做只读检查。Sales Order 粘贴兼容性仍待确认，参见 [Sandbox 验证说明](bc-sales-order-paste-validation.md)。

## 公司批准后可评估的集成

BC 的 API v2.0 提供 Sales Quote 和行资源。企业可用已批准的 BC 连接器或后端服务，先在 Sandbox 只读核对客户、Item 和 UOM。创建报价单及行需要明确的写入授权、环境和公司限制、重复提交保护，以及行写入失败时的核对和恢复流程。公共 Catalog 当前只通过浏览器提供链接和剪贴板内容。[BC Power Automate 连接器](https://learn.microsoft.com/en-us/connectors/dynamicssmbsaas/) · [Sales Quote API](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/api-reference/v2.0/api/dynamics_salesquote_create) · [Sales Quote Lines API](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/api-reference/v2.0/api/dynamics_salesquoteline_create)
