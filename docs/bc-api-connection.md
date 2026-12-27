# Roxy → Business Central API

这个接入层使用 BC Online 标准 API v2.0。Quote 和 Order 走相同的提交、回执与防重流程，通过配置选择资源类型。公开 Catalog 仍使用原有购物车和导出，BC 写入入口只由独立的本机接入服务提供。

## 正式版 Quote 只读验收

在公司批准的运行环境中安装或使用 Node.js 22。由 IT 指定 Microsoft Entra 服务应用，在 BC 内分配目标公司与 Quote 单头及行的读取权限。把凭据通过企业的密钥配置注入进程。连接器需要以下设置。

| 变量 | 内容 |
| --- | --- |
| `ROXY_BC_TENANT_ID` | Microsoft Entra 租户 GUID |
| `ROXY_BC_ENVIRONMENT` | BC 环境名称，例如 `Production` |
| `ROXY_BC_COMPANY_ID` | BC 公司 GUID，可由获准的 BC API 用户从公司清单取得 |
| `ROXY_BC_CLIENT_ID` | Microsoft Entra 应用 GUID |
| `ROXY_BC_CLIENT_SECRET` | 企业密钥配置提供的应用密钥 |

在尝试连接真实 BC 之前，可先运行**完全离线的配置检查**：

```sh
node bc-integration/cli.cjs check-config quote
```

只显示各变量是否已配置且格式基本有效，不输出租户、公司、Client ID 或密钥的实际值；不请求令牌、不访问 BC。此检查通过**不代表** Entra 应用已获授权或 BC API 已连通。缺少配置时请联系公司 IT 通过批准的密钥管理和运行环境提供，不要将密钥粘贴到聊天、浏览器或仓库。

对已存在的 Quote 运行以下命令，读回单头、客户和全部商品行。将示例编号换成待核对的实际编号。BC 请求只使用 GET。

```sh
node bc-integration/cli.cjs inspect quote Q-DEMO-001
```

[Entra 服务对服务认证](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/automation-apis-using-s2s-authentication) · [BC API 地址](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/webservices/api-endpoint-structure) · [读取 Sales Quote](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/api-reference/v2.0/api/dynamics_salesquote_get)

## 获准写入后的 Sandbox 购物车

使用 IT 指定的 Sandbox 服务器配置，设置 `ROXY_BC_WRITE_SANDBOX` 为此次获准写入的环境名称，并与 `ROXY_BC_ENVIRONMENT` 完全一致。连接服务拒绝 Production 写入。

```sh
node bc-integration/cli.cjs serve quote /path/to/private/bc-quotes.sqlite
node bc-integration/cli.cjs serve order /path/to/private/bc-orders.sqlite
```

两行命令按本次验收要用的单据类型选一行。访问 [接入版 Catalog](http://127.0.0.1:8767/)，在购物车核对客户后，点 **创建 BC Sales Quote** 或 **创建 BC Sales Order**。持久化数据库在服务端，绑定于指定的租户、环境、公司和单据类型。公司若需让其他电脑访问，应由 IT 提供该主机的认证入口和网络控制。

1. 后台检查客户和 SKU 是否存在、是否冻结。BC 在创建整单时校验单位、数量及租户业务规则。
2. 单头和商品行使用一次嵌套 POST，分别使用标准 `salesQuotes`、`salesQuoteLines` 或 `salesOrders`、`salesOrderLines`。没有分开追加行的自动回退。租户扩展对写入和回滚的影响由 Sandbox 验收确认。
3. 使用请求编号生成 `RX-` 引用，写入 BC 的 External Document No.，并完成读回核对。验收前须由业务确认该字段可用于集成关联。如果需要保留客户 PO 号，应使用公司批准的独立关联字段和 API。普通 External Document No. 本身不具有全局唯一约束。
4. 核对读回的客户、行数、逐行 SKU、数量、单位和已配置地址。查到多个匹配、仅保存部分行或数量不一致时进入待核对。同一请求在持久化记录中保留原编号，结果未知时查询原单。只在读回匹配后显示 BC 单据号。

使用默认地址时，将购物车 Ship-to Code 留空，BC 按客户设置带出地址。指定 Ship-to Code 时，标准 API 接收地址字段。需要 IT 通过 `ROXY_BC_SHIP_TO_MAP_FILE` 提供客户与地址代码的映射，例如：

```json
{
  "DEMO-CUSTOMER": {
    "DEMO-STORE": {
      "shipToName": "Example Receiving",
      "shipToAddressLine1": "123 Example Road",
      "shipToCity": "Example City",
      "shipToPostCode": "10000",
      "shipToCountry": "US"
    }
  }
}
```

连接器会读回并核对映射地址。若公司业务逻辑必须写入原生 Ship-to Code、指定 Variant 或 Location，由 IT 确认可用的自定义 API 和业务规则后再启用相应订单。接入层当前只创建 Quote 或 Order 草稿。

[Sales Quote API](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/api-reference/v2.0/api/dynamics_salesquote_create) · [Sales Order API](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/api-reference/v2.0/api/dynamics_salesorder_create) · [嵌套创建机制](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-develop-custom-api) · [Sales Order API 源码](https://github.com/microsoft/ALAppExtensions/blob/main/Apps/W1/APIV2/app/src/pages/APIV2SalesOrders.Page.al)

## 测试边界

契约测试和 Chromium 通过模拟 HTTP 服务运行 Entra 获取令牌、标准 BC 请求、分页读取和回执核对。没有在真实 BC 上发送契约测试请求。正式版 Quote 的只读验证等待公司授权的应用配置。真实 Sandbox 的整单写入和行级验证还需在允许保存数量的环境完成。
