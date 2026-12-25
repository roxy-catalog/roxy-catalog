# Roxy Catalog 自动创建 Sales Order 模拟

使用 Node.js 22 启动模拟版。页面只监听当前电脑的 `127.0.0.1`，用 SQLite 保存模拟订单。

```sh
node order-simulator/server.cjs
```

打开 [本地模拟版](http://127.0.0.1:8765/)。首次加载预置模拟客户、Ship-to 和五个目录 SKU。在购物车点 **创建模拟 Sales Order**，页面返回 `SIM-000001` 一类的编号和草稿状态。当前回执由模拟后台生成，BC 不参与。

- 后台先按模拟客户、Ship-to、SKU、单位、数量校验全部内容，再一次保存模拟单头和商品行。任何一行失败都会拒绝整张单。订单提交日志与模拟订单分别保存。
- 已提交的购物车内容在浏览器保留请求编号。刷新或另开标签页后提交同一份内容，会返回原编号。后台按请求编号去重，同一个编号配上不同内容会报冲突。
- 模拟版用购物车内容复用请求编号，因此同一浏览器无法用完全相同的内容模拟两张不同订单。正式接入需要使用用户或上游系统提供的订单请求标识，允许合法的重复采购。
- 可向启动命令传入数据库文件路径和端口，便于隔离不同的模拟运行。默认数据库在 `order-simulator/orders.sqlite`。

## 模拟下游已建单但回执丢失

用不同端口和数据库启动一份故障演示。

```sh
ROXY_SIMULATOR_LOSE_FIRST_RECEIPT=1 node order-simulator/server.cjs /tmp/roxy-timeout-demo.sqlite 8766
```

打开 [故障演示](http://127.0.0.1:8766/)。本次进程启动后，第一笔新请求会先保存模拟订单，再模拟回执超时。浏览器会自动用原请求编号查询，随后显示 **已找到模拟订单**。重启服务后也能恢复原编号。

- 查询成功且订单内容匹配时，回传原订单。暂未找到时保留待核对状态，同一个请求仅继续查询，后台不会再次建单。
- 如果找到的单据和请求内容不符，页面显示需核对。上一笔请求结果未知时，页面不会把修改过的购物车作为新订单送出。
- 若查询和最初的提交都未到达本地服务，提交相同购物车可以携带原请求编号再发起一次。服务端以持久化唯一键决定该编号是否已有提交记录。
- 模拟系统能按请求编号读取订单。公司 BC 接入还需要一种能可靠唯一匹配的查询方式，并在 Sandbox 验证回执丢失、查无记录、响应延迟和部分写入。

## Sandbox 只读观察

在 Roxy_UAT 中，标准 Web Client 的 Sales Orders 列表页 9305 可用 View 模式打开。只读查看了 Production 现有 Sales Quote 的 Lines，发现当前布局在 Description 后、Quantity 前显示 Variant Code。这说明当前网格和历史验证时采用的六列模板存在可见列差异。历史结果仍限于当时的报价单和布局。

## IT 批准后的 Sandbox 接入

1. 确认公司允许的数据入口，使用企业托管服务或 Power Automate 中已批准的 BC 连接器。由 IT 在 Sandbox 配置公司范围和最小权限。使用公司指定的业务规则决定是否需要 Variant、Ship-to、Location 或客户采购单号。
2. 先用授权的只读接口核对客户、Item、单位和地址。确认标准 Sales Order API 能满足公司仍在使用的字段，尤其是 Ship-to Code 和可能必填的 Variant。缺少字段时，请 IT 确认获准的扩展或映射。
3. 写入前在 Sandbox 单独核对如何原子地创建单头与商品行。微软支持 OData transactional $batch，但事务边界受 AL 代码提交影响。在授权验收中让最后一行失败，再读取核对是否出现部分订单。不能确认时，不把该写入路径用于自动下单。
4. 后台将业务请求编号与 BC 订单编号持久关联。发生超时或服务重启时，先根据可唯一匹配的标识对账，再决定能否重试。仅凭相同购物车内容或普通 External Document No. 无法保证唯一性。
5. 通过 Sandbox 写入验收后，再单独审批生产接入。自动流程的完成状态是已创建订单并取得回执，审批、Release 和 Post 有各自的业务流程。

[Sales Order API](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/api-reference/v2.0/api/dynamics_salesorder_create) · [Sales Order Lines API](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/api-reference/v2.0/api/dynamics_salesorderline_create) · [Transactional batch](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/webservices/use-odata-batch) · [服务端身份验证](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/automation-apis-using-s2s-authentication) · [Power Automate 的 BC 连接器](https://learn.microsoft.com/en-us/connectors/dynamicssmbsaas/)

微软分别说明了限流和超时的处理。单据写入结果未知时，先核对原请求，再决定是否重试写入。 [Business Central API 限制](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/api-reference/v2.0/dynamics-rate-limits)
