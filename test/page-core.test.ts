import assert from "node:assert/strict";
import { test } from "node:test";

import type { BalanceSnapshot } from "../src/balance.js";
// 候选类型以 ledger-registry 为单一来源（client.ts 只作 type-only 引用）。
import type { LedgerCandidate } from "../src/ledger-registry.js";
import type { MonthlySpend, MonthlySpendPeriod, MonthlySpendQuery, MonthlySpendSummary, PendingRefundPage, PendingRefundPageQuery, RefundPreview, RefundPreviewQuery, RegisterPosting, RegisterTransaction } from "../src/finance/types.js";

import {
  monthlySpendView,
  netWorthView,
  overviewCurrencyView,
  AccountsController,
  assetDistributionView,
  assetLegendLayout,
  BalanceClientError,
  defaultFlowPosting,
  defaultTransactionRange,
  flowBranchView,
  formatAmountParts,
  isLiabilityAccount,
  isValidTransactionRange,
  localDate,
  pageBodyView,
  pageFooterStatus,
  refundConfirmCommand,
  rpcAccessDenied,
  spendCategoryChart,
  spendCategoryTree,
  spendChartDenominatorDiffers,
  transactionFlow,
  transactionAccountEffect,
  transactionAccountEffects,
  transactionListTotal,
  transactionTotal,
  transactionDetailScreen,
  transactionsBodyView,
  transactionsFooterStatus,
  type AccountsControllerState,
  type LedgerTransactionsPage,
  type SpendCategoryNode,
  type TransactionsQuery,
  type TransactionsViewState,
} from "../src/client.js";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

const candidate = (workspaceId: string, status: LedgerCandidate["status"] = "candidate", title = workspaceId, directoryHint?: string): LedgerCandidate =>
  ({ workspaceId, title, status, ...(directoryHint ? { directoryHint } : {}) });

const snapshotFor = (account: string): BalanceSnapshot => ({ asOf: "2026-08-27", assets: { accounts: [{ account, amounts: [{ commodity: "CNY", quantity: "1.00" }] }], totals: [{ commodity: "CNY", quantity: "1.00" }] }, liabilities: { accounts: [], totals: [] } });

/** 资金明细页夹具：单笔交易与分页形状，与宿主 ledger-transactions 的响应一致。 */
const postingFor = (account: string, quantity: string, extra: Partial<RegisterPosting> = {}): RegisterPosting =>
  ({ account, units: { commodity: "CNY", quantity }, cost: null, price: null, flag: null, metadata: {}, ...extra });

const txFor = (payee: string, date = "2026-08-20"): RegisterTransaction => ({
  date, flag: "*", payee, narration: "", tags: [], links: [], metadata: {},
  postings: [postingFor("Expenses:C-餐饮", "12.5"), postingFor("Assets:C-现金", "-12.5")],
});

const pageFor = (payees: string[], hasMore = false, commodityOptions: string[] = []): LedgerTransactionsPage =>
  ({ transactions: payees.map((payee) => txFor(payee)), hasMore, commodityOptions });

/** 账户视图金额夹具：共同付款 80 = 零钱 50 + 现金 30；还款 1800；同账户多商品券商交易；同账户多笔分录。 */
const commonPaymentTx: RegisterTransaction = {
  date: "2026-08-20", flag: "*", payee: "共同付款", narration: "", tags: [], links: [], metadata: {},
  postings: [postingFor("Assets:C-零钱", "-50"), postingFor("Assets:C-现金", "-30"), postingFor("Expenses:C-餐饮", "80")],
};
const repayTx: RegisterTransaction = {
  date: "2026-08-21", flag: "*", payee: "信用卡还款", narration: "", tags: [], links: [], metadata: {},
  postings: [postingFor("Assets:C-银行卡", "-1800"), postingFor("Liabilities:C-信用卡", "1800")],
};
const brokerTx: RegisterTransaction = {
  date: "2026-08-22", flag: "*", payee: "买入股票", narration: "", tags: [], links: [], metadata: {},
  postings: [postingFor("Assets:C-券商", "10", { units: { commodity: "STOCK", quantity: "10" } }), postingFor("Assets:C-券商", "-120")],
};
const splitCashTx: RegisterTransaction = {
  date: "2026-08-23", flag: "*", payee: "现金拆付", narration: "", tags: [], links: [], metadata: {},
  postings: [postingFor("Assets:C-现金", "-20"), postingFor("Assets:C-现金", "-30"), postingFor("Expenses:C-餐饮", "50")],
};

/** 可控时钟：固定为本地时区日期，验证余额请求携带浏览器当地日期。 */
const fixedNow = () => new Date(2026, 7, 27, 10, 0, 0);

/** 可控存储夹具：Map 后备，暴露 data 供断言「浏览器只保存手动选择的工作区 ID」。 */
function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

interface Harness {
  controller: AccountsController;
  state: () => AccountsControllerState;
  balanceCalls: () => number;
  candidateCalls: () => number;
  /** 每次余额请求携带的 asOf，按调用顺序记录。 */
  asOfCalls: () => string[];
  /** balances 走默认延迟实现时，按工作区 ID 取出未决请求的控制柄。 */
  pending: (workspaceId: string) => { release: (snapshot: BalanceSnapshot) => void; reject: (error: unknown) => void; signal: AbortSignal };
  /** 流水请求计数与每次请求携带的完整查询（区间、筛选与页码），按调用顺序记录。 */
  transactionCalls: () => number;
  transactionQueries: () => Array<TransactionsQuery & { workspaceId: string }>;
  /** transactions 走默认延迟实现时，按工作区 ID 取出未决请求的控制柄。 */
  pendingTransactions: (workspaceId: string) => { release: (page: LedgerTransactionsPage) => void; reject: (error: unknown) => void; signal: AbortSignal };
  /** refundPreview 走默认延迟实现时，按工作区 ID 取出未决请求的控制柄。 */
  pendingRefundPreview: (workspaceId: string) => { release: (value: RefundPreview) => void; reject: (error: unknown) => void; signal: AbortSignal };
  clock: { set: (date: Date) => void };
  /** 切换标签可见性，配合 controller.visibleChanged() 使用。 */
  setVisible: (visible: boolean) => void;
}

function makeController(options: {
  candidates?: Array<LedgerCandidate> | (() => Promise<{ candidates: LedgerCandidate[] }>);
  balances?: (workspaceId: string, asOf: string, signal: AbortSignal) => Promise<BalanceSnapshot>;
  assetBaseline?: (workspaceId: string, asOf: string, signal: AbortSignal) => Promise<BalanceSnapshot>;
  transactions?: (workspaceId: string, query: TransactionsQuery, signal: AbortSignal) => Promise<LedgerTransactionsPage>;
  monthlySpend?: (workspaceId: string, query: MonthlySpendQuery, signal: AbortSignal) => Promise<MonthlySpend>;
  monthlySpendSummary?: (workspaceId: string, query: MonthlySpendPeriod, signal: AbortSignal) => Promise<MonthlySpendSummary>;
  pendingRefundPage?: (workspaceId: string, query: PendingRefundPageQuery, signal: AbortSignal) => Promise<PendingRefundPage>;
  refundPreview?: (workspaceId: string, query: RefundPreviewQuery, signal: AbortSignal) => Promise<RefundPreview>;
  storage?: Pick<Storage, "getItem" | "setItem">;
} = {}): Harness {
  let balanceCalls = 0;
  let candidateCalls = 0;
  let transactionCallCount = 0;
  const pendingRequests = new Map<string, { release: (snapshot: BalanceSnapshot) => void; reject: (error: unknown) => void; signal: AbortSignal }>();
  const pendingTransactionRequests = new Map<string, { release: (page: LedgerTransactionsPage) => void; reject: (error: unknown) => void; signal: AbortSignal }>();
  const pendingRefundPreviewRequests = new Map<string, { release: (value: RefundPreview) => void; reject: (error: unknown) => void; signal: AbortSignal }>();
  const asOfLog: string[] = [];
  const transactionQueryLog: Array<TransactionsQuery & { workspaceId: string }> = [];
  let currentTime = fixedNow().getTime();
  let visibleNow = true;
  const rpc = {
    candidates: async () => {
      candidateCalls += 1;
      const value = options.candidates;
      if (typeof value === "function") return value();
      return { candidates: value ?? [candidate("w1")] };
    },
    balances: async (workspaceId: string, asOf: string, signal: AbortSignal) => {
      if (asOf !== localDate(new Date(currentTime))) {
        return options.assetBaseline?.(workspaceId, asOf, signal) ?? { ...snapshotFor("Assets:unused"), asOf, assets: { accounts: [], totals: [] } };
      }
      balanceCalls += 1;
      asOfLog.push(asOf);
      if (options.balances) return options.balances(workspaceId, asOf, signal);
      return new Promise<BalanceSnapshot>((resolve, reject) => { pendingRequests.set(workspaceId, { release: resolve, reject, signal }); });
    },
    monthlySpend: async (workspaceId: string, query: MonthlySpendQuery, signal: AbortSignal) => {
      if (options.monthlySpend) return options.monthlySpend(workspaceId, query, signal);
      return emptySpend(query);
    },
    monthlySpendSummary: async (workspaceId: string, query: MonthlySpendPeriod, signal: AbortSignal) => {
      if (options.monthlySpendSummary) return options.monthlySpendSummary(workspaceId, query, signal);
      const { month, asOf, begin, end, months, accounts, totals } = await rpc.monthlySpend(workspaceId, query, signal);
      return { month, asOf, begin, end, months, accounts, totals, pendingRefundCount: 0, pendingRefundAmounts: [] };
    },
    pendingRefundPage: async (workspaceId: string, query: PendingRefundPageQuery, signal: AbortSignal) => {
      assert.ok(options.pendingRefundPage, "仅在测试显式展开待归属退款时请求列表");
      return options.pendingRefundPage(workspaceId, query, signal);
    },
    transactions: async (workspaceId: string, query: TransactionsQuery, signal: AbortSignal) => {
      transactionCallCount += 1;
      transactionQueryLog.push({ ...query, workspaceId });
      if (options.transactions) return options.transactions(workspaceId, query, signal);
      return new Promise<LedgerTransactionsPage>((resolve, reject) => { pendingTransactionRequests.set(workspaceId, { release: resolve, reject, signal }); });
    },
    refundPreview: async (workspaceId: string, query: RefundPreviewQuery, signal: AbortSignal) => {
      if (options.refundPreview) return options.refundPreview(workspaceId, query, signal);
      return new Promise<RefundPreview>((resolve, reject) => { pendingRefundPreviewRequests.set(workspaceId, { release: resolve, reject, signal }); });
    },
  };
  const controller = new AccountsController({ rpc, now: () => new Date(currentTime), visible: () => visibleNow, storage: options.storage });
  const clock = { set: (date: Date) => { currentTime = date.getTime(); } };
  return {
    controller,
    state: () => controller.state,
    balanceCalls: () => balanceCalls,
    candidateCalls: () => candidateCalls,
    asOfCalls: () => asOfLog,
    pending: (workspaceId) => pendingRequests.get(workspaceId)!,
    transactionCalls: () => transactionCallCount,
    transactionQueries: () => transactionQueryLog,
    pendingTransactions: (workspaceId) => pendingTransactionRequests.get(workspaceId)!,
    pendingRefundPreview: (workspaceId) => pendingRefundPreviewRequests.get(workspaceId)!,
    clock,
    setVisible: (visible: boolean) => { visibleNow = visible; },
  };
}

test("唯一候选自动选中并按当地日期读取余额", async () => {
  const harness = makeController({ candidates: [candidate("w1", "candidate", "家庭账本")] });
  try {
    await harness.controller.activate();
    assert.equal(harness.state().candidatesLoading, false);
    assert.deepEqual(harness.state().candidates, [candidate("w1", "candidate", "家庭账本")]);
    assert.equal(harness.state().selection, "w1", "唯一候选应自动选中");
    assert.equal(harness.state().autoSelected, true);
    assert.equal(harness.state().selectionTitle, "家庭账本");
    assert.equal(harness.balanceCalls(), 1);
    const request = harness.pending("w1");
    assert.equal(request.signal.aborted, false);
    request.release(snapshotFor("Assets:C-现金"));
    await flush();
    assert.equal(harness.state().loading, false);
    assert.equal(harness.state().snapshot?.assets.accounts[0]?.account, "Assets:C-现金");
    assert.notEqual(harness.state().refreshedAt, undefined, "应记录本次成功刷新时间");
    assert.equal(harness.state().stale, false);
    assert.equal(harness.state().error, undefined);
    assert.equal(harness.state().candidatesError, undefined);
  } finally { harness.controller.dispose(); }
});

test("余额请求按选择携带浏览器当地日期", async () => {
  let seenAsOf = "";
  const harness = makeController({ balances: async (_workspaceId, asOf) => { seenAsOf = asOf; return snapshotFor("Assets:C-现金"); } });
  try {
    await harness.controller.activate();
    await flush();
    assert.equal(seenAsOf, "2026-08-27", "asOf 应来自注入的浏览器当地时钟");
  } finally { harness.controller.dispose(); }
});

test("多候选自动打开第一本账本，手动切换后丢弃迟到结果", async () => {
  const harness = makeController({ candidates: [candidate("a"), candidate("b")] });
  try {
    await harness.controller.activate();
    assert.equal(harness.state().selection, "a", "多候选时打开登记顺序中的第一本");
    assert.equal(harness.state().autoSelected, true);
    assert.equal(harness.balanceCalls(), 1);
    await harness.controller.select("nonexistent");
    assert.equal(harness.state().selection, "a", "非候选 ID 的选择应被忽略");
    // A → B → A：第一次选 A 的迟到结果不得覆盖第三次选择
    const firstA = harness.pending("a");
    assert.equal(firstA.signal.aborted, false);
    await harness.controller.select("b");
    assert.equal(firstA.signal.aborted, true, "切换账本应立即取消旧余额请求");
    assert.equal(harness.state().snapshot, undefined, "切换账本应清空旧快照");
    const secondB = harness.pending("b");
    await harness.controller.select("a");
    assert.equal(secondB.signal.aborted, true);
    const thirdA = harness.pending("a");
    assert.equal(harness.state().autoSelected, false, "手动选择后使用用户选择的账本");
    firstA.release(snapshotFor("Assets:C-第一次A"));
    await flush();
    assert.equal(harness.state().snapshot, undefined, "第一次选 A 的迟到结果不得写回");
    thirdA.release(snapshotFor("Assets:C-第三次A"));
    await flush();
    assert.equal(harness.state().snapshot?.assets.accounts[0]?.account, "Assets:C-第三次A", "页面只显示本次选择的结果");
  } finally { harness.controller.dispose(); }
});

test("手动选择记住工作区 ID，自动选择不写入存储", async () => {
  const storage = memoryStorage();
  const auto = makeController({ candidates: [candidate("w1")], storage });
  try {
    await auto.controller.activate();
    await flush();
    assert.equal(auto.state().selection, "w1");
    assert.equal(auto.state().autoSelected, true);
    assert.equal(storage.data.size, 0, "自动选择只用于本次页面运行，不得写入存储");
  } finally { auto.controller.dispose(); }
  const manual = makeController({ candidates: [candidate("a"), candidate("b")], storage });
  try {
    await manual.controller.activate();
    await manual.controller.select("b");
    assert.equal(manual.state().selection, "b");
    assert.deepEqual([...storage.data.values()], ["b"], "手动选择应持久化工作区 ID，且不保存候选名之外的信息");
    await manual.controller.select("a");
    assert.deepEqual([...storage.data.values()], ["a"], "再次手动选择应覆盖上次记忆");
  } finally { manual.controller.dispose(); }
});

test("重载后恢复仍可用的手动选择并按其查询余额", async () => {
  const storage = memoryStorage();
  const first = makeController({ candidates: [candidate("a", "candidate", "家庭账本"), candidate("b", "candidate", "副业账本")], storage });
  try {
    await first.controller.activate();
    await first.controller.select("b");
    const firstB = first.pending("b");
    firstB.release(snapshotFor("Assets:副业-现金"));
    await flush();
  } finally { first.controller.dispose(); }
  // 模拟浏览器重载：全新控制器实例读取同一份存储。
  const second = makeController({ candidates: [candidate("a", "candidate", "家庭账本"), candidate("b", "candidate", "副业账本")], storage });
  try {
    await second.controller.activate();
    await flush();
    assert.equal(second.state().selection, "b", "重载后应恢复上次手动选择");
    assert.equal(second.state().selectionTitle, "副业账本");
    assert.equal(second.state().autoSelected, false, "恢复的手动选择不等同于自动选择");
    const request = second.pending("b");
    assert.equal(request.signal.aborted, false, "恢复后应立即按恢复的选择查询余额");
    request.release(snapshotFor("Assets:副业-现金"));
    await flush();
    assert.equal(second.state().snapshot?.assets.accounts[0]?.account, "Assets:副业-现金");
  } finally { second.controller.dispose(); }
});

test("无法恢复上次手动选择时自动打开第一本可用账本", async () => {
  const storage = memoryStorage();
  const first = makeController({ candidates: [candidate("gone"), candidate("keep")], storage });
  try {
    await first.controller.activate();
    await first.controller.select("keep");
    await first.controller.select("gone");
  } finally { first.controller.dispose(); }
  // 重载后该工作区已不在候选中：自动打开下一本可用账本。
  const reloaded = makeController({ candidates: [candidate("keep")], storage });
  try {
    await reloaded.controller.activate();
    await flush();
    assert.equal(reloaded.state().selection, "keep", "保存的账本失效后自动回退");
    assert.equal(reloaded.state().autoSelected, true);
    assert.equal(reloaded.balanceCalls(), 1, "回退后立即查询账本余额");
    // 再次激活不会重复建立同一份在途余额请求。
    await reloaded.controller.activate();
    await flush();
    assert.equal(reloaded.state().selection, "keep");
    assert.equal(reloaded.balanceCalls(), 1);
    reloaded.pending("keep").release(snapshotFor("Assets:K-现金"));
    await flush();
    assert.ok(reloaded.state().snapshot);
  } finally { reloaded.controller.dispose(); }
  // 保存的工作区仍有登记，但预检状态不是 candidate 时仍回退到第一本可用账本。
  const second = makeController({ candidates: [candidate("gone"), candidate("keep")], storage });
  try {
    await second.controller.activate();
    await second.controller.select("gone");
  } finally { second.controller.dispose(); }
  const third = makeController({ candidates: [candidate("gone", "unavailable"), candidate("keep")], storage });
  try {
    await third.controller.activate();
    await flush();
    assert.equal(third.state().selection, "keep", "预检不可用的保存项不能恢复");
    assert.equal(third.balanceCalls(), 1);
    assert.deepEqual(third.state().candidates?.map((item) => item.workspaceId), ["gone", "keep"], "不可用候选仍呈现给用户");
  } finally { third.controller.dispose(); }
});

test("存储读写失败时当次会话仍可选择和查询", async () => {
  const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
  const auto = makeController({ candidates: [candidate("w1")], storage: broken });
  try {
    await auto.controller.activate();
    await flush();
    assert.equal(auto.state().selection, "w1", "读存储失败不影响候选规则与自动选择");
    auto.pending("w1").release(snapshotFor("Assets:C-现金"));
    await flush();
    assert.ok(auto.state().snapshot, "读存储失败不影响余额查询");
  } finally { auto.controller.dispose(); }
  const manual = makeController({ candidates: [candidate("a"), candidate("b")], storage: broken });
  try {
    await manual.controller.activate();
    await manual.controller.select("b");
    assert.equal(manual.state().selection, "b", "写存储失败不影响手动切换");
    manual.pending("b").release(snapshotFor("Assets:副业-现金"));
    await flush();
    assert.ok(manual.state().snapshot);
    assert.equal(manual.state().error, undefined);
  } finally { manual.controller.dispose(); }
});

test("零候选不发起余额查询，与查询失败可区分", async () => {
  const harness = makeController({ candidates: [] });
  try {
    await harness.controller.activate();
    assert.deepEqual(harness.state().candidates, []);
    assert.equal(harness.state().selection, undefined);
    assert.equal(harness.state().candidatesError, undefined);
    assert.equal(harness.balanceCalls(), 0);
  } finally { harness.controller.dispose(); }
});

test("混合四类状态时只有 candidate 计入自动选择", async () => {
  const harness = makeController({ candidates: [
    candidate("u1", "uninitialized", "新工作区"),
    candidate("i1", "invalid_layout", "旧目录", "shared/old"),
    candidate("g1", "unavailable", "离线账本"),
    candidate("w1", "candidate", "家庭账本", "home/ledger"),
  ] });
  try {
    await harness.controller.activate();
    assert.deepEqual(harness.state().candidates?.map((item) => item.workspaceId), ["u1", "i1", "g1", "w1"]);
    assert.equal(harness.state().selection, "w1", "uninitialized/invalid_layout/unavailable 登记项不得触发自动选择");
    assert.equal(harness.state().autoSelected, true);
    assert.equal(harness.state().selectionTitle, "家庭账本");
    assert.equal(harness.balanceCalls(), 1, "只应查询被选中的 candidate");
    assert.equal(harness.pending("w1").signal.aborted, false);
  } finally { harness.controller.dispose(); }
});

test("非候选登记项不触发选择，完成初始化后手动重试即重新预检并自动选中", async () => {
  let initialized = false;
  let candidateCalls = 0;
  const harness = makeController({
    candidates: async () => { candidateCalls += 1; return { candidates: [candidate("u1", initialized ? "candidate" : "uninitialized", "新工作区")] }; },
  });
  try {
    await harness.controller.activate();
    assert.equal(harness.state().selection, undefined, "未初始化的登记项不得被自动选中");
    assert.equal(harness.state().candidates?.[0]?.status, "uninitialized");
    assert.equal(harness.balanceCalls(), 0);
    // 手动重试（尚未完成初始化）：重新预检，仍不选择、不查询
    await harness.controller.retry();
    assert.equal(candidateCalls, 2, "手动重试应重新预检候选");
    assert.equal(harness.state().selection, undefined);
    assert.equal(harness.balanceCalls(), 0);
    // 在目标工作区完成初始化后手动重试：符合条件即自动选中并查询余额
    initialized = true;
    await harness.controller.retry();
    assert.equal(harness.state().selection, "u1");
    assert.equal(harness.state().autoSelected, true);
    const request = harness.pending("u1");
    request.release(snapshotFor("Assets:C-现金"));
    await flush();
    assert.ok(harness.state().snapshot);
  } finally { harness.controller.dispose(); }
});

test("候选查询失败呈现可重试状态，重试成功后恢复自动选择", async () => {
  let fail = true;
  const harness = makeController({
    candidates: async () => { if (fail) throw new BalanceClientError("workspace_registry_unavailable", "暂时无法获取工作区列表，请稍后重试。"); return { candidates: [candidate("w1")] }; },
  });
  try {
    await harness.controller.activate();
    assert.equal(harness.state().candidates, undefined, "失败不得伪造候选结果");
    assert.equal(harness.state().candidatesError, "暂时无法获取工作区列表，请稍后重试。");
    assert.equal(harness.state().candidatesLoading, false);
    assert.equal(harness.balanceCalls(), 0);
    fail = false;
    await harness.controller.retry();
    assert.equal(harness.state().candidatesError, undefined);
    assert.equal(harness.state().selection, "w1");
    const request = harness.pending("w1");
    request.release(snapshotFor("Assets:C-现金"));
    await flush();
    assert.ok(harness.state().snapshot);
  } finally { harness.controller.dispose(); }
});

test("已有选择时再次激活重取候选、标记待更新并刷新", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    const first = harness.pending("w1");
    first.release(snapshotFor("Assets:C-现金"));
    await flush();
    assert.equal(harness.state().stale, false);
    assert.ok(harness.state().snapshot);
    const second = harness.controller.activate();
    await flush();
    assert.equal(harness.state().stale, true, "激活期间的刷新应先标记旧快照待更新");
    assert.equal(harness.balanceCalls(), 2);
    const secondRequest = harness.pending("w1");
    assert.equal(secondRequest.signal.aborted, false);
    secondRequest.release(snapshotFor("Assets:C-现金"));
    await flush();
    assert.equal(harness.state().stale, false);
    await second;
  } finally { harness.controller.dispose(); }
});

test("已有选择时候选查询失败不阻断余额刷新", async () => {
  let candidatesFail = false;
  const harness = makeController({
    candidates: async () => { if (candidatesFail) throw new BalanceClientError("balance_unavailable", "连接不可用"); return { candidates: [candidate("w1")] }; },
    balances: async () => snapshotFor("Assets:C-现金"),
  });
  try {
    await harness.controller.activate();
    await flush();
    assert.equal(harness.state().selection, "w1");
    assert.ok(harness.state().snapshot);
    candidatesFail = true;
    await harness.controller.activate();
    await flush();
    assert.equal(harness.state().selection, "w1", "候选失败不得清除已有选择");
    assert.equal(harness.state().candidatesError, undefined, "已有选择时候选失败不作为页面主状态呈现");
    assert.equal(harness.balanceCalls(), 2, "仍应继续刷新所选账本余额");
    assert.ok(harness.state().snapshot);
  } finally { harness.controller.dispose(); }
});

test("临时失败保留同一账本的旧余额并标记过期，重试成功后解除", async () => {
  let fail = false;
  const harness = makeController({
    balances: async () => { if (fail) throw new BalanceClientError("balance_unavailable", "连接不可用"); return snapshotFor("Assets:C-现金"); },
  });
  try {
    await harness.controller.activate();
    await flush();
    assert.ok(harness.state().snapshot);
    fail = true;
    await harness.controller.refresh();
    assert.equal(harness.state().snapshot?.assets.accounts[0]?.account, "Assets:C-现金", "临时失败不得清空旧快照");
    assert.equal(harness.state().stale, true, "旧快照应标记待更新");
    assert.equal(harness.state().error, "连接不可用");
    assert.equal(harness.state().loading, false);
    fail = false;
    await harness.controller.refresh();
    assert.equal(harness.state().stale, false);
    assert.equal(harness.state().error, undefined);
  } finally { harness.controller.dispose(); }
});

test("目录暂时离线（workspace_unavailable）保持选择并标记过期，恢复后重试只更新当前账本", async () => {
  const queried: string[] = [];
  let fail = false;
  const harness = makeController({
    balances: async (workspaceId) => {
      queried.push(workspaceId);
      if (fail) throw new BalanceClientError("workspace_unavailable", "账本工作区暂时无法访问，请稍后重试。");
      return snapshotFor("Assets:C-现金");
    },
  });
  try {
    await harness.controller.activate();
    await flush();
    assert.ok(harness.state().snapshot);
    assert.notEqual(harness.state().refreshedAt, undefined);
    fail = true;
    await harness.controller.refresh();
    assert.equal(harness.state().selection, "w1", "已登记账本暂时无法读取时保持选择");
    assert.equal(harness.state().selectionTitle, "w1", "页面上账本名保持可见（默认夹具以工作区 ID 为显示名）");
    assert.equal(harness.state().snapshot?.assets.accounts[0]?.account, "Assets:C-现金", "同一账本的成功快照保留");
    assert.equal(harness.state().stale, true, "标为过期");
    assert.notEqual(harness.state().refreshedAt, undefined, "上次成功刷新时间保留");
    assert.equal(harness.state().error, "账本工作区暂时无法访问，请稍后重试。");
    assert.equal(harness.state().loading, false);
    fail = false;
    await harness.controller.refresh();
    assert.equal(harness.state().stale, false, "重试成功后清除过期状态");
    assert.equal(harness.state().error, undefined);
    assert.ok(harness.state().snapshot);
    assert.notEqual(harness.state().refreshedAt, undefined, "成功刷新时间更新");
    assert.ok(queried.length >= 2 && queried.every((id) => id === "w1"), "只更新当前所选账本的余额");
  } finally { harness.controller.dispose(); }
});

test("完整布局校验失败保留可重试的布局错误，不清空选择", async () => {
  let fail = true;
  const harness = makeController({
    balances: async () => { if (fail) throw new BalanceClientError("invalid_ledger_layout", "账本布局不符合 MoneyPal 的 Beancount 约束；请修复后重试。"); return snapshotFor("Assets:C-现金"); },
  });
  try {
    await harness.controller.activate();
    await flush();
    assert.equal(harness.state().selection, "w1", "布局错误不得像登记删除一样清空选择");
    assert.equal(harness.state().snapshot, undefined);
    assert.equal(harness.state().error, "账本布局不符合 MoneyPal 的 Beancount 约束；请修复后重试。");
    assert.equal(harness.state().loading, false);
    // 修复目录后重试：重新校验并恢复余额
    fail = false;
    await harness.controller.retry();
    await flush();
    assert.equal(harness.state().error, undefined);
    assert.ok(harness.state().snapshot);
  } finally { harness.controller.dispose(); }
});

test("已撤销账本仍在候选列表时跳过并自动加载下一本", async () => {
  const queried: string[] = [];
  let w1Calls = 0;
  const harness = makeController({
    candidates: [candidate("w1"), candidate("w2")],
    balances: async (workspaceId) => {
      queried.push(workspaceId);
      if (workspaceId === "w1" && w1Calls++ === 0) throw new BalanceClientError("workspace_not_registered", "该账本工作区已不在 DSH 登记中，请重新选择。");
      return snapshotFor(`Assets:${workspaceId}-现金`);
    },
  });
  try {
    await harness.controller.activate();
    await flush(); await flush();
    assert.equal(harness.state().selection, "w2", "登记被撤销后自动切换到下一本");
    assert.equal(harness.state().error, undefined);
    assert.deepEqual(harness.state().candidates?.map((item) => item.workspaceId), ["w1", "w2"], "候选查询仍返回已撤销项时也能回退");
    assert.deepEqual(queried, ["w1", "w2"], "同一轮不得重复查询已撤销的工作区");
    assert.ok(harness.state().snapshot);
  } finally { harness.controller.dispose(); }
});

test("宿主明确拒绝访问时清空旧数据并自动切换账本", async () => {
  let w1Calls = 0;
  const queried: string[] = [];
  const harness = makeController({
    candidates: [candidate("w1"), candidate("w2")],
    balances: async (workspaceId) => {
      queried.push(workspaceId);
      if (workspaceId === "w1" && w1Calls++ === 0) throw new BalanceClientError("workspace_access_denied", "宿主拒绝了本次访问，请稍后重试。");
      return snapshotFor(`Assets:${workspaceId}-现金`);
    },
  });
  try {
    await harness.controller.activate();
    await flush(); await flush();
    assert.equal(harness.state().selection, "w2", "访问被拒绝后自动切换到下一本");
    assert.deepEqual(queried, ["w1", "w2"]);
    assert.ok(harness.state().snapshot);
  } finally { harness.controller.dispose(); }
});

test("退款预览收到撤权响应立即清空页面数据并自动回退下一本", async () => {
  let releaseCandidates: (() => void) | undefined;
  const harness = makeController({
    candidates: () => new Promise((resolve) => { releaseCandidates = () => resolve({ candidates: [candidate("w1"), candidate("w2")] }); }),
    refundPreview: async () => { throw new BalanceClientError("workspace_access_denied", "宿主拒绝了本次访问，请稍后重试。"); },
  });
  try {
    const activation = harness.controller.activate();
    await flush();
    assert.ok(releaseCandidates, "激活应发出候选请求");
    const firstGate = releaseCandidates!;
    releaseCandidates = undefined;
    firstGate();
    await activation;
    await flush(); await flush();
    assert.equal(harness.state().selection, "w1");
    assert.ok(harness.state().monthlySpend, "预览打开前支出数据已取得");
    const balanceRequest = harness.pending("w1");
    await assert.rejects(
      harness.controller.openRefundPreview({ asOf: "2026-11-26", refundId: "1".repeat(64) }),
      (error: unknown) => error instanceof BalanceClientError && error.code === "workspace_access_denied",
    );
    // 立即清空：余额、支出、流水与选择全部撤销，旧账本在途请求取消。
    assert.equal(harness.state().snapshot, undefined);
    assert.equal(harness.state().monthlySpend, undefined);
    assert.equal(harness.state().transactions, undefined);
    assert.equal(harness.state().selection, undefined);
    assert.equal(balanceRequest.signal.aborted, true, "旧账本在途余额请求应被取消");
    // 重取候选后按登记顺序回退到下一本可用账本。
    const secondGate = releaseCandidates as (() => void) | undefined;
    assert.ok(secondGate, "撤权后应重取候选");
    secondGate();
    await flush(); await flush();
    assert.equal(harness.state().selection, "w2", "撤权后应自动回退到下一本可用账本");
  } finally { harness.controller.dispose(); }
});

test("退款预览迟到响应无法影响新账本", async () => {
  const harness = makeController({ candidates: [candidate("w1"), candidate("w2")] });
  try {
    await harness.controller.activate();
    assert.equal(harness.state().selection, "w1");
    const preview = harness.controller.openRefundPreview({ asOf: "2026-11-26", refundId: "1".repeat(64) });
    const request = harness.pendingRefundPreview("w1");
    await harness.controller.select("w2");
    assert.equal(request.signal.aborted, true, "切换账本应取消旧账本的预览请求");
    const ready: RefundPreview = {
      status: "ready",
      refund: { date: "2026-11-10", flag: "*", payee: null, narration: "退款", tags: [], links: [], metadata: {}, postings: [] },
      purchase: { date: "2026-10-01", flag: "*", payee: null, narration: "外套", tags: [], links: [], metadata: {}, postings: [] },
      month: "2026-10", allocations: [], snapshot: "a".repeat(64),
    };
    request.release(ready);
    await assert.rejects(preview, (error: unknown) => error instanceof BalanceClientError && error.code === "balance_unavailable",
      "旧账本的迟到响应按失效丢弃，不写回任何状态");
    assert.equal(harness.state().selection, "w2");
    assert.equal(harness.state().snapshot, undefined, "新账本尚未取得余额，迟到响应不得写入");
  } finally { harness.controller.dispose(); }
});

test("候选重验发现所选账本预检降级时保持选择，可手动切换到其他候选", async () => {
  let candidateRounds = 0;
  const queried: string[] = [];
  const harness = makeController({
    candidates: async () => {
      candidateRounds += 1;
      return { candidates: candidateRounds === 1
        ? [candidate("w1", "candidate", "家庭账本")]
        : [candidate("w1", "unavailable", "家庭账本"), candidate("w2", "candidate", "副业账本")] };
    },
    balances: async (workspaceId) => { queried.push(workspaceId); return snapshotFor("Assets:C-现金"); },
  });
  try {
    await harness.controller.activate();
    await flush();
    assert.equal(harness.state().selection, "w1");
    assert.ok(harness.state().snapshot);
    // 目录暂时离线后回到页面：预检降级为 unavailable，但登记仍在，选择保持
    await harness.controller.activate();
    await flush();
    assert.equal(harness.state().selection, "w1", "登记仍在（预检降级）时不得清空选择");
    assert.equal(harness.state().selectionTitle, "家庭账本", "页面上账本名保持可见");
    assert.ok(harness.state().snapshot, "旧快照保留");
    assert.deepEqual(queried, ["w1", "w1"], "仍按原选择刷新余额，不自动改选其他候选");
    await harness.controller.select("w2");
    await flush();
    assert.equal(harness.state().selection, "w2", "该状态可手动切换");
    assert.equal(harness.state().selectionTitle, "副业账本");
    assert.deepEqual(queried, ["w1", "w1", "w2"]);
  } finally { harness.controller.dispose(); }
});

test("登记在重验时消失即撤销：清空快照、自动回退且在途迟到成功不复活", async () => {
  let candidateRounds = 0;
  const harness = makeController({
    candidates: async () => {
      candidateRounds += 1;
      return { candidates: candidateRounds === 1 ? [candidate("w1", "candidate", "家庭账本")] : [candidate("w2", "candidate", "副业账本")] };
    },
  });
  try {
    await harness.controller.activate();
    const inFlight = harness.pending("w1");
    assert.equal(harness.state().selection, "w1");
    assert.equal(harness.balanceCalls(), 1);
    // 重验发现 w1 已不在登记中：立即清空快照与选择
    await harness.controller.activate();
    await flush();
    assert.equal(harness.state().selection, "w2", "登记消失后自动回退");
    assert.equal(harness.state().snapshot, undefined, "登记消失后清空快照");
    assert.deepEqual(harness.state().candidates?.map((item) => item.workspaceId), ["w2"]);
    assert.equal(harness.balanceCalls(), 2, "回退后立即读取下一本账本");
    // 登记移除之前发出的余额请求此刻才成功返回：不得复活已撤下的数据
    inFlight.release(snapshotFor("Assets:C-撤销前"));
    await flush();
    assert.equal(harness.state().snapshot, undefined, "迟到成功响应不得重新显示已撤下的数据");
    assert.equal(harness.state().selection, "w2");
    harness.pending("w2").release(snapshotFor("Assets:副业-现金"));
    await flush();
    assert.equal(harness.state().selection, "w2", "用户手动选择后恢复查询");
    assert.equal(harness.state().snapshot?.assets.accounts[0]?.account, "Assets:副业-现金");
  } finally { harness.controller.dispose(); }
});

test("独立账户页等待或切换浏览器标签时不刷新已有账本，也不中断等待中的退款预览", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pages: number[] = [];
  const harness = makeController({
    monthlySpendSummary: async (_workspace, query) => ({
      ...emptySpend(query), pendingRefundCount: 51, pendingRefundAmounts: [],
    }),
    pendingRefundPage: async (_workspace, { page }) => {
      pages.push(page);
      return { pendingRefunds: [], matchedCount: 51 };
    },
  });
  try {
    await harness.controller.activate();
    assert.equal(harness.balanceCalls(), 1);
    harness.pending("w1").release(snapshotFor("Assets:C-现金"));
    await flush();
    harness.controller.setPendingRefundsOpen(true);
    await flush();
    await harness.controller.loadPendingRefundPage(2);
    const outcome = harness.controller.openRefundPreview({ asOf: "2026-08-27", refundId: "synthetic" });
    void outcome.catch(() => {});
    const preview = harness.pendingRefundPreview("w1");
    t.mock.timers.tick(90_000);
    await flush();
    assert.equal(preview.signal.aborted, false, "停留页面不应中断退款预览");
    preview.release({ status: "refund_unavailable", reason: "ineligible" });
    await outcome;
    harness.setVisible(false);
    harness.controller.visibleChanged();
    harness.setVisible(true);
    harness.controller.visibleChanged();
    await flush();
    assert.equal(harness.balanceCalls(), 1);
    assert.equal(harness.candidateCalls(), 1);
    assert.deepEqual(pages, [1, 2]);
    assert.equal(harness.state().monthlySpend?.pendingRefunds?.page, 2);
  } finally { harness.controller.dispose(); }
});

test("跨午夜后手动刷新按浏览器当地日期重新计算 asOf", async () => {
  const harness = makeController({});
  try {
    harness.clock.set(new Date(2026, 7, 27, 23, 59, 40));
    await harness.controller.activate();
    assert.deepEqual(harness.asOfCalls(), ["2026-08-27"]);
    harness.pending("w1").release(snapshotFor("Assets:C-现金"));
    await flush();
    harness.clock.set(new Date(2026, 7, 28, 0, 0, 10));
    void harness.controller.refresh();
    assert.deepEqual(harness.asOfCalls(), ["2026-08-27", "2026-08-28"], "跨午夜后的刷新应包含新一天");
    harness.pending("w1").release(snapshotFor("Assets:C-次日"));
    await flush();
    assert.equal(harness.state().snapshot?.asOf, "2026-08-27", "快照保留宿主返回的截止日期，不受本地时钟影响");
  } finally { harness.controller.dispose(); }
});

test("隐藏标签取消在途请求且保留旧余额，不在恢复时重复读取", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    harness.pending("w1").release(snapshotFor("Assets:C-现金"));
    await flush();
    void harness.controller.refresh();
    const inFlight = harness.pending("w1");
    assert.equal(inFlight.signal.aborted, false);
    harness.setVisible(false);
    harness.controller.visibleChanged();
    assert.equal(inFlight.signal.aborted, true, "隐藏标签应取消在途余额请求");
    assert.equal(harness.state().loading, false);
    const snapshotBefore = harness.state().snapshot;
    const refreshedAtBefore = harness.state().refreshedAt;
    inFlight.release(snapshotFor("Assets:C-隐藏后"));
    await flush(); await flush();
    assert.equal(harness.state().snapshot, snapshotBefore, "失效响应不得改写快照");
    assert.equal(harness.state().refreshedAt, refreshedAtBefore);
    assert.equal(harness.balanceCalls(), 2);
    harness.setVisible(true);
    harness.controller.visibleChanged();
    await flush();
    assert.equal(harness.balanceCalls(), 2, "已经有快照时，浏览器标签恢复不发起新查询");
    assert.equal(harness.state().snapshot, snapshotBefore);
  } finally { harness.controller.dispose(); }
});

test("离开面板取消在途请求，返回面板时立即检查一次", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    harness.pending("w1").release(snapshotFor("Assets:C-现金"));
    await flush();
    void harness.controller.refresh();
    const inFlight = harness.pending("w1");
    harness.controller.deactivate();
    assert.equal(inFlight.signal.aborted, true, "离开面板应取消在途请求");
    assert.equal(harness.state().snapshot?.assets.accounts[0]?.account, "Assets:C-现金", "同账本快照保留在页面内存");
    inFlight.release(snapshotFor("Assets:C-离开后"));
    await flush(); await flush();
    assert.equal(harness.state().snapshot?.assets.accounts[0]?.account, "Assets:C-现金", "失效响应不得改写快照");
    await harness.controller.refresh();
    assert.equal(harness.balanceCalls(), 2, "离开面板后不得发起新的余额请求");
    await harness.controller.activate();
    assert.equal(harness.balanceCalls(), 3, "返回面板应立即检查一次");
    assert.equal(harness.state().stale, true, "恢复刷新期间旧快照应标明待更新");
    harness.pending("w1").release(snapshotFor("Assets:C-返回"));
    await flush();
    assert.equal(harness.state().stale, false);
  } finally { harness.controller.dispose(); }
});

test("重合的恢复通知合并为一次有效刷新", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    harness.pending("w1").release(snapshotFor("Assets:C-现金"));
    await flush();
    harness.setVisible(false);
    harness.controller.visibleChanged();
    harness.setVisible(true);
    // 浏览器标签恢复与重新进页通知重合，仍只读取一次。
    harness.controller.visibleChanged();
    const reactivation = harness.controller.activate();
    harness.controller.visibleChanged();
    await flush();
    assert.equal(harness.balanceCalls(), 2, "重合的恢复通知应合并为一次有效余额刷新");
    assert.equal(harness.state().stale, true, "恢复刷新期间旧快照应标明待更新");
    harness.pending("w1").release(snapshotFor("Assets:C-恢复"));
    await flush();
    assert.equal(harness.state().stale, false);
    await reactivation;
  } finally { harness.controller.dispose(); }
});

test("同一账本上的重复手动刷新合并成一次有效请求", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    harness.pending("w1").release(snapshotFor("Assets:C-现金"));
    await flush();
    const manual = harness.controller.refresh();
    await harness.controller.refresh();
    assert.equal(harness.balanceCalls(), 2);
    harness.pending("w1").release(snapshotFor("Assets:C-手动"));
    await manual;
    assert.equal(harness.state().snapshot?.assets.accounts[0]?.account, "Assets:C-手动");
  } finally { harness.controller.dispose(); }
});

test("刷新失败保留旧快照，手动重试成功后清除待更新状态", async () => {
  let fail = false;
  const harness = makeController({
    balances: async () => { if (fail) throw new BalanceClientError("balance_unavailable", "连接不可用"); return snapshotFor("Assets:C-现金"); },
  });
  try {
    await harness.controller.activate();
    await flush();
    fail = true;
    await harness.controller.refresh();
    assert.equal(harness.state().stale, true);
    assert.equal(harness.state().snapshot?.assets.accounts[0]?.account, "Assets:C-现金");
    assert.equal(harness.state().error, "连接不可用");
    fail = false;
    await harness.controller.retry();
    await flush();
    assert.equal(harness.state().stale, false);
    assert.equal(harness.state().error, undefined);
  } finally { harness.controller.dispose(); }
});

test("候选接口拒绝访问时立即撤销已有余额和在途请求", async () => {
  let denied = false;
  const harness = makeController({
    candidates: async () => {
      if (denied) throw new BalanceClientError("workspace_access_denied", "访问被拒绝");
      return { candidates: [candidate("w1")] };
    },
  });
  try {
    await harness.controller.activate();
    harness.pending("w1").release(snapshotFor("Assets:C-现金"));
    await flush();
    void harness.controller.refresh();
    const inFlight = harness.pending("w1");
    denied = true;
    await harness.controller.activate();
    assert.equal(inFlight.signal.aborted, true);
    assert.equal(harness.state().snapshot, undefined);
    assert.equal(harness.state().refreshedAt, undefined);
    assert.equal(harness.state().selection, undefined);
    assert.equal(harness.state().candidates, undefined);
    assert.equal(pageBodyView(harness.state()).kind, "retryable");
    inFlight.release(snapshotFor("Assets:C-迟到余额"));
    await flush();
    assert.equal(harness.state().snapshot, undefined);
    denied = false;
    await harness.controller.retry();
    assert.equal(harness.state().selection, "w1", "恢复读权限后自动加载第一本可用账本");
    assert.equal(pageBodyView(harness.state()).kind, "loading");
  } finally { harness.controller.dispose(); }
});

test("零候选恢复可见时重新检测登记，并在加载时显示检测状态", async () => {
  let resolveCandidates: ((value: { candidates: LedgerCandidate[] }) => void) | undefined;
  const harness = makeController({
    candidates: () => new Promise((resolve) => { resolveCandidates = resolve; }),
  });
  try {
    const firstCheck = harness.controller.activate();
    assert.equal(pageFooterStatus(harness.state()).key, "footer.checkingLedgers");
    resolveCandidates!({ candidates: [] });
    await firstCheck;
    assert.equal(pageFooterStatus(harness.state()).key, "footer.zero");
    harness.setVisible(false);
    harness.controller.visibleChanged();
    harness.setVisible(true);
    harness.controller.visibleChanged();
    assert.equal(harness.candidateCalls(), 2);
    assert.equal(pageFooterStatus(harness.state()).key, "footer.checkingLedgers");
    resolveCandidates!({ candidates: [candidate("w1")] });
    await flush();
    assert.equal(harness.state().selection, "w1");
    assert.equal(harness.balanceCalls(), 1);
  } finally { harness.controller.dispose(); }
});

test("隐藏打断首次候选查询时，恢复可见重新检查候选并继续查询", async () => {
  let releaseCandidates: ((value: { candidates: LedgerCandidate[] }) => void) | undefined;
  const harness = makeController({
    candidates: () => new Promise((resolve) => { releaseCandidates = resolve; }),
  });
  try {
    // 候选请求保持未决：activate 不必等待，候选请求在同步段即已发出。
    void harness.controller.activate();
    await flush();
    assert.equal(harness.candidateCalls(), 1);
    harness.setVisible(false);
    harness.controller.visibleChanged();
    assert.equal(harness.state().candidatesLoading, false, "隐藏应取消在途候选请求");
    harness.setVisible(true);
    harness.controller.visibleChanged();
    await flush();
    assert.equal(harness.candidateCalls(), 2, "恢复可见应补一次候选检查");
    releaseCandidates!({ candidates: [candidate("w1")] });
    await flush(); await flush();
    assert.equal(harness.state().selection, "w1", "候选就绪后仍按选择规则自动选中");
    assert.equal(harness.balanceCalls(), 1, "候选就绪后自动开始余额查询");
    harness.pending("w1").release(snapshotFor("Assets:C-现金"));
    await flush();
    assert.ok(harness.state().snapshot);
  } finally { harness.controller.dispose(); }
});

test("卸载后迟到结果与在途请求不再驱动状态", async () => {
  const harness = makeController({});
  let updates = 0;
  const controller = harness.controller;
  controller.subscribe(() => { updates += 1; });
  try {
    await controller.activate();
    const request = harness.pending("w1");
    assert.equal(harness.balanceCalls(), 1);
    const frozen = controller.state;
    const updatesAtDispose = updates;
    const candidateCalls = harness.candidateCalls();
    controller.dispose();
    request.release(snapshotFor("Assets:C-卸载后"));
    await flush(); await flush();
    assert.equal(controller.state, frozen, "卸载后状态不得再变化");
    assert.equal(updates, updatesAtDispose, "卸载后不得再有状态更新");
    await controller.activate();
    await controller.refresh();
    await controller.select("w1");
    await controller.retry();
    assert.equal(harness.candidateCalls(), candidateCalls, "卸载后不得发起新的候选查询");
    assert.equal(harness.balanceCalls(), 1, "卸载后不得发起新的余额请求");
  } finally { controller.dispose(); }
});

/* ═══ 页面正文视图模型（bundle 按此渲染；键为 bundle 字典契约） ═══ */

const pageState = (overrides: Partial<AccountsControllerState> = {}): AccountsControllerState =>
  ({ candidatesLoading: false, autoSelected: false, stale: false, loading: false, tab: "overview", narrow: false, legendBelow: false, ...overrides });

test("页面正文区分空余额、明细与无可用账本引导", () => {
  const emptySnapshot: BalanceSnapshot = { asOf: "2026-08-27", assets: { accounts: [], totals: [] }, liabilities: { accounts: [], totals: [] } };
  assert.deepEqual(pageBodyView(pageState({ selection: "w1", snapshot: emptySnapshot })), { kind: "empty" }, "查询成功但无资产负债余额应是空余额状态");
  assert.deepEqual(pageBodyView(pageState({ selection: "w1", snapshot: emptySnapshot, loading: true })), { kind: "details" }, "空账本刷新期间仍呈现明细骨架");
  assert.deepEqual(pageBodyView(pageState({ selection: "w1", snapshot: snapshotFor("Assets:C-现金") })), { kind: "details" });
  assert.deepEqual(pageBodyView(pageState({ candidates: [] })), { kind: "zero" }, "没有可用账本时显示登记引导，与空余额是不同状态");
});

test("非可用登记项显示统一的重新检测引导", () => {
  const view = pageBodyView(pageState({ candidates: [
    candidate("u1", "uninitialized", "新工作区"),
    candidate("i1", "invalid_layout", "旧目录"),
    candidate("g1", "unavailable", "离线账本"),
  ] }));
  assert.deepEqual(view, { kind: "zero" }, "未初始化、目录不完整和暂不可访问的工作区都不阻止页面进入");
});

test("正文判定顺序固定：选择内加载与失败优先，候选加载、失败与零候选互不混淆", () => {
  assert.deepEqual(pageBodyView(pageState({ selection: "w1", loading: true })), { kind: "loading" });
  assert.deepEqual(pageBodyView(pageState({ selection: "w1", error: "连接不可用" })), { kind: "retryable", message: "连接不可用" });
  assert.deepEqual(pageBodyView(pageState({ candidatesLoading: true })), { kind: "loading" });
  assert.deepEqual(pageBodyView(pageState({ candidatesError: "暂时无法获取工作区列表，请稍后重试。" })), { kind: "retryable", message: "暂时无法获取工作区列表，请稍后重试。" });
  assert.deepEqual(pageBodyView(pageState({ selection: "w1", error: "连接不可用", candidatesError: "暂时无法获取工作区列表，请稍后重试。" })), { kind: "retryable", message: "连接不可用" }, "选择内的失败先于候选失败呈现");
});

test("传输层错误按宿主拒绝状态码识别为访问拒绝，其余传输失败不视为拒绝", () => {
  // DSH rpc-host 对非 owner 请求的 owner 专用精确路由以 HTTP 403 短路拒绝（不带 RPC 信封）。
  // 0.2.x 宿主 asar 实证：connection.rpc.call 把非 2xx 响应抛为纯 Error（message 含 "HTTP <status>"，无结构化字段），
  // 只有 403 是宿主的显式拒绝访问；结构化 status/statusCode 字段为宿主未来版本预留，出现且为数字时优先于消息。
  assert.equal(rpcAccessDenied(new Error("transport failure for /api/dsh-moneypal/ledger-balances: HTTP 403")), true);
  assert.equal(rpcAccessDenied(new Error("transport failure for /api/dsh-moneypal/ledger-candidates: HTTP 403")), true);
  assert.equal(rpcAccessDenied(Object.assign(new Error("transport failure for /api/dsh-moneypal/ledger-balances: HTTP 401"), { status: 403 })), true, "结构化 status 命中 403 即视为拒绝");
  assert.equal(rpcAccessDenied(Object.assign(new Error("transport failure for /api/dsh-moneypal/ledger-balances: HTTP 401"), { statusCode: 401 })), false, "结构化状态同样只认 403");
  assert.equal(rpcAccessDenied(new Error("transport failure for /api/dsh-moneypal/ledger-balances: HTTP 401")), false, "未认证是可恢复状态，不等同于明确拒绝");
  assert.equal(rpcAccessDenied(new Error("transport failure for /api/dsh-moneypal/ledger-balances: HTTP 500")), false, "宿主故障走可重试路径，不清空余额");
  assert.equal(rpcAccessDenied(new Error("connection: invalid server-response envelope")), false);
  assert.equal(rpcAccessDenied(undefined), false, "非 Error 值不视为拒绝");
});

/* ═══ 页脚状态模型（bundle 渲染 footer；键为 bundle 字典契约） ═══ */

test("页脚状态自上而下首项命中：失败优先于待更新，快照与无可用账本各成状态", () => {
  assert.deepEqual(pageFooterStatus(pageState({ error: "连接不可用", snapshot: snapshotFor("Assets:C-现金"), stale: true })), { key: "footer.refreshFailed", dot: "warning" }, "余额失败优先呈现为可重试");
  assert.deepEqual(pageFooterStatus(pageState({ candidatesError: "暂时无法获取工作区列表，请稍后重试。" })), { key: "footer.refreshFailed", dot: "warning" }, "候选失败与余额失败同为刷新失败");
  assert.deepEqual(pageFooterStatus(pageState({ selection: "w1", loading: true })), { key: "footer.waitingLedger", dot: "neutral" }, "无快照的加载是等待账本响应");
  assert.deepEqual(pageFooterStatus(pageState({ selection: "w1", loading: true, snapshot: snapshotFor("Assets:C-现金") })), { key: "footer.refreshing", dot: "neutral" }, "有快照的加载是正在刷新");
  assert.deepEqual(pageFooterStatus(pageState({ selection: "w1", stale: true, snapshot: snapshotFor("Assets:C-现金") })), { key: "footer.stale", dot: "warning" }, "旧快照待更新是警示");
  const emptySnapshot: BalanceSnapshot = { asOf: "2026-08-27", assets: { accounts: [], totals: [] }, liabilities: { accounts: [], totals: [] } };
  assert.deepEqual(pageFooterStatus(pageState({ selection: "w1", snapshot: emptySnapshot })), { key: "footer.noData", dot: "neutral" }, "空账本与有数据可区分");
  assert.deepEqual(pageFooterStatus(pageState({ selection: "w1", snapshot: snapshotFor("Assets:C-现金") })), { key: "footer.updated", dot: "success" }, "最新快照是已更新");
  assert.deepEqual(pageFooterStatus(pageState({ candidates: [candidate("w1")] })), { key: "footer.zero", dot: "neutral" }, "无选择时显示没有可用账本");
  assert.deepEqual(pageFooterStatus(pageState({ candidates: [] })), { key: "footer.zero", dot: "neutral" }, "空列表时显示没有可用账本");
});

/* ═══ 资金明细页签：流水读取、账本切换隔离与撤销清空（照余额的请求绑定模式） ═══ */

test("切到资金明细按浏览器当地日期读取默认近 30 天并呈现结果", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await flush();
    assert.equal(harness.state().tab, "overview", "默认打开账户总览");
    await harness.controller.showTransactions();
    assert.equal(harness.state().tab, "transactions");
    const view = harness.state().transactions!;
    assert.deepEqual({ begin: view.begin, end: view.end }, { begin: "2026-07-29", end: "2026-08-27" }, "默认区间为本地今天含与前 29 个日历日");
    assert.equal(view.loading, true);
    assert.deepEqual(harness.transactionQueries(), [{ workspaceId: "w1", begin: "2026-07-29", end: "2026-08-27", page: 1 }]);
    harness.pendingTransactions("w1").release(pageFor(["超市", "加油站"], true));
    await flush();
    const done = harness.state().transactions!;
    assert.equal(done.loading, false);
    assert.deepEqual(done.transactions.map((item) => item.payee), ["超市", "加油站"]);
    assert.equal(done.hasMore, true, "hasMore 透传给界面提示还有更多");
    assert.equal(done.error, undefined);
    assert.equal(done.selected, undefined, "读取完成后默认不选中任何交易");
  } finally { harness.controller.dispose(); }
});

test("换账本立即清空流水与选中交易并按新账本重读，迟到结果按选择丢弃", async () => {
  const harness = makeController({ candidates: [candidate("a"), candidate("b")] });
  try {
    await harness.controller.activate();
    assert.equal(harness.state().selection, "a", "多候选时已自动打开第一本账本");
    await harness.controller.showTransactions();
    assert.equal(harness.transactionCalls(), 1, "进入流水页签时读取当前账本");
    const firstA = harness.pendingTransactions("a");
    firstA.release(pageFor(["第一次A"], false));
    await flush();
    harness.controller.selectTransaction(0);
    assert.equal(harness.state().transactions!.selected, 0);
    await harness.controller.select("b");
    assert.equal(harness.state().transactions!.transactions.length, 0, "换账本立即清空流水");
    assert.equal(harness.state().transactions!.selected, undefined, "换账本立即清空选中交易");
    assert.equal(harness.state().transactions!.loading, true, "换账本立即按新账本重读");
    assert.deepEqual(harness.transactionQueries().at(-1), { workspaceId: "b", begin: "2026-07-29", end: "2026-08-27", page: 1 }, "换账本重置为默认区间与第一页");
    const secondB = harness.pendingTransactions("b");
    await harness.controller.select("a");
    assert.equal(secondB.signal.aborted, true, "再次换账本取消在途请求");
    const currentReadTime = new Date(2026, 7, 27, 10, 3);
    harness.clock.set(currentReadTime);
    secondB.release(pageFor(["迟到B"]));
    await flush();
    assert.equal(harness.state().transactions!.transactions.length, 0, "迟到的旧账本结果不得写回");
    assert.equal(harness.state().transactions!.refreshedAt, undefined);
    const thirdA = harness.pendingTransactions("a");
    thirdA.release(pageFor(["第三次A"]));
    await flush();
    assert.deepEqual(harness.state().transactions!.transactions.map((item) => item.payee), ["第三次A"], "页面只显示本次选择的结果");
    assert.equal(harness.state().transactions!.refreshedAt, currentReadTime.getTime());
    assert.deepEqual(harness.state().transactions!.begin, "2026-07-29");
  } finally { harness.controller.dispose(); }
});

test("资金明细失败显示可重试错误，重试成功后恢复数据", async () => {
  let fail = true;
  const harness = makeController({ transactions: async () => {
    if (fail) throw new BalanceClientError("workspace_unavailable", "账本工作区暂时无法访问，请稍后重试。");
    return pageFor(["恢复"]);
  } });
  try {
    await harness.controller.activate();
    await harness.controller.showTransactions();
    await flush();
    const failed = harness.state().transactions!;
    assert.equal(failed.error, "账本工作区暂时无法访问，请稍后重试。");
    assert.equal(failed.transactions.length, 0);
    assert.equal(failed.refreshedAt, undefined);
    assert.deepEqual(transactionsBodyView(failed), { kind: "retryable", message: "账本工作区暂时无法访问，请稍后重试。" }, "失败可重试，与无流水可区分");
    fail = false;
    await harness.controller.refreshTransactions();
    await flush();
    const recovered = harness.state().transactions!;
    assert.equal(recovered.error, undefined);
    assert.deepEqual(recovered.transactions.map((item) => item.payee), ["恢复"]);
  } finally { harness.controller.dispose(); }
});

test("资金明细遇到撤销码后清空数据并自动切换账本", async () => {
  const harness = makeController({ candidates: [candidate("w1"), candidate("w2")] });
  try {
    await harness.controller.activate();
    await harness.controller.showTransactions();
    harness.pendingTransactions("w1").reject(new BalanceClientError("workspace_not_registered", "该账本工作区已不在 DSH 登记中，请重新选择。"));
    await flush();
    assert.equal(harness.state().selection, "w2", "撤销后自动切换到下一本");
    assert.equal(harness.state().snapshot, undefined);
    assert.equal(harness.state().transactions?.transactions.length, 0, "换账本时不显示旧流水");
    await flush();
    assert.equal(harness.candidateCalls(), 2, "撤销后重新获取候选");
    const retry = harness.pendingTransactions("w2");
    assert.equal(retry.signal.aborted, false, "自动切换后按新账本读取流水");
    assert.deepEqual(harness.transactionQueries().at(-1), { workspaceId: "w2", begin: "2026-07-29", end: "2026-08-27", page: 1 }, "切换后使用默认区间和第一页");
    retry.release(pageFor(["新账本流水"]));
    await flush();
    assert.deepEqual(harness.state().transactions!.transactions.map((item) => item.payee), ["新账本流水"]);
  } finally { harness.controller.dispose(); }
});

test("余额与流水各自加载、各自出错、互不阻断", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await flush();
    assert.equal(harness.balanceCalls(), 1);
    await harness.controller.showTransactions();
    assert.equal(harness.state().transactions!.refreshedAt, undefined);
    const transactionTime = new Date(2026, 7, 27, 10, 1);
    const balanceTime = new Date(2026, 7, 27, 10, 2);
    harness.clock.set(transactionTime);
    harness.pendingTransactions("w1").release(pageFor(["明细"], false));
    await flush();
    assert.deepEqual(harness.state().transactions!.transactions.map((item) => item.payee), ["明细"], "流水成功不等待余额");
    assert.equal(harness.state().loading, true, "余额仍在加载");
    assert.equal(harness.state().snapshot, undefined);
    assert.equal(harness.state().transactions!.refreshedAt, transactionTime.getTime());
    harness.clock.set(balanceTime);
    harness.pending("w1").release(snapshotFor("Assets:C-现金"));
    await flush();
    assert.ok(harness.state().snapshot, "余额随后独立完成");
    assert.equal(harness.state().refreshedAt, balanceTime.getTime());
    assert.equal(harness.state().transactions!.refreshedAt, transactionTime.getTime());
    const failing = makeController({ transactions: async () => { throw new BalanceClientError("workspace_unavailable", "目录暂时离线"); } });
    try {
      await failing.controller.activate();
      await failing.controller.showTransactions();
      await flush();
      assert.ok(failing.state().transactions!.error);
      failing.pending("w1").release(snapshotFor("Assets:C-现金"));
      await flush();
      assert.ok(failing.state().snapshot, "流水失败不阻断余额");
    } finally { failing.controller.dispose(); }
  } finally { harness.controller.dispose(); }
});

test("返回账户总览保留流水数据，重复打开不重读", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await harness.controller.showTransactions();
    harness.pendingTransactions("w1").release(pageFor(["保留"]));
    await flush();
    assert.equal(harness.transactionCalls(), 1);
    await harness.controller.showOverview();
    assert.equal(harness.state().tab, "overview");
    assert.equal(harness.state().transactions!.transactions.length, 1, "流水数据留在面板内存");
    await harness.controller.showTransactions();
    assert.equal(harness.transactionCalls(), 1, "返回资金明细不重复读取");
    assert.deepEqual(harness.state().transactions!.transactions.map((item) => item.payee), ["保留"]);
  } finally { harness.controller.dispose(); }
});

test("离开面板取消在途流水请求，迟到的结果不再驱动状态", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await harness.controller.showTransactions();
    const pending = harness.pendingTransactions("w1");
    harness.controller.deactivate();
    assert.equal(pending.signal.aborted, true, "离开面板取消在途流水请求");
    assert.equal(harness.state().transactions!.loading, false);
    pending.release(pageFor(["迟到"]));
    await flush();
    assert.equal(harness.state().transactions!.transactions.length, 0, "失效响应不得写回");
  } finally { harness.controller.dispose(); }
});

/* ═══ 资金明细工作区布局（Ticket 04）：窄屏详情屏、滚动恢复与焦点交还 ═══ */

test("窄屏选中交易打开详情屏，返回保留选中与滚动位置供列表恢复", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await harness.controller.showTransactions();
    harness.pendingTransactions("w1").release(pageFor(["超市", "加油站"]));
    await flush();
    harness.controller.setNarrowLayout(true);
    assert.equal(harness.state().narrow, true, "bundle 同步窄屏模式");
    // 打开详情屏前先记录列表滚动位置（bundle 传入 scrollTop）。
    harness.controller.setTransactionListScroll(240);
    harness.controller.selectTransaction(0);
    const open = harness.state().transactions!;
    assert.equal(open.selected, 0);
    assert.equal(open.detailOpen, true, "窄屏选中交易即打开详情屏");
    assert.equal(open.listScroll, 240, "打开前的列表滚动位置随视图保留");
    assert.equal(transactionDetailScreen(harness.state()), true, "窄屏 + 详情屏打开 = 详情屏");
    harness.controller.closeTransactionDetail();
    const back = harness.state().transactions!;
    assert.equal(back.detailOpen, false, "返回回到列表屏");
    assert.equal(back.selected, 0, "保留选中交易：焦点交还目标");
    assert.equal(back.listScroll, 240, "保留打开前的滚动位置：返回时恢复");
    assert.equal(transactionDetailScreen(harness.state()), false, "返回后为列表屏");
    // 再次点选同一行（已选中但详情屏已关）重新打开详情屏。
    harness.controller.selectTransaction(0);
    assert.equal(harness.state().transactions!.detailOpen, true, "返回列表后再点同一行重新打开详情屏");
  } finally { harness.controller.dispose(); }
});

test("宽屏同屏两栏：选中与取消不打开详情屏，模式切换不破坏已有状态", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await harness.controller.showTransactions();
    harness.pendingTransactions("w1").release(pageFor(["超市", "加油站"]));
    await flush();
    assert.equal(harness.state().narrow, false, "默认宽屏模式");
    harness.controller.setTransactionListScroll(120);
    harness.controller.selectTransaction(0);
    let view = harness.state().transactions!;
    assert.equal(view.selected, 0);
    assert.equal(view.detailOpen, false, "宽屏选中不进入详情屏（两栏同屏）");
    assert.equal(transactionDetailScreen(harness.state()), false, "宽屏恒为列表屏 + 详情栏同屏");
    // 窄屏打开详情屏后放大视口：两栏同屏显示，detailOpen 保留（缩回窄屏即回到详情屏）。
    harness.controller.setNarrowLayout(true);
    harness.controller.selectTransaction(0);
    assert.equal(harness.state().transactions!.detailOpen, true);
    harness.controller.setNarrowLayout(false);
    assert.equal(transactionDetailScreen(harness.state()), false, "宽屏两栏同屏，详情屏判定为 false");
    assert.equal(harness.state().transactions!.selected, 0, "模式切换不改变已有选中");
    harness.controller.setNarrowLayout(true);
    assert.equal(transactionDetailScreen(harness.state()), true, "缩回窄屏回到详情屏");
    // 宽屏取消选中（bundle 对已选行再次点击传 undefined）。
    harness.controller.setNarrowLayout(false);
    harness.controller.selectTransaction(undefined);
    view = harness.state().transactions!;
    assert.equal(view.selected, undefined);
    assert.equal(view.detailOpen, false, "取消选中即回到列表屏");
  } finally { harness.controller.dispose(); }
});

test("跨窄屏与宽屏切换保留账户总览与流水的全部筛选：排除、币种、月份、展开类目、返回位置与流水条件", async (t) => {
  const family = "Expenses:家庭";
  const h = makeController({
    balances: async () => snapshotFor("Assets:银行"),
    monthlySpend: async (_w, query) => query.periodEnd
      ? { ...emptySpend(query), totals: [{ commodity: "CNY", quantity: "4500" }] }
      : { ...emptySpend(query), months: ["2026-08", "2026-07"], totals: [{ commodity: "CNY", quantity: "4800" }],
          accounts: [{ account: family, amounts: [{ commodity: "CNY", quantity: "4800" }] }] },
  });
  t.after(() => h.controller.dispose());
  await h.controller.activate();
  await flush();
  // 总览侧的全部面板内存状态：图形、币种、排除、月份、商品、展开类目与返回位置。
  h.controller.setAssetChartMode("ring");
  h.controller.setAssetCommodity("CNY");
  h.controller.setAssetAccountExcluded("Assets:银行", true);
  h.controller.setSpendMonth("2026-07");
  await flush();
  h.controller.setSpendCommodity("CNY");
  h.controller.toggleSpendCategory(family);
  h.controller.openSpendCategory(family, "CNY", 128);
  await h.controller.showOverview();
  // 资金明细侧：区间、筛选、页码、选中与滚动位置。
  await h.controller.showTransactions();
  h.pendingTransactions("w1").release(pageFor(["超市", "加油站"]));
  await flush();
  h.controller.setTransactionSearch("加油");
  await flush();
  h.pendingTransactions("w1").release(pageFor(["加油站"]));
  await flush();
  h.controller.setTransactionListScroll(96);
  h.controller.selectTransaction(0);

  const before = h.state();
  for (const narrow of [true, false, true]) {
    h.controller.setNarrowLayout(narrow);
    const after = h.state();
    assert.equal(after.narrow, narrow);
    assert.deepEqual(after.assetDistribution, before.assetDistribution, "图形、币种与排除保持");
    assert.deepEqual(after.monthlySpend, before.monthlySpend, "月份、商品与比较保持");
    assert.deepEqual(after.expandedSpendAccounts, before.expandedSpendAccounts, "展开类目保持");
    assert.deepEqual(after.spendOverviewPosition, before.spendOverviewPosition, "返回位置保持");
    assert.deepEqual(after.transactions, before.transactions, "流水区间、筛选、选中与滚动位置保持");
    assert.equal(after.selection, before.selection, "所选账本保持");
    assert.equal(after.snapshot, before.snapshot, "余额快照保持");
  }
});

test("详情屏判定需要资金明细页签与列表内选中：离开页签、未选中均为列表屏", () => {
  const open: TransactionsViewState = { begin: "2026-07-29", end: "2026-08-27", page: 1, transactions: [txFor("超市")], hasMore: false, commodityOptions: [], loading: false, selected: 0, detailOpen: true };
  const state = (overrides: Partial<AccountsControllerState>): AccountsControllerState =>
    ({ candidatesLoading: false, autoSelected: false, stale: false, loading: false, tab: "transactions", narrow: true, legendBelow: false, transactions: open, ...overrides });
  assert.equal(transactionDetailScreen(state({})), true);
  assert.equal(transactionDetailScreen(state({ tab: "overview" })), false, "账户总览页签不渲染工作区");
  assert.equal(transactionDetailScreen(state({ narrow: false })), false, "宽屏两栏同屏");
  assert.equal(transactionDetailScreen(state({ transactions: { ...open, selected: undefined, detailOpen: true } })), false, "未选中交易无详情屏");
  assert.equal(transactionDetailScreen(state({ transactions: { ...open, detailOpen: false } })), false, "详情屏未打开为列表屏");
  assert.equal(transactionDetailScreen(state({ transactions: undefined })), false, "尚无流水状态为列表屏");
});

test("筛选、翻页、日期与账户入口都会关闭详情屏回到列表", async () => {
  const harness = makeController({ candidates: [candidate("a"), candidate("b")] });
  try {
    await harness.controller.activate();
    await harness.controller.showTransactions();
    await harness.controller.select("a");
    harness.pendingTransactions("a").release(pageFor(["超市", "加油站"]));
    await flush();
    harness.controller.setNarrowLayout(true);
    harness.controller.setTransactionListScroll(300);
    harness.controller.selectTransaction(0);
    assert.equal(transactionDetailScreen(harness.state()), true);
    harness.controller.setTransactionCommodity("CNY");
    assert.equal(harness.state().transactions!.detailOpen, false, "筛选变更关闭详情屏");
    assert.equal(harness.state().transactions!.selected, undefined, "筛选变更同时清空选中");
    harness.controller.selectTransaction(0);
    harness.controller.nextTransactionsPage();
    assert.equal(harness.state().transactions!.detailOpen, false, "翻页关闭详情屏");
    harness.controller.selectTransaction(0);
    harness.controller.setTransactionRange("2026-08-01", "2026-08-27");
    assert.equal(harness.state().transactions!.detailOpen, false, "修改日期关闭详情屏");
    harness.controller.selectTransaction(0);
    harness.controller.refreshTransactions();
    assert.equal(harness.state().transactions!.detailOpen, false, "手动刷新从第一页重读并关闭详情屏");
    await flush();
    harness.controller.selectTransaction(0);
    harness.controller.closeTransactionDetail();
    harness.controller.openTransactionsForAccount("Assets:C-现金");
    assert.equal(harness.state().transactions!.detailOpen, false, "账户入口关闭详情屏");
    harness.pendingTransactions("a").release(pageFor(["现金流水"]));
    await flush();
    harness.controller.selectTransaction(0);
    assert.equal(harness.state().transactions!.detailOpen, true);
    harness.controller.select("b");
    assert.equal(harness.state().transactions!.transactions.length, 0, "换账本立即清空流水");
  } finally { harness.controller.dispose(); }
});

test("滚动位置记录按有限非负数取整，无流水状态时忽略", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    harness.controller.setTransactionListScroll(99);
    assert.equal(harness.state().transactions, undefined, "未进入资金明细时不记录");
    await harness.controller.showTransactions();
    harness.pendingTransactions("w1").release(pageFor(["超市"]));
    await flush();
    harness.controller.setTransactionListScroll(180.4);
    assert.equal(harness.state().transactions!.listScroll, 180, "滚动位置取整记录");
    harness.controller.setTransactionListScroll(-5);
    assert.equal(harness.state().transactions!.listScroll, 0, "负值按 0 记录");
    harness.controller.setTransactionListScroll(Number.NaN);
    assert.equal(harness.state().transactions!.listScroll, 0, "非有限值按 0 记录");
    harness.controller.setTransactionListScroll(0);
    assert.equal(harness.state().transactions!.listScroll, 0, "与当前值相同不触发更新");
  } finally { harness.controller.dispose(); }
});

/* ═══ 资金明细视图模型（bundle 渲染；键为 bundle 字典契约） ═══ */

test("资金明细默认区间为本地今天含与前 29 个日历日", () => {
  assert.deepEqual(defaultTransactionRange(new Date(2026, 7, 27, 10, 0, 0)), { begin: "2026-07-29", end: "2026-08-27" });
  assert.deepEqual(defaultTransactionRange(new Date(2026, 0, 5, 23, 59)), { begin: "2025-12-07", end: "2026-01-05" }, "跨月与跨年按本地日历回退");
  assert.deepEqual(defaultTransactionRange(new Date(2024, 2, 30, 0, 1)), { begin: "2024-03-01", end: "2024-03-30" }, "闰年 2 月按实际天数回退");
});

test("整笔金额按商品精确求和，多商品无可确定金额", () => {
  const base = txFor("拆分");
  assert.deepEqual(
    transactionTotal({ ...base, postings: [postingFor("Expenses:C-餐饮", "0.10"), postingFor("Expenses:C-日用", "0.2"), postingFor("Assets:C-现金", "-0.3")] }),
    { commodity: "CNY", quantity: "0.30" }, "同商品分录精确求和并保留可用小数位");
  assert.deepEqual(
    transactionTotal({ ...base, postings: [postingFor("Assets:C-股票", "10", { units: { commodity: "STOCK", quantity: "10" } }), postingFor("Assets:C-现金", "-120")] }),
    { commodity: "STOCK", quantity: "10" }, "换汇与证券交易按正侧商品给出合计（详情头沿用；全部账户列表不再显示整笔金额）");
  assert.deepEqual(
    transactionTotal({ ...base, postings: [
      postingFor("Assets:C-股票", "10", { units: { commodity: "STOCK", quantity: "10" } }),
      postingFor("Expenses:C-餐饮", "12.5"),
      postingFor("Assets:C-现金", "-132.5"),
    ] }),
    null, "正侧出现多个商品时返回 null，列表以多商品标注");
  assert.deepEqual(
    transactionTotal({ ...base, postings: [postingFor("Expenses:C-餐饮", "0"), postingFor("Assets:C-现金", "0", { flag: "!" })] }),
    { commodity: "CNY", quantity: "0" }, "零金额交易返回零合计");
});

test("全部账户视图列表金额：可绘图交易显示整笔金额，不可绘图显示多商品或查看分录", () => {
  const base = txFor("复杂");
  assert.deepEqual(
    transactionListTotal({ ...base, postings: [postingFor("Assets:C-现金", "-0.3"), postingFor("Expenses:C-餐饮", "0.1"), postingFor("Expenses:C-日用", "0.2")] }),
    { kind: "total", amount: { commodity: "CNY", quantity: "0.3" } }, "可绘图交易（同商品守恒非零）仍显示整笔金额");
  assert.deepEqual(
    transactionListTotal({ ...base, postings: [
      postingFor("Assets:C-股票", "10", { units: { commodity: "STOCK", quantity: "10" } }),
      postingFor("Expenses:C-餐饮", "12.5"),
      postingFor("Assets:C-现金", "-132.5"),
    ] }),
    { kind: "multi" }, "正侧合计跨多个商品时显示多商品");
  assert.deepEqual(
    transactionListTotal({ ...base, postings: [postingFor("Assets:C-股票", "10", { units: { commodity: "STOCK", quantity: "10" } }), postingFor("Assets:C-现金", "-120")] }),
    { kind: "postings" }, "换汇与证券（正侧单一商品但跨商品不守恒）显示查看分录");
  assert.deepEqual(
    transactionListTotal({ ...base, postings: [postingFor("Assets:C-现金", "-0.3"), postingFor("Expenses:C-餐饮", "0.1"), postingFor("Expenses:C-日用", "0.19")] }),
    { kind: "postings" }, "单一商品两侧不等额（不守恒）显示查看分录");
  assert.deepEqual(
    transactionListTotal({ ...base, postings: [postingFor("Expenses:C-餐饮", "0"), postingFor("Assets:C-现金", "0", { flag: "!" })] }),
    { kind: "postings" }, "全零金额交易显示查看分录");
});

/* ═══ 单笔详情分流带：资格判定、图数据、默认选中与分支展示（bundle 按 SVG 几何渲染） ═══ */

/** 128 CNY 单来源拆成 96 + 32 的验收夹具（spec 单笔详情示例）。 */
const splitFlow = (): RegisterTransaction => ({
  ...txFor("拆分"),
  postings: [postingFor("Liabilities:C-信用卡", "-128"), postingFor("Expenses:C-餐饮", "96"), postingFor("Expenses:C-日用", "32")],
});

test("分流资格：全部同商品且正负两侧精确等额非零才绘图", () => {
  const base = txFor("拆分");
  const flow = transactionFlow(splitFlow());
  assert.ok(flow, "同商品正负精确守恒的交易可绘图");
  assert.equal(flow!.commodity, "CNY");
  assert.deepEqual(flow!.total, { commodity: "CNY", quantity: "128" });
  assert.deepEqual(flow!.sources, [
    { postingIndex: 0, source: true, account: "Liabilities:C-信用卡", amount: { commodity: "CNY", quantity: "128" }, fraction: "1" },
  ], "来源侧为负分录，金额为原始单位绝对值");
  assert.deepEqual(flow!.destinations, [
    { postingIndex: 1, source: false, account: "Expenses:C-餐饮", amount: { commodity: "CNY", quantity: "96" }, fraction: "0.75" },
    { postingIndex: 2, source: false, account: "Expenses:C-日用", amount: { commodity: "CNY", quantity: "32" }, fraction: "0.25" },
  ], "带宽比例 |n|/正侧合计：128 拆 96+32 为 3∶1");
  assert.equal(flow!.joined, false, "单来源直连，不经汇合点");
  // 换汇：即使金额精确守恒，分录跨商品也不绘图
  assert.equal(transactionFlow({ ...base, postings: [postingFor("Assets:C-现金", "-730"), postingFor("Assets:C-美元", "100", { units: { commodity: "USD", quantity: "100" } })] }), null);
  // 证券：units 商品与支付商品不同
  assert.equal(transactionFlow({ ...base, postings: [postingFor("Assets:C-现金", "-120"), postingFor("Assets:C-股票", "10", { units: { commodity: "STOCK", quantity: "10" } })] }), null);
  // 全零金额不绘图
  assert.equal(transactionFlow({ ...base, postings: [postingFor("Expenses:C-餐饮", "0"), postingFor("Assets:C-现金", "0")] }), null);
  // 单分录（如只有一条正分录）：守恒不成立
  assert.equal(transactionFlow({ ...base, postings: [postingFor("Income:C-工资", "128")] }), null);
  // 正负两侧合计不等：十二进制下浮点累加的 0.1+0.2 陷阱必须按精确十进制判定
  assert.equal(transactionFlow({ ...base, postings: [postingFor("Assets:C-现金", "-0.3"), postingFor("Expenses:C-餐饮", "0.1"), postingFor("Expenses:C-日用", "0.19")] }), null);
});

test("多来源汇合、十进制精确比例、同名重复分录按序号与零值分录不入图", () => {
  const base = txFor("共付");
  const shared = transactionFlow({ ...base, postings: [postingFor("Assets:C-微信", "-50"), postingFor("Assets:C-现金", "-30"), postingFor("Expenses:C-餐饮", "80")] });
  assert.ok(shared);
  assert.equal(shared!.joined, true, "多来源经汇合点");
  assert.deepEqual(shared!.sources.map((branch) => branch.fraction), ["0.625", "0.375"]);
  const thirds = transactionFlow({ ...base, postings: [postingFor("Assets:C-现金", "-0.3"), postingFor("Expenses:C-餐饮", "0.1"), postingFor("Expenses:C-日用", "0.2")] });
  assert.ok(thirds, "0.1 + 0.2 = 0.3 按精确十进制守恒（浮点会误判不守恒）");
  assert.deepEqual(thirds!.destinations.map((branch) => branch.fraction), ["0.333333333333", "0.666666666667"], "比例按精确十进制舍入到 12 位小数");
  const duplicate = transactionFlow({ ...base, postings: [postingFor("Assets:C-现金", "-40"), postingFor("Assets:C-现金", "-40"), postingFor("Expenses:C-餐饮", "40"), postingFor("Expenses:C-日用", "40")] });
  assert.ok(duplicate);
  assert.deepEqual(duplicate!.sources.map((branch) => branch.postingIndex), [0, 1], "同名账户重复出现保持分行，按交易内分录序号定位");
  assert.deepEqual(duplicate!.destinations.map((branch) => branch.postingIndex), [2, 3]);
  const withZero = transactionFlow({ ...base, postings: [postingFor("Assets:C-现金", "-96"), postingFor("Expenses:C-餐饮", "96"), postingFor("Expenses:C-备注", "0")] });
  assert.ok(withZero);
  assert.deepEqual(withZero!.destinations.map((branch) => branch.postingIndex), [1], "零值分录不入图（仍保留在原始分录列表）");
});

test("默认选中分支：优先账户筛选的账户分录，否则第一条去向", () => {
  const flow = transactionFlow(splitFlow())!;
  assert.equal(defaultFlowPosting(flow, null).postingIndex, 1, "无账户偏好（含未接线时传 null）定位第一条去向");
  assert.equal(defaultFlowPosting(flow, "Expenses:C-日用").postingIndex, 2, "账户筛选视图优先定位该账户参与的去向分录");
  assert.equal(defaultFlowPosting(flow, "Liabilities:C-信用卡").postingIndex, 0, "账户筛选也定位来源侧分录");
  assert.equal(defaultFlowPosting(flow, "Assets:不在本笔").postingIndex, 1, "账户不参与本笔时回退第一条去向");
  const duplicateFlow = transactionFlow({ ...txFor("重复"), postings: [postingFor("Assets:C-现金", "-40"), postingFor("Assets:C-现金", "-40"), postingFor("Expenses:C-餐饮", "40"), postingFor("Expenses:C-日用", "40")] })!;
  assert.equal(defaultFlowPosting(duplicateFlow, "Assets:C-现金").postingIndex, 0, "同名账户重复出现取第一条（按序号）");
  const zeroFlow = transactionFlow({ ...txFor("零备注"), postings: [postingFor("Assets:C-现金", "-96"), postingFor("Expenses:C-餐饮", "96"), postingFor("Expenses:C-备注", "0")] })!;
  assert.equal(defaultFlowPosting(zeroFlow, "Expenses:C-备注").postingIndex, 1, "偏好账户仅参与零值分录时回退第一条去向");
});

test("选中分支数据：准确金额、商品与占比按精确十进制计算", () => {
  const flow = transactionFlow(splitFlow())!;
  assert.deepEqual(flowBranchView(flow, 2), { postingIndex: 2, source: false, account: "Expenses:C-日用", amount: { commodity: "CNY", quantity: "32" }, percent: "25" }, "32/128 = 25%");
  assert.deepEqual(flowBranchView(flow, 0), { postingIndex: 0, source: true, account: "Liabilities:C-信用卡", amount: { commodity: "CNY", quantity: "128" }, percent: "100" });
  const thirds = transactionFlow({ ...txFor("三分"), postings: [postingFor("Assets:C-现金", "-0.3"), postingFor("Expenses:C-餐饮", "0.1"), postingFor("Expenses:C-日用", "0.2")] })!;
  assert.equal(flowBranchView(thirds, 1)!.percent, "33.3", "1/3 占比按 1 位小数舍入并去尾零");
  assert.equal(flowBranchView(thirds, 2)!.percent, "66.7");
  const zeroFlow = transactionFlow({ ...txFor("零备注"), postings: [postingFor("Assets:C-现金", "-96"), postingFor("Expenses:C-餐饮", "96"), postingFor("Expenses:C-备注", "0")] })!;
  assert.equal(flowBranchView(zeroFlow, 2), null, "零值分录不在图内，没有分支展示数据");
  assert.equal(flowBranchView(flow, 9), null, "越界序号没有分支展示数据");
});

test("选中交易时定位默认分流分支，分支联动与取消都经控制器", async () => {
  const complex = txFor("换汇");
  complex.postings = [postingFor("Assets:C-现金", "-120"), postingFor("Assets:C-股票", "10", { units: { commodity: "STOCK", quantity: "10" } })];
  const harness = makeController({ transactions: async () => ({ transactions: [splitFlow(), complex], hasMore: false, commodityOptions: [] }) });
  try {
    await harness.controller.activate();
    await harness.controller.showTransactions();
    await flush();
    harness.controller.selectTransaction(0);
    assert.equal(harness.state().transactions!.branch, 1, "选中交易即定位默认分支（第一条去向）");
    harness.controller.selectBranch(2);
    assert.equal(harness.state().transactions!.branch, 2, "点图节点或分录行经控制器联动更新分支");
    harness.controller.selectBranch(99);
    assert.equal(harness.state().transactions!.branch, 2, "越界分录序号不改变分支");
    harness.controller.selectTransaction(1);
    assert.equal(harness.state().transactions!.branch, undefined, "复杂交易（换汇/证券）无分流默认分支");
    harness.controller.selectBranch(0);
    assert.equal(harness.state().transactions!.branch, undefined, "无分流的交易不接受分支选择");
    // 账户筛选视图（Ticket 02 的精确账户筛选）：选中交易时优先定位筛选账户参与的分录。
    harness.controller.setTransactionAccount("Liabilities:C-信用卡");
    await flush();
    harness.controller.selectTransaction(0);
    assert.equal(harness.state().transactions!.branch, 0, "账户筛选视图优先定位筛选账户参与的分录");
    harness.controller.setTransactionAccount(undefined);
    await flush();
    harness.controller.selectTransaction(0);
    harness.controller.selectBranch(2);
    assert.equal(harness.state().transactions!.branch, 2, "清除账户筛选后分支联动不受影响");
    harness.controller.selectTransaction(0);
    harness.controller.selectTransaction(undefined);
    assert.equal(harness.state().transactions!.branch, undefined, "取消选中交易时清空分支");
  } finally { harness.controller.dispose(); }
});

test("资金明细正文区分加载、失败、无流水与列表", () => {
  assert.deepEqual(transactionsBodyView(undefined), { kind: "loading" }, "尚未建立流水状态时按加载呈现");
  assert.deepEqual(transactionsBodyView({ begin: "2026-07-29", end: "2026-08-27", page: 1, transactions: [], hasMore: false, commodityOptions: [], loading: true }), { kind: "loading" });
  assert.deepEqual(
    transactionsBodyView({ begin: "2026-07-29", end: "2026-08-27", page: 1, transactions: [], hasMore: false, commodityOptions: [], loading: false, error: "目录暂时离线" }),
    { kind: "retryable", message: "目录暂时离线" });
  assert.deepEqual(
    transactionsBodyView({ begin: "2026-07-29", end: "2026-08-27", page: 1, transactions: [], hasMore: false, commodityOptions: [], loading: false }),
    { kind: "empty", clearable: false }, "无筛选的空流水不提供清除筛选");
  assert.deepEqual(
    transactionsBodyView({ begin: "2026-07-29", end: "2026-08-27", page: 1, account: "Assets:C-现金", transactions: [], hasMore: false, commodityOptions: [], loading: false }),
    { kind: "empty", clearable: true }, "有筛选的空流水提供清除筛选入口");
  const page = pageFor(["超市"], true);
  assert.deepEqual(
    transactionsBodyView({ begin: "2026-07-29", end: "2026-08-27", page: 1, transactions: page.transactions, hasMore: true, commodityOptions: ["CNY"], loading: false }),
    { kind: "list", transactions: page.transactions, hasMore: true });
});

test("资金明细页脚状态自上而下首项命中：失败、加载、空与成功各成状态", () => {
  const transactionsState = (overrides: Partial<TransactionsViewState>): TransactionsViewState =>
    ({ begin: "2026-07-29", end: "2026-08-27", page: 1, transactions: [], hasMore: false, commodityOptions: [], loading: false, ...overrides });
  const state = (overrides: Partial<AccountsControllerState> & { transactions?: TransactionsViewState }): AccountsControllerState =>
    pageState({ selection: "w1", ...overrides });
  assert.deepEqual(transactionsFooterStatus(state({ transactions: transactionsState({ error: "目录暂时离线" }) })), { key: "footer.refreshFailed", dot: "warning" });
  assert.deepEqual(transactionsFooterStatus(state({ transactions: transactionsState({ loading: true }) })), { key: "footer.readingTransactions", dot: "neutral" });
  assert.deepEqual(transactionsFooterStatus(state({ transactions: transactionsState({}) })), { key: "footer.noTransactions", dot: "neutral" }, "无流水与成功可区分");
  assert.deepEqual(
    transactionsFooterStatus(state({ transactions: transactionsState({ transactions: pageFor(["超市"]).transactions, hasMore: false }) })),
    { key: "footer.transactionsUpdated", dot: "success" });
  assert.deepEqual(transactionsFooterStatus(state({ selection: undefined, transactions: undefined })), { key: "footer.checkingLedgers", dot: "neutral" }, "资金明细无选择时共用工作区检查状态");
});

/* ═══ 资金明细筛选与分页（Ticket 02）：账户预设、筛选变更、失效丢弃与视图金额 ═══ */

test("账户总览点账户行进入资金明细：保留日期区间、清除关键字与商品、回到第一页", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await flush();
    await harness.controller.showTransactions();
    harness.pendingTransactions("w1").release(pageFor(["首屏"], true));
    await flush();
    harness.controller.setTransactionRange("2026-06-01", "2026-06-30");
    harness.pendingTransactions("w1").release(pageFor(["六月"]));
    await flush();
    harness.controller.setTransactionSearch("水电");
    harness.pendingTransactions("w1").release(pageFor(["六月水电"], true));
    await flush();
    harness.controller.setTransactionCommodity("CNY");
    harness.pendingTransactions("w1").release(pageFor(["带商品"], true));
    await flush();
    await harness.controller.showOverview();
    harness.controller.openTransactionsForAccount("Assets:C-零钱");
    assert.equal(harness.state().tab, "transactions");
    const view = harness.state().transactions!;
    assert.equal(view.account, "Assets:C-零钱", "以精确账户名筛选");
    assert.equal(view.search, undefined, "清除关键字");
    assert.equal(view.commodity, undefined, "清除商品筛选");
    assert.equal(view.page, 1, "回到第一页");
    assert.deepEqual({ begin: view.begin, end: view.end }, { begin: "2026-06-01", end: "2026-06-30" }, "保留本次面板使用的日期范围");
    assert.deepEqual(
      harness.transactionQueries().at(-1),
      { workspaceId: "w1", begin: "2026-06-01", end: "2026-06-30", page: 1, account: "Assets:C-零钱" },
      "请求只携带账户筛选，不携带已清除的关键字与商品");
  } finally { harness.controller.dispose(); }
});

test("未进入过资金明细时点账户行按默认近 30 天读取该账户", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await flush();
    assert.equal(harness.state().tab, "overview");
    harness.controller.openTransactionsForAccount("Assets:C-零钱");
    assert.equal(harness.state().tab, "transactions");
    const view = harness.state().transactions!;
    assert.equal(view.account, "Assets:C-零钱");
    assert.deepEqual({ begin: view.begin, end: view.end }, { begin: "2026-07-29", end: "2026-08-27" });
    assert.deepEqual(
      harness.transactionQueries().at(-1),
      { workspaceId: "w1", begin: "2026-07-29", end: "2026-08-27", page: 1, account: "Assets:C-零钱" });
  } finally { harness.controller.dispose(); }
});

test("任何筛选变更都重置到第一页并与现有条件组合", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await flush();
    await harness.controller.showTransactions();
    harness.pendingTransactions("w1").release(pageFor(["首屏"], true));
    await flush();
    harness.controller.nextTransactionsPage();
    assert.deepEqual(harness.transactionQueries().at(-1), { workspaceId: "w1", begin: "2026-07-29", end: "2026-08-27", page: 2 });
    harness.pendingTransactions("w1").release(pageFor(["第二页"], true));
    await flush();
    harness.controller.setTransactionCommodity("CNY");
    assert.deepEqual(
      harness.transactionQueries().at(-1),
      { workspaceId: "w1", begin: "2026-07-29", end: "2026-08-27", page: 1, commodity: "CNY" }, "商品筛选回到第一页");
    harness.pendingTransactions("w1").release(pageFor(["筛选后"], true));
    await flush();
    harness.controller.nextTransactionsPage();
    assert.equal(harness.transactionQueries().at(-1)!.page, 2, "翻页保持商品筛选");
    harness.pendingTransactions("w1").release(pageFor(["第二页"], true));
    await flush();
    harness.controller.setTransactionSearch("水电");
    assert.deepEqual(
      harness.transactionQueries().at(-1),
      { workspaceId: "w1", begin: "2026-07-29", end: "2026-08-27", page: 1, commodity: "CNY", search: "水电" }, "关键字与商品组合，回到第一页");
    harness.pendingTransactions("w1").release(pageFor(["组合"], true));
    await flush();
    harness.controller.setTransactionAccount("Assets:C-现金");
    assert.deepEqual(
      harness.transactionQueries().at(-1),
      { workspaceId: "w1", begin: "2026-07-29", end: "2026-08-27", page: 1, account: "Assets:C-现金", commodity: "CNY", search: "水电" }, "账户与其他筛选组合");
    harness.pendingTransactions("w1").release(pageFor(["全组合"]));
    await flush();
    harness.controller.setTransactionAccount(undefined);
    const last = harness.transactionQueries().at(-1)!;
    assert.equal("account" in last, false, "清除账户后请求不携带账户字段");
    assert.equal(last.page, 1);
    assert.equal(last.commodity, "CNY");
    assert.equal(last.search, "水电");
  } finally { harness.controller.dispose(); }
});

test("筛选值未变化时不重复请求", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await flush();
    await harness.controller.showTransactions();
    harness.pendingTransactions("w1").release(pageFor(["首屏"]));
    await flush();
    const calls = harness.transactionCalls();
    harness.controller.setTransactionSearch("");
    harness.controller.setTransactionAccount(undefined);
    harness.controller.setTransactionCommodity(undefined);
    await flush();
    assert.equal(harness.transactionCalls(), calls, "空值或相同筛选不触发重新读取");
  } finally { harness.controller.dispose(); }
});

test("反向、不完整或非法日期不发起请求并提示修改，合法后重新读取并回第一页", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await flush();
    await harness.controller.showTransactions();
    harness.pendingTransactions("w1").release(pageFor(["首屏"]));
    await flush();
    const callsBefore = harness.transactionCalls();
    harness.controller.setTransactionRange("2026-08-27", "2026-07-29");
    assert.equal(harness.state().transactions!.rangeInvalid, true, "反向区间标记提示");
    assert.equal(harness.transactionCalls(), callsBefore, "反向区间不发起请求");
    assert.equal(harness.state().transactions!.begin, "2026-07-29", "原区间保留");
    assert.equal(harness.state().transactions!.transactions.length, 1, "原数据保留");
    harness.controller.setTransactionRange("2026-13-01", "2026-08-31");
    harness.controller.setTransactionRange("2026-02-30", "2026-08-31");
    harness.controller.setTransactionRange("", "2026-08-31");
    assert.equal(harness.transactionCalls(), callsBefore, "非法格式与不完整日期同样不发起请求");
    harness.controller.setTransactionRange("2026-07-01", "2026-08-31");
    assert.equal(harness.state().transactions!.rangeInvalid, undefined, "合法后清除提示");
    assert.equal(harness.state().transactions!.page, 1, "回到第一页");
    assert.deepEqual(harness.transactionQueries().at(-1), { workspaceId: "w1", begin: "2026-07-01", end: "2026-08-31", page: 1 });
    assert.equal(isValidTransactionRange("2026-02-29", "2026-08-31"), false, "平年 2 月 29 日非法");
    assert.equal(isValidTransactionRange("2024-02-29", "2024-03-01"), true, "闰年 2 月 29 日合法");
    assert.equal(isValidTransactionRange("2026-07-01", "2026-07-01"), true, "起止同日合法");
  } finally { harness.controller.dispose(); }
});

test("筛选变更后迟到的旧响应按本次请求丢弃", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await flush();
    await harness.controller.showTransactions();
    const first = harness.pendingTransactions("w1");
    harness.controller.setTransactionSearch("新条件");
    assert.equal(first.signal.aborted, true, "筛选变更立即取消旧请求");
    const second = harness.pendingTransactions("w1");
    first.release(pageFor(["旧条件"]));
    await flush();
    assert.deepEqual(harness.state().transactions!.transactions, [], "旧筛选的迟到成功响应不得写回");
    assert.equal(harness.state().transactions!.loading, true, "新筛选的读取仍在进行");
    second.release(pageFor(["新条件"]));
    await flush();
    assert.deepEqual(harness.state().transactions!.transactions.map((item) => item.payee), ["新条件"]);
    assert.equal(harness.state().transactions!.search, "新条件");
  } finally { harness.controller.dispose(); }
});

test("翻页保持筛选，回页后迟到的旧页响应按请求丢弃", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await flush();
    await harness.controller.showTransactions();
    harness.pendingTransactions("w1").release(pageFor(["第一页"], true));
    await flush();
    harness.controller.nextTransactionsPage();
    const second = harness.pendingTransactions("w1");
    assert.deepEqual(harness.transactionQueries().at(-1), { workspaceId: "w1", begin: "2026-07-29", end: "2026-08-27", page: 2 });
    harness.controller.previousTransactionsPage();
    assert.equal(second.signal.aborted === true || harness.transactionQueries().at(-1)!.page === 1, true, "回页请求已发起");
    const back = harness.pendingTransactions("w1");
    second.release(pageFor(["迟到第二页"], true));
    await flush();
    assert.deepEqual(harness.state().transactions!.transactions, [], "迟到旧页不得写回");
    assert.equal(harness.state().transactions!.page, 1);
    back.release(pageFor(["回到第一页"]));
    await flush();
    assert.deepEqual(harness.state().transactions!.transactions.map((item) => item.payee), ["回到第一页"]);
    assert.equal(harness.state().transactions!.hasMore, false);
  } finally { harness.controller.dispose(); }
});

test("空结果区分有无筛选并提供清除筛选，失败提供同条件重试，手动刷新回到第一页", async () => {
  let fail = false;
  const harness = makeController({
    transactions: async (_workspaceId, query) => {
      if (fail) throw new BalanceClientError("workspace_unavailable", "账本工作区暂时无法访问，请稍后重试。");
      return pageFor([], query.page === 1);
    },
  });
  try {
    await harness.controller.activate();
    await flush();
    await harness.controller.showTransactions();
    await flush();
    assert.deepEqual(transactionsBodyView(harness.state().transactions), { kind: "empty", clearable: false }, "无筛选的空流水不提供清除筛选");
    assert.equal(harness.state().transactions!.refreshedAt, fixedNow().getTime(), "空结果同样记录成功读取");
    harness.controller.setTransactionSearch("不存在");
    await flush();
    assert.deepEqual(transactionsBodyView(harness.state().transactions), { kind: "empty", clearable: true }, "有筛选的空流水提供清除筛选");
    harness.controller.clearTransactionFilters();
    await flush();
    const view = harness.state().transactions!;
    assert.equal(view.search, undefined);
    assert.equal("search" in (harness.transactionQueries().at(-1) ?? {}), false, "清除筛选后请求不携带关键字");
    assert.equal(harness.state().transactions!.hasMore, true, "清除后回到第一页且仍有下一页");
    // 失败重试保持页码与筛选
    fail = true;
    harness.controller.nextTransactionsPage();
    await flush();
    assert.equal(transactionsBodyView(harness.state().transactions).kind, "retryable", "失败可重试，与空结果可区分");
    assert.equal(harness.state().transactions!.page, 2);
    fail = false;
    await harness.controller.retryTransactions();
    await flush();
    assert.equal(harness.transactionQueries().at(-1)!.page, 2, "重试按失败时的页码与条件重新读取");
    assert.equal(transactionsBodyView(harness.state().transactions).kind, "empty");
    // 手动刷新从第一页重新读取当前条件
    await harness.controller.refreshTransactions();
    await flush();
    assert.equal(harness.transactionQueries().at(-1)!.page, 1, "手动刷新回到第一页");
    assert.equal(harness.state().transactions!.page, 1);
  } finally { harness.controller.dispose(); }
});

test("账户与商品筛选进入状态并保留整笔详情分录，商品选项来自响应", async () => {
  const harness = makeController({});
  try {
    await harness.controller.activate();
    await flush();
    await harness.controller.showTransactions();
    harness.pendingTransactions("w1").release(pageFor(["首屏"]));
    await flush();
    harness.controller.setTransactionAccount("Assets:C-零钱");
    harness.pendingTransactions("w1").release({ transactions: [commonPaymentTx], hasMore: false, commodityOptions: ["CNY"] });
    await flush();
    harness.controller.setTransactionCommodity("CNY");
    harness.pendingTransactions("w1").release({ transactions: [commonPaymentTx], hasMore: false, commodityOptions: ["CNY"] });
    await flush();
    const view = harness.state().transactions!;
    assert.equal(view.account, "Assets:C-零钱");
    assert.equal(view.commodity, "CNY");
    assert.deepEqual(view.commodityOptions, ["CNY"], "商品选项来自宿主响应");
    assert.equal(view.transactions[0]!.postings.length, 3, "选中交易保留整笔全部原始分录");
  } finally { harness.controller.dispose(); }
});

test("返回账户总览再回到资金明细时保留筛选，换账本清空全部筛选回到默认区间", async () => {
  const harness = makeController({ candidates: [candidate("w1"), candidate("w2")] });
  try {
    await harness.controller.activate();
    await flush();
    await harness.controller.select("w1");
    await harness.controller.showTransactions();
    harness.pendingTransactions("w1").release(pageFor(["首屏"], true));
    await flush();
    harness.controller.setTransactionSearch("水电");
    harness.pendingTransactions("w1").release(pageFor(["筛选"]));
    await flush();
    await harness.controller.showOverview();
    await harness.controller.showTransactions();
    assert.equal(harness.state().transactions!.search, "水电", "页签往返保留本次使用中的筛选");
    assert.equal(harness.transactionCalls(), 2, "已有数据时不重读");
    await harness.controller.select("w2");
    const view = harness.state().transactions!;
    assert.equal(view.account, undefined, "换账本清空账户筛选");
    assert.equal(view.search, undefined, "换账本清空关键字");
    assert.equal(view.commodity, undefined, "换账本清空商品筛选");
    assert.deepEqual({ begin: view.begin, end: view.end }, { begin: "2026-07-29", end: "2026-08-27" }, "换账本回到默认 30 天");
    assert.equal(view.page, 1, "换账本回到第一页");
    assert.equal(view.commodityOptions.length, 0, "换账本清空商品选项");
  } finally { harness.controller.dispose(); }
});

/* ═══ 账户视图金额（Ticket 02）：本笔余额变化、负债取反与商品筛选 ═══ */

test("账户视图金额：该精确账户分录按商品求和的本笔余额变化，负债按应还余额视角取反展示", () => {
  assert.deepEqual(transactionAccountEffect(commonPaymentTx, "Assets:C-零钱"), { commodity: "CNY", quantity: "-50" }, "共同付款 80 中零钱视图显示减少 50");
  assert.deepEqual(transactionAccountEffect(commonPaymentTx, "Assets:C-现金"), { commodity: "CNY", quantity: "-30" });
  assert.deepEqual(transactionAccountEffect(repayTx, "Liabilities:C-信用卡"), { commodity: "CNY", quantity: "1800" }, "还款后信用卡分录原始为正");
  const creditDisplay = formatAmountParts(transactionAccountEffect(repayTx, "Liabilities:C-信用卡")!, true);
  assert.equal(creditDisplay.negative, true, "负债取反：应还余额减少 1,800");
  assert.equal(creditDisplay.value, "-1,800", "取反后的负号进入数值部分，与余额展示同一形状");
  assert.equal(creditDisplay.currency, "CNY");
  const bankDisplay = formatAmountParts(transactionAccountEffect(repayTx, "Assets:C-银行卡")!);
  assert.equal(bankDisplay.negative, true, "付款账户原始变化为负，展示时不取反");
  assert.deepEqual(transactionAccountEffect(commonPaymentTx, "Expenses:C-餐饮"), { commodity: "CNY", quantity: "80" });
  assert.equal(transactionAccountEffect(commonPaymentTx, "Assets:C-现金:钱包"), null, "同名子树账户不命中精确账户");
  // 信用卡余额归零移出快照后，历史还款仍须保持「应还余额」视角：判定只看账户名，不看快照。
  assert.equal(isLiabilityAccount("Liabilities:C-信用卡"), true, "负债前缀按账户名判定，不依赖余额快照");
  assert.equal(isLiabilityAccount("Liabilities"), true, "负债根账户按精确名判定");
  assert.equal(isLiabilityAccount("Assets:C-现金"), false);
  assert.equal(isLiabilityAccount("Debts:C-信用卡", "Debts"), true, "自定义负债根名同样采用应还余额视角");
  assert.equal(isLiabilityAccount("Liabilities:C-信用卡", "Debts"), false);
  assert.equal(isLiabilityAccount("liabilities:C-信用卡"), false, "根名大小写精确匹配");
});

test("账户视图金额：多商品返回 null，商品筛选只显示该商品变化，同账户多分录求和", () => {
  assert.equal(transactionAccountEffect(brokerTx, "Assets:C-券商"), null, "同账户跨商品变化以多商品标注");
  assert.deepEqual(transactionAccountEffect(brokerTx, "Assets:C-券商", "STOCK"), { commodity: "STOCK", quantity: "10" });
  assert.deepEqual(transactionAccountEffect(brokerTx, "Assets:C-券商", "CNY"), { commodity: "CNY", quantity: "-120" });
  assert.equal(transactionAccountEffect(brokerTx, "Assets:C-券商", "USD"), null, "账户没有该商品分录时无可显示金额");
  assert.deepEqual(transactionAccountEffect(splitCashTx, "Assets:C-现金"), { commodity: "CNY", quantity: "-50" }, "同一账户在一笔交易中多次出现时求和");
});

test("详情账户变化：该账户全部分录按商品求和并逐商品列出（负债取反由展示层完成）", () => {
  assert.deepEqual(transactionAccountEffects(commonPaymentTx, "Assets:C-零钱"), [{ commodity: "CNY", quantity: "-50" }], "单商品账户直接给出本笔变化");
  assert.deepEqual(transactionAccountEffects(splitCashTx, "Assets:C-现金"), [{ commodity: "CNY", quantity: "-50" }], "同一账户多笔分录按商品求和");
  assert.deepEqual(transactionAccountEffects(repayTx, "Liabilities:C-信用卡"), [{ commodity: "CNY", quantity: "1800" }], "负债给出原始变化，符号改写交给展示层取反");
  assert.deepEqual(transactionAccountEffects(brokerTx, "Assets:C-券商"), [
    { commodity: "CNY", quantity: "-120" },
    { commodity: "STOCK", quantity: "10" },
  ], "多商品时逐商品列出并按商品升序，商品筛选不影响详情的全部商品");
  assert.deepEqual(transactionAccountEffects(commonPaymentTx, "Assets:C-现金:钱包"), [], "同名子树账户不命中精确账户，无可列示变化");
  assert.deepEqual(
    transactionAccountEffects({ ...txFor("零值"), postings: [postingFor("Assets:C-现金", "-96"), postingFor("Expenses:C-餐饮", "96"), postingFor("Expenses:C-备注", "0")] }, "Expenses:C-备注"),
    [{ commodity: "CNY", quantity: "0" }], "零值分录的变化按 0 列出");
});


function emptySpend(query: MonthlySpendQuery): MonthlySpend {
  const month = query.month ?? query.asOf.slice(0, 7);
  return {
    month, asOf: query.asOf, begin: month + "-01", end: query.periodEnd ?? query.asOf, months: [month],
    accounts: [], totals: [], entries: [], pendingRefunds: [],
  };
}

test("待归属退款按需分页，刷新回到第一页，换月丢弃在途列表", async (t) => {
  const pageRequests: Array<{
    query: PendingRefundPageQuery; signal: AbortSignal; resolve: (value: PendingRefundPage) => void;
  }> = [];
  const h = makeController({
    balances: async () => snapshotFor("Assets:C-现金"),
    monthlySpendSummary: async (_workspaceId, query) => {
      const { month, asOf, begin, end, accounts, totals } = emptySpend(query);
      return { month, asOf, begin, end, months: ["2026-08", "2026-07"], accounts, totals,
        pendingRefundCount: 51, pendingRefundAmounts: [{ commodity: "USD", quantity: "51" }] };
    },
    pendingRefundPage: async (_workspaceId, query, signal) =>
      new Promise((resolve) => { pageRequests.push({ query, signal, resolve }); }),
  });
  t.after(() => h.controller.dispose());
  await h.controller.activate();
  await flush();
  assert.equal(pageRequests.length, 0);
  assert.deepEqual(monthlySpendView(h.state())?.commodities, ["USD"], "仅退款使用的币种在展开前可用");

  h.controller.setPendingRefundsOpen(true);
  const first = pageRequests[0]!;
  assert.deepEqual(first.query, { asOf: "2026-08-27", month: "2026-08", page: 1 });
  first.resolve({ pendingRefunds: [], matchedCount: 51 });
  await flush();

  void h.controller.loadPendingRefundPage(2);
  const second = pageRequests[1]!;
  assert.equal(second.query.page, 2);
  await h.controller.refreshMonthlySpend();
  assert.equal(second.signal.aborted, true);
  assert.equal(pageRequests[2]?.query.page, 1);
  second.resolve({ pendingRefunds: [], matchedCount: 1 });
  await flush();
  assert.equal(h.state().monthlySpend?.pendingRefunds?.page, 1);
  assert.equal(h.state().monthlySpend?.pendingRefunds?.result, undefined);

  const refreshed = pageRequests[2]!;
  h.controller.setSpendMonth("2026-07");
  assert.equal(refreshed.signal.aborted, true);
  refreshed.resolve({ pendingRefunds: [], matchedCount: 51 });
  await flush();
  assert.equal(h.state().monthlySpend?.pendingRefunds, undefined);
  assert.equal(pageRequests.length, 3);
});

test("月度支出独立于余额重试，账本切换与撤销会丢弃在途支出", async (t) => {
  const requests: Array<{ workspaceId: string; query: MonthlySpendQuery; signal: AbortSignal; resolve: (spend: MonthlySpend) => void; reject: (error: Error) => void }> = [];
  const h = makeController({
    candidates: [candidate("w1"), candidate("w2")],
    balances: async (workspaceId) => snapshotFor(workspaceId),
    monthlySpend: async (workspaceId, query, signal) => {
      if (query.periodEnd) return emptySpend(query);
      return new Promise((resolve, reject) => {
        requests.push({ workspaceId, query, signal, resolve, reject });
      });
    },
  });
  t.after(() => h.controller.dispose());
  await h.controller.activate();
  await h.controller.select("w1");
  await flush();
  assert.equal(h.state().snapshot?.assets.accounts[0]?.account, "w1");
  assert.deepEqual(requests[0]?.query, { asOf: "2026-08-27", month: "2026-08" });
  requests[0]!.reject(new Error("lost connection"));
  await flush();
  assert.ok(h.state().monthlySpend?.error);
  assert.equal(h.state().snapshot?.assets.accounts[0]?.account, "w1");

  void h.controller.refreshMonthlySpend();
  assert.equal(h.balanceCalls(), 1);
  await h.controller.select("w2");
  assert.equal(requests[1]!.signal.aborted, true);
  requests[1]!.resolve({ ...emptySpend(requests[1]!.query), totals: [{ commodity: "CNY", quantity: "1000" }] });
  await flush();
  assert.equal(h.state().monthlySpend?.result, undefined);
  assert.equal(requests[2]?.workspaceId, "w2");
  requests[2]!.resolve({ ...emptySpend(requests[2]!.query), months: ["2026-08", "2026-07"] });
  await flush();
  assert.deepEqual(h.state().monthlySpend?.result?.totals, []);

  h.controller.setSpendMonth("2026-07");
  assert.equal(requests[3]?.query.month, "2026-07");
  requests[3]!.reject(new BalanceClientError("workspace_access_denied", "权限已撤销"));
  await flush();
  // 撤销码清空旧账本数据并自动回退（WIP 语义）：已撤销的 w2 被记录为不可用，
  // 直接打开下一本可用账本 w1，不等待手动重选；旧整月支出随之丢弃，新账本支出重新读取。
  assert.equal(h.state().selection, "w1");
  assert.equal(h.state().snapshot?.assets.accounts[0]?.account, "w1");
  assert.ok(h.state().monthlySpend?.loading, "旧账本的整月支出已丢弃");
  assert.equal(h.state().monthlySpend?.result, undefined);
});

test("月度比较独立重试上期，保留本期及相同事实截止日", async (t) => {
  const queries: MonthlySpendQuery[] = [];
  const current = { commodity: "CNY", quantity: "4800" };
  const h = makeController({
    balances: async () => snapshotFor("w1"),
    monthlySpend: async (_workspaceId, query) => {
      queries.push(query);
      if (queries.length === 2) throw new Error("previous period unavailable");
      const totals = queries.length === 1 ? [current] : [{ commodity: "CNY", quantity: "4500" }];
      return { ...emptySpend(query), totals };
    },
  });
  t.after(() => h.controller.dispose());
  h.clock.set(new Date(2026, 10, 26, 12));
  await h.controller.activate();
  await flush();
  assert.deepEqual(queries, [
    { asOf: "2026-11-26", month: "2026-11" },
    { asOf: "2026-11-26", month: "2026-10", periodEnd: "2026-10-26" },
  ]);
  assert.deepEqual(h.state().monthlySpend?.result?.totals, [current]);
  assert.equal(h.state().monthlySpend?.baseline?.period, undefined);
  assert.equal(h.state().monthlySpend?.baseline?.loading, false);

  h.clock.set(new Date(2026, 10, 27, 12));
  await h.controller.retrySpendComparison();
  assert.deepEqual(queries.slice(2), [{ asOf: "2026-11-26", month: "2026-10", periodEnd: "2026-10-26" }]);
  assert.deepEqual(h.state().monthlySpend?.result?.totals, [current]);
  assert.deepEqual(h.state().monthlySpend?.baseline?.period, {
    begin: "2026-10-01", end: "2026-10-26", totals: [{ commodity: "CNY", quantity: "4500" }],
  });
});

test("支出比较将闰年同期截至月末，历史月跨年比较完整自然月", async (t) => {
  const queries: MonthlySpendQuery[] = [];
  const h = makeController({
    balances: async () => snapshotFor("w1"),
    monthlySpend: async (_workspaceId, query) => {
      queries.push(query);
      const result = emptySpend(query);
      return { ...result, end: query.month === "2028-01" ? "2028-01-31" : result.end, months: ["2028-03", "2028-01"] };
    },
  });
  t.after(() => h.controller.dispose());
  h.clock.set(new Date(2028, 2, 30, 12));
  await h.controller.activate();
  await flush();
  assert.deepEqual(h.state().monthlySpend?.baseline?.period, { begin: "2028-02-01", end: "2028-02-29", totals: [] });

  h.controller.setSpendMonth("2028-01");
  await flush();
  assert.deepEqual(queries.slice(2), [
    { asOf: "2028-03-30", month: "2028-01" },
    { asOf: "2028-03-30", month: "2027-12", periodEnd: "2027-12-31" },
  ]);
  assert.deepEqual(h.state().monthlySpend?.baseline?.period, { begin: "2027-12-01", end: "2027-12-31", totals: [] });
});

test("净资产按所选原币精确合计透支和有符号的负债，排除账户仅改变分布", async (t) => {
  const amount = (quantity: string, commodity = "CNY") => ({ commodity, quantity });
  const snapshot = (asOf: string, brokerage: string): BalanceSnapshot => ({
    asOf,
    assets: {
      accounts: [
        { account: "Assets:证券", amounts: [amount(brokerage)] },
        { account: "Assets:现金", amounts: [amount("50000"), amount("2000", "USD")] },
        { account: "Assets:透支", amounts: [amount("-200")] },
      ],
      totals: [],
    },
    liabilities: {
      accounts: [
        { account: "Liabilities:信用卡", amounts: [amount("-7000"), amount("-120", "USD")] },
        { account: "Liabilities:溢缴", amounts: [amount("100")] },
      ],
      totals: [amount("-6900"), amount("-120", "USD")],
    },
  });
  const h = makeController({
    balances: async (_workspaceId, asOf) => snapshot(asOf, "75000.0000000000000001"),
    assetBaseline: async (_workspaceId, asOf) => snapshot(asOf, "70000"),
    monthlySpend: async (_workspaceId, query) => ({
      ...emptySpend(query), totals: [amount("4800"), amount("120", "USD")],
      accounts: [{ account: "Expenses:餐饮", amounts: [amount("4800"), amount("120", "USD")] }],
    }),
  });
  t.after(() => h.controller.dispose());
  h.clock.set(new Date(2026, 10, 26, 12));
  await h.controller.activate();
  await flush();

  const { commodity, options } = overviewCurrencyView(h.state());
  assert.equal(commodity, "CNY");
  assert.deepEqual(options, ["CNY", "USD"]);
  const initial = netWorthView(h.state(), commodity);
  assert.deepEqual(initial?.total, amount("117900.0000000000000001"));
  assert.deepEqual(initial?.overdrafts, amount("-200"));
  assert.deepEqual(initial?.liabilities, amount("-6900"));
  assert.deepEqual(initial?.comparison?.previousPeriod.amount, amount("112900"));
  assert.deepEqual(initial?.comparison?.difference, amount("5000.0000000000000001"));

  h.controller.setAssetAccountExcluded("Assets:证券", true);
  assert.deepEqual(assetDistributionView(h.state(), commodity).total, amount("50000"));
  assert.deepEqual(netWorthView(h.state(), commodity), initial);
  const dollars = overviewCurrencyView(h.state(), "USD").commodity;
  assert.deepEqual(netWorthView(h.state(), dollars)?.total, amount("1880", "USD"));
  assert.deepEqual(assetDistributionView(h.state(), dollars).total, amount("2000", "USD"));
  assert.deepEqual(monthlySpendView(h.state(), dollars)?.total, amount("120", "USD"));
});

test("较上月末按同币种和排除名单比较两期正余额", async () => {
  const snapshot = (asOf: string, brokerage: string, cash: string, dollars: string): BalanceSnapshot => ({
    asOf,
    assets: {
      accounts: [
        { account: "Assets:证券", amounts: [{ commodity: "CNY", quantity: brokerage }] },
        { account: "Assets:现金", amounts: [{ commodity: "CNY", quantity: cash }, { commodity: "USD", quantity: dollars }] },
      ],
      totals: [],
    },
    liabilities: { accounts: [], totals: [] },
  });
  const { controller, state, clock } = makeController({
    balances: async (_workspaceId, asOf) => snapshot(asOf, "75000", "50000", "2000.0000000000000001"),
    assetBaseline: async (workspaceId, asOf) => {
      assert.equal(workspaceId, "w1");
      assert.equal(asOf, "2026-10-31");
      return snapshot(asOf, "70000", "50000", "1000.0000000000000000");
    },
  });
  try {
    clock.set(new Date(2026, 10, 26, 12));
    await controller.activate();
    await flush();
    const initial = assetDistributionView(state());
    assert.deepEqual(initial.comparison, {
      currentPeriod: { date: "2026-11-26", amount: { commodity: "CNY", quantity: "125000" } },
      previousPeriod: { date: "2026-10-31", amount: { commodity: "CNY", quantity: "120000" } },
      difference: { commodity: "CNY", quantity: "5000" },
      percent: "+4.2",
    });

    controller.setAssetAccountExcluded("Assets:证券", true);
    const filtered = assetDistributionView(state());
    assert.deepEqual(filtered.comparison, {
      currentPeriod: { date: "2026-11-26", amount: { commodity: "CNY", quantity: "50000" } },
      previousPeriod: { date: "2026-10-31", amount: { commodity: "CNY", quantity: "50000" } },
      difference: { commodity: "CNY", quantity: "0" },
      percent: "0.0",
    });

    controller.setAssetCommodity("USD");
    const dollars = assetDistributionView(state());
    assert.deepEqual(dollars.comparison, {
      currentPeriod: { date: "2026-11-26", amount: { commodity: "USD", quantity: "2000.0000000000000001" } },
      previousPeriod: { date: "2026-10-31", amount: { commodity: "USD", quantity: "1000.0000000000000000" } },
      difference: { commodity: "USD", quantity: "1000.0000000000000001" },
      percent: "+100.0",
    });
  } finally { controller.dispose(); }
});

test("跨年读取可单独重试，确认上期为零与读取失败分别呈现", async () => {
  const current = snapshotFor("Assets:新账户");
  current.assets.accounts.push({ account: "Assets:余额变号", amounts: [{ commodity: "CNY", quantity: "-3" }] });
  const previous = snapshotFor("Assets:仅上期");
  previous.assets.accounts.push({ account: "Assets:余额变号", amounts: [{ commodity: "CNY", quantity: "2" }] });
  let attempt = 0;
  const dates: string[] = [];
  const { controller, state, clock, asOfCalls } = makeController({
    balances: async (_workspaceId, asOf) => ({ ...current, asOf }),
    assetBaseline: async (_workspaceId, asOf) => {
      dates.push(asOf);
      if (++attempt === 1) throw new Error("临时断开");
      return { ...previous, asOf };
    },
  });
  try {
    clock.set(new Date(2027, 0, 5, 12));
    await controller.activate();
    await flush();
    const unavailable = assetDistributionView(state());
    assert.deepEqual(unavailable.total, { commodity: "CNY", quantity: "1.00" });
    assert.equal(unavailable.comparison, undefined);
    assert.equal(unavailable.comparisonLoading, false);

    await controller.retryAssetComparison();
    assert.deepEqual(asOfCalls(), ["2027-01-05"], "单独重试上期快照");
    assert.deepEqual(dates, ["2026-12-31", "2026-12-31"]);
    const recovered = assetDistributionView(state());
    assert.equal(recovered.comparison?.previousPeriod.amount.quantity, "3.00");
    assert.equal(recovered.comparison?.percent, "-66.7");
    assert.ok(recovered.accounts.some(({ account }) => account === "Assets:仅上期"));

    controller.setAssetAccountExcluded("Assets:仅上期", true);
    assert.equal(assetDistributionView(state()).comparison?.previousPeriod.amount.quantity, "2");
    controller.setAssetAccountExcluded("Assets:余额变号", true);
    const zero = assetDistributionView(state()).comparison;
    assert.deepEqual(zero?.difference, { commodity: "CNY", quantity: "1.00" });
    assert.equal(zero?.previousPeriod.amount.quantity, "0");
    assert.equal(zero?.reason, "zero");
    assert.equal(zero?.percent, undefined);
  } finally { controller.dispose(); }
});

test("换账本时丢弃仍在读取的上月末余额", async () => {
  let oldRequest: { signal: AbortSignal; release: (snapshot: BalanceSnapshot) => void } | undefined;
  const { controller, state } = makeController({
    candidates: [candidate("w1"), candidate("w2")],
    balances: async (workspaceId, asOf) => ({ ...snapshotFor(`Assets:${workspaceId}`), asOf }),
    assetBaseline: async (workspaceId, asOf, signal) => workspaceId === "w1"
      ? new Promise((release) => { oldRequest = { signal, release }; })
      : { ...snapshotFor("Assets:新账本上期"), asOf },
  });
  try {
    await controller.activate();
    await controller.select("w1");
    await flush();
    assert.ok(oldRequest);
    assert.equal(assetDistributionView(state()).comparisonLoading, true);

    await controller.select("w2");
    await flush();
    assert.equal(oldRequest.signal.aborted, true);
    const newView = assetDistributionView(state());
    assert.ok(newView.comparison);
    oldRequest.release({ ...snapshotFor("Assets:旧账本上期"), asOf: "2026-07-31" });
    await flush();
    assert.deepEqual(assetDistributionView(state()), newView);
  } finally { controller.dispose(); }
});

test("资产分布按筛选后的正余额重算，两种图表共用金额与账户颜色", async () => {
  const assets = [
    { account: "Assets:证券", amounts: [{ commodity: "CNY", quantity: "75000" }] },
    { account: "Assets:银行:招商银行", amounts: [{ commodity: "CNY", quantity: "30000" }] },
    { account: "Assets:备用:招商银行", amounts: [{ commodity: "CNY", quantity: "15000" }] },
    { account: "Assets:现金", amounts: [{ commodity: "CNY", quantity: "5000" }] },
    { account: "Assets:透支", amounts: [{ commodity: "CNY", quantity: "-200" }] },
    { account: "Assets:空账户", amounts: [{ commodity: "CNY", quantity: "0.00" }] },
  ];
  const snapshot = snapshotFor("Assets:unused");
  snapshot.assets.accounts = assets;
  const { controller, state } = makeController({ balances: async () => snapshot });
  try {
    await controller.activate();
    await flush();
    const initial = assetDistributionView(state());
    assert.equal(initial.mode, "bar");
    assert.deepEqual(initial.total, { commodity: "CNY", quantity: "125000" });
    const bank = initial.positive.find((entry) => entry.account === "Assets:银行:招商银行")!;
    assert.equal(bank.percent, "24");
    assert.equal(initial.positive.length, 4);
    assert.deepEqual(initial.overdrafts.map((entry) => [entry.account, entry.amount.quantity]), [["Assets:透支", "-200"]]);

    controller.setAssetAccountExcluded("Assets:证券", true);
    const filtered = assetDistributionView(state());
    assert.deepEqual(filtered.total, { commodity: "CNY", quantity: "50000" });
    assert.equal(filtered.excludedCount, 1);
    const filteredBank = filtered.positive.find((entry) => entry.account === bank.account)!;
    assert.equal(filteredBank.percent, "60");
    assert.equal(filteredBank.color, bank.color);
    controller.setAssetChartMode("ring");
    assert.deepEqual(assetDistributionView(state()), { ...filtered, mode: "ring" });
    for (const entry of filtered.positive) controller.setAssetAccountExcluded(entry.account, true);
    const overdrawnOnly = assetDistributionView(state());
    assert.deepEqual(overdrawnOnly.total, { commodity: "CNY", quantity: "0" });
    assert.deepEqual(overdrawnOnly.overdrafts, initial.overdrafts);
    for (const entry of overdrawnOnly.accounts) controller.setAssetAccountExcluded(entry.account, true);
    const allExcluded = assetDistributionView(state());
    assert.deepEqual(allExcluded.overdrafts, []);
    assert.equal(allExcluded.excludedCount, assets.length);
    assert.deepEqual(allExcluded.accounts.map((entry) => entry.account), assets.map((entry) => entry.account));
    for (const entry of allExcluded.accounts) controller.setAssetAccountExcluded(entry.account, false);
    assert.deepEqual(assetDistributionView(state()).total, initial.total);
  } finally {
    controller.dispose();
  }
});

test("资产筛选按账本持久化，刷新后纳入新增账户，流水返回保留图形和商品", async () => {
  const bank = "Assets:银行:招商银行";
  const reserve = "Assets:备用:招商银行";
  const storage = memoryStorage();
  const bankSnapshot = snapshotFor(bank);
  bankSnapshot.assets.accounts[0]!.amounts.push({ commodity: "USD", quantity: "2000" });
  const reserveSnapshot = snapshotFor(bank);
  reserveSnapshot.assets.accounts[0]!.amounts = [{ commodity: "USD", quantity: "3000" }];
  const options = {
    candidates: [candidate("w1"), candidate("w2")],
    balances: async (workspaceId: string) => workspaceId === "w1" ? bankSnapshot : reserveSnapshot,
    transactions: async () => pageFor([]),
    storage,
  };

  const original = makeController(options);
  try {
    await original.controller.activate();
    await original.controller.select("w1");
    await flush();
    const view = assetDistributionView(original.state());
    assert.equal(view.commodity, "CNY");
    assert.deepEqual(view.commodityOptions, ["CNY", "USD"]);
    original.controller.setAssetAccountExcluded(bank, true);
  } finally {
    original.controller.dispose();
  }

  bankSnapshot.assets.accounts.push({ account: reserve, amounts: [{ commodity: "USD", quantity: "2000" }] });
  const restored = makeController(options);
  try {
    await restored.controller.activate();
    await flush();
    restored.controller.setAssetCommodity("USD");
    restored.controller.setAssetChartMode("ring");
    const configured = assetDistributionView(restored.state());
    assert.equal(configured.excludedCount, 1);
    assert.deepEqual(configured.total, { commodity: "USD", quantity: "2000" });
    assert.deepEqual(configured.positive.map((entry) => entry.account), [reserve]);

    restored.controller.openTransactionsForAccount(reserve);
    assert.deepEqual(restored.transactionQueries(), [{ workspaceId: "w1", begin: "2026-07-29", end: "2026-08-27", page: 1, account: reserve }]);
    await restored.controller.showOverview();
    assert.deepEqual(assetDistributionView(restored.state()), configured);

    await restored.controller.select("w2");
    await flush();
    const other = assetDistributionView(restored.state());
    assert.equal(other.excludedCount, 0);
    assert.deepEqual(other.commodityOptions, ["USD"]);
    assert.deepEqual(other.total, { commodity: "USD", quantity: "3000" });
  } finally {
    restored.controller.dispose();
  }
});

test("支出类目按真实账户聚合并在往返明细后恢复总览", async (t) => {
  const family = "Expenses:C-家庭";
  const food = family + ":C-食品";
  const commission = "Expenses:C-交易-佣金";
  const bank = "Assets:C-银行卡";
  const asOf = "2026-08-27";
  const month = "2026-07";
  const expenseAmount = { commodity: "USD", quantity: "32.25" };
  const refundAmount = { commodity: "USD", quantity: "-2.25" };
  const refund = {
    date: "2026-08-03", flag: "*", payee: null, narration: "食品退款", tags: [], links: [],
    metadata: { "moneypal-refund": true }, postings: [],
  };
  let detailQuery: MonthlySpendQuery | undefined;
  let detailSignal: AbortSignal | undefined;
  let resolveDetail: ((result: MonthlySpend) => void) | undefined;
  const h = makeController({
    balances: async (workspaceId) => snapshotFor(workspaceId),
    transactions: async () => ({ transactions: [refund], hasMore: false, commodityOptions: ["USD"] }),
    monthlySpend: async (_workspaceId, query, signal) => {
      if ("detail" in query) {
        detailQuery = query;
        detailSignal = signal;
        return new Promise((resolve) => { resolveDetail = resolve; });
      }
      return {
        ...emptySpend(query), months: ["2026-08", month],
        accounts: [
          { account: family, amounts: [{ commodity: "USD", quantity: "10" }] },
          { account: food, amounts: [{ commodity: "USD", quantity: "30" }] },
          { account: commission, amounts: [expenseAmount] },
        ],
      };
    },
  });
  t.after(() => h.controller.dispose());
  await h.controller.activate();
  h.controller.openTransactionsForAccount(bank);
  await flush();
  await h.controller.showOverview();
  h.controller.setSpendMonth(month);
  await flush();
  h.controller.setSpendCommodity("USD");

  const tree = spendCategoryTree(h.state().monthlySpend?.result, "USD");
  assert.deepEqual(new Map(tree.map(({ account, total, direct, children }) => [
    account, [total.quantity, direct?.quantity, children.map((child) => child.account)],
  ])), new Map([[commission, ["32.25", "32.25", []]], [family, ["40", "10", [food]]]]));

  h.controller.toggleSpendCategory(family);
  h.controller.openSpendCategory(food, "USD", 182);
  assert.deepEqual(detailQuery, { detail: { account: food, commodity: "USD", page: 1 }, month, asOf });
  const detail = { ...emptySpend({ month, asOf }), detail: [{ transaction: refund, attributedDate: "2026-07-20", amount: refundAmount }] };
  resolveDetail!(detail);
  await flush();
  assert.deepEqual(h.state().transactions?.spendRows, detail.detail);
  assert.equal(h.transactionQueries().length, 1);

  await h.controller.showOverview();
  assert.equal(h.state().monthlySpend?.month, month);
  assert.equal(h.state().monthlySpend?.commodity, "USD");
  assert.deepEqual(h.state().expandedSpendAccounts, [family]);
  assert.deepEqual(h.state().spendOverviewPosition, { account: food, top: 182 });

  h.controller.openSpendCategory(food, "USD", 182);
  await h.controller.showOverview();
  assert.equal(detailSignal?.aborted, true);
  resolveDetail!(detail);
  await flush();
  await h.controller.showTransactions();
  assert.equal(h.state().transactions?.account, bank);
  assert.deepEqual(h.state().transactions?.transactions, [refund]);
  assert.equal(h.transactionQueries().length, 1);
});

test("支出类目每页最多显示 50 笔并保留本页的退款归属", async (t) => {
  const account = "Expenses:C-餐饮";
  const commodity = "CNY";
  const detail = Array.from({ length: 120 }, (_, index) => ({
    transaction: txFor(`交易 ${index + 1}`),
    amount: { commodity, quantity: index === 50 ? "-9.50" : "12.50" },
    attributedDate: index === 50 ? "2026-08-01" : "2026-08-20",
  }));
  const harness = makeController({
    balances: async () => snapshotFor("Assets:C-现金"),
    monthlySpend: async (_workspaceId, query) => ({
      ...emptySpend(query),
      ...(query.detail?.page === 2
        ? { detail: detail.slice(50, 100), detailMatchedCount: detail.length }
        : { detail: query.detail ? detail : undefined }),
    }),
  });
  t.after(() => harness.controller.dispose());
  await harness.controller.activate();
  await flush();
  harness.controller.openSpendCategory(account, commodity, 0);

  const checkPage = async (page: number, start: number, end: number) => {
    await flush();
    const view = harness.state().transactions!;
    assert.equal(view.page, page);
    assert.equal(view.matchedCount, detail.length);
    assert.equal(view.hasMore, end < detail.length);
    assert.deepEqual(view.transactions, detail.slice(start, end).map(({ transaction }) => transaction));
    assert.deepEqual(view.spendRows, detail.slice(start, end));
  };
  await checkPage(1, 0, 50);
  harness.controller.nextTransactionsPage();
  await checkPage(2, 50, 100);
  harness.controller.selectTransaction(0);
  const selected = harness.state().transactions!;
  assert.equal(selected.transactions[selected.selected!], detail[50]!.transaction);
  assert.equal(selected.spendRows?.[selected.selected!]?.attributedDate, "2026-08-01");
  harness.controller.nextTransactionsPage();
  await checkPage(3, 100, 120);
  harness.controller.previousTransactionsPage();
  await checkPage(2, 50, 100);
  await harness.controller.refreshTransactions();
  await checkPage(1, 0, 50);
});

test("支出类目占比按正净额合计计算，零额与负额类目保留金额", () => {
  const node = (account: string, quantity: string): SpendCategoryNode =>
    ({ account, name: account.split(":").slice(-1)[0]!, total: { commodity: "CNY", quantity }, children: [] });
  const nodes = [
    node("Expenses:C-餐饮", "300"),
    node("Expenses:C-交通", "100"),
    node("Expenses:C-服饰", "-80"),
    node("Expenses:C-零花", "0"),
  ];
  const chart = spendCategoryChart(nodes, "CNY");
  assert.deepEqual(chart.positiveTotal, { commodity: "CNY", quantity: "400" });
  assert.deepEqual(chart.entries.slice(0, 2).map(({ percent }) => percent), ["75", "25"]);
  const negative = chart.entries.find((entry) => entry.account === "Expenses:C-服饰")!;
  const zero = chart.entries.find((entry) => entry.account === "Expenses:C-零花")!;
  assert.deepEqual(negative.amount, { commodity: "CNY", quantity: "-80" }, "负额类目保留精确金额与流水入口");
  assert.equal(negative.percent, undefined, "负额类目不显示占比（图例显示「—」）");
  assert.equal(zero.percent, undefined);
  assert.equal(chart.hasNonPositive, true, "存在负额或零额类目时说明占比口径");

  const allNegative = spendCategoryChart([node("Expenses:C-服饰", "-80"), node("Expenses:C-零花", "0")], "CNY");
  assert.equal(allNegative.positiveTotal, undefined, "没有正净额时没有比例条分母");
  assert.equal(allNegative.hasNonPositive, true);
});

test("支出类目分母说明判定：分母与净支出金额不同时需携带金额，相等或缺一沿用原说明", () => {
  const amount = (quantity: string, commodity = "CNY") => ({ commodity, quantity });
  assert.equal(spendChartDenominatorDiffers(amount("400"), amount("320")), true,
    "有负净额类目时正净额合计大于净支出，说明须携带分母金额供同区域核对");
  assert.equal(spendChartDenominatorDiffers(amount("400.00"), amount("400")), false, "数值相等时精度差异不算不同");
  assert.equal(spendChartDenominatorDiffers(undefined, amount("320")), false, "缺正净额合计时安全回退");
  assert.equal(spendChartDenominatorDiffers(amount("400"), undefined), false, "缺净支出时安全回退");
  assert.equal(spendChartDenominatorDiffers(amount("400"), amount("400", "USD")), false, "商品不同不比较");
});

test("双指标摘要的支出指标：比较标签按月份选择，商品与资产图互不影响，失败状态可区分", async (t) => {
    const queries: MonthlySpendQuery[] = [];
    const assetSnapshot = () => {
      const snap = snapshotFor("Assets:银行");
      snap.assets.accounts[0]!.amounts.push({ commodity: "USD", quantity: "500" });
      return snap;
    };
  const h = makeController({
    balances: async () => assetSnapshot(),
    monthlySpend: async (_workspaceId, query) => {
      queries.push(query);
      if (query.periodEnd) return { ...emptySpend(query), totals: [{ commodity: "CNY", quantity: "4500" }] };
      if (query.month === "2026-10") return { ...emptySpend(query), end: "2026-10-31", totals: [{ commodity: "CNY", quantity: "5200" }] };
      const cny = { commodity: "CNY", quantity: "4800" };
      return { ...emptySpend(query), months: ["2026-11", "2026-10"],
        accounts: [{ account: "Expenses:C-餐饮", amounts: [cny, { commodity: "USD", quantity: "120" }] }],
        totals: [cny, { commodity: "USD", quantity: "120" }] };
    },
  });
  t.after(() => h.controller.dispose());
  h.clock.set(new Date(2026, 10, 26, 12));
  await h.controller.activate();
  await flush();

  const current = monthlySpendView(h.state());
  assert.ok(current);
  assert.equal(current.month, "2026-11");
  assert.deepEqual(current.commodities, ["CNY", "USD"]);
  assert.deepEqual(current.total, { commodity: "CNY", quantity: "4800" });
  // 标签由所选月份唯一决定，不依赖上期数据是否就绪；比较数据本身不再重复携带标签。
  assert.equal(current.comparisonLabelKey, "comparison.spend.current");
  assert.equal(current.loading, false);
  assert.equal(current.error, undefined);
  assert.deepEqual(current.comparison, {
    difference: { commodity: "CNY", quantity: "300" },
    percent: "+6.7",
    currentPeriod: { begin: "2026-11-01", end: "2026-11-26", amount: { commodity: "CNY", quantity: "4800" } },
    previousPeriod: { begin: "2026-10-01", end: "2026-10-26", amount: { commodity: "CNY", quantity: "4500" } },
  });

  // 汇总视图的商品跟随支出选择，不影响资产图商品；资产切币也不改写支出商品。
  h.controller.setSpendCommodity("USD");
  h.controller.setAssetCommodity("USD");
  assert.equal(assetDistributionView(h.state()).commodity, "USD");
  const dollars = monthlySpendView(h.state());
  assert.deepEqual(dollars?.total, { commodity: "USD", quantity: "120" });
  assert.equal(dollars?.comparison?.difference.commodity, "USD");

  // 历史月份用「较上月」，两期为两个完整自然月；读取中标签已经成立，不等到比较数据就绪。
  h.controller.setSpendMonth("2026-10");
  assert.equal(monthlySpendView(h.state())?.comparisonLabelKey, "comparison.spend.historical");
  assert.equal(monthlySpendView(h.state())?.comparison, undefined);
  await flush();
  const historical = monthlySpendView(h.state());
  assert.equal(historical?.comparisonLabelKey, "comparison.spend.historical");
  assert.deepEqual(historical?.comparison?.currentPeriod, { begin: "2026-10-01", end: "2026-10-31", amount: { commodity: "CNY", quantity: "5200" } });
  assert.deepEqual(historical?.comparison?.previousPeriod, { begin: "2026-09-01", end: "2026-09-30", amount: { commodity: "CNY", quantity: "4500" } });
});

test("支出摘要失败与迟到状态：上期单独失败不影响本期，同月刷新失败保留旧结果，换月失败呈现不可用", async (t) => {
  const queries: MonthlySpendQuery[] = [];
  let releaseBaseline: ((spend: MonthlySpend) => void) | undefined;
  const h = makeController({
    balances: async () => snapshotFor("Assets:银行"),
    monthlySpend: async (_workspaceId, query) => {
      queries.push(query);
      if (query.periodEnd) {
        if (queries.length === 2) throw new Error("上期读取失败");
        return new Promise((resolve) => { releaseBaseline = resolve; });
      }
      if (queries.length === 4) throw new Error("整月读取失败");
      if (queries.length === 5) throw new Error("换月读取失败");
      const total = [{ commodity: "CNY", quantity: "4800" }];
      return { ...emptySpend(query), months: ["2026-11", "2026-10"], accounts: [{ account: "Expenses:C-餐饮", amounts: total }], totals: total };
    },
  });
  t.after(() => h.controller.dispose());
  h.clock.set(new Date(2026, 10, 26, 12));
  await h.controller.activate();
  await flush();

  // 上期单独失败：本期金额保留，比较缺失但不混淆为「上期为零」。
  const noBaseline = monthlySpendView(h.state());
  assert.deepEqual(noBaseline?.total, { commodity: "CNY", quantity: "4800" });
  assert.equal(noBaseline?.comparison, undefined);
  assert.equal(noBaseline?.comparisonLoading, false);
  assert.equal(noBaseline?.error, undefined);
  h.controller.retrySpendComparison();
  assert.equal(monthlySpendView(h.state())?.comparisonLoading, true);
  releaseBaseline!({ ...emptySpend(queries[queries.length - 1]!), totals: [{ commodity: "CNY", quantity: "4500" }] });
  await flush();
  assert.deepEqual(monthlySpendView(h.state())?.comparison?.previousPeriod, { begin: "2026-10-01", end: "2026-10-26", amount: { commodity: "CNY", quantity: "4500" } });

  // 同月刷新失败：旧结果保留并可标明更新时间（stale）。
  await h.controller.refreshMonthlySpend();
  const stale = monthlySpendView(h.state());
  assert.equal(stale?.error, "暂时无法读取月度支出，请重试。");
  assert.equal(stale?.stale, true);
  assert.deepEqual(stale?.total, { commodity: "CNY", quantity: "4800" });
  assert.ok(stale?.refreshedAt);
  // 旧结果保留时标签与本期金额仍可用：界面据此呈现「上期数据不可用」与重试，而不是整块消失。
  assert.equal(stale?.comparisonLabelKey, "comparison.spend.current");

  // 换月失败且该月从未成功：不可用状态，无旧数据可保留。
  h.controller.setSpendMonth("2026-10");
  await flush();
  const failed = monthlySpendView(h.state());
  assert.equal(failed?.month, "2026-10");
  assert.equal(failed?.error, "暂时无法读取月度支出，请重试。");
  assert.equal(failed?.stale, false);
  assert.equal(failed?.total, undefined);
});

test("资产图例按完整行宽判断是否能与图并排", () => {
  // 599px 是绘图区宽度。面板断点由 CSS 判定。
  assert.equal(assetLegendLayout(599, 259), "beside");
  assert.equal(assetLegendLayout(599, 260), "beside");
  assert.equal(assetLegendLayout(599, 261), "below");
  assert.equal(assetLegendLayout(700, 261), "beside");
});

test("图例排布同步是幂等布局状态：值不变时不重复通知", (t) => {
  const h = makeController({ candidates: [candidate("w1")] });
  t.after(() => h.controller.dispose());
  let emissions = 0;
  const unsubscribe = h.controller.subscribe(() => { emissions += 1; });
  assert.equal(h.state().legendBelow, false);
  h.controller.setLegendBelow(true);
  assert.equal(h.state().legendBelow, true);
  const afterChange = emissions;
  // 值不变时不发通知：ResizeObserver 的重复回调不得引发渲染循环。
  h.controller.setLegendBelow(true);
  assert.equal(emissions, afterChange);
  h.controller.setLegendBelow(false);
  assert.equal(h.state().legendBelow, false);
  unsubscribe();
});

test("退款确认命令可直接提交给 DSH，只携带解析契约的参数，未就绪时不生成", () => {
  const allocations = [{ account: "Expenses:C-服饰", commodity: "CNY", quantity: "-80" }];
  const snapshot = "b".repeat(64);
  const command = refundConfirmCommand({
    workspaceId: "w-1", asOf: "2026-11-26", refundId: "1".repeat(64), purchaseId: "2".repeat(64),
    allocations, snapshot,
  });
  // 用户粘贴的是完整命令，而 DSH 传给 handler 的只是不含命令名的 JSON 参数。
  assert.ok(command?.startsWith("/moneypal-refund "));
  assert.deepEqual(JSON.parse(command!.slice("/moneypal-refund ".length)), {
    workspaceId: "w-1", asOf: "2026-11-26", refundId: "1".repeat(64), purchaseId: "2".repeat(64),
    allocations: [{ account: "Expenses:C-服饰", commodity: "CNY", quantity: "-80" }], snapshot,
  });

  const base = { workspaceId: "w-1", asOf: "2026-11-26", refundId: "1".repeat(64), purchaseId: "2".repeat(64), allocations, snapshot };
  for (const missing of [
    { ...base, workspaceId: undefined },
    { ...base, asOf: undefined },
    { ...base, refundId: undefined },
    { ...base, purchaseId: undefined },
    { ...base, allocations: [] },
    { ...base, snapshot: undefined },
  ] as Array<Parameters<typeof refundConfirmCommand>[0]>) {
    assert.equal(refundConfirmCommand(missing), undefined);
  }
});
