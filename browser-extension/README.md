# Roxy → BC 报价单扩展

Chrome Manifest V3。扩展读取现有 Roxy 购物车，并在用户主动确认后，把商品添加到生产环境的 **Sales Quote Q00000109**。填写只使用 BC 报价单的 Lines 网格。每次启动前核对购物车和报价单的客户编号。

## 安装或更新

在公司允许安装扩展的 Chrome 或 Edge 中，打开 `chrome://extensions` 或 `edge://extensions`，选「加载已解压的扩展程序」，指向当前测试分支的 `browser-extension/`。更新时在同一个目录同步功能分支，再点现有扩展卡片的「重新加载」。已安装的扩展无需删除、重装或手工复制购物车 JSON。如果部署由 IT 管理，使用公司批准的分发方式。

Catalog 页面需包含扩展交接功能。可以用 [功能分支 Catalog](https://raw.githack.com/roxy-catalog/roxy-catalog/feature/bc-order-preview-safe/index.html)。如果 CDN 仍缓存旧网页，打开 PR 当前提交的固定预览。

## 使用与首次实机验收

1. 在 Catalog 准备购物车。首次用报价单中尚未存在、且 BC 已知可用的一个 SKU。数量先用 1，单位选该商品在 BC 确认有效的单位。也可用开发者区只读复查 `101001A` 在 BC 下拉中的精确匹配。已保存的 `106102A` 留在原行。
2. 点扩展图标并读取购物车。切到 **Production → Sales Quote Q00000109**，保持该标签页和窗口在前台，确认 Lines 网格可编辑，再打开扩展。只开一个 Catalog 时，也可直接在 BC 的扩展面板读购物车。
3. 核对预览行，保留「只填购物车第一行」，勾选生产报价单确认，再点「开始自动填写」。等待期间保持标签页可见。如果扩展面板占用焦点，它会关闭并短暂等待 BC 回到前台后开始。重新打开面板可查看进度或请求停止。
4. 成功时在 BC 查看新行的 No.、Description、Quantity 和 Unit of Measure Code，并核对已保存状态。重新打开报价单后再核对该行和原来的 `106102A`。确认第一行行为后再使用不同 SKU 验收批量填写。
5. 失败时查看当前 SKU、阶段、错误码和可能已经写入的 SKU。先检查 BC 实际保存了哪些字段。已尝试的 SKU 在当前扩展中保留防重记录，后续再次填写会被拦住。人工核对时请勿盲目重复粘贴整批。

## 校验与安全边界

- 按表头定位 Type、No.、Description、Quantity 和 Unit of Measure Code。一次确认只绑定一个 BC 文档及 iframe。切换标签页、页面变化、失去前台、直接操作 BC 网格或发现校验错误时停止。
- 从已有商品之后的空白行开始。商品下拉必须有唯一精确匹配。点击之后还要确认相应 No.、新描述、默认单位和下拉关闭。单位有变化时也要精确匹配。数量必须在离开该行后从只读单元格读回，随后才开始下一行。
- BC 可能自动保存部分更改。停止不会删除已写入的字段。扩展的自动操作仅限于报价单商品行。不执行 Make Order、Make Invoice、Release 或任何最终业务动作。
- 「开发者诊断与手动导出」保留结构检查、精确匹配检查和原六列文本导出。生产填写使用主按钮的同一套保护。诊断用于读取结构，部分按钮会在页面上高亮目标。
- 此版本已使用真实打包的 MV3 扩展与模拟 BC iframe 测试。真实 BC 是否接受合成鼠标事件、单位下拉的具体结构，以及保存后重新打开能否读回，仍需按上面的实机步骤确认。

[Chrome 文档级消息路由](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-sendMessage)
