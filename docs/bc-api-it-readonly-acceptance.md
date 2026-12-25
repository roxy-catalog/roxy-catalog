# BC API 真实连接验收：IT 最小授权清单

> 状态：**待公司批准和配置**。本文件不是授权申请的批准记录，也不代表真实 API 已连通。

## 目标与边界

首轮只读访问 **Production** 中已存在的 Sales Quote `Q00000109`，取得单头、客户编号及商品行，并核对结果。**不得创建、修改、Release、Post 或 Make Order**。不需要在公司 Windows 电脑安装程序；由公司批准的服务器或自动化运行环境执行连接器。

## 请 IT 确认的内容

1. 是否批准以 Microsoft Entra **服务主体（service-to-service）** 调用 Business Central Online 标准 API v2.0？谁负责应用注册、密钥托管、授权撤销及审计？
2. 指定的租户 ID、BC 环境名称（首轮为 `Production`）、BC Company GUID、Entra Client ID。以上 ID 可以通过安全的内部配置渠道提供；**Client Secret 不要发送到聊天、GitHub、网页前端或 PR**。
3. 在 Entra 为服务应用配置适当的 BC API 应用权限，并在 BC **Microsoft Entra Applications** 页面启用对应应用、分配仅满足读取 Quote 和 Quote Lines 所需的权限集及公司范围。实际权限集名称以贵司 BC 版本和管理策略为准；由管理员验证最小权限。
4. 将 `ROXY_BC_CLIENT_SECRET` 通过企业批准的密钥管理注入服务进程。确认凭据轮换、日志脱敏、运行主机和网络访问策略。
5. 确认 `Q00000109` 在目标公司仍存在、允许读取；如果当前 Quote 商品行为空，请另外指定一张**已有商品行**的 Quote 做只读核对。
6. 如果公司不批准服务主体 API，明确可用的替代方案（经批准的 Power Automate / BC 内置扩展 / 继续六列粘贴）；不要通过浏览器脚本绕过 IT 限制。

## 验收顺序（由获准运行环境执行）

先在服务端设置五项环境变量（不要将密钥写进命令历史、脚本仓库或前端）：

| 变量 | 用途 |
| --- | --- |
| `ROXY_BC_TENANT_ID` | Entra 租户 GUID |
| `ROXY_BC_ENVIRONMENT` | `Production` |
| `ROXY_BC_COMPANY_ID` | BC Company GUID，**不是公司显示名称** |
| `ROXY_BC_CLIENT_ID` | Entra 应用 GUID |
| `ROXY_BC_CLIENT_SECRET` | 密钥管理注入的 Secret |

1. **离线检查：** `node bc-integration/cli.cjs check-config quote`。检查输出仅说明变量格式基本有效，**不验证权限、不联网**。
2. **真实只读检查：** `node bc-integration/cli.cjs inspect quote Q00000109`。连接器将获取 Entra token，并仅向 BC 发送 GET 请求；token 请求是 POST 到 Microsoft 登录服务，**不是 BC 写入**。
3. 在 BC 网页人工对照单号、客户编号、商品行 SKU、数量和单位。记录结果，不复制 access token、Secret 或含敏感数据的完整日志。
4. 若出现 401/403，交给 IT 检查应用授权、启用状态、公司范围和权限集；若出现 404，核对环境、Company GUID、单号及 API 资源可见性。**不要**为排障临时扩大到写入权限。

## 验收完成标准

- [ ] IT 明确批准应用、运行环境和只读权限
- [ ] 离线配置检查通过
- [ ] 真实 Production Quote API 读取成功
- [ ] 网页与 API 的客户及商品行逐行核对一致（若原单无行，另选有行的单据）
- [ ] 无 BC 写入请求、无密钥泄露
- [ ] 记录时间、环境、单号和脱敏结果

## 后续 Sandbox 写入（**不在本次授权范围**）

必须另行获得真实 API 写入授权，并使用可以保存 Quantity 的 Sandbox。现有 Roxy_UAT 测试单 `S00606828` 曾因自定义表 `50003 – Restrictions by Quantity Setup` 权限不足无法保存数量，不能视为整单验收成功。写入前还要确认 External Document No. 是否可用于 `RX-` 关联号，以及 Ship-to、Variant、Location 的业务字段映射。

## 代码和测试

- 开发分支：`feature/bc-order-preview-safe`
- PR： https://github.com/roxy-catalog/roxy-catalog/pull/1
- 接入说明：`docs/bc-api-connection.md`
- GitHub Actions 仅验证模拟 BC 接口，不代表真实连接成功。
