/* DSH Web lazy CommonJS 工厂（独立账户页：sidebar.panellist 入口 + main 主区面板，接替会话标题栏余额入口与抽屉）。
 * 分层：文案与 locale 注册 → 展示组件（纯函数，状态与文案经 props 注入）→ 样式安装 → DSH 接入（apply）。
 * 业务状态由编译后的 AccountsController 单点管理；样式来自 src/client.css。
 * 文案注册到宿主 LocaleRuntime（@deepseek-ai/dsh-client-locale 0.1.2-rc.1 已核验：
 * ctx.provide("locale")、register(ns, {zh, en}) 返回 disposer、bind(ns) 返回实时翻译函数、
 * 查找链 ns → common → key；locale id 仅 zh/en，zh 为 key 基准）。 */
window.__ModuleLoader__.load({ id: "dsh-moneypal", factory: (require) => {
  const module = { exports: {} }; const React = require("react");
  const runtime = (() => { const exports = {}; const module = { exports }; /*__CLIENT_RUNTIME__*/ return module.exports; })();

  /* ═══ 文案：单一来源字典，注册到宿主 locale 命名空间，跟随宿主语言切换 ═══ */
  const LOCALE_NS = "dsh-moneypal.accounts";
  const ZH = {
    "asset.title": "资产分布",
    "asset.total": "正余额合计",
    "overview.netWorth": "净资产",
    "overview.currency": "统计币种",
    "overview.netScope": "全账本 · 仅统计 {commodity} 余额",
    "overview.netBreakdown": "查看净资产构成",
    "overview.overdrafts": "资产账户透支",
    "overview.debtEffect": "负债对净资产的影响",
    "account.excludeFromAssets": "从资产分布排除",
    "account.includeInAssets": "重新纳入资产分布",
    "account.excludedFromAssets": "已从资产分布排除",
    "account.includedInAssets": "已纳入资产分布",
    "spend.thisMonth": "本月净支出",
    "comparison.netNegative": "上期净资产为负",
    "asset.bar": "横向构成条",
    "asset.chartMode": "图表样式",
    "spend.categories": "支出类目",
    "spend.compareDetails": "查看支出对比",
    "spend.viewCategories": "查看支出类目",
    "asset.map": "矩形地图",
    "asset.ring": "环形图",
    "asset.filter": "筛选账户",
    "asset.excluded": "已排除 {count} 个账户",
    "asset.empty": "当前范围内没有正余额账户",
    "asset.distributionScope": "按所选单位统计纳入账户的正余额。",
    "asset.accountScope": "打开账户可查看该账户所有单位的流水。",
    "comparison.asset": "较上月末",
    "comparison.spend.current": "较上月同期",
    "comparison.spend.historical": "较上月",
    "comparison.loading": "正在读取上期数据…",
    "comparison.unavailable": "上期数据不可用",
    "comparison.retry": "重试{label}",
    "comparison.current": "本期 {period}",
    "comparison.previous": "上期 {period}",
    "comparison.rate": "（{rate}）",
    "comparison.zero": "上期为零",
    "comparison.negative": "上期为净退款",
    "panel.title": "恰恰账本",
    "page.asOf": "余额截至 {date}",
    "page.switchLedger": "切换账本",
    "page.refresh": "刷新余额",
    "page.refreshTransactions": "刷新流水",
    "page.recheck": "重新检测账本",
    "tab.overview": "账户总览",
    "spend.title": "月度净支出",
    "spend.month": "月份",
    "spend.loading": "正在读取月度支出…",
    "spend.empty": "该月没有净支出。",
    "spend.error": "暂时无法读取月度支出。",
    "spend.retry": "重试读取支出",
    "spend.failedAt": "暂时无法读取月度支出，显示 {time} 的数据。",
    "spend.pending": "退款到账 · {count} 笔",
    "spend.pendingExplanation": "以下退款未关联原消费，仅显示到账，不冲减支出。",
    "spend.pendingLoading": "正在读取退款到账记录…",
    "spend.pendingError": "暂时无法读取退款到账记录。",
    "spend.pendingEmpty": "这一页没有退款到账记录。",
    "spend.category.direct": "本类目直接记账",
    "spend.category.open": "查看 {account} 的流水",
    "spend.category.period": "消费归属月份 {month}",
    "spend.category.back": "返回账户总览",
    "spend.category.effect": "归属此类目的金额",
    "spend.category.empty": "没有此类目的流水",
    "spend.chart.scope": "占比按正净额类目合计计算。",
    "spend.chart.noPositive": "无正净额类目，占比不适用。",
    "spend.chart.excludedShare": "不参与占比",
    "spend.chart.denominator": "占比按正净额类目合计 {amount} 计算。",
    "spend.category.refund": "退款 · 冲减 {month} 消费",
    "transactions.transfer": "资金划转",
    "transactions.transfer.route": "{from} → {to}",
    "tab.transactions": "资金明细",
    "group.assets": "资产",
    "group.liabilities": "负债与透支",
    "group.count": "{count} 个账户",
    "total.assets": "资产合计",
    "total.liabilities": "负债合计",
    "debt.displayNote": "按应还净额展示",
    "debt.overpaid": "{count} 个账户存在溢缴款",
    "warn.overdrawn": "已透支",
    "warn.overpaid": "溢缴款 · 已多还",
    "loading.note": "正在读取账户余额…",
    "empty.title": "暂无账户余额",
    "empty.description": "当前账本没有非零的资产或负债余额。",
    "zero.title": "尚未发现可用账本",
    "zero.description": "请在 DSH 登记账本工作区，或在对应工作区完成初始化。若已有账本，请检查目录和读取权限，然后重新检测。",
    "error.title": "暂时无法读取余额",
    "error.fallback": "请检查账本状态，然后刷新余额。",
    "action.refresh": "刷新余额",
    "action.retry": "重试",
    "banner.failedWithTime": "刷新失败，显示 {time} 的余额",
    "banner.failedNoTime": "刷新失败，显示的余额可能已过期。",
    "banner.pending": "余额可能已过期，正在获取最新数据。",
    "footer.refreshFailed": "刷新失败",
    "footer.refreshing": "正在刷新…",
    "footer.waitingLedger": "等待账本响应",
    "footer.checkingLedgers": "正在检测账本…",
    "footer.stale": "余额待更新",
    "footer.noData": "暂无余额数据",
    "footer.updated": "余额已更新",
    "footer.updatedAt": "{time} 更新",
    "footer.lastSuccess": "上次成功 {time}",
    "footer.zero": "没有可用账本",
    "footer.readingTransactions": "正在读取流水…",
    "footer.noTransactions": "区间内没有流水",
    "footer.transactionsUpdated": "流水已读取",
    "transactions.loading": "正在读取资金明细…",
    "transactions.summary.month": "{month}全账本收支",
    "transactions.summary.range": "区间全账本收支",
    "transactions.summary.currency": "仅统计 {commodity}",
    "transactions.summary.filters": "账户、类型和搜索等筛选仅影响下方流水",
    "transactions.filters.toggle": "筛选",
    "transactions.filters.clear": "清除{condition}",
    "transactions.filter.currency": "币种",
    "transactions.filter.currencyAll": "全部币种",
    "transactions.list.title": "交易流水",
    "transactions.heading": "区间收支",
    "transactions.income": "收入",
    "transactions.expense": "净支出",
    "transactions.net": "结余",
    "transactions.scope": "按交易日 · 净支出扣除退款",
    "transactions.analysis": "支出分析",
    "transactions.analysis.help": "选择类目可查看该区间的相关流水。",
    "transactions.analysis.empty": "该区间没有支出类目。",
    "transactions.comparison": "净支出较上月",
    "transactions.comparison.partial": "净支出较上月同期",
    "transactions.comparison.equal": "持平",
    "transactions.comparison.increase": "增加",
    "transactions.comparison.decrease": "减少",
    "transactions.period": "查询区间",
    "transactions.period.recent": "最近 30 天",
    "transactions.period.custom": "自定义区间",
    "transactions.period.older": "上一个月",
    "transactions.period.newer": "下一个月",
    "transactions.period.apply": "应用",
    "transactions.type": "交易类型",
    "transactions.type.all": "全部类型",
    "transactions.type.expense": "支出",
    "transactions.type.income": "收入",
    "transactions.type.refund": "退款",
    "transactions.type.transfer": "转账",
    "transactions.type.other": "其他",
    "transactions.category.clear": "清除类目",
    "transactions.count": "{count} 笔",
    "transactions.label.untitled": "（无摘要）",
    "transactions.total.caption": "整笔金额",
    "transactions.total.multi": "多商品",
    "transactions.total.postings": "查看分录",
    "transactions.postings": "原始分录（{count} 行）",
    "flow.source": "资金来源",
    "flow.destination": "资金去向",
    "flow.aria": "按金额比例绘制的资金分流",
    "flow.list.aria": "资金来源与去向",
    "flow.node.source": "来源，{account}，{amount} {commodity}",
    "flow.node.destination": "去向，{account}，{amount} {commodity}",
    "flow.node.line": "，第 {line} 行",
    "detail.branch.source": "选中来源",
    "detail.branch.destination": "选中去向",
    "detail.branch.percent": "占本笔 {percent}%",
    "detail.account.effect": "该账户的变化",
    "transactions.cost": "成本",
    "transactions.price": "价格",
    "transactions.filter.account": "账户",
    "transactions.filter.accountAll": "全部账户",
    "transactions.filter.begin": "开始日期",
    "transactions.filter.end": "结束日期",
    "transactions.filter.commodity": "商品",
    "transactions.filter.commodityAll": "全部商品",
    "transactions.filter.search": "搜索日期、商户、摘要或账户",
    "transactions.filter.searchPlaceholder": "搜索日期、摘要或账户",
    "transactions.filter.rangeInvalid": "日期无效或开始日期晚于结束日期，请修改后重试。",
    "transactions.effect.balance": "金额为该账户的本笔余额变化",
    "transactions.effect.debt": "金额为该账户应还余额的变化",
    "transactions.page.prev": "上一页",
    "transactions.page.next": "下一页",
    "transactions.page.status": "第 {page} 页",
    "transactions.empty.title": "该区间没有流水",
    "transactions.empty.description": "所选账本在该日期区间内没有流水记录。",
    "transactions.empty.filtered.title": "没有符合条件的流水",
    "transactions.empty.filtered.description": "请调整账户、日期、商品或关键字筛选。",
    "transactions.empty.clear": "清除筛选",
    "transactions.error.title": "暂时无法读取资金明细",
    "page.skipToContent": "跳到正文",
    "detail.back": "返回流水",
    "detail.title": "交易详情",
    "detail.placeholder.title": "未选择交易",
    "detail.placeholder.description": "在左侧选择一笔交易，查看资金来源与去向。",
  };
  const EN = {
    "asset.title": "Asset distribution",
    "asset.total": "Total positive balances",
    "overview.netWorth": "Net worth",
    "overview.currency": "Currency for overview",
    "overview.netScope": "Whole ledger · {commodity} balances only",
    "overview.netBreakdown": "View net worth breakdown",
    "overview.overdrafts": "Asset account overdrafts",
    "overview.debtEffect": "Liability effect on net worth",
    "account.excludeFromAssets": "Exclude from asset distribution",
    "account.includeInAssets": "Include in asset distribution again",
    "account.excludedFromAssets": "Excluded from asset distribution",
    "account.includedInAssets": "Included in asset distribution",
    "spend.thisMonth": "This month’s net spend",
    "comparison.netNegative": "Previous net worth was negative",
    "asset.bar": "Composition bar",
    "asset.chartMode": "Chart style",
    "spend.categories": "Spending categories",
    "spend.compareDetails": "View spending comparison",
    "spend.viewCategories": "View spending categories",
    "asset.map": "Treemap",
    "asset.ring": "Ring chart",
    "asset.filter": "Filter accounts",
    "asset.excluded": "Excluded accounts: {count}",
    "asset.empty": "No positive balances in this selection",
    "asset.distributionScope": "The chart shows positive balances of included accounts in the selected unit.",
    "asset.accountScope": "Open an account to see its transactions in all units.",
    "comparison.asset": "Since last month end",
    "comparison.spend.current": "Compared with the same period last month",
    "comparison.spend.historical": "Compared with last month",
    "comparison.loading": "Loading previous period…",
    "comparison.unavailable": "Previous period unavailable",
    "comparison.retry": "Retry comparison: {label}",
    "comparison.current": "Current period {period}",
    "comparison.previous": "Previous period {period}",
    "comparison.rate": "({rate})",
    "comparison.zero": "The previous period was zero",
    "comparison.negative": "The previous period had net refunds",
    "panel.title": "MoneyPal Ledger",
    "page.asOf": "Balances as of {date}",
    "page.switchLedger": "Switch ledger",
    "page.refresh": "Refresh balances",
    "page.refreshTransactions": "Refresh transactions",
    "page.recheck": "Re-check ledgers",
    "tab.overview": "Overview",
    "spend.title": "Monthly net spend",
    "spend.month": "Month",
    "spend.loading": "Reading monthly spending…",
    "spend.empty": "No net spending for this month.",
    "spend.error": "Monthly spending is temporarily unavailable.",
    "spend.retry": "Retry reading spending",
    "spend.failedAt": "Monthly spending is unavailable. Showing data from {time}.",
    "spend.pending": "Refunds received · {count}",
    "spend.pendingExplanation": "These refunds are not linked to an original purchase and do not reduce spending totals.",
    "spend.pendingLoading": "Loading refunds…",
    "spend.pendingError": "Could not load refunds.",
    "spend.pendingEmpty": "No refunds on this page.",
    "spend.category.direct": "Posted directly to this category",
    "spend.category.open": "View transactions for {account}",
    "spend.category.period": "Spending month {month}",
    "spend.category.back": "Back to overview",
    "spend.category.effect": "Amount assigned to this category",
    "spend.category.empty": "No transactions for this category",
    "spend.chart.scope": "Shares use the total of categories with positive net amounts.",
    "spend.chart.noPositive": "No categories have positive net amounts. Shares do not apply.",
    "spend.chart.excludedShare": "Excluded from shares",
    "spend.chart.denominator": "Shares are computed against the {amount} total of positive-net categories.",
    "spend.category.refund": "Refund for {month} spending",
    "transactions.transfer": "Transfer",
    "transactions.transfer.route": "{from} → {to}",
    "tab.transactions": "Transactions",
    "group.assets": "Assets",
    "group.liabilities": "Liabilities and overdrafts",
    "group.count": "Accounts: {count}",
    "total.assets": "Total assets",
    "total.liabilities": "Total liabilities",
    "debt.displayNote": "Shown as net amounts owed",
    "debt.overpaid": "Accounts with overpayments: {count}",
    "warn.overdrawn": "Overdrawn",
    "warn.overpaid": "Overpaid · refund due",
    "loading.note": "Reading account balances…",
    "empty.title": "No account balances",
    "empty.description": "The current ledger has no non-zero asset or liability balances.",
    "zero.title": "No available ledger",
    "zero.description": "Register a ledger workspace in DSH or initialize one in its workspace. If a ledger already exists, check its directory and read permissions, then re-check.",
    "error.title": "Balances unavailable",
    "error.fallback": "Check the ledger state, then refresh balances.",
    "action.refresh": "Refresh balances",
    "action.retry": "Retry",
    "banner.failedWithTime": "Refresh failed, showing balances from {time}",
    "banner.failedNoTime": "Refresh failed, the balances shown may be outdated.",
    "banner.pending": "Balances may be outdated; fetching the latest data.",
    "footer.refreshFailed": "Refresh failed",
    "footer.refreshing": "Refreshing…",
    "footer.waitingLedger": "Waiting for the ledger",
    "footer.checkingLedgers": "Checking ledgers…",
    "footer.stale": "Balances need updating",
    "footer.noData": "No balance data",
    "footer.updated": "Balances updated",
    "footer.updatedAt": "Updated {time}",
    "footer.lastSuccess": "Last success {time}",
    "footer.zero": "No available ledger",
    "footer.readingTransactions": "Reading transactions…",
    "footer.noTransactions": "No transactions in range",
    "footer.transactionsUpdated": "Transactions updated",
    "transactions.loading": "Reading transactions…",
    "transactions.summary.month": "{month} whole-ledger totals",
    "transactions.summary.range": "Whole-ledger period totals",
    "transactions.summary.currency": "{commodity} only",
    "transactions.summary.filters": "Account, type and search filters apply only to the transactions below",
    "transactions.filters.toggle": "Filters",
    "transactions.filters.clear": "Clear {condition}",
    "transactions.filter.currency": "Currency",
    "transactions.filter.currencyAll": "All currencies",
    "transactions.list.title": "Transactions",
    "transactions.heading": "Income and spending",
    "transactions.income": "Income",
    "transactions.expense": "Net spending",
    "transactions.net": "Net income",
    "transactions.scope": "By transaction date · Refunds deducted from spending",
    "transactions.analysis": "Spending analysis",
    "transactions.analysis.help": "Select a category to view its transactions in this period.",
    "transactions.analysis.empty": "There are no spending categories in this period.",
    "transactions.comparison": "Net spending vs prior month",
    "transactions.comparison.partial": "Net spending vs same period last month",
    "transactions.comparison.equal": "No change",
    "transactions.comparison.increase": "up",
    "transactions.comparison.decrease": "down",
    "transactions.period": "Date range",
    "transactions.period.recent": "Last 30 days",
    "transactions.period.custom": "Custom range",
    "transactions.period.older": "Previous month",
    "transactions.period.newer": "Next month",
    "transactions.period.apply": "Apply",
    "transactions.type": "Transaction type",
    "transactions.type.all": "All types",
    "transactions.type.expense": "Expense",
    "transactions.type.income": "Income",
    "transactions.type.refund": "Refund",
    "transactions.type.transfer": "Transfer",
    "transactions.type.other": "Other",
    "transactions.category.clear": "Clear category",
    "transactions.count": "{count} transactions",
    "transactions.label.untitled": "(no description)",
    "transactions.total.caption": "Transaction total",
    "transactions.total.multi": "Multiple commodities",
    "transactions.total.postings": "View postings",
    "transactions.postings": "Original postings ({count} lines)",
    "flow.source": "Sources",
    "flow.destination": "Destinations",
    "flow.aria": "Fund flow drawn to scale of amounts",
    "flow.list.aria": "Sources and destinations",
    "flow.node.source": "Source, {account}, {amount} {commodity}",
    "flow.node.destination": "Destination, {account}, {amount} {commodity}",
    "flow.node.line": ", line {line}",
    "detail.branch.source": "Selected source",
    "detail.branch.destination": "Selected destination",
    "detail.branch.percent": "{percent}% of this transaction",
    "detail.account.effect": "This account's change",
    "transactions.cost": "Cost",
    "transactions.price": "Price",
    "transactions.filter.account": "Account",
    "transactions.filter.accountAll": "All accounts",
    "transactions.filter.begin": "From",
    "transactions.filter.end": "To",
    "transactions.filter.commodity": "Commodity",
    "transactions.filter.commodityAll": "All commodities",
    "transactions.filter.search": "Search date, payee, description or account",
    "transactions.filter.searchPlaceholder": "Search dates, notes or accounts",
    "transactions.filter.rangeInvalid": "Dates are invalid or the start date is after the end date; please adjust them.",
    "transactions.effect.balance": "Amounts show this account's balance change per transaction",
    "transactions.effect.debt": "Amounts show the change in the amount owed",
    "transactions.page.prev": "Previous page",
    "transactions.page.next": "Next page",
    "transactions.page.status": "Page {page}",
    "transactions.empty.title": "No transactions in this range",
    "transactions.empty.description": "The selected ledger has no transactions in this date range.",
    "transactions.empty.filtered.title": "No matching transactions",
    "transactions.empty.filtered.description": "Adjust the account, date, commodity or search filters.",
    "transactions.empty.clear": "Clear filters",
    "transactions.error.title": "Transactions unavailable",
    "page.skipToContent": "Skip to content",
    "detail.back": "Back to transactions",
    "detail.title": "Transaction details",
    "detail.placeholder.title": "No transaction selected",
    "detail.placeholder.description": "Select a transaction on the left to see where the money came from and went.",
  };
  function setupLocale(ctx) {
    const locale = ctx.locale;
    if (!locale || typeof locale.register !== "function" || typeof locale.bind !== "function") {
      throw new Error("dsh-moneypal client requires the DSH locale service; declare it in the bundle inject list.");
    }
    const dispose = locale.register(LOCALE_NS, { zh: ZH, en: EN });
    return {
      dispose,
      t: locale.bind(LOCALE_NS),
      // LocaleFace 快照携带 revision，locale 切换或字典注册都会推进；useSyncExternalStore 订阅后文案实时刷新。
      subscribe: (listener) => locale.subscribe(listener),
      getSnapshot: () => locale.getLocale(),
    };
  }

  /* 恰恰账本 Logo：已批准 B 原型页头标识的 128px PNG 数据 URI（单文件 bundle，无运行时资源依赖）。 */
  const LOGO_SRC = "data:image/png;base64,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";

  /* ═══ 展示组件：纯函数；不读取模块状态，state/t/回调全部经 props 注入 ═══ */
  const NS = "dsh-moneypal-balance"; const STYLE_ID = `${NS}-style`;
  // DSH 面板 ID：sidebar.panellist 条目与 main keyed 条目共用（ADR-0006 的同一面板 ID）。
  const PANEL_ID = "dsh-moneypal-accounts";
  const cls = (...parts) => parts.filter(Boolean).map((part) => `${NS}-${part}`).join(" ");
  // 展示格式跟随宿主 locale；时钟保留浏览器本地时区。
  const fmtClock = (ms, locale = "zh-CN") => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
  // 截至日期按 YYYY-MM-DD 拆分后以 UTC 构造并固定 timeZone: "UTC"，本地时区偏移不得使日期跨天；
  // setUTCFullYear 避免 Date 构造器对 0–99 年的 1900 基准特殊处理。
  const fmtAsOf = (asOf, locale = "zh-CN") => {
    const [year, month, day] = asOf.split("-");
    if (!year || !month || !day) return asOf;
    const date = new Date(0);
    date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
    return new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "UTC" }).format(date);
  };

  const currencySymbols = new Map([["CNY", "¥"], ["USD", "$"], ["EUR", "€"], ["GBP", "£"], ["JPY", "¥"]]);

  function Amount({ amount, liability, warning, symbol, compact, hideCurrency, signed, ledgerDecimals, t, locale }) {
    if (!amount) return React.createElement("span", { className: cls("amount", "amount-empty") }, "—");
    const [integer, fraction = ""] = amount.quantity.split(".");
    const shown = ledgerDecimals && ["CNY", "USD", "EUR", "GBP"].includes(amount.commodity) && fraction.length < 2
      ? { ...amount, quantity: integer + "." + fraction.padEnd(2, "0") } : amount;
    const parts = runtime.formatAmountParts(shown, liability, locale);
    const prefix = symbol ? currencySymbols.get(parts.currency) : undefined;
    const sign = signed && !parts.negative && /[1-9]/u.test(amount.quantity) ? "+" : "";
    const numeric = ledgerDecimals && symbol ? parts.value.replace(/^-/, "−") : parts.value;
    const value = sign + (prefix ? numeric.replace(/^([-−]?)/u, `$1${prefix}`) : numeric);
    return React.createElement("span", { className: cls("amount") },
      React.createElement("span", { className: cls("amount-value", parts.negative && "negative") }, value),
      // 商品标识（币种代码）是账本记号，禁止机器翻译。
      hideCurrency || (compact && prefix) ? null : React.createElement("span", { className: cls("currency"), translate: "no" }, parts.currency),
      warning && parts.negative ? React.createElement("span", { className: cls("amount-warning") }, warning) : null);
  }
  function Icon({ label, onClick, disabled }) {
    const paths = ["M20 7v5h-5M4 17v-5h5", "M6 7a7 7 0 0 1 12 0l2 5M4 12l2 5a7 7 0 0 0 12 0"];
    return React.createElement("button", { type: "button", className: cls("icon"), "aria-label": label, onClick, disabled }, React.createElement("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, paths.map((d) => React.createElement("path", { key: d, d }))));
  }
  function accountParts(account) { const parts = account.split(":"); const name = parts.at(-1) || account; return { name, path: parts.slice(1, -1).join(":") }; }
  /* 账户总览的账户行：可点击进入该账户的资金明细（Ticket 02）；无 onOpen 时保持原展示行。 */
  function AccountRow({ account, liability, onOpen, t, locale }) {
    const { name, path } = accountParts(account.account);
    const row = React.createElement(React.Fragment, null,
      React.createElement("span", { className: cls("name"), title: account.account, translate: "no" }, name, path ? React.createElement("span", { className: cls("path") }, path) : null),
      React.createElement("span", { className: cls("account-values") }, account.amounts.map((amount, index) => React.createElement(Amount, { key: `${amount.commodity}-${amount.quantity}-${index}`, amount, liability, warning: liability ? t("warn.overpaid") : t("warn.overdrawn"), t, locale }))));
    // 账户名与路径是账本记号，整体容器禁止机器翻译；明细路径置于容器内继承该属性。
    // 可点击行的可访问名称来自行内容（账户名与金额），不重复附加 aria-label。
    return onOpen
      ? React.createElement("button", { type: "button", className: cls("account", "account-link"), "data-asset-account": account.account, "data-asset-trigger": "account", onClick: () => onOpen(account.account, "account") }, row)
      : React.createElement("div", { className: cls("account") }, row);
  }
  /* 负债和透支按总览币种呈现，透支始终计入全账本范围。 */
  function LiabilitiesSection({ snapshot, netWorth, onOpenAccount, t, locale }) {
    if (!netWorth) return null;
    const { debtBalance, overdraftAccounts } = netWorth;
    const liabilities = snapshot.liabilities.accounts.flatMap(({ account, amounts }) => {
      const selected = amounts.filter((amount) => amount.commodity === debtBalance.commodity);
      return selected.length ? [{ account, amounts: selected }] : [];
    });
    const count = liabilities.length + overdraftAccounts.length;
    const overpaid = liabilities.filter((account) => account.amounts.some((amount) => !amount.quantity.startsWith("-"))).length;
    const large = snapshot.assets.accounts.length + liabilities.length > 50;
    return React.createElement("section", { className: cls("overview-section", "debt", large && "group-large") },
      React.createElement("div", { className: cls("debt-summary") },
        React.createElement("div", { className: cls("section-label") },
          React.createElement("h2", null, t("group.liabilities")),
          React.createElement("em", null, t("group.count", { count }))),
        React.createElement("p", { className: cls("total-main") }, React.createElement(Amount, { amount: debtBalance, liability: true, symbol: true, t, locale })),
        React.createElement("p", { className: cls("inline-info") },
          React.createElement("span", null, t("debt.displayNote")),
          overpaid ? React.createElement("span", null, t("debt.overpaid", { count: overpaid })) : null)),
      count ? React.createElement("div", { className: cls("debt-accounts") },
        liabilities.map((account) => React.createElement(AccountRow, { key: account.account, account, liability: true, onOpen: onOpenAccount, t, locale })),
        overdraftAccounts.map(({ account, amount }) => React.createElement(AccountRow, { key: account, account: { account, amounts: [amount] }, onOpen: onOpenAccount, t, locale }))) : null);
  }

  /* 按最长边分组切分，矩形面积按显示精度之外的绘图占比分配。 */
  function AssetTreemap({ entries, onOpenAccount, locale }) {
    function tiles(group, x, y, width, height) {
      const [first] = group;
      if (group.length === 1) {
        const label = `${first.account} · ${runtime.formatAmount(first.amount, false, locale)} · ${first.percent}%`;
        return [React.createElement("button", {
          key: first.account, type: "button", className: cls("asset-tile"),
          style: {
            left: `${x}%`, top: `${y}%`, width: `${width}%`, height: `${height}%`,
            "--dsh-moneypal-asset-color": first.color,
            "--dsh-moneypal-asset-foreground": first.foreground,
          },
          "aria-label": label, title: label, "data-asset-account": first.account, "data-asset-trigger": "tile",
          onClick: () => onOpenAccount(first.account, "tile"),
        }, React.createElement("span", { translate: "no" }, first.account), React.createElement("strong", null, `${first.percent}%`))];
      }
      const sum = group.reduce((total, entry) => total + Number(entry.fraction), 0);
      let split = 1;
      let part = Number(first.fraction);
      for (const entry of group.slice(1, -1)) {
        const nextPart = part + Number(entry.fraction);
        if (Math.abs(sum / 2 - nextPart) >= Math.abs(sum / 2 - part)) break;
        part = nextPart;
        split++;
      }
      const share = part / sum;
      const left = group.slice(0, split);
      const right = group.slice(split);
      // 绘图区的默认长宽比约为 2:1，各组继承当前切分后的长宽。
      if (width * 2 >= height) {
        return [...tiles(left, x, y, width * share, height), ...tiles(right, x + width * share, y, width * (1 - share), height)];
      }
      return [...tiles(left, x, y, width, height * share), ...tiles(right, x, y + height * share, width, height * (1 - share))];
    }
    return React.createElement("div", { className: cls("asset-map") }, tiles(entries.filter((entry) => Number(entry.fraction) > 0), 0, 0, 100, 100));
  }

  function AssetRing({ entries, amount, captionKey = "asset.total", t, locale }) {
    let start = 0;
    const stops = entries.map((entry, index) => {
      const end = index === entries.length - 1 ? 1 : Math.min(1, start + Number(entry.fraction));
      const stop = `${entry.color} ${start}turn ${end}turn`;
      start = end;
      return stop;
    });
    const style = entries.length === 1
      ? { backgroundColor: entries[0].color }
      : { backgroundImage: `conic-gradient(${stops.join(",")})` };
    return React.createElement("div", { className: cls("asset-ring") },
      React.createElement("div", { className: cls("asset-ring-plot"), style, "aria-hidden": "true" }),
      React.createElement("div", { className: cls("asset-ring-total") },
        React.createElement("span", null, t(captionKey)),
        React.createElement(Amount, { amount, symbol: true, t, locale })));
  }

  /* 涨跌语义：资产上涨为好（gain），支出上涨为坏（increase）；差额为零不带语义色。 */
  function comparisonTone(comparison, goodWhenUp) {
    if (!comparison || !/[1-9]/u.test(comparison.difference.quantity.replace(/^-/, ""))) return "";
    const negative = comparison.difference.quantity.startsWith("-");
    return negative !== goodWhenUp ? "gain" : "increase";
  }
  function PeriodComparison({ comparison, label, disclosure, detailsContent, currentPeriod, previousPeriod, loading, onRetry, goodWhenUp, negativeLabel = "comparison.negative", t, locale }) {
    if (!comparison) {
      if (loading) return React.createElement("p", { className: cls("comparison-status"), role: "status" }, t("comparison.loading"));
      return React.createElement("div", { className: cls("comparison-unavailable") },
        React.createElement("span", { role: "status" }, t("comparison.unavailable")),
        React.createElement("button", { type: "button", className: cls("asset-control"), "aria-label": t("comparison.retry", { label }), onClick: onRetry }, t("action.retry")));
    }
    const { difference, percent, reason } = comparison;
    const rate = percent === undefined ? "—" : `${percent}%`;
    const period = (name, data) => React.createElement("div", null,
      React.createElement("dt", null, t(name, { period: data.label })),
      React.createElement("dd", null, React.createElement(Amount, { amount: data.amount, symbol: true, t, locale })));
    // tone：涨跌语义色只作视觉辅助，正负号与文字说明（上期为零/净退款）始终存在。
    const tone = comparisonTone(comparison, goodWhenUp);
    const values = React.createElement("span", null, label, " ",
      React.createElement("span", { className: cls("comparison-value") },
        React.createElement(Amount, { amount: difference, symbol: true, compact: true, signed: true, ledgerDecimals: true, t, locale })),
      " ", React.createElement("span", { className: cls("comparison-rate") }, t("comparison.rate", { rate })),
      reason ? ` · ${t(reason === "negative" ? negativeLabel : "comparison.zero")}` : null);
    const details = React.createElement("details", { className: cls("period-comparison", disclosure && "hero-disclosure", tone && `period-comparison-${tone}`) },
      React.createElement("summary", null, disclosure ? React.createElement("span", null, disclosure, Chevron({ down: true })) : values),
      detailsContent,
      React.createElement("dl", { className: cls("comparison-periods") },
        period("comparison.current", currentPeriod),
        period("comparison.previous", previousPeriod)));
    return disclosure ? React.createElement(React.Fragment, null,
      React.createElement("p", { className: cls("hero-compare-line", tone && `period-comparison-${tone}`) }, values),
      details) : details;
  }

  function Chevron({ back, down, expanded } = {}) {
    return React.createElement("svg", { className: cls("row-chevron"), viewBox: "0 0 16 16", "aria-hidden": "true", fill: "none",
      stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" },
      React.createElement("path", { d: back ? "M13 8H3m4-4L3 8l4 4" : down ? expanded ? "m4 10 4-4 4 4" : "m4 6 4 4 4-4" : "m6 4 4 4-4 4" }));
  }

  /* 双指标使用同一原币。净资产独立于资产分布筛选，支出按所选归属月份比较。 */
  function OverviewHero({ netWorth, spend: spendProp, spendWindow, balance, onRetryBalance, onRetryAsset, onRetrySpend, onRetrySpendComparison, onSpendMonth, onViewSpendCategories, t, locale }) {
    const { comparison, comparisonLoading, total } = netWorth ?? {};
    const spend = spendProp ?? { month: "", months: [], commodities: [], comparisonLabelKey: "comparison.spend.current", comparisonLoading: false, loading: true, stale: false };
    const assetPeriod = (data) => data && { label: fmtAsOf(data.date, locale), amount: data.amount };
    const spendPeriod = (data) => data && data.amount && { label: `${fmtAsOf(data.begin, locale)} – ${fmtAsOf(data.end, locale)}`, amount: data.amount };
    const spendStatus = () => {
      if (spend.loading) return React.createElement("p", { className: cls("hero-status"), role: "status" }, t("spend.loading"));
      if (spend.error) return React.createElement("div", { className: cls("hero-status") },
        React.createElement("p", { role: "alert" }, spend.stale ? t("spend.failedAt", { time: fmtClock(spend.refreshedAt, locale) }) : t("spend.error")),
        React.createElement("button", { type: "button", className: cls("asset-control", "hero-retry"), onClick: onRetrySpend }, t("action.retry")));
      return null;
    };
    // 资产窗格自己的状态：尚未取得余额时呈现读取中、失败（附重试）或空账本提示；
    // 已有余额时金额与比较照常呈现，刷新失败由过期横幅与页脚标注。
    const assetStatus = () => {
      if (total) return null;
      if (balance?.loading) return React.createElement("p", { className: cls("hero-status"), role: "status" }, t("loading.note"));
      if (balance?.error) return React.createElement("div", { className: cls("hero-status") },
        React.createElement("p", { role: "alert" }, balance.error),
        React.createElement("button", { type: "button", className: cls("asset-control", "hero-retry"), onClick: onRetryBalance }, t("action.retry")));
      if (balance?.empty) return React.createElement("p", { className: cls("hero-status") }, t("asset.empty"));
      return null;
    };
    const breakdown = (label, amount) => React.createElement("div", null,
      React.createElement("dt", null, t(label)),
      React.createElement("dd", null, React.createElement(Amount, { amount, symbol: true, signed: true, t, locale })));
    const composition = netWorth ? React.createElement("dl", { className: cls("comparison-periods") },
      breakdown("asset.total", netWorth.positive),
      breakdown("overview.overdrafts", netWorth.overdrafts),
      breakdown("overview.debtEffect", netWorth.liabilities)) : null;
    const assetPane = React.createElement("div", { className: cls("hero-pane", "hero-pane-net") },
      React.createElement("div", { className: cls("hero-heading") },
        React.createElement("h3", { className: cls("hero-caption") },
          t("overview.netWorth"),
          total ? React.createElement("span", { className: cls("hero-unit"), translate: "no" }, total.commodity) : null)),
      React.createElement("p", { className: cls("hero-total") }, total ? React.createElement(Amount, { amount: total, symbol: true, hideCurrency: true, ledgerDecimals: true, t, locale }) : null),
      React.createElement("div", { className: cls("hero-detail") },
        assetStatus(),
        total ? React.createElement(PeriodComparison, {
          comparison, label: t("comparison.asset"), disclosure: t("overview.netBreakdown"), detailsContent: composition,
          loading: comparisonLoading, onRetry: onRetryAsset,
          goodWhenUp: true, negativeLabel: "comparison.netNegative", t, locale,
          currentPeriod: assetPeriod(comparison?.currentPeriod), previousPeriod: assetPeriod(comparison?.previousPeriod),
        }) : null,
        total ? React.createElement("p", { className: cls("hero-scope") }, t("overview.netScope", { commodity: total.commodity })) : null,
        !comparison && composition ? React.createElement("details", { className: cls("hero-breakdown") },
          React.createElement("summary", null, t("overview.netBreakdown"), Chevron({ down: true })),
          composition) : null));
    // 比较槽位（spec「数值与文案」）：整月读取失败但旧结果保留（stale）时，本期金额仍可用，
    // 槽位呈现「上期数据不可用」与重试（同上期单独失败路径）；无旧金额可保留时整月都不可用，不呈现比较区。
    // 查询成功时比较照常呈现，「上期为零」「上期为净退款」说明不变；标签由所选月份唯一决定，不依赖比较就绪。
    const spendComparison = spend.total && !spend.loading && (!spend.error || spend.stale)
      ? React.createElement(PeriodComparison, {
        disclosure: t("spend.compareDetails"),
        comparison: spend.error ? undefined : spend.comparison,
        label: t(spend.comparisonLabelKey), loading: spend.comparisonLoading, onRetry: onRetrySpendComparison, goodWhenUp: false, t, locale,
        currentPeriod: spendPeriod(spend.comparison?.currentPeriod), previousPeriod: spendPeriod(spend.comparison?.previousPeriod),
      }) : null;
    const spendPane = React.createElement("div", { className: cls("hero-pane", "hero-pane-spend") },
      React.createElement("div", { className: cls("hero-heading") },
        React.createElement("h3", { className: cls("hero-caption") },
          t(spend.comparisonLabelKey === "comparison.spend.current" ? "spend.thisMonth" : "spend.title")),
        spend.months.length ? React.createElement("select", {
          className: cls("filter-select"), "aria-label": t("spend.month"), "data-spend-month-select": "",
          value: spend.month, onChange: (event) => onSpendMonth(event.target.value),
        }, spend.months.map((month) => React.createElement("option", { key: month, value: month },
          new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", timeZone: "UTC" }).format(new Date(month + "-01T00:00:00Z"))))) : null),
      React.createElement("p", { className: cls("hero-total") }, spend.total ? React.createElement(Amount, { amount: spend.total, symbol: true, compact: true, ledgerDecimals: true, t, locale }) : null),
      React.createElement("div", { className: cls("hero-detail") },
        spendStatus(),
        spendComparison,
        spendWindow ? React.createElement("p", { className: cls("hero-scope") }, spendWindow) : null,
        spend.total && onViewSpendCategories ? React.createElement("button", {
          type: "button", className: cls("hero-spend-categories"), onClick: onViewSpendCategories,
        }, t("spend.viewCategories")) : null));
    return React.createElement("section", { className: cls("hero") },
      assetPane,
      spendPane);
  }

  function AssetDistribution({ distribution, legendBelow, onLegendLayout, onOpenAccount, onAssetMode, onAssetExcluded, filtersOpen, onToggleFilters, t, locale }) {
    const { mode, total, positive, accounts, excludedCount } = distribution;
    const plotRef = React.useRef(null);
    const filterId = React.useId();
    const contentKey = JSON.stringify(positive.map(({ account, amount, percent }) => [account, amount.commodity, amount.quantity, percent]));
    React.useLayoutEffect(() => {
      const plot = plotRef.current;
      const legend = plot?.querySelector("ul");
      if (mode === "bar" || !plot || !legend) return;
      let naturalWidth;
      const measure = () => {
        // 以完整图例测量自然宽度。尺寸变化时复用结果。
        const probe = legend.cloneNode(true);
        probe.setAttribute("aria-hidden", "true");
        probe.style.cssText = "position:absolute;visibility:hidden;inline-size:max-content;pointer-events:none";
        plot.append(probe);
        naturalWidth = probe.getBoundingClientRect().width;
        probe.remove();
      };
      const sync = () => onLegendLayout(runtime.assetLegendLayout(plot.getBoundingClientRect().width, naturalWidth) === "below");
      const remeasure = () => { measure(); sync(); };
      remeasure();
      const observer = new ResizeObserver(sync);
      observer.observe(plot);
      document.fonts?.addEventListener("loadingdone", remeasure);
      return () => {
        observer.disconnect();
        document.fonts?.removeEventListener("loadingdone", remeasure);
      };
    }, [mode, contentKey, locale, onLegendLayout]);
    if (!accounts.length) return null;
    const formatPercent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
    const percent = (value) => formatPercent.format(Number(value) / 100);
    return React.createElement("section", { className: cls("asset-distribution", "overview-section") },
      React.createElement("div", { className: cls("asset-head") },
        React.createElement("div", null,
          React.createElement("h2", null, t("asset.title")),
          total ? React.createElement("p", { className: cls("asset-account-scope") }, t("asset.total"), " ",
            React.createElement(Amount, { amount: total, symbol: true, compact: true, ledgerDecimals: true, t, locale })) : null),
        React.createElement("details", { className: cls("asset-filters"), "data-asset-filters": "", open: filtersOpen, onToggle: (event) => onToggleFilters(event.currentTarget.open) },
          React.createElement("summary", { className: cls("asset-control", "overview-control"), "aria-controls": filterId }, t("asset.filter"),
            excludedCount > 0 ? ` · ${t("asset.excluded", { count: excludedCount })}` : null,
            Chevron({ down: true, expanded: filtersOpen })))),
      React.createElement("div", { className: cls("asset-filter-panel"), id: filterId, hidden: !filtersOpen },
        React.createElement("label", { className: cls("asset-chart-style") },
          t("asset.chartMode"),
          React.createElement("select", { className: cls("filter-select"), value: mode, onChange: (event) => onAssetMode(event.target.value) },
            ["bar", "map", "ring"].map((kind) => React.createElement("option", { key: kind, value: kind }, t(`asset.${kind}`))))),
        React.createElement("div", { className: cls("asset-filter-list") }, accounts.map(({ account, excluded }) => React.createElement("label", {
          key: account, className: cls("asset-filter-item"),
        }, React.createElement("input", { type: "checkbox", checked: !excluded, onChange: (event) => onAssetExcluded(account, !event.target.checked) }),
          React.createElement("span", { translate: "no" }, account))))),
      positive.length ? React.createElement("div", { ref: plotRef, className: cls("asset-plot", (mode === "bar" || legendBelow) && "asset-plot-below", mode === "bar" && "asset-plot-strip") },
        mode === "bar" ? React.createElement("div", { className: cls("asset-strip"), "aria-hidden": "true" },
          positive.map(({ account, color, fraction }) => React.createElement("span", { key: account, style: { backgroundColor: color, flexGrow: Number(fraction) } })))
          : mode === "map" ? React.createElement(AssetTreemap, { entries: positive, onOpenAccount, locale }) : React.createElement(AssetRing, { entries: positive, amount: total, t, locale }),
        React.createElement("ul", { className: cls("asset-legend") }, positive.map((entry) => React.createElement("li", { key: entry.account },
          React.createElement("button", { type: "button", className: cls("asset-legend-row"), "data-asset-account": entry.account, "data-asset-trigger": "legend", onClick: () => onOpenAccount(entry.account, "legend") },
            React.createElement("i", { style: { "--dsh-moneypal-asset-color": entry.color }, "aria-hidden": "true" }),
            React.createElement("span", { className: cls("asset-path"), translate: "no" },
              entry.account.split(":").map((part, index, parts) =>
                React.createElement("span", { key: index, className: cls("asset-path-segment") }, part + (index < parts.length - 1 ? ":" : "")))),
            React.createElement(Amount, { amount: entry.amount, symbol: true, compact: true, ledgerDecimals: true, t, locale }),
            React.createElement("span", { className: cls("row-share") }, percent(entry.percent)), Chevron()))))) : React.createElement("p", { className: cls("asset-empty") }, t("asset.empty")));
  }

  function LoadingBody({ t }) {
    const widths = ["85%", "50%", "100%", "100%", "70%", "100%", "90%"];
    return React.createElement("div", null,
      React.createElement("div", { className: cls("loading-note") }, t("loading.note")),
      widths.map((width, index) => React.createElement("div", { key: index, className: cls("skeleton"), style: { width, height: index === 1 ? "34px" : "16px" } })));
  }
  function StateBody({ title, description, action, alert = false, onAction }) {
    return React.createElement("div", { className: cls("state-message") },
      React.createElement("div", alert ? { role: "alert" } : undefined,
        React.createElement("h3", null, title),
        description ? React.createElement("div", null, description) : null),
      action ? React.createElement("button", { type: "button", className: cls("state-action"), onClick: onAction }, action) : null);
  }
  function Banner({ state, onRetry, t, locale }) {
    // 刷新失败与待更新共用警示横幅：保留快照并给出可重试入口，仅重新请求期间显示“获取最新数据”。
    const failed = state.error;
    const message = failed
      ? (state.refreshedAt ? t("banner.failedWithTime", { time: fmtClock(state.refreshedAt, locale) }) : t("banner.failedNoTime"))
      : t("banner.pending");
    return React.createElement("div", { className: cls("banner") },
      React.createElement("p", { role: failed ? "alert" : undefined }, message),
      React.createElement("button", { type: "button", className: cls("banner-retry"), onClick: onRetry }, t("action.retry")));
  }
  /* ═══ 资金明细页签：页签导航、流水列表（日期分组）与单笔详情（原始分录逐行） ═══ */
  function Tabs({ tab, onOverview, onTransactions, t }) {
    const item = (key, label, active, onActivate) => React.createElement("button", {
      type: "button",
      key,
      className: cls("tab", active && "tab-active"),
      "aria-current": active ? "page" : undefined,
      onClick: onActivate,
    }, label);
    return React.createElement("nav", { className: cls("tabs") },
      item("overview", t("tab.overview"), tab === "overview", onOverview),
      item("transactions", t("tab.transactions"), tab === "transactions", onTransactions));
  }
  function TransactionsLoading({ t }) {
    const widths = ["85%", "50%", "100%", "100%", "70%", "100%"];
    return React.createElement("div", null,
      React.createElement("div", { className: cls("loading-note") }, t("transactions.loading")),
      widths.map((width, index) => React.createElement("div", { key: index, className: cls("skeleton"), style: { width, height: index === 0 ? "34px" : "16px" } })));
  }
  /* 分流带 SVG：照原型几何（band=42、带宽按占比竖向堆叠、单来源直连、多来源经汇合点）。
   * 宽窄两套 viewBox 由同一图数据渲染，CSS 按分流图容器可用宽度切换；
   * 颜色一律走命名空间语义变量（client.css），亮暗随宿主主题。节点为可聚焦按钮
   * （role=button + tabindex + aria-pressed/aria-label，Enter/Space 选择）。 */
  function flowDiagram({ flow, branch, compact, t, locale, onSelectBranch }) {
    const band = 42;
    const w = compact ? 360 : 660;
    const x0 = compact ? 96 : 165;
    const x1 = compact ? 229 : 440;
    const mid = (x0 + x1) / 2;
    const rows = Math.max(flow.sources.length, flow.destinations.length);
    const h = compact ? Math.max(155, 64 * rows) : Math.max(148, 63 * rows);
    const round = (value) => Math.round(value * 100) / 100;
    const singleSource = flow.sources.length === 1;
    // 同名账户重复出现时，aria-label 附分录行号（1 起）供读屏与键盘准确定位。
    const duplicates = new Set();
    const seen = new Set();
    for (const item of [...flow.sources, ...flow.destinations]) {
      if (seen.has(item.account)) duplicates.add(item.account); else seen.add(item.account);
    }
    // 两段三次贝塞尔夹一个竖直端口的闭合带形（原型同款）。
    const bandShape = (start, end, sy, ey, thick) => {
      const m = (start + end) / 2;
      return `M${round(start)} ${round(sy - thick / 2)} C${round(m)} ${round(sy - thick / 2)} ${round(m)} ${round(ey - thick / 2)} ${round(end)} ${round(ey - thick / 2)} v${round(thick)} C${round(m)} ${round(ey + thick / 2)} ${round(m)} ${round(sy + thick / 2)} ${round(start)} ${round(sy + thick / 2)} Z`;
    };
    const side = (branches, isSource) => {
      let stacked = 0;
      return branches.map((item, index) => {
        const y = h * (index + 0.5) / branches.length;
        const thick = band * Number(item.fraction);
        const centre = (h - band) / 2 + stacked + thick / 2;
        stacked += thick;
        const ownSelected = item.postingIndex === branch;
        // 单来源被选中时全部去向带随源点亮（原型同款）：选中带满亮，随源点亮的其余带降档。
        const lit = ownSelected || (!isSource && singleSource && branch === flow.sources[0].postingIndex);
        const start = !isSource && singleSource ? x0 : isSource ? x0 : mid;
        const end = isSource ? mid : x1;
        const sy = isSource ? y : centre;
        const ey = isSource ? centre : y;
        // 单来源时源带与去向带的 x0→mid 段完全重合（实心同形），照原型省略源带路径避免叠色。
        const shape = isSource && singleSource ? null : bandShape(start, end, sy, ey, thick);
        const name = accountParts(item.account).name;
        // 图上标签按宽度上限换行（第二行止），放不下时省略——文字分录始终提供完整账户名与金额。
        const words = Array.from(name);
        const first = words.slice(0, compact ? 7 : 12).join("");
        const second = words.slice(compact ? 7 : 12, compact ? 14 : 24).join("");
        const textX = isSource ? 3 : x1 + 12;
        const hitX = isSource ? 0 : x1 + 9;
        const parts = runtime.formatAmountParts(item.amount, false, locale);
        const nodeLabel = t(isSource ? "flow.node.source" : "flow.node.destination", { account: item.account, amount: parts.value, commodity: parts.currency })
          + (duplicates.has(item.account) ? t("flow.node.line", { line: item.postingIndex + 1 }) : "");
        return React.createElement("g", {
          key: item.postingIndex,
          className: cls("flow-node"),
          "data-flow-node": item.postingIndex,
          role: "button",
          tabIndex: 0,
          "aria-label": nodeLabel,
          "aria-pressed": ownSelected ? "true" : "false",
          onClick: () => onSelectBranch(item.postingIndex, "flow-node"),
          onKeyDown: (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelectBranch(item.postingIndex, "flow-node"); } },
        },
          React.createElement("title", { translate: "no" }, item.account),
          shape ? React.createElement("path", { d: shape, className: cls("flow-band", lit && (ownSelected || index === 0 ? "flow-band-on" : "flow-band-soft")) }) : null,
          React.createElement("rect", { className: cls("flow-hit"), x: hitX, y: round(y - 27), rx: 5, width: round(isSource ? x0 : w - hitX), height: 56, fill: "transparent" }),
          React.createElement("text", { className: cls("flow-name"), x: textX, y: y - (second ? 14 : 2), fontSize: compact ? 13 : 16, translate: "no" },
            first, second ? React.createElement("tspan", { x: textX, dy: 15 }, second) : null),
          React.createElement("text", { className: cls("flow-amount"), x: textX, y: y + 18, fontSize: compact ? 12 : 14, translate: "no" }, `${parts.value} ${parts.currency}`));
      });
    };
    return React.createElement("svg", {
      className: cls("flow-diagram", compact ? "flow-compact" : "flow-wide"),
      viewBox: `0 0 ${w} ${h}`,
      "aria-label": t("flow.aria"),
    },
      side(flow.sources, true),
      side(flow.destinations, false),
      flow.joined ? React.createElement("rect", { className: cls("flow-join"), x: mid - 1.5, y: (h - band) / 2 - 2, width: 3, height: band + 4, rx: 1 }) : null);
  }
  /* 单笔详情：日期、商户/摘要（至少渲染其一，并存时都显示）、可确定的整笔金额、按比例分流带
   * （仅同商品守恒交易）与逐行原始分录。账户筛选视图在整笔金额之外同时显示该账户的本笔余额变化
   * （全部分录按商品求和、逐商品列出，负债取反）；全部账户视图不显示该行。
   * 图节点与分录行经分录序号双向联动：点谁高亮谁，焦点回到触发元素（pendingFocus + preventScroll）；
   * 换汇、证券与全零等无分流图的交易直接逐行展示原始分录（成本、价格、商品可见）。 */
  function TransactionFlowList({ flow, branch, compactAmounts, onSelectBranch, t, locale }) {
    const formatSide = (label, items) => React.createElement("div", { className: cls("flow-list-side") },
      React.createElement("div", { className: cls("flow-list-label") }, t(label)),
      items.map((item) => React.createElement("button", {
        key: item.postingIndex, type: "button", className: cls("flow-list-item"),
        "data-flow-node": item.postingIndex, "aria-pressed": item.postingIndex === branch,
        "aria-label": t(item.source ? "flow.node.source" : "flow.node.destination", {
          account: item.account, amount: runtime.formatAmountParts(item.amount, false, locale).value, commodity: item.amount.commodity,
        }) + t("flow.node.line", { line: item.postingIndex + 1 }),
        onClick: () => onSelectBranch(item.postingIndex, "flow-node"),
      },
        React.createElement("span", { className: cls("flow-list-account"), title: item.account, translate: "no" }, accountParts(item.account).name),
        React.createElement(Amount, { amount: item.amount, ledgerDecimals: true, symbol: true, compact: compactAmounts, t, locale }))));
    return React.createElement("div", { className: cls("flow-list"), role: "group", "aria-label": t("flow.list.aria") },
      formatSide("flow.source", flow.sources),
      TransactionIcon({ name: "forward" }),
      formatSide("flow.destination", flow.destinations));
  }

  function directedTransactionAmount(row) {
    if (!row) return null;
    const amounts = row.kind === "income" ? row.income
      : row.kind === "expense" || row.kind === "refund" ? row.expenses : [];
    if (amounts.length !== 1) return null;
    const amount = amounts[0];
    if (row.kind === "income") return amount;
    return { ...amount, quantity: amount.quantity.startsWith("-") ? amount.quantity.slice(1) : "-" + amount.quantity };
  }

  function transactionDateRange(begin, end, locale) {
    const year = begin.slice(0, 4) !== end.slice(0, 4) ? "numeric" : undefined;
    const formatter = new Intl.DateTimeFormat(locale, { year, month: "short", day: "numeric", timeZone: "UTC" });
    return `${formatter.format(new Date(begin))} – ${formatter.format(new Date(end))}`;
  }

  function TransactionDetail({ transaction, branch, accountView, spendRow, row, workspace, t, locale, onSelectBranch }) {
    const [branchInspected, setBranchInspected] = React.useState(false);
    const pickBranch = (index, attr) => {
      setBranchInspected(true);
      onSelectBranch(index, attr);
    };
    const total = runtime.transactionTotal(transaction);
    const flow = onSelectBranch ? runtime.transactionFlow(transaction) : null;
    const simpleFlow = workspace && flow && Math.min(flow.sources.length, flow.destinations.length) === 1
      && Math.max(flow.sources.length, flow.destinations.length) <= 3;
    const compactAmounts = Boolean(total && accountView?.commodity === total.commodity);
    const directed = flow ? directedTransactionAmount(row) : null;
    const absolute = directed && { ...directed, quantity: directed.quantity.replace(/^-/, "") };
    const signed = Boolean(workspace && total && absolute?.commodity === total.commodity
      && runtime.compareAmountsDescending(absolute, total) === 0);
    const branchView = flow && branch !== undefined && (!simpleFlow || branchInspected)
      ? runtime.flowBranchView(flow, branch) : null;
    const branchIndices = flow ? new Set([...flow.sources, ...flow.destinations].map((item) => item.postingIndex)) : null;
    const accountEffects = spendRow ? [spendRow.amount]
      : accountView?.account ? runtime.transactionAccountEffects(transaction, accountView.account) : null;
    const refundMonth = refundSpendingMonth(transaction, spendRow);
    const postingRow = (posting, index) => {
      // 零值分录保留在原始分录列表但不参与分流联动（不在图内），保持普通行。
      const interactive = branchIndices?.has(index) ?? false;
      return React.createElement(interactive ? "button" : "div", {
        key: index,
        type: interactive ? "button" : undefined,
        className: cls("posting", interactive && branch === index && "posting-pressed"),
        "data-posting-row": interactive ? index : undefined,
        "aria-pressed": interactive ? (branch === index ? "true" : "false") : undefined,
        onClick: interactive ? () => pickBranch(index, "posting-row") : undefined,
      },
        React.createElement("code", { className: cls("posting-account"), translate: "no" }, posting.account),
        React.createElement("span", { className: cls("posting-units") }, React.createElement(Amount, { amount: posting.units,
          symbol: Boolean(simpleFlow), compact: Boolean(simpleFlow && compactAmounts), signed: Boolean(workspace), ledgerDecimals: Boolean(workspace), t, locale })),
        posting.cost ? React.createElement("span", { className: cls("posting-extra"), translate: "no" },
          t("transactions.cost"), " ", posting.cost.number, " ", posting.cost.currency,
          posting.cost.label ? ` · ${posting.cost.label}` : "",
          posting.cost.date ? ` · ${posting.cost.date}` : "") : null,
        posting.price ? React.createElement("span", { className: cls("posting-extra") },
          t("transactions.price"), " ", React.createElement(Amount, { amount: posting.price, t, locale })) : null);
    };
    const fullDate = fmtAsOf(transaction.date, locale);
    const detailDate = workspace && transaction.date.slice(0, 4) === runtime.localDate(new Date()).slice(0, 4)
      ? new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(transaction.date))
      : fullDate;
    const date = React.createElement("time", { dateTime: transaction.date, title: fullDate, translate: "no" }, detailDate);
    const title = runtime.transactionLabel(transaction) || t("transactions.label.untitled");
    const narration = transaction.narration && transaction.narration !== title ? transaction.narration : undefined;
    const otherMeta = React.createElement(React.Fragment, null,
      transaction.flag && transaction.flag !== "*" ? React.createElement("span", { translate: "no" }, transaction.flag) : null,
      refundMonth ? React.createElement("span", null, t("spend.category.refund", { month: refundMonth })) : null);
    const amount = total ? React.createElement(Amount, { amount: signed ? directed : total,
      symbol: workspace, compact: signed && compactAmounts, ledgerDecimals: workspace, signed, t, locale })
      : React.createElement("span", { className: cls("tx-multi") }, t("transactions.total.multi"));
    const amountCaption = React.createElement("span", { className: cls("detail-total-label") }, t("transactions.total.caption"));
    return React.createElement("section", { className: cls("tx-detail", simpleFlow && "detail-simple-flow"),
      "aria-label": workspace ? t("detail.title") : undefined },
      workspace ? React.createElement(React.Fragment, null,
        React.createElement("div", { className: cls("transactions-summary-head", "transaction-detail-head") },
          React.createElement("h2", null, t("detail.title")),
          React.createElement("span", null, date, row ? " · " + t(`transactions.type.${row.kind}`) : null)),
        React.createElement("div", { className: cls("transaction-detail-hero") },
          React.createElement("div", null,
            React.createElement("h3", { translate: "no" }, title),
            narration ? React.createElement("p", { translate: "no" }, narration) : null,
            row?.categories.length ? React.createElement("p", { translate: "no" }, row.categories.map((account) => accountParts(account).name).join("、")) : null,
            otherMeta),
          React.createElement("div", { className: cls("transaction-detail-amount") }, signed ? null : amountCaption, amount)))
        : React.createElement(React.Fragment, null,
          React.createElement("div", { className: cls("detail-meta") }, date,
            React.createElement("span", { translate: "no" }, title),
            narration ? React.createElement("span", { translate: "no" }, narration) : null, otherMeta),
          React.createElement("div", { className: cls("detail-total") }, amountCaption, amount)),
      accountEffects ? React.createElement("div", { className: cls("detail-total", "detail-account") },
        React.createElement("span", { className: cls("detail-total-label") }, t(spendRow ? "spend.category.effect" : "detail.account.effect")),
        accountEffects.map((amount, index) => React.createElement(Amount, { key: `${amount.commodity}-${index}`, amount, liability: accountView.liability, signed: Boolean(spendRow), t, locale }))) : null,
      simpleFlow ? TransactionFlowList({ flow, branch: branchInspected ? branch : undefined, compactAmounts, onSelectBranch: pickBranch, t, locale })
        : flow ? React.createElement("div", { className: cls("flow") },
        React.createElement("div", { className: cls("flow-head") },
          React.createElement("span", null, t("flow.source")),
          React.createElement("span", null, t("flow.destination"))),
        flowDiagram({ flow, branch, compact: false, t, locale, onSelectBranch }),
        flowDiagram({ flow, branch, compact: true, t, locale, onSelectBranch })) : null,
      branchView ? React.createElement("div", { className: cls("branch") },
        React.createElement("div", { className: cls("branch-head") },
          React.createElement("span", { className: cls("branch-side") }, t(branchView.source ? "detail.branch.source" : "detail.branch.destination")),
          React.createElement("code", { className: cls("branch-account"), translate: "no" }, branchView.account)),
        React.createElement("div", { className: cls("branch-info") },
          React.createElement(Amount, { amount: branchView.amount, t, locale }),
          React.createElement("span", { className: cls("branch-percent") }, t("detail.branch.percent", { percent: branchView.percent })))) : null,
      React.createElement("details", { key: transaction.date + ":" + transaction.narration + ":" + transaction.payee,
        className: cls("postings"), "data-tx-postings": "", open: !flow },
        React.createElement("summary", { className: cls("postings-head") }, t("transactions.postings", { count: transaction.postings.length })),
        React.createElement("div", { className: cls("postings-rows") }, transaction.postings.map(postingRow))));
  }
  function refundSpendingMonth(transaction, spendRow) {
    return spendRow && transaction.metadata["moneypal-refund"] === true ? spendRow.attributedDate.slice(0, 7) : undefined;
  }

  const transactionIconPaths = {
    search: "M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l4.5 4.5",
    chart: "M5 19v-5m7 5V9m7 10V5",
    forward: "M4 12h15m-5-5 5 5-5 5",
    home: "m3 10 9-7 9 7m-15-1v11h12V9m-8 11v-6h4v6",
    transit: "M5 12h14M8 18v2m8-2v2m-8-5h.01m7.99 0h.01M8 4h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z",
    shop: "M5 8h14l1 12H4L5 8zm4 2V7a3 3 0 1 1 6 0v3",
    food: "M5 4v6a3 3 0 0 0 6 0V4M8 4v16m8-7h3V4c-3 1-4 5-3 9zm3 0v7",
    income: "M3 8V6l16-2v4M5 8h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zm11 6h2",
    expense: "M12 16V4m-4 4 4-4 4 4M5 15v5h14v-5",
    refund: "M9 5 5 9l4 4M5 9h10a4 4 0 0 1 0 8h-4",
    transfer: "M4 8h15l-3-3M20 16H5l3 3",
    other: "M6 4h12v16l-3-2-3 2-3-2-3 2zM9 8h6m-6 4h6",
  };

  function TransactionIcon({ name }) {
    return React.createElement("svg", { className: cls("transaction-icon"), viewBox: "0 0 24 24", "aria-hidden": "true",
      fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" },
      React.createElement("path", { d: transactionIconPaths[name] }));
  }

  const expenseIcons = new Map([
    ...["居住", "住房", "居家", "房租", "物业费", "保洁费", "rent", "housing", "home"].map((name) => [name, "home"]),
    ...["交通", "通勤", "地铁", "打车", "transport", "transportation", "transit"].map((name) => [name, "transit"]),
    ...["家庭", "日用", "日用品", "超市", "购物", "服饰", "shopping", "grocery", "groceries"].map((name) => [name, "shop"]),
    ...["餐饮", "饮食", "午餐", "food", "dining", "meals"].map((name) => [name, "food"]),
  ]);

  function transactionRowIcon(row) {
    if (row.kind !== "expense") return row.kind;
    const matches = row.categories.flatMap((account) => account.split(":").slice(1)
      .map((segment) => expenseIcons.get(segment.replace(/^[A-Z][0-9]*-/u, "").toLowerCase())).filter(Boolean));
    return matches[0] ?? "expense";
  }

  /* 账户视图显示该账户的余额变化；全部账户时对可确定的收支显示方向。 */
  function TransactionsRow({ transaction, index, selected, selectable, row, onSelectTransaction, account, commodity, liability, spendRow, t, locale }) {
    const total = spendRow?.amount ?? (account ? runtime.transactionAccountEffect(transaction, account, commodity) : null);
    const listTotal = account ? null : runtime.transactionListTotal(transaction);
    const signedAmount = listTotal?.kind === "total" ? directedTransactionAmount(row) : null;
    const label = runtime.transactionLabel(transaction) || t("transactions.label.untitled");
    const funding = transaction.postings.filter(({ account }) => row?.funding.includes(account) ?? /^(Assets|Liabilities)(:|$)/u.test(account));
    const accountNames = (postings) => [...new Set(postings.map((posting) => posting.account))];
    const incoming = accountNames(funding.filter(({ units }) => !units.quantity.startsWith("-") && /[1-9]/u.test(units.quantity)));
    const outgoing = accountNames(funding.filter(({ units }) => units.quantity.startsWith("-")));
    const transfer = row ? row.kind === "transfer" : outgoing.length > 0 && incoming.some((destination) => !outgoing.includes(destination));
    const sources = row?.funding ?? (spendRow ? accountNames(funding) : runtime.transactionSources(transaction));
    const categories = spendRow ? [account] : row?.categories ?? accountNames(transaction.postings.filter(({ account }) => /^Expenses(:|$)/u.test(account)));
    const shortNames = (accounts) => accounts.map((name) => accountParts(name).name).join("、");
    const route = transfer && outgoing.length && incoming.length
      ? t("transactions.transfer.route", { from: shortNames(outgoing), to: shortNames(incoming) })
      : shortNames(sources);
    const typeLabel = categories.length ? shortNames(categories) + (row?.kind === "refund" ? " · " + t("transactions.type.refund") : "")
      : row ? t(`transactions.type.${row.kind}`) : transfer ? t("transactions.transfer") : "";
    const refundMonth = refundSpendingMonth(transaction, spendRow);
    const positive = !account && signedAmount && !signedAmount.quantity.startsWith("-");
    return React.createElement("button", {
      type: "button", className: cls("tx", selected && "tx-pressed"),
      "data-tx-index": index, "aria-pressed": selectable ? String(selected) : undefined,
      onClick: () => onSelectTransaction(index),
    },
      React.createElement("span", { className: cls("tx-glyph") }, TransactionIcon({ name: row ? transactionRowIcon(row) : "other" })),
      React.createElement("span", { className: cls("tx-main") },
        React.createElement("span", { className: cls("tx-name"), translate: "no" }, label),
        transaction.payee && transaction.narration && transaction.narration !== label
          ? React.createElement("span", { className: cls("tx-source"), translate: "no" }, transaction.narration) : null,
        typeLabel || route ? React.createElement("span", { className: cls("tx-source", "tx-meta", !typeLabel && "tx-meta-account-only") },
          typeLabel ? React.createElement("span", { className: cls("tx-category"),
            title: categories.join("、") || undefined, translate: categories.length ? "no" : undefined }, typeLabel) : null,
          route ? React.createElement("span", { className: cls("tx-account-inline"), title: sources.join("、"), translate: "no" },
            typeLabel ? React.createElement("span", { "aria-hidden": "true" }, "·") : null,
            React.createElement("span", { className: cls("tx-account-text") }, route)) : null) : null,
        refundMonth ? React.createElement("span", { className: cls("tx-source") }, t("spend.category.refund", { month: refundMonth })) : null),
      React.createElement("span", { className: cls("tx-account"), title: sources.join("、") || undefined, translate: "no" }, route),
      React.createElement("span", { className: cls("tx-side", positive && "tx-positive") },
        account
          ? (total ? React.createElement(Amount, { amount: total, liability, signed: true, t, locale }) : React.createElement("span", { className: cls("tx-multi") }, t("transactions.total.multi")))
          : (listTotal.kind === "total"
            ? React.createElement(Amount, { amount: signedAmount ?? listTotal.amount, liability, symbol: true,
              compact: commodity === listTotal.amount.commodity, signed: Boolean(signedAmount), ledgerDecimals: true, t, locale })
            : React.createElement("span", { className: cls("tx-multi") }, t(listTotal.kind === "multi" ? "transactions.total.multi" : "transactions.total.postings")))),
      Chevron());
  }
  /* 流水列表：日期倒序由宿主保证，界面按连续同日归组、不重排（同日跨页由宿主保证不重不漏）。 */
  function TransactionsList({ transactions, selected, selectable, onSelectTransaction, account, commodity, liability, spendRows, rows, daily, summaryCommodity, crossYear, t, locale }) {
    const dateFormat = new Intl.DateTimeFormat(locale, { year: crossYear ? "numeric" : undefined, month: "short", day: "numeric", timeZone: "UTC" });
    const weekdayFormat = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
    const groups = [];
    transactions.forEach((transaction, index) => {
      const last = groups[groups.length - 1];
      if (last && last.date === transaction.date) last.items.push({ transaction, index });
      else groups.push({ date: transaction.date, items: [{ transaction, index }] });
    });
    return React.createElement("div", { className: cls("tape") },
      groups.map((group) => React.createElement(React.Fragment, { key: group.date },
        React.createElement("div", { className: cls("date-group") },
          React.createElement("time", { dateTime: group.date, translate: "no" },
            dateFormat.format(new Date(group.date)),
            React.createElement("span", { className: cls("day-weekday") }, weekdayFormat.format(new Date(group.date)))),
          React.createElement("span", { className: cls("day-totals") },
            [["income", daily?.[group.date]?.income], ["expense", daily?.[group.date]?.expenses]].map(([key, amounts]) => {
              const amount = amounts?.find((item) => item.commodity === summaryCommodity);
              return amount ? React.createElement("span", { key }, t(`transactions.${key}`), " ",
                React.createElement(Amount, { amount, compact: true, ledgerDecimals: true, symbol: true, t, locale })) : null;
            }))),
        React.createElement("ul", { className: cls("day-rows") },
          group.items.map(({ transaction, index }) => React.createElement("li", { key: index }, TransactionsRow({
            transaction, index, selected: selectable && selected === index, selectable, row: rows?.[index],
            onSelectTransaction, account, commodity, liability, spendRow: spendRows?.[index], t, locale,
          })))))));
  }
  const SEARCH_DELAY_MS = 250;

  function TransactionSearch({ committed, reset, detailScreen, onSearch, t }) {
    const [draft, setDraft] = React.useState(committed);
    const timer = React.useRef();
    const composing = React.useRef(false);
    React.useLayoutEffect(() => {
      const restore = () => {
        clearTimeout(timer.current);
        composing.current = false;
        setDraft(committed);
      };
      const onVisibilityChange = () => { if (document.hidden) restore(); };
      restore();
      document.addEventListener("visibilitychange", onVisibilityChange);
      return () => {
        clearTimeout(timer.current);
        document.removeEventListener("visibilitychange", onVisibilityChange);
      };
    }, [committed, reset, detailScreen]);

    const submit = (value, immediate = false) => {
      clearTimeout(timer.current);
      if (value === committed) return;
      const commit = () => { if (!document.hidden) onSearch(value); };
      if (immediate || value === "") commit();
      else timer.current = setTimeout(commit, SEARCH_DELAY_MS);
    };
    const label = t("transactions.filter.search");
    return React.createElement("label", { className: cls("filter-field", "filter-grow", "transaction-search") },
      TransactionIcon({ name: "search" }),
      React.createElement("input", {
        className: cls("filter-search"), type: "search", "aria-label": label,
        placeholder: t("transactions.filter.searchPlaceholder"), value: draft,
        onChange: (event) => {
          const value = event.currentTarget.value;
          setDraft(value);
          if (!composing.current && !event.nativeEvent.isComposing) submit(value);
        },
        onCompositionStart: () => {
          composing.current = true;
          clearTimeout(timer.current);
        },
        onCompositionEnd: (event) => {
          if (!composing.current) return;
          composing.current = false;
          const value = event.currentTarget.value;
          setDraft(value);
          submit(value);
        },
        onKeyDown: (event) => {
          if (event.key !== "Enter" || composing.current || event.nativeEvent.isComposing) return;
          event.preventDefault();
          submit(event.currentTarget.value, true);
        },
      }));
  }

  function TransactionsPeriod({ view, commodities, onCommodity, onRecent, onMonth, onRange, t, locale }) {
    const [customOpen, setCustomOpen] = React.useState(view.period === "custom");
    const [invalidRange, setInvalidRange] = React.useState(null);
    const rangeErrorId = React.useId();
    const rangeRef = React.useRef(null);
    React.useLayoutEffect(() => {
      if (invalidRange) rangeRef.current?.elements.namedItem(invalidRange.focus)?.focus();
    }, [invalidRange]);
    const current = runtime.localDate(new Date()).slice(0, 7);
    const previous = runtime.shiftTransactionMonth(current, -1);
    const selected = view.period ?? "recent";
    const selectedMonth = /^\d/u.test(selected) ? selected : current;
    const months = [...new Set([current, previous, selectedMonth])];
    const setMonth = (month) => {
      setCustomOpen(false);
      onMonth(month);
    };
    const choosePeriod = (value) => {
      setInvalidRange(null);
      if (value === "custom") setCustomOpen(true);
      else if (value === "recent") {
        setCustomOpen(false);
        onRecent();
      } else setMonth(value);
    };
    const monthLabel = (month) => new Intl.DateTimeFormat(locale, {
      year: "numeric", month: "long", timeZone: "UTC",
    }).format(new Date(month + "-01"));
    const currencies = typeof Intl.supportedValuesOf === "function" ? new Set(Intl.supportedValuesOf("currency")) : null;
    const currencyOnly = commodities.length > 0 && currencies && commodities.every((value) => currencies.has(value));
    return React.createElement(React.Fragment, null,
      React.createElement("div", { className: cls("transactions-top") },
        React.createElement("h1", null, t("tab.transactions")),
        React.createElement("div", { className: cls("transactions-controls") },
          React.createElement("div", { className: cls("transactions-period"), role: "group", "aria-label": t("transactions.period") },
          React.createElement("button", { className: cls("period-step"), type: "button", "aria-label": t("transactions.period.older"),
            disabled: customOpen || selectedMonth <= "0100-01",
            onClick: () => setMonth(runtime.shiftTransactionMonth(selectedMonth, -1)) }, Chevron()),
          React.createElement("select", { className: cls("filter-select"), "aria-label": t("transactions.period"),
            value: customOpen ? "custom" : selected, onChange: (event) => choosePeriod(event.currentTarget.value) },
            React.createElement("option", { value: "recent" }, t("transactions.period.recent")),
            months.map((month) => React.createElement("option", { key: month, value: month }, monthLabel(month))),
            React.createElement("option", { value: "custom" }, t("transactions.period.custom"))),
          React.createElement("button", { className: cls("period-step"), type: "button", "aria-label": t("transactions.period.newer"),
            disabled: customOpen || selectedMonth >= current,
            onClick: () => setMonth(runtime.shiftTransactionMonth(selectedMonth, 1)) }, Chevron())),
        React.createElement("select", { className: cls("filter-select"), "data-transaction-commodity": "", "aria-label": t(currencyOnly ? "transactions.filter.currency" : "transactions.filter.commodity"), translate: "no",
          value: view.commodity ?? "", onChange: (event) => onCommodity(event.currentTarget.value || undefined) },
          React.createElement("option", { value: "" }, t(currencyOnly ? "transactions.filter.currencyAll" : "transactions.filter.commodityAll")),
          commodities.map((commodity) => React.createElement("option", { key: commodity, value: commodity }, commodity))))),
      customOpen ? React.createElement("form", { className: cls("transactions-range"), key: view.begin + ":" + view.end, ref: rangeRef, noValidate: true,
        onSubmit: (event) => {
          event.preventDefault();
          const dates = new FormData(event.currentTarget);
          const begin = dates.get("begin");
          const end = dates.get("end");
          const fields = ["begin", "end"].filter((key) => !runtime.isAbsoluteDate(dates.get(key)));
          const reversed = !fields.length && begin > end;
          setInvalidRange(fields.length || reversed ? { fields, reversed, focus: fields[0] ?? "begin" } : null);
          onRange(begin, end);
        } },
        ["begin", "end"].map((key) => {
          const invalid = invalidRange?.reversed || invalidRange?.fields.includes(key);
          return React.createElement("label", { key, className: cls("filter-field") },
            React.createElement("span", { className: cls("filter-label") }, t(`transactions.filter.${key}`)),
            React.createElement("input", { className: cls("filter-date"), type: "date", name: key, defaultValue: view[key],
              "aria-invalid": invalid || undefined, "aria-describedby": invalid ? rangeErrorId : undefined }));
        }),
        React.createElement("button", { className: cls("overview-control", "asset-control"), type: "submit" }, t("transactions.period.apply")),
        invalidRange ? React.createElement("p", { className: cls("range-invalid"), role: "alert", id: rangeErrorId }, t("transactions.filter.rangeInvalid")) : null) : null);
  }

  function TransactionsSummary({ view, commodity, onAnalysis, t, locale }) {
    const summary = view.summary;
    const terms = [["income", summary?.income], ["expense", summary?.expenses], ["net", summary?.net]];
    const amountFor = (amounts) => summary && commodity ? amounts?.find((amount) => amount.commodity === commodity) ?? { quantity: "0", commodity } : undefined;
    const prior = summary?.comparison;
    const comparison = prior && commodity ? runtime.periodComparison(amountFor(summary.expenses), amountFor(prior.expenses)) : null;
    const comparisonLabel = view.period === runtime.localDate(new Date()).slice(0, 7) ? "transactions.comparison.partial" : "transactions.comparison";
    const change = comparison?.difference.quantity;
    const changeDirection = change && /[1-9]/u.test(change) ? change.startsWith("-") ? "decrease" : "increase" : null;
    const title = view.period && /^\d/u.test(view.period)
      ? t("transactions.summary.month", { month: new Intl.DateTimeFormat(locale, { month: "numeric", timeZone: "UTC" }).format(new Date(view.begin + "T00:00:00Z")) })
      : t("transactions.summary.range");
    return React.createElement("section", { className: cls("transactions-summary"), "aria-label": title },
      React.createElement("div", { className: cls("transactions-summary-head") },
        React.createElement("h2", null, title),
        React.createElement("span", { title: `${fmtAsOf(view.begin, locale)} – ${fmtAsOf(view.end, locale)}` },
          transactionDateRange(view.begin, view.end, locale), commodity ? " · " : null,
          commodity ? React.createElement("span", { translate: "no" }, commodity) : null)),
      React.createElement("p", { className: cls("transactions-summary-scope") },
        commodity ? t("transactions.summary.currency", { commodity }) + " · " : null, t("transactions.summary.filters")),
      React.createElement("dl", { className: cls("transactions-stats"), "aria-busy": view.loading && !summary ? true : undefined },
        terms.map(([key, amounts]) => React.createElement("div", { key },
          React.createElement("dt", null, t(`transactions.${key}`)),
          React.createElement("dd", { className: key === "net" ? cls("transactions-net") : undefined },
            React.createElement(Amount, { amount: amountFor(amounts), ledgerDecimals: true, symbol: true, compact: true, t, locale }))))),
      React.createElement("div", { className: cls("transactions-summary-foot") },
        React.createElement("div", null,
          React.createElement("p", null, t("transactions.scope")),
          comparison ? React.createElement("p", null, t(comparisonLabel),
            changeDirection ? React.createElement(React.Fragment, null, " ", t(`transactions.comparison.${changeDirection}`), " ",
              React.createElement("strong", { className: cls("transactions-comparison", `transactions-${changeDirection}`) },
                React.createElement(Amount, { amount: { ...comparison.difference, quantity: change.replace(/^-/, "") }, ledgerDecimals: true, symbol: true, compact: true, t, locale }),
                comparison.percent ? `（${comparison.percent.replace(/^[+-]/, "")}%）` : null))
              : " " + t("transactions.comparison.equal")) : null),
        React.createElement("button", { className: cls("transactions-analysis-trigger"), type: "button",
          disabled: !summary, "aria-expanded": Boolean(view.analysisOpen), "data-transaction-analysis": "", onClick: onAnalysis },
          TransactionIcon({ name: "chart" }), t("transactions.analysis"), Chevron())));
  }

  function TransactionsAnalysis({ view, commodity, onCategory, t, locale }) {
    const categories = view.summary.categories.flatMap(({ account, amounts }) => {
      const amount = amounts.find((item) => item.commodity === commodity);
      return amount ? [{ account, amount }] : [];
    }).sort((a, b) => runtime.compareAmountsDescending(a.amount, b.amount));
    const largest = categories.find(({ amount }) => !amount.quantity.startsWith("-") && /[1-9]/u.test(amount.quantity));
    return React.createElement("section", { className: cls("transactions-analysis"), "aria-label": t("transactions.analysis") },
      React.createElement("div", { className: cls("transactions-summary-head") },
        React.createElement("h2", { tabIndex: -1, "data-analysis-heading": "" }, t("transactions.analysis")),
        React.createElement("span", { translate: "no" }, commodity)),
      React.createElement("p", null, t(categories.length ? "transactions.analysis.help" : "transactions.analysis.empty")),
      categories.map(({ account, amount }) => {
        const positive = largest && !amount.quantity.startsWith("-") && /[1-9]/u.test(amount.quantity);
        const { name, path } = accountParts(account);
        return React.createElement("button", { type: "button", key: account, className: cls("transactions-category"),
          onClick: () => onCategory(account, commodity), title: account },
          React.createElement("span", { translate: "no" }, name,
            path ? React.createElement("small", null, path) : null),
          React.createElement(Amount, { amount, ledgerDecimals: true, symbol: true, compact: true, t, locale }),
          Chevron(),
          positive ? React.createElement("span", { className: cls("transactions-category-track"), "aria-hidden": "true" },
            React.createElement("span", { style: { width: runtime.transactionCategoryWidth(amount, largest.amount) } })) : null);
      }));
  }

  // 生效条件只读取已提交状态；与控件分开渲染，供标题区复用。
  function TransactionConditions({ state, onAccount, onCommodity, onSearch, onKind, onClearCategory, count, t }) {
    const view = state.transactions;
    const clear = (callback, selector) => () => {
      callback();
      requestAnimationFrame(() => document.querySelector(selector)?.focus());
    };
    const conditions = view && !view.spendCategory ? [
      view.account && { key: "account", label: view.account, callback: () => onAccount(undefined), selector: state.narrow ? "[data-transaction-filters-toggle]" : "[data-transaction-account]" },
      view.kind && { key: "kind", label: t(`transactions.type.${view.kind}`), callback: () => onKind(undefined), selector: state.narrow ? "[data-transaction-filters-toggle]" : "[data-transaction-kind]" },
      view.expenseAccount && { key: "category", label: accountParts(view.expenseAccount).name.replace(/^C-/, ""), full: view.expenseAccount, callback: onClearCategory },
      view.commodity && { key: "commodity", label: view.commodity, callback: () => onCommodity(undefined), selector: "[data-transaction-commodity]" },
      view.search && { key: "search", label: view.search, callback: () => onSearch(""), selector: ".dsh-moneypal-balance-filter-search" },
    ].filter(Boolean) : [];
    const separator = (key) => React.createElement("span", { key, "aria-hidden": "true" }, " · ");
    return React.createElement("div", { className: cls("transaction-conditions") },
      conditions.map(({ key, label, full, callback, selector }, index) => React.createElement(React.Fragment, { key },
        index ? separator("separator") : null,
        React.createElement("button", {
          type: "button", title: full ?? label, "aria-label": t("transactions.filters.clear", { condition: full ?? label }),
          ...(key === "category" ? { "data-transaction-category": "" } : {}),
          onClick: selector ? clear(callback, selector) : callback,
        }, React.createElement("span", { translate: "no" }, label), React.createElement("span", { "aria-hidden": "true" }, " ×")))),
      count !== undefined ? React.createElement(React.Fragment, null,
        conditions.length ? separator("count-separator") : null,
        React.createElement("span", { className: cls("transaction-count"), role: "status" }, t("transactions.count", { count }))) : null);
  }
  function TransactionsFilters({ state, onAccount, onCommodity, onSearch, onKind, onClearCategory, searchReset, detailScreen, t }) {
    const view = state.transactions;
    if (!view) return null;
    const snapshot = state.snapshot;
    const known = snapshot ? [...snapshot.assets.accounts, ...snapshot.liabilities.accounts].map((item) => item.account) : [];
    const accounts = [...new Set([...view.accountOptions ?? [], ...known, ...view.account ? [view.account] : []])].sort();
    const liability = view.account ? runtime.isLiabilityAccount(view.account, snapshot?.accountTypes?.liabilities) : false;
    const option = (value, label = value) => React.createElement("option", { key: value, value }, label);
    const control = (key, value, options, onChange, extra = {}) => React.createElement("label", { className: cls("filter-field") },
      React.createElement("span", { className: cls("filter-label", "transaction-control-label") }, t(key)),
      React.createElement("select", { ...extra, className: cls("filter-select"), "aria-label": t(key),
        value: value ?? "", onChange: (event) => onChange(event.currentTarget.value || undefined) }, options));
    const controls = React.createElement(React.Fragment, null,
      control("transactions.filter.account", view.account,
        [option("", t("transactions.filter.accountAll")), ...accounts.map((name) => option(name))], onAccount, { "data-transaction-account": "" }),
      control("transactions.type", view.kind, [option("", t("transactions.type.all")),
        ...["expense", "income", "refund", "transfer", "other"].map((kind) => option(kind, t(`transactions.type.${kind}`)))], onKind, { "data-transaction-kind": "" }));
    return React.createElement("div", { className: cls("filters", "transaction-filters") },
      React.createElement(TransactionSearch, {
        key: state.selection, committed: view.search ?? "", reset: searchReset, detailScreen, onSearch, t,
      }),
      state.narrow ? React.createElement("details", { key: state.selection, className: cls("transaction-filter-disclosure") },
        React.createElement("summary", { "data-transaction-filters-toggle": "" }, t("transactions.filters.toggle")),
        React.createElement("div", { className: cls("transaction-filter-controls") }, controls)) : controls,
      view.account ? React.createElement("p", { className: cls("effect-label") }, t(liability ? "transactions.effect.debt" : "transactions.effect.balance")) : null);
  }
  /* 分页：上一页/下一页由页码与 hasMore 驱动；读取期间禁用，筛选变更由控制器重置到第一页。 */
  function TransactionsPager({ page, hasMore, loading, onPrev, onNext, t }) {
    return React.createElement("nav", { className: cls("pager") },
      React.createElement("button", { type: "button", className: cls("pager-btn"), onClick: onPrev, disabled: page <= 1 || loading }, t("transactions.page.prev")),
      React.createElement("span", { className: cls("pager-status") }, t("transactions.page.status", { page })),
      React.createElement("button", { type: "button", className: cls("pager-btn"), onClick: onNext, disabled: !hasMore || loading }, t("transactions.page.next")));
  }
  /* 资金明细正文：未选择账本时与账户总览共用工作区检查状态；正文判定集中在 runtime.transactionsBodyView。
   * 有账本时为资金明细工作区：宽屏同屏两栏（左列表右详情），窄屏逐屏切换（data-detail 驱动 CSS 显隐，
   * 列表 DOM 始终保留以便返回时恢复滚动与焦点）。详情栏含窄屏「返回」按钮；未选中交易时为占位说明。
   * 有筛选的空结果提供「清除筛选」，读取失败提供「重试」（按失败条件重读）；翻页保持筛选。 */
  function transactionsBodyFor({ state, currency, onAssetExcluded, onRefresh, onRetry, onRetryTransactions, onSelectTransaction, onSelectBranch, onBack, onBackToOverview, onAccount, onCommodity, onSearch, onKind, onRecent, onMonth, onRange, onAnalysis, onCategory, onClearCategory, onNextPage, onPrevPage, onClearFilters, searchReset, t, locale }) {
    if (!state.selection) return pageBodyFor({ state, onRefresh, onRetry, t, locale });
    const view = state.transactions;
    const body = runtime.transactionsBodyView(view);
    const detailScreen = runtime.transactionDetailScreen(state);
    const accountView = {
      account: view?.account,
      commodity: view?.commodity,
      liability: Boolean(view?.account && runtime.isLiabilityAccount(view.account, state.snapshot?.accountTypes?.liabilities)),
    };
    const pager = view && (view.page > 1 || view.hasMore)
      ? TransactionsPager({ page: view.page, hasMore: view.hasMore, loading: view.loading, onPrev: onPrevPage, onNext: onNextPage, t })
      : null;
    const category = view?.spendCategory;
    const options = view?.summary?.commodities ?? [];
    const summaryCommodity = view?.commodity ?? (options.includes(currency) ? currency : options.includes("CNY") ? "CNY" : options[0]) ?? currency;
    const analysis = Boolean(!category && view?.summary && view.analysisOpen);
    const desktopPreview = !state.narrow && !category && !analysis && body.kind === "list" ? 0 : undefined;
    const selected = view?.selected ?? desktopPreview;
    const assetAccount = !category && view?.account && runtime.canExcludeAssetFromDistribution(state, view.account, currency) ? view.account : undefined;
    const assetExcluded = assetAccount && state.assetDistribution?.excludedAccounts.includes(assetAccount);
    const assetScope = assetAccount ? React.createElement("div", { className: cls("account-scope") },
      React.createElement("button", { type: "button", className: cls("account-scope-back"), onClick: onBackToOverview }, Chevron({ back: true }), t("spend.category.back")),
      React.createElement("h2", { tabIndex: -1, "data-account-heading": "", translate: "no" }, assetAccount),
      React.createElement("p", { className: cls("account-scope-period") }, `${fmtAsOf(view.begin, locale)} – ${fmtAsOf(view.end, locale)}`),
      React.createElement("div", { className: cls("account-scope-actions") },
        React.createElement("button", { className: cls("asset-control", "overview-control"), type: "button", onClick: () => onAssetExcluded(assetAccount, !assetExcluded) },
          t(assetExcluded ? "account.includeInAssets" : "account.excludeFromAssets")),
        React.createElement("span", { role: "status" }, t(assetExcluded ? "account.excludedFromAssets" : "account.includedInAssets")))) : null;
    const filters = category
      ? React.createElement("div", { className: cls("spend-scope") },
          React.createElement("button", { type: "button", className: cls("state-action"), "data-spend-back": "", onClick: onBackToOverview }, t("spend.category.back")),
          React.createElement("div", { className: cls("spend-path"), translate: "no" }, category.account),
          React.createElement("div", null, t("spend.category.period", { month: category.month }), " · ", React.createElement("span", { translate: "no" }, category.commodity)))
      : TransactionsFilters({ state, onAccount, onCommodity, onSearch, onKind, onClearCategory, searchReset, detailScreen, t });
    let listBody;
    if (body.kind === "loading") listBody = TransactionsLoading({ t });
    else if (body.kind === "retryable") listBody = StateBody({ title: t("transactions.error.title"), action: t("action.retry"), alert: true, onAction: onRetryTransactions });
    else if (body.kind === "empty") listBody = React.createElement(React.Fragment, null,
      StateBody({
        title: category ? t("spend.category.empty") : t(body.clearable ? "transactions.empty.filtered.title" : "transactions.empty.title"),
        description: category ? undefined : t(body.clearable ? "transactions.empty.filtered.description" : "transactions.empty.description"),
        action: body.clearable ? t("transactions.empty.clear") : undefined,
        onAction: onClearFilters,
      }),
      // 越界页返回空结果时仍保留分页入口，用户可「上一页」退回（页码 > 1 时出现）。
      pager);
    else listBody = React.createElement(React.Fragment, null,
      TransactionsList({
        transactions: body.transactions, selected, selectable: !state.narrow && !analysis,
        onSelectTransaction, account: accountView.account, commodity: accountView.commodity, liability: accountView.liability,
        spendRows: view?.spendRows, rows: view?.rows, daily: view?.daily, summaryCommodity,
        crossYear: view?.begin.slice(0, 4) !== view?.end.slice(0, 4), t, locale,
      }),
      pager);
    // 详情栏：读取/失败/空结果期间无交易对象（重新读取会清空选中），回退为占位说明，返回按钮始终可用。
    const detailTransaction = selected !== undefined ? view?.transactions[selected] : undefined;
    const detailPane = React.createElement("div", { className: cls("detail-pane") },
      React.createElement("button", { type: "button", className: cls("detail-back"), "data-detail-back": "", onClick: onBack },
        Chevron({ back: true }), t("detail.back")),
      analysis ? TransactionsAnalysis({ view, commodity: summaryCommodity, onCategory, t, locale })
        : detailTransaction
        ? React.createElement(TransactionDetail, { key: selected, transaction: detailTransaction, branch: view.branch, accountView, spendRow: view.spendRows?.[selected],
            row: view.rows?.[selected], workspace: true, t, locale, onSelectBranch })
        : StateBody({ title: t("detail.placeholder.title"), description: t("detail.placeholder.description") }));
    const count = view?.loading || view?.error ? undefined : view?.matchedCount ?? view?.transactions.length;
    return React.createElement("div", { className: cls("transactions-page") },
      view && !category && !detailScreen ? React.createElement(React.Fragment, null,
        React.createElement(TransactionsPeriod, { key: state.selection, view, onCommodity, onRecent, onMonth, onRange, t, locale,
          commodities: [...new Set([...view.commodityOptions, ...options, ...(view.commodity ? [view.commodity] : [])])].sort() }),
        TransactionsSummary({ view, commodity: summaryCommodity, onAnalysis, t, locale })) : null,
      React.createElement("div", { className: cls("workspace"), "data-detail": detailScreen ? "true" : "false" },
        React.createElement("div", { className: cls("tape-pane") }, assetScope,
          React.createElement("div", { className: cls("transactions-list-panel") },
            React.createElement("div", { className: cls("tape-head") },
              React.createElement("h2", null, t("transactions.list.title")),
              TransactionConditions({ state, onAccount, onCommodity, onSearch, onKind, onClearCategory, count, t })),
            filters, listBody)),
        detailPane));
  }

  /* 页首账本切换器：手动选择经 AccountsController 持久化到 localStorage，下次访问优先恢复；
   * 只展示可用账本和当前账本，同名账本使用宿主生成的目录提示区分。 */
  function LedgerPicker({ state, onSelect, t }) {
    if (!state.selection) return null;
    const candidates = state.candidates ?? [];
    const choices = candidates.filter((item) => item.status === "candidate" || item.workspaceId === state.selection);
    const title = choices.find((item) => item.workspaceId === state.selection)?.title ?? state.selectionTitle;
    if (!choices.some((item) => item.workspaceId !== state.selection)) {
      return React.createElement("h2", { className: cls("ledger-name"), title, translate: "no" }, title);
    }
    if (!choices.some((item) => item.workspaceId === state.selection)) {
      choices.unshift({ workspaceId: state.selection, title: state.selectionTitle });
    }
    return React.createElement("div", { className: cls("ledger-control"), title, translate: "no" },
      React.createElement("h2", { className: cls("ledger-name") }, title),
      React.createElement("select", {
        className: cls("ledger-picker"),
        "aria-label": t("page.switchLedger"),
        value: state.selection,
        onChange: (event) => onSelect(event.currentTarget.value),
      }, choices.map((item) => React.createElement("option", {
        key: item.workspaceId,
        value: item.workspaceId,
        disabled: item.status !== "candidate",
      }, item.directoryHint ? `${item.title} · ${item.directoryHint}` : item.title))));
  }
  function PageHeader({ state, tabs, refreshLabel, busy, onRefresh, onSelect, t }) {
    return React.createElement("header", { className: cls("toolbar") },
      React.createElement("div", { className: cls("title") },
        React.createElement("div", { className: cls("header-main") },
          React.createElement("div", { className: cls("ledger-line") },
            React.createElement("img", { className: cls("logo"), src: LOGO_SRC, alt: "", "aria-hidden": "true", draggable: false }),
            React.createElement(LedgerPicker, { state, onSelect, t })),
          tabs)),
      state.selection ? React.createElement(Icon, { label: refreshLabel, onClick: onRefresh, disabled: busy }) : null);
  }
  function freshLabel({ state, snapshot, t, locale }) {
    if (state.tab === "transactions") {
      const view = state.transactions;
      return view && !view.loading && !view.error && view.refreshedAt !== undefined
        ? t("footer.updatedAt", { time: fmtClock(view.refreshedAt, locale) }) : "—";
    }
    if (!snapshot) return "—";
    if (state.stale) return state.refreshedAt ? t("footer.lastSuccess", { time: fmtClock(state.refreshedAt, locale) }) : "—";
    return state.refreshedAt ? t("footer.updatedAt", { time: fmtClock(state.refreshedAt, locale) }) : "—";
  }
  /* 页面正文：判定顺序集中在 runtime.pageBodyView（固定顺序、领域层测试覆盖），此处只做状态到元素的映射。
   * 空账本（empty）与“没有可用账本”（zero）是不同状态、不同文案；retryable 携带宿主净化的安全文案。 */
  /* 支出类目行即构成图的图例：色点与环形扇区同色（顶层类目名取色，子行继承顶层色），
   * 仅顶层汇总行显示相对正净额合计的占比，零额与负额类目显示「不参与占比」（口径说明见
   * spend.chart.scope）；「本类目直接记账」行金额取自直接记账，不显示父类目占比。
   * 金额与流水入口保持既有行为。 */
  function SpendCategoryRows({ nodes, chart, expanded, onToggle, onOpen, t, locale }) {
    const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
    const row = (node, label, amount, props, showShare = true) => {
      const entry = showShare ? chart?.entries.find((item) => item.account === node.account) : undefined;
      const share = entry?.percent === undefined ? undefined : percent.format(Number(entry.percent) / 100);
      return React.createElement("button", {
        type: "button", className: cls("account", "account-link", "spend-category-row"), title: node.account, ...props,
        "aria-label": props["aria-label"]
          ? [props["aria-label"], runtime.formatAmount(amount, false, locale), share ?? (entry ? t("spend.chart.excludedShare") : undefined)].filter(Boolean).join(" · ")
          : undefined,
      },
        React.createElement("span", { className: cls("spend-category-label") }, label,
          share ? React.createElement("i", { className: cls("spend-category-bar"), style: { width: `${Number(entry.percent)}%` }, "aria-hidden": "true" }) : null),
        React.createElement(Amount, { amount, symbol: true, compact: true, ledgerDecimals: true, t, locale }),
        React.createElement("span", { className: cls("row-share") }, share ?? (entry ? "—" : "")),
        Chevron({ down: props["aria-expanded"] !== undefined, expanded: props["aria-expanded"] }));
    };
    const open = (node, label = node.name) => ({
      "aria-label": t("spend.category.open", { account: label }),
      "data-spend-account": node.account,
      onClick: () => onOpen(node.account),
    });
    return React.createElement("ul", { className: cls("spend-categories") }, nodes.map((node) => {
      const isExpanded = expanded.includes(node.account);
      const name = React.createElement("span", { translate: "no" }, node.name);
      return React.createElement("li", { key: node.account },
        node.children.length
          ? row(node, name, node.total,
            { "aria-expanded": isExpanded, onClick: () => onToggle(node.account) })
          : row(node, name, node.total, open(node)),
        isExpanded && node.children.length ? React.createElement("div", { className: cls("spend-children") },
          node.direct ? row(node, t("spend.category.direct"), node.direct,
            open(node, node.name + " · " + t("spend.category.direct")), false) : null,
          SpendCategoryRows({ nodes: node.children, expanded, onToggle, onOpen, t, locale })) : null);
    }));
  }

  function PendingRefundRows({ pending, t, locale }) {
    return React.createElement("ul", { className: cls("refund-list") },
      pending.map(({ transactionId, transaction, amounts }, index) =>
        React.createElement("li", { key: transactionId + index, className: cls("account", "refund-entry") },
          React.createElement("span", { className: cls("name"), translate: "no" },
            transaction.date + " · " + (runtime.transactionLabel(transaction) || t("transactions.label.untitled"))),
          React.createElement("span", { className: cls("account-values") },
            amounts.map((amount) => React.createElement(Amount, { key: amount.commodity, amount, ledgerDecimals: true, t, locale }))))));
  }

  function PendingRefunds({ summary, view, onToggle, onPage, t, locale }) {
    const panelId = React.useId();
    const headingId = React.useId();
    if (!summary.pendingRefundCount) return null;
    const pending = view?.result?.pendingRefunds ?? [];
    const pageSize = 50;
    const hasMore = view?.result ? view.result.matchedCount > view.page * pageSize : false;
    return React.createElement(React.Fragment, null,
      React.createElement("h3", { className: cls("refund-heading") },
        React.createElement("button", {
          id: headingId, type: "button", className: cls("account", "account-link", "refund-entry"),
          "aria-expanded": Boolean(view), "aria-controls": panelId, onClick: () => onToggle(!view),
        },
          React.createElement("span", { className: cls("name") }, t("spend.pending", { count: summary.pendingRefundCount })),
          React.createElement("span", { className: cls("account-values") },
            summary.pendingRefundAmounts.map((amount) => React.createElement(Amount, { key: amount.commodity, amount, ledgerDecimals: true, t, locale }))),
          Chevron({ down: true, expanded: Boolean(view) }))),
      React.createElement("div", { id: panelId, role: "region", "aria-labelledby": headingId, hidden: !view },
        view ? React.createElement("p", { className: cls("caption-line") }, t("spend.pendingExplanation")) : null,
        view?.loading ? React.createElement("p", { className: cls("spend-status"), role: "status" }, t("spend.pendingLoading"))
          : view?.error ? React.createElement("div", { className: cls("spend-status") },
            React.createElement("p", { role: "status" }, t("spend.pendingError")),
            React.createElement("button", { type: "button", className: cls("asset-control"), onClick: () => onPage(view.page) }, t("spend.retry")))
            : view && (pending.length ? React.createElement(PendingRefundRows, { pending, t, locale })
              : React.createElement("p", { className: cls("caption-line") }, t("spend.pendingEmpty"))),
        view && (view.page > 1 || summary.pendingRefundCount > pageSize || hasMore) ? React.createElement(TransactionsPager, {
          page: view.page, hasMore, loading: view.loading, onPrev: () => onPage(view.page - 1), onNext: () => onPage(view.page + 1), t,
        }) : null));
  }

  /* 月度净支出板块：月份与商品控件、当前读取状态、费用类目树与待归属退款。 */
  function MonthlySpend({ state, metric, expanded, onToggleCategory, onOpenCategory, refundWorkspace, onToggleRefunds, onRefundPage, onRetry, t, locale }) {
    const view = state.monthlySpend;
    const result = view?.result;
    const commodity = metric?.commodity;
    const categories = commodity ? runtime.spendCategoryTree(result, commodity) : [];
    // 类目构成图（已确认 B 原型）：环形扇区只按正净额类目分配，环心为所选月份和币种的净支出；
    // 没有正净额时不渲染环形图，只保留类目列表。类目行即图例（颜色、精确金额、占比与流水入口）。
    const chart = commodity ? runtime.spendCategoryChart(categories, commodity) : undefined;
    // 分母说明（评审复核决策）：正净额合计与月度净支出不同时，说明携带分母金额，用户能在同一区域
    // 核对「净支出 80、分母 100」；相等或缺一返回 false，沿用原有规则说明。判定集中在 runtime。
    const denominatorDiffers = runtime.spendChartDenominatorDiffers(chart?.positiveTotal, metric?.total);
    return React.createElement("section", { className: cls("overview-section", "spend"), "aria-busy": view?.loading || undefined },
      React.createElement("div", { className: cls("spend-head"), "data-spend-heading": "" },
        React.createElement("h2", { tabIndex: -1, "data-spend-categories-heading": "" }, t("spend.categories")),
        result ? React.createElement("p", { className: cls("asset-account-scope") }, `${fmtAsOf(result.begin, locale)} – ${fmtAsOf(result.end, locale)}`) : null,
        denominatorDiffers ? React.createElement("p", { className: cls("spend-chart-note") },
          t("spend.chart.denominator", { amount: runtime.formatAmount(chart.positiveTotal, false, locale) })) : null),
      metric?.loading ? React.createElement("p", { className: cls("spend-status") }, t("spend.loading"))
        : metric?.error ? React.createElement("div", { className: cls("spend-status") },
          React.createElement("p", null, metric.stale ? t("spend.failedAt", { time: fmtClock(metric.refreshedAt, locale) }) : t("spend.error")),
          React.createElement("button", { type: "button", className: cls("asset-control"), onClick: onRetry }, t("spend.retry"))) : null,
      result && !categories.length ? React.createElement("p", { className: cls("caption-line") }, t("spend.empty")) : null,
      categories.length ? React.createElement("div", { className: cls("spend-breakdown") },
        React.createElement(SpendCategoryRows, {
          nodes: [...categories].sort((a, b) => runtime.compareAmountsDescending(a.total, b.total)),
          chart, expanded, onToggle: onToggleCategory, onOpen: (account) => onOpenCategory(account, commodity), t, locale,
        }),
        !denominatorDiffers && chart?.hasNonPositive ? React.createElement("p", { className: cls("spend-chart-note") },
          t(chart.positiveTotal ? "spend.chart.scope" : "spend.chart.noPositive")) : null) : null,
      result ? React.createElement(PendingRefunds, {
        key: refundWorkspace + "/" + result.month, summary: result, view: view.pendingRefunds,
        onToggle: onToggleRefunds, onPage: onRefundPage, t, locale,
      }) : null);
  }

  function pageBodyFor({ state, currency, spendMetric, monthlySpend, onRefresh, onRetry, onOpenAccount, onAssetMode, onOverviewCurrency, onAssetExcluded, onRetryAssetComparison, onRetrySpend, onRetrySpendComparison, onLegendLayout, onSpendMonth, onViewSpendCategories, filtersOpen, onToggleFilters, t, locale }) {
    const view = runtime.pageBodyView(state);
    // 候选阶段（尚未选择账本）：不呈现摘要卡，按候选状态整页呈现。
    if (!state.selection) {
      if (view.kind === "retryable") return StateBody({ title: t("error.title"), description: view.message, action: t("page.recheck"), alert: true, onAction: onRetry });
      if (view.kind === "zero") return StateBody({ title: t("zero.title"), description: t("zero.description"), action: t("page.recheck"), onAction: onRetry });
      return LoadingBody({ t });
    }
    const distribution = runtime.assetDistributionView(state, currency.commodity);
    const spendResult = state.monthlySpend?.result;
    const spendWindow = spendResult ? `${fmtAsOf(spendResult.begin, locale)} – ${fmtAsOf(spendResult.end, locale)}` : undefined;
    // 双指标摘要卡在选择账本后始终呈现：余额首次失败、刷新中或为空时，已取得的支出总额与环比仍可用；
    // 资产与支出各自显示自己的加载、错误、空状态与重试入口（spec「一处读取失败时，另一处可继续使用」）。
    const netWorth = runtime.netWorthView(state, currency.commodity);
    const hero = React.createElement(OverviewHero, {
      netWorth, spend: spendMetric, spendWindow,
      balance: { loading: state.loading, error: state.error, empty: view.kind === "empty" },
      onRetryBalance: onRetry,
      onRetryAsset: onRetryAssetComparison, onRetrySpend: onRetrySpend, onRetrySpendComparison: onRetrySpendComparison,
      onSpendMonth, onViewSpendCategories, t, locale,
    });
    const snapshot = view.kind === "details" ? state.snapshot : undefined;
    const assets = snapshot
      ? React.createElement(AssetDistribution, { distribution, legendBelow: state.legendBelow, onLegendLayout, onOpenAccount, onAssetMode, onAssetExcluded, filtersOpen, onToggleFilters, t, locale })
      : view.kind === "empty"
        ? StateBody({ title: t("empty.title"), description: t("empty.description"), action: t("action.refresh"), onAction: onRefresh })
        : view.kind === "retryable" ? null : LoadingBody({ t });
    return React.createElement("div", { className: cls("overview") },
      React.createElement("div", { className: cls("overview-heading") },
        React.createElement("div", null,
          React.createElement("h1", null, t("tab.overview")),
          state.snapshot ? React.createElement("time", { dateTime: state.snapshot.asOf }, t("page.asOf", { date: fmtAsOf(state.snapshot.asOf, locale) })) : null),
        currency.options.length > 1 ? React.createElement("label", { className: cls("overview-currency") },
          t("overview.currency"),
          React.createElement("select", { className: cls("filter-select"), value: currency.commodity, translate: "no",
            onChange: (event) => onOverviewCurrency(event.currentTarget.value) },
            currency.options.map((option) => React.createElement("option", { key: option, value: option }, option)))) : null),
      hero,
      assets || monthlySpend ? React.createElement("div", { className: cls("overview-breakdowns", assets && monthlySpend && "overview-breakdowns-paired") }, assets, monthlySpend) : null,
      snapshot ? React.createElement(LiabilitiesSection, { snapshot, netWorth, onOpenAccount, t, locale }) : null);
  }

  /* ═══ 样式安装：命名空间 style 标签；安装/卸载均由宿主生命周期持有 ═══ */
  const CLIENT_STYLES = "__CLIENT_STYLES__";
  function installStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style"); style.id = STYLE_ID;
    style.textContent = CLIENT_STYLES;
    document.head.append(style);
  }
  function removeStyle() { document.getElementById(STYLE_ID)?.remove(); }

  /* ═══ DSH 接入：RPC 适配、controller、panel 注册与生命周期 ═══ */
  const callError = (error) => new runtime.BalanceClientError(error?.code ?? "balance_unavailable", error?.message ?? "暂时无法读取账户余额，请重试。");
  const INJECT = ["slots", "connection", "locale"];

  function apply(ctx) {
    installStyle();
    ctx.effect(() => removeStyle, `${NS}.style()`);
    /* 宿主对 owner 专用精确 /api 路由的访问拒绝不带 RPC 信封：非 owner 请求被 DSH rpc-host 以 HTTP 403 短路拒绝
     * （0.2.1-rc.2 已核对），connection.rpc.call 抛出携带状态码的传输错误。识别后映射为 workspace_access_denied，
     * 控制器把它与 workspace_not_registered 同等清空；其余传输失败（含 401 与 5xx）保持原样走可重试路径，不等同于登记移除。
     * 适配器持有 apply 注入的 ctx：模块作用域没有 ctx，抽出去会成为运行时 ReferenceError。 */
    const rpcCall = async (method, payload, signal) => {
      let outer;
      try { outer = await ctx.connection.rpc.call("/api", method, payload, signal); }
      catch (error) {
        if (runtime.rpcAccessDenied(error)) throw new runtime.BalanceClientError("workspace_access_denied", "宿主拒绝了本次访问，请稍后重试。");
        throw error;
      }
      if (!outer?.ok) throw callError();
      const inner = outer.value;
      if (!inner?.ok) throw callError(inner?.error);
      return inner.value;
    };
    const controller = new runtime.AccountsController({
      rpc: {
        candidates: (signal) => rpcCall("dsh-moneypal/ledger-candidates", {}, signal),
        balances: (workspaceId, asOf, signal) => rpcCall("dsh-moneypal/ledger-balances", { workspaceId, asOf }, signal),
        monthlySpend: (workspaceId, query, signal) => rpcCall("dsh-moneypal/ledger-monthly-spend", { workspaceId, ...query }, signal),
        monthlySpendSummary: (workspaceId, query, signal) => rpcCall("dsh-moneypal/ledger-monthly-spend", { workspaceId, ...query, summary: true }, signal),
        pendingRefundPage: (workspaceId, { page, ...period }, signal) => rpcCall("dsh-moneypal/ledger-monthly-spend", { workspaceId, ...period, pendingRefundPage: page }, signal),
        // 流水查询携带区间（UI 含端日期）、页码与可选筛选；空筛选省略字段，由宿主校验。
        transactions: (workspaceId, query, signal) => rpcCall("dsh-moneypal/ledger-transactions", { workspaceId, ...query }, signal),
      },
      // 手动选择的工作区 ID 持久化到浏览器 localStorage；受限浏览器的属性访问也可能抛错，整体降级为仅本次运行期有效。
      storage: (() => { try { return window.localStorage; } catch { return undefined; } })(),
      visible: () => document.visibilityState === "visible",
    });
    ctx.effect(() => () => controller.dispose(), `${NS}.accountsController()`);
    const face = setupLocale(ctx);
    ctx.effect(() => face.dispose, `${NS}.locale()`);

    function useAccountsState() { return React.useSyncExternalStore((listener) => controller.subscribe(listener), () => controller.state); }
    // 页面订阅 locale 快照：宿主切换语言时触发重渲染，face.t 实时翻译函数随之输出新文案。
    // 语言来源为宿主 LocaleRuntime 的 active 值（已验证），映射为 BCP 47 供 Intl 格式化使用；未知值回退中文。
    function useLocale() {
      const snapshot = React.useSyncExternalStore(face.subscribe, face.getSnapshot);
      return { t: face.t, locale: snapshot?.active === "en" ? "en-US" : "zh-CN" };
    }

    /* 左侧栏入口图标：财务语义明确的钱包图形（原生 SVG，不引入图标库）；
     * 选中态与点击行为由宿主 sidebar 管理，组件只按宿主传入的 size 绘制。 */
    function PanelIcon({ size }) {
      return React.createElement("svg", { viewBox: "0 0 24 24", width: size ?? 20, height: size ?? 20, "aria-hidden": "true", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round" },
        React.createElement("path", { d: "M20 7V5a2 2 0 0 0-2-2H5a4 4 0 0 0 0 8h15" }),
        React.createElement("path", { d: "M5 7h15a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a4 4 0 0 1-4-4V7" }),
        React.createElement("path", { d: "M16 13h6v4h-6a2 2 0 0 1 0-4Z" }));
    }

    function AccountsPage() {
      const state = useAccountsState();
      const { t, locale } = useLocale();
      // 挂载即激活：候选重验 → 选择规则 → 余额刷新。DSH 主区按 activePanelId 渲染 keyed 面板，
      // 离开面板或隐藏标签时取消在途请求，保留同账本快照。
      // 恢复标签可见性时只补读未加载的数据，不重新加载已有结果。
      React.useEffect(() => {
        void controller.activate();
        const onVisibilityChange = () => controller.visibleChanged();
        document.addEventListener("visibilitychange", onVisibilityChange);
        return () => {
          document.removeEventListener("visibilitychange", onVisibilityChange);
          controller.deactivate();
        };
      }, []);
      // 手动刷新唯一入口：读取最新控制器状态；页面隐藏或在途时忽略。
      // 资金明细页签 → 重读流水（从当前区间第一页开始）；账户总览有选择 → 刷新余额；
      // 无选择（零候选、非候选引导或候选失败）→ 重新预检候选。
      const reload = () => {
        const current = controller.state;
        if (document.visibilityState !== "visible") return;
        if (current.tab === "transactions") {
          if (current.selection && !current.transactions?.loading) void controller.refreshTransactions();
          else if (!current.selection && !current.candidatesLoading) void controller.retry();
          return;
        }
        if (current.selection) { if (!current.loading) void controller.refresh(); return; }
        if (!current.candidatesLoading) void controller.retry();
      };
      const select = (workspaceId) => void controller.select(workspaceId);
      // 窄屏记录列表滚动位置并打开详情。桌面普通流水保留右栏预览。
      const selectTransaction = (index) => {
        if (controller.state.narrow) controller.setTransactionListScroll(contentRef.current?.scrollTop ?? 0);
        const view = controller.state.transactions;
        const closeCategoryDetail = !controller.state.narrow && view?.spendCategory && view.selected === index;
        controller.selectTransaction(closeCategoryDetail ? undefined : index);
      };
      const backToTransactions = () => controller.closeTransactionDetail();
      // 分流联动：图节点与原始分录行共用；控制器更新分支后，提交完成时焦点回到触发元素（preventScroll）。
      const pendingFocus = React.useRef(null);
      const contentRef = React.useRef(null);
      const contentId = React.useId();
      const pageRef = React.useRef(null);
      React.useEffect(() => {
        const target = pendingFocus.current;
        if (!target) return;
        pendingFocus.current = null;
        const elements = contentRef.current?.querySelectorAll(`[data-${target.attr}="${target.index}"]`) ?? [];
        Array.from(elements).find((element) => element.getClientRects().length)?.focus({ preventScroll: true });
      });
      // 页内跳转（评审决策 02/03）：首屏入口激活后滚动到目标控件并聚焦。请求放在 state 而非 ref：
      // 月份入口不改变任何控制器状态，只有 state 变化才能保证本次激活产生渲染并由布局效果消费；
      // 筛选器已展开时 setFiltersWorkspace 同值会被 React 跳过，也依赖这次 state 变化。
      // 目标随同帧状态（如筛选器展开）提交后再测量位置，避免一帧旧位置闪烁；目标未渲染时静默放弃。
      const [pendingJump, setPendingJump] = React.useState(null);
      React.useLayoutEffect(() => {
        if (!pendingJump) return;
        setPendingJump(null);
        const container = contentRef.current;
        const target = container?.querySelector(pendingJump);
        if (!container || !target) return;
        const anchor = target.closest("[data-spend-heading]") ?? target;
        const top = anchor.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
        const inset = Number.parseFloat(getComputedStyle(container).paddingBlockStart) || 0;
        container.scrollTop = Math.max(0, top - inset);
        target.focus({ preventScroll: true });
      }, [pendingJump]);
      // 窄屏详情屏切换（宽屏两栏同屏时 transactionDetailScreen 恒为 false，此效果不触发）：
      // 打开时回到顶部并把焦点交给「返回」；返回列表时恢复打开前的滚动位置，焦点交还所选交易（spec「返回时恢复列表位置和焦点」）。
      // 工作区未渲染（账户总览页签）时不做任何滚动/焦点操作，只同步上一帧判定。
      const detailScreenRef = React.useRef(null);
      React.useEffect(() => {
        const detailScreen = runtime.transactionDetailScreen(state) ? state.transactions.analysisOpen ? "analysis" : "transaction" : null;
        const previous = detailScreenRef.current;
        detailScreenRef.current = detailScreen;
        const container = contentRef.current;
        const workspace = container?.querySelector("[data-detail]");
        if (!container || !workspace) return;
        if (!previous && detailScreen) {
          container.scrollTop = 0;
          workspace.querySelector("[data-detail-back]")?.focus({ preventScroll: true });
        } else if (previous && !detailScreen) {
          const view = controller.state.transactions;
          container.scrollTop = view?.listScroll ?? 0;
          if (previous === "analysis") {
            container.querySelector(view?.expenseAccount ? "[data-transaction-category]" : "[data-transaction-analysis]")?.focus({ preventScroll: true });
          } else if (view?.selected !== undefined) workspace.querySelector(`[data-tx-index="${view.selected}"]`)?.focus({ preventScroll: true });
        }
      });
      // 面板宽度同步：内容宽度 <768px（与样式工作区断点一致）为窄屏。断点以面板容器
      // 的内容宽度为准（ResizeObserver 读 .page 元素，contentRect 与容器查询同一基准）：
      // 桌面分屏收窄面板同样进入窄屏流程，与浏览器视口无关；跨断点控制器只更新 narrow
      // 标志，所选流水、筛选、滚动位置与返回焦点全部保留。
      React.useEffect(() => {
        const page = pageRef.current;
        if (!page || typeof ResizeObserver !== "function") return;
        const observer = new ResizeObserver((entries) => {
          const width = entries[0]?.contentRect.width ?? page.clientWidth;
          controller.setNarrowLayout(width < 768);
        });
        observer.observe(page);
        return () => observer.disconnect();
      }, []);
      // 图例布局常量单一来源：并排列宽、间距与图比例由 client.ts 的 LEGEND_* 常量
      // 经自定义属性注入，CSS 并排模板消费同一组值，两处不再各自维护。
      // 图比例注入完整轨道值（1.25fr）：calc(数字 * 1fr) 在 Grid 轨道中解析失败，
      // 会使整条列模板声明失效（实测回退单列）。
      React.useEffect(() => {
        const page = pageRef.current;
        if (!page) return;
        page.style.setProperty("--dsh-moneypal-legend-gap", `${runtime.LEGEND_COLUMN_GAP}px`);
        page.style.setProperty("--dsh-moneypal-legend-min-column", `${runtime.LEGEND_MIN_COLUMN_WIDTH}px`);
        page.style.setProperty("--dsh-moneypal-legend-chart-fraction", `${runtime.LEGEND_CHART_FRACTION}fr`);
      }, []);
      const selectBranch = (index, attr) => {
        if (attr === "flow-node") {
          const postings = contentRef.current?.querySelector("[data-tx-postings]");
          if (postings) postings.open = true;
        }
        if (controller.state.transactions?.selected === undefined) controller.selectTransaction(0);
        if (controller.state.transactions?.branch === index) return;
        pendingFocus.current = { attr, index };
        controller.selectBranch(index);
      };
      const overviewPosition = React.useRef(null);
      const [currencySelection, setCurrencySelection] = React.useState(null);
      const currency = runtime.overviewCurrencyView(state, currencySelection?.workspace === state.selection ? currencySelection?.commodity : undefined);
      const spendMetric = runtime.monthlySpendView(state, currency.commodity);
      const selectOverviewCurrency = (commodity) => setCurrencySelection({ workspace: state.selection, commodity });
      const selectSpendMonth = (month) => {
        if (currency.commodity) selectOverviewCurrency(currency.commodity);
        controller.setSpendMonth(month);
      };
      const [filtersWorkspace, setFiltersWorkspace] = React.useState(null);
      const onLegendLayout = React.useCallback((below) => controller.setLegendBelow(below), [controller]);
      const overviewNavigation = React.useRef({ tab: state.tab, selection: state.selection });
      const rememberOverview = (account, triggerKind) => {
        overviewPosition.current = { selection: state.selection, top: contentRef.current?.scrollTop ?? 0, account, triggerKind };
      };
      React.useLayoutEffect(() => {
        const previous = overviewNavigation.current;
        overviewNavigation.current = { tab: state.tab, selection: state.selection };
        const container = contentRef.current;
        if (!container || (previous.tab === state.tab && previous.selection === state.selection)) return;
        const position = overviewPosition.current;
        const spendPosition = state.spendOverviewPosition;
        if (state.tab === "overview" && spendPosition && previous.selection === state.selection) {
          container.scrollTop = spendPosition.top;
          Array.from(container.querySelectorAll("[data-spend-account]")).find((trigger) => trigger.dataset.spendAccount === spendPosition.account)?.focus({ preventScroll: true });
        } else if (state.tab === "overview" && position && position.selection === state.selection) {
          container.scrollTop = position.top;
          const triggers = container.querySelectorAll("[data-asset-account]");
          const accountTriggers = Array.from(triggers).filter((trigger) => trigger.dataset.assetAccount === position.account);
          const trigger = accountTriggers.find((item) => item.dataset.assetTrigger === position.triggerKind) ?? accountTriggers[0];
          if (trigger) trigger.focus({ preventScroll: true });
          else if (position.account && state.assetDistribution?.excludedAccounts.includes(position.account)) {
            container.querySelector("[data-asset-filters] summary")?.focus();
          }
        } else {
          container.scrollTop = 0;
          if (spendPosition) container.querySelector("[data-spend-back]")?.focus({ preventScroll: true });
          else if (previous.tab === "overview" && state.tab === "transactions" && position?.account && position.selection === state.selection) {
            for (const selector of ["[data-account-heading]", "[data-transaction-account]", "[data-transaction-filters-toggle]"]) {
              const target = container.querySelector(selector);
              const closedDisclosure = target?.closest("details:not([open])");
              if (!target?.getClientRects().length || (closedDisclosure && target.tagName !== "SUMMARY")) continue;
              target.focus({ preventScroll: true });
              if (document.activeElement === target) break;
            }
          }
        }
      }, [state.tab, state.selection, state.spendOverviewPosition]);
      const switchTab = (tab) => {
        if (tab === "transactions" && state.tab === "overview") rememberOverview();
        void (tab === "transactions" ? controller.showTransactions() : controller.showOverview());
      };
      const openAccount = (account, triggerKind) => {
        rememberOverview(account, triggerKind);
        controller.openTransactionsForAccount(account);
      };
      const setAssetMode = (mode) => controller.setAssetChartMode(mode);
      const setAssetExcluded = (account, excluded) => controller.setAssetAccountExcluded(account, excluded);
      // 首屏月份入口激活（评审决策 03）：直达支出板块的月份选择器并聚焦；切换月份的既有链路不变。
      const jumpToMonthSelect = () => setPendingJump("[data-spend-month-select]");
      const setAccount = (account) => controller.setTransactionAccount(account);
      const setCommodity = (commodity) => controller.setTransactionCommodity(commodity);
      const setSearch = (search) => {
        if (!search) setSearchReset((current) => current + 1);
        controller.setTransactionSearch(search);
      };
      const setRange = (begin, end) => controller.setTransactionRange(begin, end);
      const toggleAnalysis = () => {
        if (controller.state.transactions?.analysisOpen) {
          controller.closeTransactionDetail();
          return;
        }
        if (controller.state.narrow) controller.setTransactionListScroll(contentRef.current?.scrollTop ?? 0);
        controller.openTransactionAnalysis();
        if (!controller.state.narrow) setPendingJump("[data-analysis-heading]");
      };
      const nextPage = () => controller.nextTransactionsPage();
      const prevPage = () => controller.previousTransactionsPage();
      const [searchReset, setSearchReset] = React.useState(0);
      const openTransactionCategory = (account, commodity) => {
        setSearchReset((current) => current + 1);
        controller.openTransactionExpenseAccount(account, commodity);
        setPendingJump("[data-transaction-category]");
      };
      const clearTransactionCategory = () => {
        controller.clearTransactionExpenseAccount();
        setPendingJump(controller.state.narrow ? "[data-transaction-filters-toggle]" : "[data-transaction-account]");
      };
      const clearFilters = () => {
        setSearchReset((current) => current + 1);
        controller.clearTransactionFilters();
      };
      const retryTransactions = () => { if (!controller.state.transactions?.loading) void controller.retryTransactions(); };
      const retrySpend = () => void controller.refreshMonthlySpend();
      // 页脚状态判定集中在 runtime.pageFooterStatus / runtime.transactionsFooterStatus（固定顺序、领域层测试覆盖），
      // 此处只做状态到元素的映射。
      const status = state.tab === "transactions" ? runtime.transactionsFooterStatus(state) : runtime.pageFooterStatus(state);
      const busy = state.loading || state.candidatesLoading || (state.tab === "transactions" && Boolean(state.transactions?.loading));
      const refreshLabel = state.selection
        ? t(state.tab === "transactions" ? "page.refreshTransactions" : "page.refresh")
        : t("page.recheck");
      return React.createElement("div", { className: cls("page"), ref: pageRef },
        React.createElement("a", { className: cls("skip-link"), href: `#${contentId}`, onClick: (event) => {
          event.preventDefault();
          contentRef.current?.focus();
        } }, t("page.skipToContent")),
        React.createElement(PageHeader, {
          state, refreshLabel, busy, onRefresh: reload, onSelect: select, t,
          tabs: React.createElement(Tabs, { tab: state.tab, onOverview: () => switchTab("overview"), onTransactions: () => switchTab("transactions"), t }),
        }),
        state.tab === "overview" && state.snapshot && state.stale ? React.createElement(Banner, { state, onRetry: reload, t, locale }) : null,
        React.createElement("div", { className: cls("content", state.tab === "transactions" && "content-workspace"), id: contentId, tabIndex: -1, ref: contentRef },
          state.tab === "transactions"
            ? transactionsBodyFor({
                state, currency: currency.commodity, onAssetExcluded: setAssetExcluded,
                onRefresh: reload, onRetry: reload, onRetryTransactions: retryTransactions, onSelectTransaction: selectTransaction, onSelectBranch: selectBranch, onBack: backToTransactions, onBackToOverview: () => void controller.showOverview(),
                onAccount: setAccount, onCommodity: setCommodity, onSearch: setSearch, onRange: setRange,
                onKind: (kind) => controller.setTransactionKind(kind), onRecent: () => controller.setTransactionRecentRange(),
                onMonth: (month) => controller.setTransactionMonth(month), onAnalysis: toggleAnalysis,
                onCategory: openTransactionCategory, onClearCategory: clearTransactionCategory,
                onNextPage: nextPage, onPrevPage: prevPage, onClearFilters: clearFilters, searchReset, t, locale,
              })
            : pageBodyFor({
                state, currency, spendMetric, onRefresh: reload, onRetry: reload, onOpenAccount: openAccount,
                onAssetMode: setAssetMode, onAssetExcluded: setAssetExcluded,
                onOverviewCurrency: selectOverviewCurrency,
                onRetryAssetComparison: () => void controller.retryAssetComparison(),
                onRetrySpend: retrySpend,
                onRetrySpendComparison: () => void controller.retrySpendComparison(),
                onLegendLayout,
                onSpendMonth: selectSpendMonth,
                onViewSpendCategories: () => setPendingJump("[data-spend-categories-heading]"),
                filtersOpen: filtersWorkspace === state.selection, onToggleFilters: (open) => setFiltersWorkspace(open ? state.selection : null),
                t, locale,
                monthlySpend: state.selection ? React.createElement(MonthlySpend, {
                  state, metric: spendMetric,
                  expanded: state.expandedSpendAccounts ?? [],
                  onToggleCategory: (account) => controller.toggleSpendCategory(account),
                  onOpenCategory: (account, commodity) => controller.openSpendCategory(account, commodity, contentRef.current?.scrollTop ?? 0),
                  refundWorkspace: state.selection,
                  onToggleRefunds: (open) => controller.setPendingRefundsOpen(open),
                  onRefundPage: (page) => void controller.loadPendingRefundPage(page),
                  onRetry: () => { jumpToMonthSelect(); retrySpend(); },
                  t, locale,
                }) : null,
              })),
        React.createElement("footer", { className: cls("footer") },
          React.createElement("span", null, React.createElement("i", { className: cls("dot", `dot-${status.dot}`), "aria-hidden": "true" }), t(status.key)),
          React.createElement("span", null, freshLabel({ state, snapshot: state.snapshot, t, locale }))));
    }

    /* ADR-0006：同一面板 ID 同时注册 sidebar.panellist（入口显示与激活）与 main（主区面板）；
     * 激活状态、入口显示与会话导航全部由 DSH 管理。 */
    ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({ name: "sidebar.panellist", id: PANEL_ID, order: 20, locale: LOCALE_NS, label: () => face.t("panel.title") }, PanelIcon));
    ctx.slots.inject("main", () => ctx.slots.register({ name: "main", key: PANEL_ID, locale: LOCALE_NS }, AccountsPage));
  }

  module.exports.apply = apply; module.exports.inject = INJECT; return module.exports;
}});
