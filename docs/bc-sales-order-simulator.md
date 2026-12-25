# Roxy Catalog 自动创建 Sales Order 模拟

使用 Node.js 22 启动模拟版。页面只监听当前电脑的 `127.0.0.1`，用 SQLite 保存模拟订单。

```sh
node order-simulator/server.cjs
```

打开 [本地模拟版](http://127.0.0.1:8765/)。首次加载预置模拟客户、Ship-to 和五个目录 SKU。在购物车点 **创建模拟 Sales Order**，页面返回 `SIM-000001` 一类的编号和草稿状态。当前回执由模拟后台生成，BC 不参与。

- 后台先按模拟客户、Ship-to、SKU、单位、数量校验全部内容，再一次保存单头和商品行。任何一行失败都会拒绝整张单。
- 已提交的购物车内容在浏览器保留请求编号。刷新或另开标签页后提交同一份内容，会返回原编号。后台按请求编号去重，同一个编号配上不同内容会报冲突。
- 模拟版用购物车内容复用请求编号，因此同一浏览器无法用完全相同的内容模拟两张不同订单。正式接入需要使用用户或上游系统提供的订单请求标识，允许合法的重复采购。
- 可向启动命令传入数据库文件路径和端口，便于隔离不同的模拟运行。默认数据库在 `order-simulator/orders.sqlite`。

## Sandbox 只读观察

在 Roxy_UAT 中，标准 Web Client 的 Sales Orders 列表页 9305 可用 View 模式打开。只读查看了 Production 现有 Sales Quote 的 Lines，发现当前布局在 Description 后、Quantity 前显示 Variant Code。这说明当前网格和历史验证时采用的六列模板存在可见列差异。历史结果仍限于当时的报价单和布局。

## IT 批准后的 Sandbox 接入

1. 确认公司允许的数据入口，使用企业托管服务或 Power Automate 中已批准的 BC 连接器。由 IT 在 Sandbox 配置公司范围和最小权限。使用公司指定的业务规则决定是否需要 Variant、Ship-to、Location 或客户采购单号。
2. 先用授权的只读接口核对客户、Item、单位和地址。确认标准 Sales Order API 能满足公司仍在使用的字段，尤其是 Ship-to Code 和可能必填的 Variant。缺少字段时，请 IT 确认获准的扩展或映射。
3. 写入前在 Sandbox 单独核对如何原子地创建单头与商品行。微软支持 OData transactional $batch，但事务边界受 AL 代码提交影响。在授权验收中让最后一行失败，再读取核对是否出现部分订单。不能确认时，不把该写入路径用于自动下单。
4. 后台将业务请求编号与 BC 订单编号持久关联。发生超时或服务重启时，先根据可唯一匹配的标识对账，再决定能否重试。仅凭相同购物车内容或普通 External Document No. 无法保证唯一性。
5. 通过 Sandbox 写入验收后，再单独审批生产接入。自动流程的完成状态是已创建订单并取得回执，审批、Release 和 Post 有各自的业务流程。

[Sales Order API](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/api-reference/v2.0/api/dynamics_salesorder_create) · [Sales Order Lines API](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/api-reference/v2.0/api/dynamics_salesorderline_create) · [Transactional batch](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/webservices/use-odata-batch) · [服务端身份验证](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/automation-apis-using-s2s-authentication) · [Power Automate 的 BC 连接器](https://learn.microsoft.com/en-us/connectors/dynamicssmbsaas/)
