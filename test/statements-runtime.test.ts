import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";

import { createLedgerEngine } from "../src/finance/engine.js";
import { commitRefundAssociation, recoverRefundAssociation, refundRecoveryPending, refundRecoveryProgress, type RefundRecoveryOutcome } from "../src/finance/refund-write.js";
import { runtimeInvocation } from "../src/finance/invocation.js";
import { createConfirmedTransactionWriter } from "../src/finance/write.js";
import { FinanceError } from "../src/finance/errors.js";
import type { BalanceSheet, IncomeStatement } from "../src/finance/types.js";
import { runtimeSkipReason } from "./runtime-fixtures.js";

/** 本文件在真实 MoneyPal 运行时上验证损益表与资产负债表的 Beancount 语义；未安装时整体跳过。 */
const skip = await runtimeSkipReason();

/**
 * 固定账本 A：无成本、无结汇的跨年多币种账本。
 * - 跨年：2025 期初 + 收入/支出；2026 活动；closed 账户 Expenses:C-旧项目。
 * - 子账户：Assets:C-现金:C-零钱、Expenses:C-餐饮:C-午餐。
 * - 未启用账户：Income:C-利息 只声明不记账。
 * - 多币种：CNY 与 USD 各自平衡，保证每商品恒等关系可直接验证。
 */
const FIXTURE_A_ACCOUNTS = `2025-01-01 commodity CNY
2025-01-01 open Assets:C-现金
2025-01-01 open Assets:C-现金:C-零钱
2025-01-01 open Assets:C-美元
2025-01-01 open Liabilities:C-信用卡
2025-01-01 open Equity:C-期初余额
2025-01-01 open Income:C-工资
2025-01-01 open Income:C-利息
2025-01-01 open Expenses:C-餐饮
2025-01-01 open Expenses:C-餐饮:C-午餐
2025-01-01 open Expenses:C-旧项目
`;
const FIXTURE_A_TRANSACTIONS = `2025-01-02 * "期初" "开户"
  Assets:C-现金      500 CNY
  Equity:C-期初余额  -500 CNY

2025-06-01 * "雇主" "工资"
  Assets:C-现金      300 CNY
  Income:C-工资     -300 CNY

2025-06-02 * "旧账" "旧项目支出"
  Expenses:C-旧项目  50 CNY
  Assets:C-现金     -50 CNY

2025-12-31 close Expenses:C-旧项目

2026-02-01 * "雇主" "工资"
  Assets:C-现金      300 CNY
  Income:C-工资     -300 CNY

2026-02-02 * "超市" "午餐"
  Expenses:C-餐饮:C-午餐  20 CNY
  Assets:C-现金          -20 CNY

2026-02-03 * "银行" "信用卡还款"
  Liabilities:C-信用卡   -100 CNY
  Assets:C-现金          100 CNY

2026-02-05 * "自己" "转零钱"
  Assets:C-现金:C-零钱   0.2 CNY
  Assets:C-现金          -0.2 CNY

2026-03-01 * "店家" "办公采购"
  Expenses:C-餐饮  40 USD
  Assets:C-美元    -40 USD
`;

/**
 * 固定账本 B：带成本与结汇的账本，用于覆盖 CLOSE/CLEAR 转换产生的权益账户。
 * 成本/汇兑结构使 units 口径下两侧不能直接比较，因此本账本只断言结构，
 * 不要求每商品恒等（见决策票 04「不保证两侧可以直接比较，但不隐式估值或伪造平衡」）。
 */
const FIXTURE_B_ACCOUNTS = `2025-01-01 commodity CNY
2025-01-01 open Assets:C-现金
2025-01-01 open Assets:C-美元
2025-01-01 open Assets:C-股票
2025-01-01 open Liabilities:C-信用卡
2025-01-01 open Equity:C-期初余额
2025-01-01 open Income:C-工资
2025-01-01 open Expenses:C-餐饮
2025-01-01 open Expenses:C-旧项目
`;
const FIXTURE_B_TRANSACTIONS = `2025-01-02 * "期初" "开户"
  Assets:C-现金      500 CNY
  Equity:C-期初余额  -500 CNY

2025-06-01 * "雇主" "工资"
  Assets:C-现金      300 CNY
  Income:C-工资     -300 CNY

2025-06-02 * "旧账" "旧项目支出"
  Expenses:C-旧项目  50 CNY
  Assets:C-现金     -50 CNY

2025-12-31 close Expenses:C-旧项目

2026-02-01 * "雇主" "工资"
  Assets:C-现金      300 CNY
  Income:C-工资     -300 CNY

2026-02-02 * "超市" "午餐"
  Expenses:C-餐饮      20 CNY
  Assets:C-现金       -20 CNY

2026-02-03 * "银行" "信用卡还款"
  Liabilities:C-信用卡   -100 CNY
  Assets:C-现金          100 CNY

2026-03-01 * "店家" "办公采购"
  Expenses:C-餐饮  40 USD
  Assets:C-美元    -40 USD

2026-03-02 * "券商" "买入股票"
  Assets:C-股票     10 STOCK {15 USD, 2026-03-02}
  Assets:C-美元    -150 USD

2026-03-03 * "银行" "结汇"
  Assets:C-美元    20 CNY @ 0.1 USD
  Assets:C-美元    -2 USD
`;

let workspaceA: string;
let workspaceB: string;
let workspaces: string[] = [];

async function fixtureWorkspace(name: string, accounts: string, transactions: string): Promise<string> {
  const workspace = await mkdtemp(join(tmpdir(), `moneypal-statements-${name}-`));
  workspaces.push(workspace);
  const ledger = join(workspace, "default");
  await mkdir(join(ledger, "transactions"), { recursive: true });
  await writeFile(join(ledger, "main.beancount"), 'include "accounts.beancount"\ninclude "transactions/*.beancount"\n', "utf8");
  await writeFile(join(ledger, "accounts.beancount"), accounts, "utf8");
  await writeFile(join(ledger, "transactions", "2026.beancount"), transactions, "utf8");
  return workspace;
}

before(async () => {
  if (skip) return;
  workspaceA = await fixtureWorkspace("a", FIXTURE_A_ACCOUNTS, FIXTURE_A_TRANSACTIONS);
  workspaceB = await fixtureWorkspace("b", FIXTURE_B_ACCOUNTS, FIXTURE_B_TRANSACTIONS);
});

after(async () => {
  if (skip) return;
  await Promise.all(workspaces.map((workspace) => rm(workspace, { recursive: true, force: true })));
});

function engine(workspace: string) {
  return createLedgerEngine({ ledgerWorkspace: workspace });
}

/** 资产负债表按商品逐项断言资产 = 负债 + 权益，验证会计恒等关系可核验。 */
function assertIdentity(balanceSheet: BalanceSheet): void {
  assert.deepEqual(balanceSheet.totals.liabilitiesAndEquity, balanceSheet.totals.assets);
}

test("损益表只按 Income 与 Expenses 分类，子账户平铺、跨年与已关闭账户按期间过滤", { skip }, async () => {
  const result = await engine(workspaceA).getIncomeStatement({ begin: "2026-01-01", end: "2027-01-01" });
  assert.deepEqual(result, {
    range: { begin: "2026-01-01", end: "2027-01-01" },
    income: {
      accounts: [{ account: "Income:C-工资", amounts: [{ commodity: "CNY", quantity: "300" }] }],
      totals: [{ commodity: "CNY", quantity: "300" }],
    },
    expenses: {
      accounts: [
        { account: "Expenses:C-餐饮", amounts: [{ commodity: "USD", quantity: "40" }] },
        { account: "Expenses:C-餐饮:C-午餐", amounts: [{ commodity: "CNY", quantity: "20" }] },
      ],
      totals: [{ commodity: "CNY", quantity: "20" }, { commodity: "USD", quantity: "40" }],
    },
    netIncome: [{ commodity: "CNY", quantity: "280" }, { commodity: "USD", quantity: "-40" }],
  } satisfies IncomeStatement);

  // 只声明未记账的账户（未启用账户）不产生报表行。
  assert.ok(!JSON.stringify(result).includes("Income:C-利息"));

  // 跨年：2025 年报表包含已关闭账户在关闭前的支出，2026 年报表不包含。
  const year2025 = await engine(workspaceA).getIncomeStatement({ begin: "2025-01-01", end: "2026-01-01" });
  assert.deepEqual(year2025.expenses.accounts, [{ account: "Expenses:C-旧项目", amounts: [{ commodity: "CNY", quantity: "50" }] }]);
  assert.deepEqual(year2025.netIncome, [{ commodity: "CNY", quantity: "250" }]);

  // 日期边界 begin 含、end 不含：end=03-01 的交易不计入 2 月损益。
  const february = await engine(workspaceA).getIncomeStatement({ begin: "2026-02-01", end: "2026-03-01" });
  assert.deepEqual(february, {
    range: { begin: "2026-02-01", end: "2026-03-01" },
    income: { accounts: [{ account: "Income:C-工资", amounts: [{ commodity: "CNY", quantity: "300" }] }], totals: [{ commodity: "CNY", quantity: "300" }] },
    expenses: { accounts: [{ account: "Expenses:C-餐饮:C-午餐", amounts: [{ commodity: "CNY", quantity: "20" }] }], totals: [{ commodity: "CNY", quantity: "20" }] },
    netIncome: [{ commodity: "CNY", quantity: "280" }],
  });
});

test("损益表空期间与 engine 层逆序区间返回空分区，不隐式替换时间", { skip }, async () => {
  const empty = await engine(workspaceA).getIncomeStatement({ begin: "2026-04-01", end: "2026-05-01" });
  assert.deepEqual(empty, { range: { begin: "2026-04-01", end: "2026-05-01" }, income: { accounts: [], totals: [] }, expenses: { accounts: [], totals: [] }, netIncome: [] });

  // begin >= end 在宿主契约层是 invalid_request；账本引擎层与余额/流水一致地返回空结果。
  const inverted = await engine(workspaceA).getIncomeStatement({ begin: "2026-05-01", end: "2026-04-01" });
  assert.deepEqual(inverted.income.accounts, []);
  assert.deepEqual(inverted.expenses.accounts, []);
});

test("资产负债表期末余额满足会计恒等关系并保留多币种 Decimal 字符串", { skip }, async () => {
  const full = await engine(workspaceA).getBalanceSheet({ begin: "2026-01-01", end: "2027-01-01" });
  assert.deepEqual(full, {
    range: { begin: "2026-01-01", end: "2027-01-01" },
    assets: {
      accounts: [
        { account: "Assets:C-现金", amounts: [{ commodity: "CNY", quantity: "1129.8" }] },
        { account: "Assets:C-现金:C-零钱", amounts: [{ commodity: "CNY", quantity: "0.2" }] },
        { account: "Assets:C-美元", amounts: [{ commodity: "USD", quantity: "-40" }] },
      ],
      totals: [{ commodity: "CNY", quantity: "1130" }, { commodity: "USD", quantity: "-40" }],
    },
    liabilities: {
      accounts: [{ account: "Liabilities:C-信用卡", amounts: [{ commodity: "CNY", quantity: "100" }] }],
      totals: [{ commodity: "CNY", quantity: "100" }],
    },
    equity: {
      accounts: [
        { account: "Equity:C-期初余额", amounts: [{ commodity: "CNY", quantity: "500" }] },
        { account: "Equity:Earnings:Current", amounts: [{ commodity: "CNY", quantity: "280" }, { commodity: "USD", quantity: "-40" }] },
        { account: "Equity:Earnings:Previous", amounts: [{ commodity: "CNY", quantity: "250" }] },
      ],
      totals: [{ commodity: "CNY", quantity: "1030" }, { commodity: "USD", quantity: "-40" }],
    },
    totals: { assets: [{ commodity: "CNY", quantity: "1130" }, { commodity: "USD", quantity: "-40" }], liabilitiesAndEquity: [{ commodity: "CNY", quantity: "1130" }, { commodity: "USD", quantity: "-40" }] },
  } satisfies BalanceSheet);
  assertIdentity(full);

  // 截止单边界：end 单独给出时全部历史净损益计入本期收益。
  const endOnly = await engine(workspaceA).getBalanceSheet({ end: "2027-01-01" });
  assert.deepEqual(endOnly.equity.accounts.map(({ account }) => account), ["Equity:C-期初余额", "Equity:Earnings:Current"]);
  assert.deepEqual(endOnly.equity.totals, [{ commodity: "CNY", quantity: "1030" }, { commodity: "USD", quantity: "-40" }]);
  assertIdentity(endOnly);

  // end=null 时不执行 CLOSE/CLEAR：不伪造期末本期收益账户。
  const beginOnly = await engine(workspaceA).getBalanceSheet({ begin: "2026-01-01" });
  assert.deepEqual(beginOnly.equity.accounts.map(({ account }) => account), ["Equity:C-期初余额", "Equity:Earnings:Previous"]);
  assert.notDeepEqual(beginOnly.totals.assets, beginOnly.totals.liabilitiesAndEquity);

  const none = await engine(workspaceA).getBalanceSheet({});
  assert.deepEqual(none.equity.accounts.map(({ account }) => account), ["Equity:C-期初余额"]);
  assert.notDeepEqual(none.totals.assets, none.totals.liabilitiesAndEquity);

  // 月份期末：end 排他，03-01 的 USD 交易不计入，期初与前期收益保留。
  const month = await engine(workspaceA).getBalanceSheet({ begin: "2026-02-01", end: "2026-03-01" });
  assert.deepEqual(month.totals, { assets: [{ commodity: "CNY", quantity: "1130" }], liabilitiesAndEquity: [{ commodity: "CNY", quantity: "1130" }] });
  assertIdentity(month);
});

test("资产负债表保留 OPEN/CLOSE/CLEAR 转换产生的权益账户准确名称", { skip }, async () => {
  const result = await engine(workspaceB).getBalanceSheet({ begin: "2026-01-01", end: "2027-01-01" });
  assert.deepEqual(result.assets, {
    accounts: [
      { account: "Assets:C-现金", amounts: [{ commodity: "CNY", quantity: "1130" }] },
      { account: "Assets:C-美元", amounts: [{ commodity: "CNY", quantity: "20" }, { commodity: "USD", quantity: "-192" }] },
      { account: "Assets:C-股票", amounts: [{ commodity: "STOCK", quantity: "10" }] },
    ],
    totals: [{ commodity: "CNY", quantity: "1150" }, { commodity: "STOCK", quantity: "10" }, { commodity: "USD", quantity: "-192" }],
  });
  assert.deepEqual(result.equity.accounts, [
    { account: "Equity:C-期初余额", amounts: [{ commodity: "CNY", quantity: "500" }] },
    { account: "Equity:Conversions:Current", amounts: [{ commodity: "CNY", quantity: "20" }, { commodity: "USD", quantity: "-2" }] },
    { account: "Equity:Earnings:Current", amounts: [{ commodity: "CNY", quantity: "280" }, { commodity: "USD", quantity: "-40" }] },
    { account: "Equity:Earnings:Previous", amounts: [{ commodity: "CNY", quantity: "250" }] },
  ]);
  // 成本/汇兑结构下 units 两侧按商品存在如实差额（股票成本 150 USD），但不伪造平衡。
  assert.notDeepEqual(result.totals.assets, result.totals.liabilitiesAndEquity);
  const assetByCommodity = new Map(result.totals.assets.map((amount) => [amount.commodity, amount.quantity]));
  const equityByCommodity = new Map(result.totals.liabilitiesAndEquity.map((amount) => [amount.commodity, amount.quantity]));
  assert.equal(assetByCommodity.get("STOCK"), "10");
  assert.equal(equityByCommodity.get("STOCK"), undefined);
  assert.equal(assetByCommodity.get("CNY"), equityByCommodity.get("CNY"));
});

test("空账本与空期间下资产负债表分区与合计为空数组", { skip }, async () => {
  const empty = await fixtureWorkspace("empty", "2026-01-01 commodity CNY\n2026-01-01 open Assets:C-现金\n2026-01-01 open Equity:C-期初余额\n", "");
  const result = await engine(empty).getBalanceSheet({ begin: "2026-01-01", end: "2027-01-01" });
  assert.deepEqual(result, {
    range: { begin: "2026-01-01", end: "2027-01-01" },
    assets: { accounts: [], totals: [] },
    liabilities: { accounts: [], totals: [] },
    equity: { accounts: [], totals: [] },
    totals: { assets: [], liabilitiesAndEquity: [] },
  });

  const emptyIncome = await engine(empty).getIncomeStatement({});
  assert.deepEqual(emptyIncome, { range: { begin: null, end: null }, income: { accounts: [], totals: [] }, expenses: { accounts: [], totals: [] }, netIncome: [] });
});

test("直接调用账本引擎时非法报表日期被净化为 invalid_request", { skip }, async () => {
  await assert.rejects(engine(workspaceA).getBalanceSheet({ begin: "not-a-date" }), (error: unknown) => {
    assert.ok(error instanceof FinanceError);
    assert.equal(error.code, "invalid_request");
    assert.equal(error.message, "日期参数不是合法的 YYYY-MM-DD 绝对日期。");
    assert.doesNotMatch(JSON.stringify(error), /Traceback|ValueError|fromisoformat/u);
    return true;
  });
});

test("月度净支出按原消费月冲减已到账退款，保持原币及普通流水日期", { skip }, async () => {
  const ledger = await fixtureWorkspace("monthly-spend", FIXTURE_A_ACCOUNTS, `2026-10-20 * "外套" ^moneypal-refund-coat
  Expenses:C-服饰  500 CNY
  Assets:C-现金   -500 CNY
2026-10-17 * "毛衣" ^order-sweater
  Expenses:C-服饰  360 CNY
  Assets:C-现金   -360 CNY
2026-10-28 * "长裤" ^moneypal-refund-trousers
  Expenses:C-服饰  200 CNY
  Assets:C-现金   -200 CNY
2026-11-09 * "长裤到账" ^moneypal-refund-trousers
  moneypal-refund: TRUE
  Expenses:C-服饰  -40 CNY
  Assets:C-现金     40 CNY
2026-11-10 * "外套到账" ^moneypal-refund-coat
  moneypal-refund: TRUE
  Expenses:C-服饰  -100 CNY
  Assets:C-现金     100 CNY
2026-11-11 * "外套补退" ^moneypal-refund-coat
  moneypal-refund: TRUE
  Expenses:C-服饰  -20 CNY
  Assets:C-现金    20 CNY
2026-11-12 * "另一笔到账" ^order-sweater
  moneypal-refund: TRUE
  Expenses:C-服饰  -80 CNY
  Assets:C-现金    80 CNY
2026-11-13 * "吃饭"
  Expenses:C-餐饮:C-午餐  4798.7 CNY
  Assets:C-现金         -4798.7 CNY
2026-11-14 * "转账加手续费"
  Expenses:C-手续费  1.3 CNY
  Assets:C-现金    -11.3 CNY
  Assets:C-现金:C-零钱   10 CNY
2026-11-15 * "信用卡还款"
  Assets:C-现金    -20 CNY
  Liabilities:C-信用卡  20 CNY
2026-11-16 * "普通支出冲销" ^order-sweater
  Expenses:C-餐饮    -1 CNY
  Assets:C-现金        1 CNY
2026-11-17 * "普通支出"
  Expenses:C-餐饮    1 CNY
  Assets:C-现金     -1 CNY
2026-11-20 * "美元午餐"
  Expenses:C-餐饮:C-午餐    0.3 USD
  Assets:C-美元           -0.3 USD
2026-11-29 * "第二笔未来退款" ^moneypal-refund-coat
  moneypal-refund: TRUE
  Expenses:C-服饰  -10 CNY
  Assets:C-现金    10 CNY
`);
  await writeFile(join(ledger, "default", "accounts.beancount"), FIXTURE_A_ACCOUNTS + "2025-01-01 open Expenses:C-服饰\n2025-01-01 open Expenses:C-手续费\n");
  const duplicate = `2025-10-15 * "重复消费"
  Expenses:C-服饰  100 CNY
  Assets:C-现金   -100 CNY
`;
  await writeFile(join(ledger, "default", "transactions", "2025.beancount"), `2025-10-10 * "跨年消费"
  Expenses:C-服饰  100 CNY
  Assets:C-现金   -100 CNY
` + duplicate + duplicate);
  const api = engine(ledger);
  const asOf = "2026-11-26";
  const current = await api.getMonthlySpend({ month: "2026-11", asOf });
  assert.deepEqual(current.totals, [{ commodity: "CNY", quantity: "4800" }, { commodity: "USD", quantity: "0.3" }]);
  assert.deepEqual(current.months, ["2026-11", "2026-10", "2025-10"]);
  assert.equal(current.end, asOf);
  assert.deepEqual(current.accounts.find(({ account }) => account === "Expenses:C-手续费")?.amounts, [{ commodity: "CNY", quantity: "1.3" }]);
  assert.deepEqual(current.pendingRefunds.map(({ transaction, amounts }) => ({ date: transaction.date, amounts })), [
    { date: "2026-11-12", amounts: [{ commodity: "CNY", quantity: "80" }] },
  ]);
  const summary = await api.getMonthlySpendSummary({ month: "2026-11", asOf });
  assert.deepEqual(summary, {
    month: current.month, asOf, begin: current.begin, end: current.end, months: current.months,
    accounts: [
      ...current.accounts,
      { account: "Expenses:C-餐饮", amounts: [{ commodity: "CNY", quantity: "0" }] },
    ].sort((left, right) => left.account < right.account ? -1 : 1),
    totals: current.totals,
    pendingRefundCount: 1,
    pendingRefundAmounts: [{ commodity: "CNY", quantity: "80" }],
  });
  const zeroCategory = await api.getMonthlySpend({ month: "2026-11", asOf,
    detail: { account: "Expenses:C-餐饮", commodity: "CNY", page: 1 } });
  assert.deepEqual(zeroCategory.detail?.map(({ amount }) => amount.quantity), ["1", "-1"]);

  const october = await api.getMonthlySpend({ month: "2026-10", asOf });
  const source = join(ledger, "default", "transactions", "2026.beancount");
  const beforePreview = await readFile(source, "utf8");
  const refundId = current.pendingRefunds[0]!.transactionId;
  const choice = await api.getRefundPreview({ asOf, refundId });
  assert.equal(choice.status, "choose_purchase");
  if (choice.status !== "choose_purchase") return;
  const earlier = choice.candidates.find(({ narration }) => narration === "跨年消费")!;
  const acrossYears = await api.getRefundPreview({ asOf, refundId, purchaseId: earlier.transactionId });
  assert.ok(acrossYears.status === "ready" && acrossYears.month === "2025-10");
  const ambiguous = choice.candidates.find(({ narration }) => narration === "重复消费")!;
  assert.equal(ambiguous.ambiguous, true);
  assert.deepEqual(await api.getRefundPreview({ asOf, refundId, purchaseId: ambiguous.transactionId }),
    { status: "purchase_unavailable", reason: "ambiguous" });
  const purchaseId = choice.candidates.find(({ narration }) => narration === "外套")!.transactionId;
  const preview = await api.getRefundPreview({ asOf, refundId, purchaseId });
  assert.equal(preview.status, "ready");
  if (preview.status !== "ready") return;
  assert.equal(preview.month, "2026-10");
  assert.equal(preview.purchase.narration, "外套");
  assert.deepEqual(preview.refund.links, ["order-sweater"]);
  assert.deepEqual(preview.allocations, [{ account: "Expenses:C-服饰", commodity: "CNY", quantity: "80" }]);
  assert.match(preview.snapshot, /^[a-f0-9]{64}$/);
  assert.equal(await readFile(source, "utf8"), beforePreview);
  assert.deepEqual(await api.getMonthlySpend({ asOf, month: "2026-10" }), october);
  assert.deepEqual(await api.getMonthlySpend({ asOf, month: "2026-11" }), current);
  assert.equal(october.end, "2026-10-31");
  assert.deepEqual(october.accounts, [{ account: "Expenses:C-服饰", amounts: [{ commodity: "CNY", quantity: "900" }] }]);
  const priorWindow = { month: "2026-10", asOf, periodEnd: "2026-10-26" };
  const comparableOctober = await api.getMonthlySpend(priorWindow);
  assert.deepEqual([comparableOctober.begin, comparableOctober.end], ["2026-10-01", "2026-10-26"]);
  assert.deepEqual(comparableOctober.totals, [{ commodity: "CNY", quantity: "740" }]);
  const comparableSummary = await api.getMonthlySpendSummary(priorWindow);
  assert.deepEqual(comparableSummary.totals, comparableOctober.totals);
  assert.deepEqual(comparableSummary.accounts, comparableOctober.accounts);
  assert.equal(comparableSummary.end, comparableOctober.end);
  assert.deepEqual(comparableOctober.entries.map(({ date, attributedDate }) => [date, attributedDate]), [
    ["2026-10-17", "2026-10-17"],
    ["2026-10-20", "2026-10-20"],
    ["2026-11-10", "2026-10-20"],
    ["2026-11-11", "2026-10-20"],
  ]);
  const clothing = await api.getMonthlySpend({ month: "2026-10", asOf, detail: { account: "Expenses:C-服饰", commodity: "CNY" } });
  assert.deepEqual(clothing.detail?.map(({ transaction, attributedDate, amount }) => [transaction.date, attributedDate, amount.quantity]), [
    ["2026-11-11", "2026-10-20", "-20"],
    ["2026-11-10", "2026-10-20", "-100"],
    ["2026-11-09", "2026-10-28", "-40"],
    ["2026-10-28", "2026-10-28", "200"],
    ["2026-10-20", "2026-10-20", "500"],
    ["2026-10-17", "2026-10-17", "360"],
  ]);
  assert.deepEqual((await api.queryRegister({ begin: "2026-11-10", end: "2026-11-11", account: "Assets:C-现金" })).transactions.map(({ date }) => date), ["2026-11-10"]);
});

test("待归属退款分页与旧全量结果一致，分币种金额独立于净支出", { skip }, async () => {
  const ledger = await fixtureWorkspace("pending-refund-pages", FIXTURE_A_ACCOUNTS,
    Array.from({ length: 51 }, (_, index) => {
      const commodity = index < 50 ? "USD" : "CNY";
      return `2026-11-10 * "退款 ${index + 1}"
  moneypal-refund: TRUE
  Expenses:C-餐饮  -0.25 ${commodity}
  Assets:C-现金     0.25 ${commodity}
`;
    }).join("\n"));
  const api = engine(ledger);
  const period = { month: "2026-11", asOf: "2026-12-06", periodEnd: "2026-11-10" };
  const legacy = await api.getMonthlySpend(period);
  const summary = await api.getMonthlySpendSummary(period);
  assert.deepEqual(summary.totals, []);
  assert.deepEqual(summary.pendingRefundAmounts, [{ commodity: "CNY", quantity: "0.25" }, { commodity: "USD", quantity: "12.5" }]);
  assert.equal(summary.pendingRefundCount, 51);
  const first = await api.getPendingRefundPage({ ...period, page: 1 });
  const second = await api.getPendingRefundPage({ ...period, page: 2 });
  assert.deepEqual(first, { matchedCount: 51, pendingRefunds: legacy.pendingRefunds.slice(0, 50) });
  assert.deepEqual(second, { matchedCount: 51, pendingRefunds: legacy.pendingRefunds.slice(50) });
  assert.deepEqual(await api.getPendingRefundPage({ ...period, page: 3 }), { matchedCount: 51, pendingRefunds: [] });
});

test("多账户退款须明确分配且累计冲减不超过原消费的对应账户与原币", { skip }, async () => {
  const ledger = await fixtureWorkspace("monthly-refund-allocation", FIXTURE_A_ACCOUNTS, `2026-10-10 * "合并支付" ^moneypal-refund-combined
  Expenses:C-餐饮          40 CNY
  Expenses:C-餐饮:C-午餐    60 CNY
  Assets:C-现金          -100 CNY
2026-11-10 * "未分配" ^moneypal-refund-combined
  moneypal-refund: TRUE
  Expenses:C-餐饮   -5 CNY
  Assets:C-现金     5 CNY
2026-11-11 * "明确分配" ^moneypal-refund-combined
  moneypal-refund: TRUE
  moneypal-refund-allocation: "[{\\"account\\":\\"Expenses:C-餐饮\\",\\"commodity\\":\\"CNY\\",\\"quantity\\":\\"30\\"},{\\"account\\":\\"Expenses:C-餐饮:C-午餐\\",\\"commodity\\":\\"CNY\\",\\"quantity\\":\\"15\\"}]"
  Expenses:C-餐饮  -45 CNY
  Assets:C-现金     45 CNY
2026-11-12 * "累计超额" ^moneypal-refund-combined
  moneypal-refund: TRUE
  moneypal-refund-allocation: "[{\\"account\\":\\"Expenses:C-餐饮\\",\\"commodity\\":\\"CNY\\",\\"quantity\\":\\"11\\"}]"
  Expenses:C-餐饮  -11 CNY
  Assets:C-现金     11 CNY
`);
  const api = engine(ledger);
  const asOf = "2026-11-26";
  const october = await api.getMonthlySpend({ month: "2026-10", asOf });
  assert.deepEqual(october.accounts, [
    { account: "Expenses:C-餐饮", amounts: [{ commodity: "CNY", quantity: "10" }] },
    { account: "Expenses:C-餐饮:C-午餐", amounts: [{ commodity: "CNY", quantity: "45" }] },
  ]);
  assert.deepEqual(october.entries.map(({ date, attributedDate }) => [date, attributedDate]), [
    ["2026-10-10", "2026-10-10"], ["2026-11-11", "2026-10-10"],
  ]);
  const query = { month: "2026-10", asOf, detail: { account: "Expenses:C-餐饮:C-午餐", commodity: "CNY" } };
  const detail = await api.getMonthlySpend(query);
  assert.deepEqual(detail.detail?.map((row) => [
    row.transaction.date, row.attributedDate, row.amount.quantity, row.transaction.postings.length,
  ]), [
    ["2026-11-11", "2026-10-10", "-15", 2],
    ["2026-10-10", "2026-10-10", "60", 3],
  ]);
  const pending = (await api.getMonthlySpend({ asOf })).pendingRefunds;
  assert.deepEqual(pending.map(({ transaction }) => transaction.narration), ["未分配", "累计超额"]);
  const refundId = pending[0]!.transactionId;
  const purchaseId = october.entries[0]!.transactionId;
  const noAllocation = await api.getRefundPreview({ asOf, refundId, purchaseId });
  assert.equal(noAllocation.status, "allocate");
  if (noAllocation.status !== "allocate") return;
  assert.deepEqual(noAllocation.options, [
    { account: "Expenses:C-餐饮", commodity: "CNY", quantity: "10" },
    { account: "Expenses:C-餐饮:C-午餐", commodity: "CNY", quantity: "45" },
  ]);

  const allocations = [
    { account: "Expenses:C-餐饮", commodity: "CNY", quantity: "2.50" },
    { account: "Expenses:C-餐饮:C-午餐", commodity: "CNY", quantity: "2.5" },
  ];
  const incomplete = await api.getRefundPreview({ asOf, refundId, purchaseId, allocations: allocations.slice(0, 1) });
  assert.equal(incomplete.status, "allocate");
  assert.ok(incomplete.status === "allocate" && incomplete.invalidAllocation);
  const confirmedAllocation = await api.getRefundPreview({ asOf, refundId, purchaseId, allocations });
  assert.equal(confirmedAllocation.status, "ready");
  if (confirmedAllocation.status !== "ready") return;
  assert.deepEqual(confirmedAllocation.allocations, [
    { account: "Expenses:C-餐饮", commodity: "CNY", quantity: "2.5" },
    { account: "Expenses:C-餐饮:C-午餐", commodity: "CNY", quantity: "2.5" },
  ]);

  const source = join(ledger, "default", "transactions", "2026.beancount");
  await writeFile(source, (await readFile(source, "utf8")) + "\n; 正式账本更新\n");
  const refreshed = await api.getRefundPreview({ asOf, refundId, purchaseId, allocations });
  assert.equal(refreshed.status, "ready");
  assert.ok(refreshed.status === "ready" && refreshed.snapshot !== confirmedAllocation.snapshot);
});

test("退款确认使用已有专属链接，重读后原消费月净支出减少且到账月不变", { skip }, async () => {
  const ledgerWorkspace = await fixtureWorkspace("confirmed-refund", FIXTURE_A_ACCOUNTS, `2026-10-01 * "外套; 备注" #preserved ^order-sweater ^moneypal-refund-existing ;保留注释
  Expenses:C-餐饮  500 CNY
  Assets:C-现金  -500 CNY
2026-10-02 * "购物"
  Expenses:C-餐饮  360 CNY
  Assets:C-现金  -360 CNY
2026-11-01 * "当月支出"
  Expenses:C-餐饮  4800 CNY
  Assets:C-现金  -4800 CNY
2026-11-10 * "首笔退款" ^moneypal-refund-existing
  moneypal-refund: TRUE
  Expenses:C-餐饮  -120 CNY
  Assets:C-现金     120 CNY
2026-11-12 * "部分退款" ^ordinary-link ;保留注释
  moneypal-refund: TRUE
  Expenses:C-餐饮  -80 CNY
  Assets:C-现金     80 CNY
`);
  const api = engine(ledgerWorkspace);
  const asOf = "2026-11-26";
  const refundId = (await api.getMonthlySpend({ asOf })).pendingRefunds[0]!.transactionId;
  const choice = await api.getRefundPreview({ asOf, refundId });
  assert.equal(choice.status, "choose_purchase");
  const purchaseId = choice.candidates.find(({ narration }) => narration === "外套; 备注")!.transactionId;
  const preview = await api.getRefundPreview({ asOf, refundId, purchaseId });
  assert.equal(preview.status, "ready");
  const request = { asOf, refundId, purchaseId, allocations: preview.allocations, snapshot: preview.snapshot };
  const path = join(ledgerWorkspace, "default", "transactions", "2026.beancount");
  const beforeWrite = await readFile(path, "utf8");
  assert.deepEqual((await api.getMonthlySpend({ asOf, month: "2026-10" })).totals, [{ commodity: "CNY", quantity: "740" }]);
  await commitRefundAssociation({ ledgerWorkspace }, request, async () => {});
  const updated = await readFile(path, "utf8");
  assert.ok(updated.includes('^order-sweater ^moneypal-refund-existing ;保留注释'));
  assert.ok(updated.includes('^ordinary-link ^moneypal-refund-existing ;保留注释'));
  assert.ok(updated.includes('  Expenses:C-餐饮  -80 CNY\n  Assets:C-现金     80 CNY'));
  assert.equal((await engine(ledgerWorkspace).getMonthlySpend({ asOf })).pendingRefunds.length, 0);
  assert.deepEqual((await engine(ledgerWorkspace).getMonthlySpend({ asOf })).totals, [{ commodity: "CNY", quantity: "4800" }]);
  assert.deepEqual((await engine(ledgerWorkspace).getMonthlySpend({ asOf, month: "2026-10" })).totals, [{ commodity: "CNY", quantity: "660" }]);
  await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {}), { code: "preview_stale" });
  assert.equal(await readFile(path, "utf8"), updated);
  assert.notEqual(updated, beforeWrite);
});

function sleep(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(25);
  }
  throw new Error("等待条件超时");
}

async function exists(path: string): Promise<boolean> {
  try { await stat(path); return true; }
  catch { return false; }
}

/** 进程终止与身份核验之间存在短暂窗口；恢复在锁定期间按固定间隔重试。 */
async function recoverWithRetry(ledgerWorkspace: string, timeoutMs = 5000): Promise<RefundRecoveryOutcome> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await recoverRefundAssociation({ ledgerWorkspace }, async () => {});
    } catch (error) {
      if (!(error instanceof FinanceError) || error.code !== "ledger_locked" || Date.now() >= deadline) throw error;
      await sleep(25);
    }
  }
}

async function withEnv(entries: Record<string, string | undefined>, action: () => Promise<void>): Promise<void> {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(entries)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { await action(); } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/** 跨年度夹具：原消费在 2025 年度文件，退款在 2026 年度文件。 */
async function crossYearFixture(name: string): Promise<string> {
  const ledgerWorkspace = await fixtureWorkspace(name, FIXTURE_A_ACCOUNTS + "2025-01-01 open Expenses:C-服饰\n", `2026-11-12 * "部分退款" ;保留注释
  moneypal-refund: TRUE
  Expenses:C-服饰  -80 CNY
  Assets:C-现金     80 CNY
`);
  await writeFile(join(ledgerWorkspace, "default", "transactions", "2025.beancount"), `2025-10-20 * "外套" ^order-sweater
  Expenses:C-服饰  660 CNY
  Assets:C-现金   -660 CNY
`);
  return ledgerWorkspace;
}

async function crossYearRequest(ledgerWorkspace: string, asOf: string): Promise<{ request: { asOf: string; refundId: string; purchaseId: string; allocations: { account: string; commodity: string; quantity: string }[]; snapshot: string }; link: string }> {
  const api = engine(ledgerWorkspace);
  const refundId = (await api.getMonthlySpend({ asOf })).pendingRefunds[0]!.transactionId;
  const choice = await api.getRefundPreview({ asOf, refundId });
  assert.equal(choice.status, "choose_purchase");
  if (choice.status !== "choose_purchase") throw new Error("unreachable");
  const purchaseId = choice.candidates.find(({ narration }) => narration === "外套")!.transactionId;
  const preview = await api.getRefundPreview({ asOf, refundId, purchaseId });
  assert.ok(preview.status === "ready" && preview.month === "2025-10");
  if (preview.status !== "ready") throw new Error("unreachable");
  return { request: { asOf, refundId, purchaseId, allocations: preview.allocations, snapshot: preview.snapshot }, link: "moneypal-refund-" + purchaseId };
}

test("跨年度退款关联原子写入两个年度文件，重读后两端共享同一专属链接", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("cross-year-refund");
  const asOf = "2026-11-26";
  const year2025 = join(ledgerWorkspace, "default", "transactions", "2025.beancount");
  const year2026 = join(ledgerWorkspace, "default", "transactions", "2026.beancount");
  const { request, link } = await crossYearRequest(ledgerWorkspace, asOf);
  const api = engine(ledgerWorkspace);

  // 预览后另一年度文件被外部修改：整批拒绝且两个年度文件都零写入。
  await writeFile(year2025, (await readFile(year2025, "utf8")) + "\n; 外部修改\n");
  await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {}), { code: "preview_stale" });
  assert.doesNotMatch(await readFile(year2025, "utf8"), new RegExp(`\\^${link}`, "u"));
  assert.doesNotMatch(await readFile(year2026, "utf8"), new RegExp(`\\^${link}`, "u"));

  // 重新预览后提交：原消费与退款分属两个年度文件，同一操作完成关联，原有链接与注释保留。
  const refreshed = await api.getRefundPreview({ asOf, refundId: request.refundId, purchaseId: request.purchaseId });
  assert.ok(refreshed.status === "ready" && refreshed.snapshot !== request.snapshot);
  if (refreshed.status !== "ready") throw new Error("unreachable");
  await commitRefundAssociation({ ledgerWorkspace }, { ...request, allocations: refreshed.allocations, snapshot: refreshed.snapshot }, async () => {});
  const purchaseLine = (await readFile(year2025, "utf8")).split("\n").find((line) => line.includes("外套"))!;
  assert.match(purchaseLine, new RegExp(`^2025-10-20 \\* "外套" \\^order-sweater \\^${link}$`));
  const refundLine = (await readFile(year2026, "utf8")).split("\n").find((line) => line.includes("部分退款"))!;
  assert.match(refundLine, new RegExp(`\\^${link} ;保留注释$`));

  // 重读正式账本：退款移出待归属并回计 2025-10，两端通过同一专属链接互相可查。
  const reread = engine(ledgerWorkspace);
  assert.equal((await reread.getMonthlySpend({ asOf })).pendingRefunds.length, 0);
  assert.deepEqual((await reread.getMonthlySpend({ asOf, month: "2025-10" })).totals, [{ commodity: "CNY", quantity: "580" }]);
  assert.deepEqual((await reread.queryRegister({ begin: "2026-11-12", end: "2026-11-13" })).transactions[0]?.links, [link]);
  assert.deepEqual((await reread.queryRegister({ begin: "2025-10-20", end: "2025-10-21" })).transactions[0]?.links, [link, "order-sweater"]);
});

test("退款关联发布中断留下恢复记录，读取被阻止且确认恢复后两端完整关联", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("interrupted-refund");
  const asOf = "2026-11-26";
  const year2025 = join(ledgerWorkspace, "default", "transactions", "2025.beancount");
  const year2026 = join(ledgerWorkspace, "default", "transactions", "2026.beancount");
  const before2026 = await readFile(year2026, "utf8");
  const { request, link } = await crossYearRequest(ledgerWorkspace, asOf);

  await withEnv({ MONEYPAL_FAULT_REFUND_PARTIAL: "1" }, async () => {
    await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {}), { code: "write_outcome_uncertain" });
  });
  // 第一个年度文件已发布、第二个尚未发布；恢复记录保留，等待人工核对。
  assert.match(await readFile(year2025, "utf8"), new RegExp(`\\^${link}`, "u"));
  assert.equal(await readFile(year2026, "utf8"), before2026);
  assert.equal(await refundRecoveryPending(ledgerWorkspace), true);
  assert.deepEqual(await refundRecoveryProgress(ledgerWorkspace), { published: 1, total: 2 });

  // 结果不确定期间读取被阻止；重复提交不自动重试，仍是同一个待恢复状态。
  await assert.rejects(engine(ledgerWorkspace).getMonthlySpend({ asOf }), { code: "write_outcome_uncertain" });
  await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {}), { code: "write_outcome_uncertain" });
  assert.equal(await refundRecoveryPending(ledgerWorkspace), true);

  // 人工确认恢复：补齐剩余文件并清理恢复记录，重读可核对两端完整关联。
  assert.equal(await recoverRefundAssociation({ ledgerWorkspace }, async () => {}), "completed");
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);
  assert.equal(await refundRecoveryProgress(ledgerWorkspace), undefined);
  const reread = engine(ledgerWorkspace);
  assert.equal((await reread.getMonthlySpend({ asOf })).pendingRefunds.length, 0);
  assert.deepEqual((await reread.getMonthlySpend({ asOf, month: "2025-10" })).totals, [{ commodity: "CNY", quantity: "580" }]);
  assert.deepEqual((await reread.queryRegister({ begin: "2026-11-12", end: "2026-11-13" })).transactions[0]?.links, [link]);
  assert.deepEqual((await reread.queryRegister({ begin: "2025-10-20", end: "2025-10-21" })).transactions[0]?.links, [link, "order-sweater"]);

  // 恢复完成后再次恢复无事可做。
  assert.equal(await recoverRefundAssociation({ ledgerWorkspace }, async () => {}), "none");
});

test("退款提交进程被强制终止后遗留写锁可接管，恢复完成中断的关联", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("killed-commit-refund");
  const asOf = "2026-11-26";
  const defaultDir = join(ledgerWorkspace, "default");
  const year2025 = join(defaultDir, "transactions", "2025.beancount");
  const year2026 = join(defaultDir, "transactions", "2026.beancount");
  const before2025 = await readFile(year2025, "utf8");
  const before2026 = await readFile(year2026, "utf8");
  const { request, link } = await crossYearRequest(ledgerWorkspace, asOf);
  const writerModule = fileURLToPath(new URL("../src/finance/refund-write.js", import.meta.url));
  const childScript = join(ledgerWorkspace, "child.mjs");
  await writeFile(childScript, `import { commitRefundAssociation } from ${JSON.stringify(writerModule)};
const request = JSON.parse(process.env.MONEYPAL_TEST_REQUEST);
// 故障注入的挂起不等价于进程退出：保持事件循环存活，使终止测试始终强杀存活进程。
const keepAlive = setInterval(() => {}, 10_000);
await commitRefundAssociation({ ledgerWorkspace: process.env.MONEYPAL_TEST_WORKSPACE }, request, async () => {});
`);
  const child = spawn(process.execPath, [childScript], {
    env: { ...process.env, MONEYPAL_FAULT_REFUND_HANG: "1", MONEYPAL_TEST_WORKSPACE: ledgerWorkspace, MONEYPAL_TEST_REQUEST: JSON.stringify(request) },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
  const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
  try {
    // 恢复记录已发布、文件替换未开始：提交进程在此被强制终止。
    // （待恢复状态在写锁创建时即成立，不能作为本故障点的同步信号。）
    await waitFor(async () => exists(join(defaultDir, ".moneypal-refund-pending.json")));
    // 通用写锁仍由提交进程占用：恢复立即失败，不排队。
    await assert.rejects(recoverRefundAssociation({ ledgerWorkspace }, async () => {}),
      (error: unknown) => error instanceof FinanceError && error.code === "ledger_locked");
    child.kill("SIGKILL");
    assert.notEqual(await exited, 0);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    await exited.catch(() => undefined);
  }
  assert.doesNotMatch(stderr, /Traceback/u);
  assert.equal(await readFile(year2025, "utf8"), before2025);
  assert.equal(await readFile(year2026, "utf8"), before2026);
  assert.equal(await exists(join(defaultDir, ".moneypal-write.lock")), true);

  // 子进程终止后，恢复经短时 bridge 操作核验锁身份（原进程已退出）后原子接管并完成。
  assert.equal(await recoverWithRetry(ledgerWorkspace), "completed");
  assert.equal(await exists(join(defaultDir, ".moneypal-write.lock")), false);
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);
  const reread = engine(ledgerWorkspace);
  assert.equal((await reread.getMonthlySpend({ asOf })).pendingRefunds.length, 0);
  assert.deepEqual((await reread.getMonthlySpend({ asOf, month: "2025-10" })).totals, [{ commodity: "CNY", quantity: "580" }]);
  assert.deepEqual((await reread.queryRegister({ begin: "2026-11-12", end: "2026-11-13" })).transactions[0]?.links, [link]);
  assert.deepEqual((await reread.queryRegister({ begin: "2025-10-20", end: "2025-10-21" })).transactions[0]?.links, [link, "order-sweater"]);
  await rm(childScript, { force: true });
});

test("旧版空锁无法验证所有者时恢复被阻止并给出人工清理指引，清理后可完成恢复", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("legacy-lock-refund");
  const asOf = "2026-11-26";
  const defaultDir = join(ledgerWorkspace, "default");
  const year2025 = join(defaultDir, "transactions", "2025.beancount");
  const year2026 = join(defaultDir, "transactions", "2026.beancount");
  const before2026 = await readFile(year2026, "utf8");
  const { request, link } = await crossYearRequest(ledgerWorkspace, asOf);

  await withEnv({ MONEYPAL_FAULT_REFUND_PARTIAL: "1" }, async () => {
    await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {}), { code: "write_outcome_uncertain" });
  });
  assert.equal(await refundRecoveryPending(ledgerWorkspace), true);
  // 旧版遗留空锁缺少可验证的所有者：恢复被阻止并给出人工清理指引。
  const lockPath = join(defaultDir, ".moneypal-write.lock");
  await writeFile(lockPath, "", { mode: 0o600 });
  await assert.rejects(recoverRefundAssociation({ ledgerWorkspace }, async () => {}),
    (error: unknown) => error instanceof FinanceError && error.code === "ledger_locked" && error.message.includes("账本维护"));
  assert.equal(await refundRecoveryPending(ledgerWorkspace), true);

  // 人工清理遗留锁后重新确认恢复：补齐第二个年度文件并清理恢复记录。
  await rm(lockPath, { force: true });
  assert.equal(await recoverRefundAssociation({ ledgerWorkspace }, async () => {}), "completed");
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);
  assert.match(await readFile(year2025, "utf8"), new RegExp(`\\^${link}`, "u"));
  assert.match(await readFile(year2026, "utf8"), new RegExp(`\\^${link}`, "u"));
  const reread = engine(ledgerWorkspace);
  assert.equal((await reread.getMonthlySpend({ asOf })).pendingRefunds.length, 0);
  assert.deepEqual((await reread.getMonthlySpend({ asOf, month: "2025-10" })).totals, [{ commodity: "CNY", quantity: "580" }]);
});

test("恢复进程被强制终止后重新确认可完成恢复，并发恢复最多一个继续发布", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("killed-recovery-refund");
  const asOf = "2026-11-26";
  const year2025 = join(ledgerWorkspace, "default", "transactions", "2025.beancount");
  const year2026 = join(ledgerWorkspace, "default", "transactions", "2026.beancount");
  const before2026 = await readFile(year2026, "utf8");
  const { request, link } = await crossYearRequest(ledgerWorkspace, asOf);

  await withEnv({ MONEYPAL_FAULT_REFUND_PARTIAL: "1" }, async () => {
    await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {}), { code: "write_outcome_uncertain" });
  });

  // 恢复进程完成全部文件替换后、清理恢复记录前被强制终止。
  const recoveryModule = fileURLToPath(new URL("../src/finance/refund-write.js", import.meta.url));
  const childScript = join(ledgerWorkspace, "recovery-child.mjs");
  await writeFile(childScript, `import { recoverRefundAssociation } from ${JSON.stringify(recoveryModule)};
// 故障注入的挂起不等价于进程退出：保持事件循环存活，使终止测试始终强杀存活进程。
const keepAlive = setInterval(() => {}, 10_000);
await recoverRefundAssociation({ ledgerWorkspace: process.env.MONEYPAL_TEST_WORKSPACE }, async () => {});
`);
  const child = spawn(process.execPath, [childScript], {
    env: { ...process.env, MONEYPAL_FAULT_REFUND_RECOVERY_HANG: "1", MONEYPAL_TEST_WORKSPACE: ledgerWorkspace },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
  const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
  try {
    await waitFor(async () => (await readFile(year2026, "utf8")) !== before2026);
    child.kill("SIGKILL");
    assert.notEqual(await exited, 0);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    await exited.catch(() => undefined);
  }
  assert.doesNotMatch(stderr, /Traceback/u);
  // 记录仍在：恢复可重入，已发布的文件按 after 摘要跳过，仅清理记录。
  assert.equal(await refundRecoveryPending(ledgerWorkspace), true);
  assert.equal(await recoverRefundAssociation({ ledgerWorkspace }, async () => {}), "completed");
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);
  const reread = engine(ledgerWorkspace);
  assert.equal((await reread.getMonthlySpend({ asOf })).pendingRefunds.length, 0);
  await rm(childScript, { force: true });
});

test("并发恢复由通用账本写锁互斥，最多一个流程继续发布", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("concurrent-recovery-refund");
  const asOf = "2026-11-26";
  const { request } = await crossYearRequest(ledgerWorkspace, asOf);
  await withEnv({ MONEYPAL_FAULT_REFUND_PARTIAL: "1" }, async () => {
    await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {}), { code: "write_outcome_uncertain" });
  });

  const [first, second] = await Promise.allSettled([
    recoverRefundAssociation({ ledgerWorkspace }, async () => {}),
    recoverRefundAssociation({ ledgerWorkspace }, async () => {}),
  ]);
  assert.equal([first, second].filter((outcome) => outcome.status === "fulfilled" && outcome.value === "completed").length, 1);
  for (const outcome of [first, second]) {
    if (outcome.status === "rejected") {
      assert.ok(outcome.reason instanceof FinanceError && outcome.reason.code === "ledger_locked");
    }
  }
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);
  const reread = engine(ledgerWorkspace);
  assert.equal((await reread.getMonthlySpend({ asOf })).pendingRefunds.length, 0);
});

test("中止的退款关联保证零写入并清理恢复痕迹", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("cancelled-refund");
  const asOf = "2026-11-26";
  const year2025 = join(ledgerWorkspace, "default", "transactions", "2025.beancount");
  const year2026 = join(ledgerWorkspace, "default", "transactions", "2026.beancount");
  const before2025 = await readFile(year2025, "utf8");
  const before2026 = await readFile(year2026, "utf8");
  const { request } = await crossYearRequest(ledgerWorkspace, asOf);

  // 提交前已中止：立即拒绝，账本与临时状态零变化。
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {}, controller.signal), { code: "cancelled" });
  assert.equal(await readFile(year2025, "utf8"), before2025);
  assert.equal(await readFile(year2026, "utf8"), before2026);
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);

  // 预览仍在有效期：正常提交不因此前中止而失效。
  const api = engine(ledgerWorkspace);
  await commitRefundAssociation({ ledgerWorkspace }, request, async () => {});
  assert.equal((await api.getMonthlySpend({ asOf })).pendingRefunds.length, 0);
});

test("授权后窗口内新增通配 include 文件或修改已加载文件都在发布前拒绝并零写入", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("post-authorize-refund");
  const asOf = "2026-11-26";
  const defaultDir = join(ledgerWorkspace, "default");
  const year2025 = join(defaultDir, "transactions", "2025.beancount");
  const year2026 = join(defaultDir, "transactions", "2026.beancount");
  const accountsPath = join(defaultDir, "accounts.beancount");
  const before2025 = await readFile(year2025, "utf8");
  const before2026 = await readFile(year2026, "utf8");
  const beforeAccounts = await readFile(accountsPath, "utf8");
  const api = engine(ledgerWorkspace);
  const noLeftovers = async () => {
    for (const directory of [defaultDir, join(defaultDir, "transactions")]) {
      assert.deepEqual((await readdir(directory))
        .filter((name) => name.startsWith(".moneypal-refund-") && name.endsWith(".tmp")), []);
    }
  };

  // 授权回调内新增被通配 include 匹配的年度文件：预览时未加载，
  // 发布前重枚举完整 include 图必须拒绝；两个年度文件零写入、无残留。
  const { request } = await crossYearRequest(ledgerWorkspace, asOf);
  await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {
    await writeFile(join(defaultDir, "transactions", "2027.beancount"),
      `2027-01-02 * "外部新增"\n  Expenses:C-服饰  10 CNY\n  Assets:C-现金  -10 CNY\n`);
  }), { code: "preview_stale" });
  assert.equal(await readFile(year2025, "utf8"), before2025);
  assert.equal(await readFile(year2026, "utf8"), before2026);
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);
  await noLeftovers();
  await rm(join(defaultDir, "transactions", "2027.beancount"));

  // 授权回调内修改非目标的已加载文件：发布前逐文件摘要重验拒绝。
  const refreshed = await api.getRefundPreview({ asOf, refundId: request.refundId, purchaseId: request.purchaseId });
  assert.ok(refreshed.status === "ready");
  if (refreshed.status !== "ready") throw new Error("unreachable");
  await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, { ...request, allocations: refreshed.allocations, snapshot: refreshed.snapshot }, async () => {
    await writeFile(accountsPath, beforeAccounts + "\n; 授权期间外部修改\n");
  }), { code: "preview_stale" });
  assert.equal(await readFile(year2025, "utf8"), before2025);
  assert.equal(await readFile(year2026, "utf8"), before2026);
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);
  await noLeftovers();
  await writeFile(accountsPath, beforeAccounts);

  // 无变化时最终校验不误报：重新预览后正常提交完成关联。
  const finalPreview = await api.getRefundPreview({ asOf, refundId: request.refundId, purchaseId: request.purchaseId });
  assert.ok(finalPreview.status === "ready");
  if (finalPreview.status !== "ready") throw new Error("unreachable");
  await commitRefundAssociation({ ledgerWorkspace }, { ...request, allocations: finalPreview.allocations, snapshot: finalPreview.snapshot }, async () => {});
  assert.equal((await api.getMonthlySpend({ asOf })).pendingRefunds.length, 0);
});

test("提交阶段的非账本错误映射为可重试的内部错误，不误报预览过期", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("unexpected-refund");
  const asOf = "2026-11-26";
  const year2025 = join(ledgerWorkspace, "default", "transactions", "2025.beancount");
  const year2026 = join(ledgerWorkspace, "default", "transactions", "2026.beancount");
  const before2025 = await readFile(year2025, "utf8");
  const before2026 = await readFile(year2026, "utf8");
  const { request } = await crossYearRequest(ledgerWorkspace, asOf);

  // 预览有效但写入流程抛出非账本错误（此处经授权回调注入，与权限、磁盘类故障同路）：
  // preview_stale 只表示快照或预览不匹配，其余意外错误必须呈现账本未修改、可重试的错误。
  await assert.rejects(
    commitRefundAssociation({ ledgerWorkspace }, request, async () => { throw new Error("授权器意外失败"); }),
    { code: "internal_error" },
  );
  assert.equal(await readFile(year2025, "utf8"), before2025);
  assert.equal(await readFile(year2026, "utf8"), before2026);
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);

  await withEnv({ MONEYPAL_FAULT_FSYNC_PARENT: "1" }, async () => {
    await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {}), { code: "internal_error" });
  });
  assert.equal(await exists(join(ledgerWorkspace, "default", ".moneypal-write.lock")), false);
  assert.equal(await readFile(year2025, "utf8"), before2025);
  assert.equal(await readFile(year2026, "utf8"), before2026);

  // 正式账本未被触碰：同一预览仍可正常提交。
  await commitRefundAssociation({ ledgerWorkspace }, request, async () => {});
  assert.equal((await engine(ledgerWorkspace).getMonthlySpend({ asOf })).pendingRefunds.length, 0);
});

test("并发退款关联由通用账本写锁互斥，恰好一个成功且只关联一次", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("concurrent-refund");
  const asOf = "2026-11-26";
  const { request, link } = await crossYearRequest(ledgerWorkspace, asOf);
  const [first, second] = await Promise.allSettled([
    commitRefundAssociation({ ledgerWorkspace }, request, async () => {}),
    commitRefundAssociation({ ledgerWorkspace }, request, async () => {}),
  ]);
  const rejected = [first, second].find((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
  assert.ok(rejected && rejected.reason instanceof FinanceError && rejected.reason.code === "ledger_locked");
  assert.equal([first, second].filter((outcome) => outcome.status === "fulfilled").length, 1);
  const content = await readFile(join(ledgerWorkspace, "default", "transactions", "2025.beancount"), "utf8");
  assert.equal((content.match(new RegExp(link, "gu")) ?? []).length, 1);
  const reread = engine(ledgerWorkspace);
  assert.equal((await reread.getMonthlySpend({ asOf })).pendingRefunds.length, 0);
  assert.deepEqual((await reread.getMonthlySpend({ asOf, month: "2025-10" })).totals, [{ commodity: "CNY", quantity: "580" }]);
});

/** 子进程脚本：在独立进程中执行退款提交或恢复，供强制终止测试使用。 */
async function refundChildScript(ledgerWorkspace: string, name: string, body: string): Promise<string> {
  const writerModule = fileURLToPath(new URL("../src/finance/refund-write.js", import.meta.url));
  const childScript = join(ledgerWorkspace, name);
  await writeFile(childScript, `import { commitRefundAssociation, recoverRefundAssociation } from ${JSON.stringify(writerModule)};
const request = process.env.MONEYPAL_TEST_REQUEST ? JSON.parse(process.env.MONEYPAL_TEST_REQUEST) : undefined;
// 故障注入的挂起不等价于进程退出：保持事件循环存活，使终止测试始终强杀存活进程。
const keepAlive = setInterval(() => {}, 10_000);
${body}
`);
  return childScript;
}

async function runRefundChild(childScript: string, env: Record<string, string>) {
  const child = spawn(process.execPath, [childScript], {
    env: { ...process.env, ...env },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
  const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
  const stop = async () => {
    try {
      if (child.exitCode === null) child.kill("SIGKILL");
      assert.notEqual(await exited, 0);
    } finally {
      await exited.catch(() => undefined);
    }
    assert.doesNotMatch(stderr, /Traceback/u);
  };
  return { child, exited, stop };
}

const normalWrite = { date: "2026-08-25", description: "晚餐", postings: [{ account: "Expenses:C-服饰", amount: "12 CNY" }, { account: "Assets:C-现金" }] };

test("发布恢复记录前被强制终止：接管后证明正式账本零修改并清理暂存，重新预览可记账", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("staged-interrupt-refund");
  const asOf = "2026-11-26";
  const defaultDir = join(ledgerWorkspace, "default");
  const year2025 = join(defaultDir, "transactions", "2025.beancount");
  const year2026 = join(defaultDir, "transactions", "2026.beancount");
  const before2025 = await readFile(year2025, "utf8");
  const before2026 = await readFile(year2026, "utf8");
  const { request } = await crossYearRequest(ledgerWorkspace, asOf);
  const childScript = await refundChildScript(ledgerWorkspace, "staged-child.mjs",
    "await commitRefundAssociation({ ledgerWorkspace: process.env.MONEYPAL_TEST_WORKSPACE }, request, async () => {});");
  const { stop } = await runRefundChild(childScript, {
    MONEYPAL_FAULT_REFUND_STAGED_HANG: "1",
    MONEYPAL_TEST_WORKSPACE: ledgerWorkspace,
    MONEYPAL_TEST_REQUEST: JSON.stringify(request),
  });
  const lockPath = join(defaultDir, ".moneypal-write.lock");
  try {
    // 暂存记录（目标路径与前后摘要）已写入锁、替换文件正在暂存，恢复记录尚未发布。
    await waitFor(async () => {
      try {
        const record = JSON.parse(await readFile(lockPath, "utf8")) as { state?: string; files?: unknown[] };
        return record.state === "prepare" && record.files?.length === 2;
      } catch { return false; }
    });
    await stop();
  } finally {
    await stop().catch(() => undefined);
  }
  assert.equal(await refundRecoveryPending(ledgerWorkspace), true);
  assert.equal(await exists(join(defaultDir, ".moneypal-refund-pending.json")), false);

  // 首次恢复已接管但尚未清理时再次退出。下一次恢复仍需定位原暂存文件。
  const recoveryScript = await refundChildScript(ledgerWorkspace, "staged-recovery-child.mjs",
    "await recoverRefundAssociation({ ledgerWorkspace: process.env.MONEYPAL_TEST_WORKSPACE }, async () => new Promise(() => {}));");
  const firstRecovery = await runRefundChild(recoveryScript, { MONEYPAL_TEST_WORKSPACE: ledgerWorkspace });
  try {
    await waitFor(async () => {
      const record = JSON.parse(await readFile(lockPath, "utf8")) as { pid?: number };
      return record.pid === firstRecovery.child.pid;
    });
  } finally {
    await firstRecovery.stop();
  }
  await rm(recoveryScript);

  // 确认恢复：锁内暂存记录证明两个年度文件零修改，清理该事务的暂存文件后释放锁。
  assert.equal(await recoverRefundAssociation({ ledgerWorkspace }, async () => {}), "cleaned");
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);
  assert.equal(await readFile(year2025, "utf8"), before2025);
  assert.equal(await readFile(year2026, "utf8"), before2026);
  assert.equal(await exists(lockPath), false);
  for (const directory of [defaultDir, join(defaultDir, "transactions")]) {
    assert.deepEqual((await readdir(directory)).filter((name) => name.endsWith(".tmp")), []);
  }

  // 未写入正式账本：重新预览后正常完成关联。
  const api = engine(ledgerWorkspace);
  const refreshed = await api.getRefundPreview({ asOf, refundId: request.refundId, purchaseId: request.purchaseId });
  assert.ok(refreshed.status === "ready");
  if (refreshed.status !== "ready") throw new Error("unreachable");
  await commitRefundAssociation({ ledgerWorkspace }, { ...request, allocations: refreshed.allocations, snapshot: refreshed.snapshot }, async () => {});
  assert.equal((await api.getMonthlySpend({ asOf })).pendingRefunds.length, 0);
  await rm(childScript, { force: true });
});

test("只发布一个文件后被强制终止：接管后核对原件与暂存摘要，补齐其余文件", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("partial-kill-refund");
  const asOf = "2026-11-26";
  const defaultDir = join(ledgerWorkspace, "default");
  const year2025 = join(defaultDir, "transactions", "2025.beancount");
  const year2026 = join(defaultDir, "transactions", "2026.beancount");
  const before2025 = await readFile(year2025, "utf8");
  const before2026 = await readFile(year2026, "utf8");
  const { request, link } = await crossYearRequest(ledgerWorkspace, asOf);
  const childScript = await refundChildScript(ledgerWorkspace, "partial-child.mjs",
    "await commitRefundAssociation({ ledgerWorkspace: process.env.MONEYPAL_TEST_WORKSPACE }, request, async () => {});");
  const { stop } = await runRefundChild(childScript, {
    MONEYPAL_FAULT_REFUND_PARTIAL_HANG: "1",
    MONEYPAL_TEST_WORKSPACE: ledgerWorkspace,
    MONEYPAL_TEST_REQUEST: JSON.stringify(request),
  });
  try {
    await waitFor(async () => (await readFile(year2025, "utf8")) !== before2025);
    await stop();
  } finally {
    await stop().catch(() => undefined);
  }
  assert.match(await readFile(year2025, "utf8"), new RegExp(`\\^${link}`, "u"));
  assert.equal(await readFile(year2026, "utf8"), before2026);
  assert.deepEqual(await refundRecoveryProgress(ledgerWorkspace), { published: 1, total: 2 });

  assert.equal(await recoverRefundAssociation({ ledgerWorkspace }, async () => {}), "completed");
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);
  assert.equal(await exists(join(defaultDir, ".moneypal-write.lock")), false);
  const reread = engine(ledgerWorkspace);
  assert.equal((await reread.getMonthlySpend({ asOf })).pendingRefunds.length, 0);
  assert.deepEqual((await reread.getMonthlySpend({ asOf, month: "2025-10" })).totals, [{ commodity: "CNY", quantity: "580" }]);
  await rm(childScript, { force: true });
});

test("待接管状态写入失败时继续拦截普通记账", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("refund-takeover-record-failure");
  const { request } = await crossYearRequest(ledgerWorkspace, "2026-11-26");
  const writer = await createConfirmedTransactionWriter({ ledgerWorkspace });
  await writer.preview(normalWrite);
  await withEnv({ MONEYPAL_FAULT_REFUND_PARTIAL: "1", MONEYPAL_FAULT_REFUND_TAKEOVER_RECORD: "1" }, async () => {
    await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {}), { code: "write_outcome_uncertain" });
  });
  assert.deepEqual(await refundRecoveryProgress(ledgerWorkspace), { published: 1, total: 2 });
  await assert.rejects(writer.commit(), { code: "ledger_locked" });
});

test("接管期间出现正式恢复记录，持锁重读后补齐发布", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("refund-journal-during-takeover");
  const { request } = await crossYearRequest(ledgerWorkspace, "2026-11-26");
  await withEnv({ MONEYPAL_FAULT_REFUND_PARTIAL: "1" }, async () => {
    await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {}), { code: "write_outcome_uncertain" });
  });
  const journal = join(ledgerWorkspace, "default", ".moneypal-refund-pending.json");
  const stagedJournal = join(ledgerWorkspace, "journal-during-takeover.json");
  await writeFile(stagedJournal, await readFile(journal));
  await rm(journal);
  const executable = join(ledgerWorkspace, "python-takeover");
  const python = runtimeInvocation({}).pythonExecutable;
  // 桥接进程调用真实 Python。仅在接管开始后放回日志，以固定竞态顺序。
  await writeFile(executable, `#!/usr/bin/env node
const { readFileSync, renameSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const input = readFileSync(0);
if (JSON.parse(input).operation === "takeover_write_lock") {
  renameSync(${JSON.stringify(stagedJournal)}, ${JSON.stringify(journal)});
}
const result = spawnSync(${JSON.stringify(python)}, process.argv.slice(2), { input, stdio: ["pipe", "inherit", "inherit"] });
process.exit(result.status ?? 1);
`, { mode: 0o700 });
  assert.equal(await recoverRefundAssociation({ ledgerWorkspace, pythonExecutable: executable }, async () => {}), "completed");
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);
  assert.equal((await engine(ledgerWorkspace).getMonthlySpend({ asOf: "2026-11-26" })).pendingRefunds.length, 0);
});

test("最终文件校验通过后撤销工作区授权：发布前拒绝且正式账本零修改", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("revoke-after-validate-refund");
  const asOf = "2026-11-26";
  const defaultDir = join(ledgerWorkspace, "default");
  const year2025 = join(defaultDir, "transactions", "2025.beancount");
  const year2026 = join(defaultDir, "transactions", "2026.beancount");
  const before2025 = await readFile(year2025, "utf8");
  const before2026 = await readFile(year2026, "utf8");
  const { request } = await crossYearRequest(ledgerWorkspace, asOf);

  // 最终校验（完整 include 图与逐文件摘要）通过后、首次发布前复核授权：撤销立即拒绝。
  let calls = 0;
  await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {
    calls += 1;
    if (calls >= 2) throw new FinanceError("invalid_workspace", "当前会话与登记的退款工作区不一致，或该工作区已无法访问。");
  }), { code: "invalid_workspace" });
  assert.equal(calls, 2);
  assert.equal(await readFile(year2025, "utf8"), before2025);
  assert.equal(await readFile(year2026, "utf8"), before2026);
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);
  assert.equal(await exists(join(defaultDir, ".moneypal-write.lock")), false);
  for (const directory of [defaultDir, join(defaultDir, "transactions")]) {
    assert.deepEqual((await readdir(directory)).filter((name) => name.endsWith(".tmp")), []);
  }

  // 授权保持有效时同一预览仍可正常完成关联。
  await commitRefundAssociation({ ledgerWorkspace }, request, async () => {});
  assert.equal((await engine(ledgerWorkspace).getMonthlySpend({ asOf })).pendingRefunds.length, 0);
});

test("恢复在核对文件摘要后复核授权：拒绝时零修改并保留待恢复状态，通过后完成发布", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("recovery-authorize-refund");
  const asOf = "2026-11-26";
  const defaultDir = join(ledgerWorkspace, "default");
  const year2026 = join(defaultDir, "transactions", "2026.beancount");
  const before2026 = await readFile(year2026, "utf8");
  const { request } = await crossYearRequest(ledgerWorkspace, asOf);
  await withEnv({ MONEYPAL_FAULT_REFUND_PARTIAL: "1" }, async () => {
    await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {}), { code: "write_outcome_uncertain" });
  });

  // 授权被拒绝：核对为只读，正式账本零修改，恢复记录与待接管锁保留。
  await assert.rejects(recoverRefundAssociation({ ledgerWorkspace }, async () => {
    throw new FinanceError("invalid_workspace", "当前会话与登记的退款工作区不一致，或该工作区已无法访问。");
  }), { code: "invalid_workspace" });
  assert.equal(await readFile(year2026, "utf8"), before2026);
  assert.equal(await refundRecoveryPending(ledgerWorkspace), true);
  const lockRecord = JSON.parse(await readFile(join(defaultDir, ".moneypal-write.lock"), "utf8")) as { state?: string };
  assert.equal(lockRecord.state, "takeover");

  // 授权恢复后重新确认：接管待接管锁，补齐剩余文件并清理记录。
  assert.equal(await recoverRefundAssociation({ ledgerWorkspace }, async () => {}), "completed");
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);
  assert.equal(await exists(join(defaultDir, ".moneypal-write.lock")), false);
  const reread = engine(ledgerWorkspace);
  assert.equal((await reread.getMonthlySpend({ asOf })).pendingRefunds.length, 0);
  assert.deepEqual((await reread.getMonthlySpend({ asOf, month: "2025-10" })).totals, [{ commodity: "CNY", quantity: "580" }]);
});

test("恢复持有通用写锁期间普通写入被互斥；待恢复时真实预览拒绝，确认恢复并重新预览后可记账", { skip }, async () => {
  const ledgerWorkspace = await crossYearFixture("mcp-mutex-refund");
  const asOf = "2026-11-26";
  const defaultDir = join(ledgerWorkspace, "default");
  const year2026 = join(defaultDir, "transactions", "2026.beancount");
  const before2026 = await readFile(year2026, "utf8");
  const { request } = await crossYearRequest(ledgerWorkspace, asOf);

  // 普通写入方（MCP/CLI 沿用同一通用写锁协议）在恢复开始前完成预览；
  // staleHolder 的批次跨过整个恢复流程，用于证明恢复发布使旧预览过期。
  const first = await createConfirmedTransactionWriter({ ledgerWorkspace });
  const second = await createConfirmedTransactionWriter({ ledgerWorkspace });
  const staleHolder = await createConfirmedTransactionWriter({ ledgerWorkspace });
  await first.preview(normalWrite);
  await second.preview(normalWrite);
  await staleHolder.preview(normalWrite);

  // 制造发布中断状态后启动恢复：恢复进程持锁直到全部文件同步并清理记录。
  await withEnv({ MONEYPAL_FAULT_REFUND_PARTIAL: "1" }, async () => {
    await assert.rejects(commitRefundAssociation({ ledgerWorkspace }, request, async () => {}), { code: "write_outcome_uncertain" });
  });
  const childScript = await refundChildScript(ledgerWorkspace, "recovery-mutex-child.mjs",
    "await recoverRefundAssociation({ ledgerWorkspace: process.env.MONEYPAL_TEST_WORKSPACE }, async () => {});");
  const { stop } = await runRefundChild(childScript, {
    MONEYPAL_FAULT_REFUND_RECOVERY_HANG: "1",
    MONEYPAL_TEST_WORKSPACE: ledgerWorkspace,
  });
  try {
    await waitFor(async () => (await readFile(year2026, "utf8")) !== before2026);
    // 恢复尚未释放写锁：普通提交立即被拒，不排队。
    await assert.rejects(first.commit(), (error: unknown) => error instanceof FinanceError && error.code === "ledger_locked");
    await stop();
  } finally {
    await stop().catch(() => undefined);
  }

  // 恢复进程被终止后：遗留写锁继续阻止普通写入；待恢复记录使真实预览被拒绝
  //（包括全部文件已替换但日志未清理的状态）。
  await assert.rejects(second.commit(), (error: unknown) => error instanceof FinanceError && error.code === "ledger_locked");
  const blocked = await createConfirmedTransactionWriter({ ledgerWorkspace });
  await assert.rejects(blocked.preview(normalWrite), { code: "write_outcome_uncertain" });

  // 人工确认恢复：接管遗留锁、跳过已发布文件并清理记录。
  assert.equal(await recoverRefundAssociation({ ledgerWorkspace }, async () => {}), "completed");
  assert.equal(await refundRecoveryPending(ledgerWorkspace), false);
  assert.equal(await exists(join(defaultDir, ".moneypal-write.lock")), false);

  // 恢复发布的变更使中断前的旧预览过期：重新预览后正常记账。
  await assert.rejects(staleHolder.commit(), (error: unknown) => error instanceof FinanceError && error.code === "preview_stale");
  const rePreviewed = await createConfirmedTransactionWriter({ ledgerWorkspace });
  await rePreviewed.preview(normalWrite);
  await rePreviewed.commit();
  assert.match(await readFile(year2026, "utf8"), /晚餐/u);
  const reread = engine(ledgerWorkspace);
  assert.equal((await reread.getMonthlySpend({ asOf })).pendingRefunds.length, 0);
  await rm(childScript, { force: true });
});
