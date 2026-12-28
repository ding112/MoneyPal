# dsh-moneypal

MoneyPal 的 DSH Web 插件。它为当前账本工作区提供六个只读财务工具、一个受确认保护的记账工具、一个受确认保护的账本初始化工具，以及原生资产负债概览抽屉。

## 安装

使用 DSH `0.4.0-rc.1` 或更新版本的 Web profile，并准备可用的 MoneyPal 运行时。使用更早版本时，请先升级 DSH。DSH `0.2.x` 用户也可以继续使用 MoneyPal `1.1.0`。

通过 npm 运行 DSH `0.4.0-rc.1` 时，Node.js 版本需符合 `^24.22.3 || >=26.13.1`。MoneyPal 的独立命令需要 Node.js 22.18 或更新版本。[DSH npm 包版本要求](https://registry.npmjs.org/@deepseek-ai%2Fdsh/0.4.0-rc.1)

```bash
dsh plugin --profile web add dsh-moneypal
```

预设随插件 bundle 自动注册。在新会话中选择 MoneyPal；如宿主提示需要重启，按提示操作。

在 `dsh-market` 中点击 MoneyPal 卡片安装的是 npm 已发布包 `dsh-moneypal`，版本跟随 registry 的 `latest` 标签。本目录（`packages/dsh-moneypal/`）供市场目录发现包名与 `cordis.patch.yml`，不是已构建的安装目录；从本地源码安装请先 `npm run build`，再安装 `dist/packages/dsh-moneypal`。

## 卸载

移除插件 bundle：

```bash
dsh plugin --profile web remove dsh-moneypal
```

移除后，预设从新会话列表中移除。旧版遗留的 `.agent-presets/dsh-moneypal` 目录会被新版 DSH 忽略，本插件不会自动删除。共享 MoneyPal 运行时不会随 bundle 移除。

## 初始化账本

```bash
dsh plugin --profile web exec dsh-moneypal init /path/to/ledger-workspace
```

插件只读取当前 DSH 会话挂载的账本工作区，正式写入前必须由根 Agent 展示完整交易并获得人的明确确认。

根 Agent 也可在 DSH Web 中调用 `finance_initialize_ledger` 初始化当前挂载工作区。工具使用服务器本地当前年份，展示固定账户和将创建的文件后请求确认；子 Agent 无权调用，已有 `default/` 时拒绝覆盖。
