# Roxy 产品查询（GitHub Pages + Siri）

用手机对 Siri 说产品名，Safari 打开产品卡：大图、SKU、规格、二维码。

## 1. 上传到 GitHub

1. 打开 https://github.com/new
2. Repository name 填：`roxy-catalog`
3. Public
4. 不要勾选 Add README（本地已有文件）
5. Create repository

在仓库页点 **Add file → Upload files**，把本文件夹里的文件全部上传：

- `index.html`（必须，网站首页）
- `.nojekyll`（让 GitHub 原样发布页面）
- `README.md`（可选）

点 **Commit changes**。

## 2. 打开 GitHub Pages

1. 仓库页：**Settings → Pages**
2. Branch 选 `main`（或 `master`），目录选 `/ (root)`
3. Save
4. 等 30–60 秒，刷新本页，会出现地址：

```
https://你的用户名.github.io/roxy-catalog/
```

电脑浏览器打开试：

```
https://你的用户名.github.io/roxy-catalog/?q=lemon
https://你的用户名.github.io/roxy-catalog/?q=116812A
https://你的用户名.github.io/roxy-catalog/?q=柠檬
```

能看到图和卡片，再绑 Siri。

## 3. iPhone 快捷指令

1. 打开「快捷指令」→ 新快捷指令，名称：`查产品`
2. 添加 **询问**，问题：`要查哪个产品？`
3. 添加 **URL**，内容为（换成你的用户名）：

```
https://你的用户名.github.io/roxy-catalog/?q=
```

然后把「询问结果」接到 `q=` 后面。

4. 添加 **打开 URL**
5. 右上角 ⓘ → **添加到 Siri**，短语：`查产品`

说：嘿 Siri，查产品 → lemon

## 4. 目录更新后

重新导出 Catalog Machine CSV，运行：

```bash
python3 convert_catalog.py catalogmachine.csv --out ./out
```

用新的页面覆盖仓库里的 `index.html`，再 Commit。Pages 一两分钟后自动更新。

## Business Central 报价单测试分支

[Sales Quote 浏览器操作与验收说明](docs/bc-sales-quote-workflow.md) · [独立分支预览](https://raw.githack.com/roxy-catalog/roxy-catalog/feature/bc-order-preview-safe/index.html)

使用 Node.js 22 和 Playwright 1.58.2 运行与 CI 对应的本地检查。

```bash
node --check bc-order-preview.js
node --test tests/*.test.cjs
npm install --no-save --no-package-lock playwright@1.58.2
npx playwright install chromium
node tests/bc-order-preview.browser.cjs
node tests/order-simulator.browser.cjs
node tests/bc-integration.browser.cjs
node tests/bc-extension.browser.cjs
```

[本地 Sales Order 自动下单模拟](docs/bc-sales-order-simulator.md)包含启动指令与 Sandbox 验收条件。

[BC API 接入与正式 Quote 只读验收](docs/bc-api-connection.md)包含 Entra 设置、命令和 Sandbox 购物车入口。

[Roxy → BC 报价单扩展](browser-extension/README.md)提供安装、更新和首次实机验收步骤。
