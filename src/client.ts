import type { BalanceAccount, BalanceSnapshot } from "./balance.js";
// 候选类型以 ledger-registry 为单一来源；本文件只作类型引用（bundle 由本文件单独转译，type-only import 不产生运行时依赖）。
import type { LedgerCandidate } from "./ledger-registry.js";
// 资金明细读取结果以 transactions 为单一来源；同为 type-only 引用，bundle 转译后不产生运行时依赖。
import type { LedgerTransactionsPage, TransactionType } from "./transactions.js";
// 资金明细 DTO 以 finance/types 为单一来源；同为 type-only 引用，bundle 转译后不产生运行时依赖。
import type { MoneyAmount, MonthlySpend, MonthlySpendPeriod, MonthlySpendQuery, MonthlySpendSummary, PendingRefundPage, PendingRefundPageQuery, RefundAllocation, RefundPreview, RefundPreviewQuery, RegisterPosting, RegisterTransaction, SpendCategory, SpendTransaction } from "./finance/types.js";

/** @deprecated 旧会话余额抽屉类型。 */
export type Capability = "unknown" | "candidate" | "ordinary";
/** @deprecated 旧会话余额抽屉类型。 */
export interface BalanceRpc { capability(sessionId: string, signal: AbortSignal): Promise<boolean>; balances(sessionId: string, asOf: string, signal: AbortSignal): Promise<BalanceSnapshot>; }
/** @deprecated 旧会话余额抽屉类型。 */
export interface BalanceControllerState { sessionId?: string; presetId?: string; compact: boolean; capability: Capability; open: boolean; snapshot?: BalanceSnapshot; refreshedAt?: number; stale: boolean; loading: boolean; error?: string; probeError?: string; }
/** @deprecated 旧会话余额抽屉类型。 */
export interface BalanceControllerOptions { rpc: BalanceRpc; now?: () => Date; visible?: () => boolean; schedule?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>; cancel?: (timer: ReturnType<typeof setTimeout>) => void; storage?: Pick<Storage, "getItem" | "setItem">; }
/** @deprecated 旧会话余额抽屉类型。 */
export interface PreviewEntry { account: BalanceAccount; liability: boolean; }
/** @deprecated 旧会话余额抽屉类型。 */
export type FooterDot = "neutral" | "warning" | "success";
/** @deprecated 旧会话余额抽屉类型。 */
export interface FooterStatus { key: string; dot: FooterDot; }
/** @deprecated 旧会话余额抽屉实例类型（保留 main 分支的构造签名）；DSH bundle 已改用 AccountsController。 */
export declare class BalanceController {
  constructor(options: BalanceControllerOptions);
  readonly state: BalanceControllerState;
  subscribe(listener: (state: BalanceControllerState) => void): () => void;
  setSession(sessionId?: string, presetId?: string, compact?: boolean): Promise<void>;
  probe(): Promise<void>;
  refresh(): Promise<void>;
  toggle(open?: boolean): Promise<void>;
  retry(): Promise<void>;
  visibleChanged(): void;
  dispose(): void;
}
/** @deprecated 旧会话余额抽屉辅助函数声明（保留 main 分支签名）。 */
export declare function selectMainSessionId(sessions: { byId: Record<string, { id: string; retainedBy?: { mainView?: number } }> }): string | undefined;
/** @deprecated 旧会话余额抽屉辅助函数声明（保留 main 分支签名）。 */
export declare function selectSessionPreset(sessions: { byId: Record<string, { projectionValues?: { agentPreset?: unknown } }> }, sessionId?: string): string | undefined;
/** @deprecated 旧会话余额抽屉页脚状态判定声明（保留 main 分支签名）。 */
export declare function footerStatus(state: Pick<BalanceControllerState, "error" | "probeError" | "loading" | "stale" | "snapshot">): FooterStatus;
/** @deprecated 旧会话余额抽屉概览预览选择声明（保留 main 分支签名）。 */
export declare function selectPreviewAccounts(snapshot: BalanceSnapshot): PreviewEntry[];

export class BalanceClientError extends Error {
  constructor(public readonly code: string, message: string) { super(message); this.name = "BalanceClientError"; }
}

/** DSH rpc-host 对非 owner 请求的 owner 专用精确 /api 路由以 HTTP 403 短路拒绝（不带 RPC 信封）。
 * 0.2.x 宿主 asar 实证（0.2.1-rc.2 已核对、0.2.2-rc.5 复核）：connection.rpc.call 把非 2xx 响应抛出为
 * 纯 Error，message 形如 "transport failure for /api/…: HTTP <status>"，没有结构化状态字段。
 * 识别时优先读取错误对象的结构化状态字段（status/statusCode，为宿主未来版本预留；仅在字段为数字时视为权威），
 * 无结构化信号时回退到消息中的状态码。仅 403 是宿主的显式拒绝访问，bundle 据此映射为 workspace_access_denied：
 * 控制器把它与 workspace_not_registered 同等清空余额。其余传输失败（含 401 未认证与 5xx 宿主故障）不视为拒绝，
 * 仍走通用可重试路径，不等同于登记移除。 */
export function rpcAccessDenied(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const status = (error as { status?: unknown }).status ?? (error as { statusCode?: unknown }).statusCode;
  if (typeof status === "number") return status === 403;
  return /HTTP 403\b/u.test(error.message);
}

function safeMessage(error: unknown): string { return error instanceof BalanceClientError && error.message ? error.message : "暂时无法读取账户余额，请重试。"; }

export function localDate(value: Date): string { const year = value.getFullYear(); const month = String(value.getMonth() + 1).padStart(2, "0"); const day = String(value.getDate()).padStart(2, "0"); return `${year}-${month}-${day}`; }

/** 资金明细默认区间：浏览器本地今天（含）与前 29 个日历日，共 30 天；两端均为 UI 含端日期，
 * 引擎的排他次日边界由宿主转换。 */
export function defaultTransactionRange(now: Date): { begin: string; end: string } {
  return { begin: localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29)), end: localDate(now) };
}
/** 资金明细月份只查询已到达的日期，本月截止当天，历史月包含月末。 */
export function transactionMonthRange(month: string, today: string): { begin: string; end: string } | undefined {
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/u.test(month) || month > today.slice(0, 7)) return undefined;
  const begin = month + "-01";
  if (!isValidTransactionRange(begin, begin)) return undefined;
  if (month === today.slice(0, 7)) return { begin, end: today };
  const end = new Date(begin + "T00:00:00Z");
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { begin, end: end.toISOString().slice(0, 10) };
}

export function shiftTransactionMonth(month: string, offset: number): string {
  const date = new Date(month + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export interface FormattedAmount { value: string; currency: string; negative: boolean; }

const integerFormatters = new Map<string, Intl.NumberFormat>();
const decimalSeparators = new Map<string, string>();

/** 整数部分分组格式化器按 locale 缓存：分组是展示习惯，与账本数值无关。 */
function integerGrouping(locale: string): Intl.NumberFormat {
  let formatter = integerFormatters.get(locale);
  if (!formatter) { formatter = new Intl.NumberFormat(locale, { useGrouping: true, maximumFractionDigits: 0 }); integerFormatters.set(locale, formatter); }
  return formatter;
}

/** 小数分隔符取自同 locale 的常量 1.1，不含账本数据。 */
function decimalSeparator(locale: string): string {
  let separator = decimalSeparators.get(locale);
  if (!separator) {
    separator = new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === "decimal")?.value ?? ".";
    decimalSeparators.set(locale, separator);
  }
  return separator;
}

/** 拆分数值与币种，供界面分别排版；字符串保持账本精度，不经过浮点数。
 * 整数部分经 BigInt 与 Intl 分组（支持任意位数），小数部分原样保留全部尾随零；locale 仅影响分组与分隔符。 */
export function formatAmountParts(amount: { commodity: string; quantity: string }, negate = false, locale = "zh-CN"): FormattedAmount {
  const [integerPart, fraction = ""] = amount.quantity.replace(/^-?/u, "").split(".");
  const negative = amount.quantity.startsWith("-") !== negate;
  const integer = integerGrouping(locale).format(BigInt(integerPart || "0"));
  return { value: `${negative ? "-" : ""}${integer}${fraction ? `${decimalSeparator(locale)}${fraction}` : ""}`, currency: amount.commodity, negative };
}

export function formatAmount(amount: { commodity: string; quantity: string }, negate = false, locale = "zh-CN"): string {
  const parts = formatAmountParts(amount, negate, locale);
  return `${parts.value} ${parts.currency}`;
}

/* ═══ 独立账户页（ADR-0006）：候选加载、选择规则与余额/流水请求隔离 ═══ */

/** 资金明细读取结果（与宿主 ledger-transactions 的领域载荷一致，宿主已按筛选排序并切片）：
 * 单一来源在 src/transactions.ts，这里仅作 type-only 再导出，转译后不产生运行时依赖。 */
export type { LedgerTransactionsPage };

/** 资金明细查询：区间为 UI 含端日期（begin 含、end 含），筛选可组合，page 为 1 起正整数。
 * 精确账户、商品、搜索与页码由宿主应用（引擎只按日期区间读取）。 */
export interface TransactionsQuery {
  begin: string;
  end: string;
  page: number;
  account?: string;
  commodity?: string;
  search?: string;
  kind?: TransactionType;
  expenseAccount?: string;
  compareMonth?: boolean;
}

/** 独立账户页通过登记的工作区读取余额、支出和资金明细。 */
export interface LedgerRpc {
  candidates(signal: AbortSignal): Promise<{ candidates: LedgerCandidate[] }>;
  balances(workspaceId: string, asOf: string, signal: AbortSignal): Promise<BalanceSnapshot>;
  monthlySpend(workspaceId: string, query: MonthlySpendQuery, signal: AbortSignal): Promise<MonthlySpend>;
  monthlySpendSummary(workspaceId: string, query: MonthlySpendPeriod, signal: AbortSignal): Promise<MonthlySpendSummary>;
  pendingRefundPage(workspaceId: string, query: PendingRefundPageQuery, signal: AbortSignal): Promise<PendingRefundPage>;
  /** 资金明细：按工作区读取 UI 含端日期区间（begin 含、end 含）内的指定页。 */
  transactions(workspaceId: string, query: TransactionsQuery, signal: AbortSignal): Promise<LedgerTransactionsPage>;
  /** 退款预览：按工作区读取退款归属（选择原消费、分配与就绪快照）；撤权处理与余额刷新一致。 */
  refundPreview?(workspaceId: string, query: RefundPreviewQuery, signal: AbortSignal): Promise<RefundPreview>;
}

/** 类目明细的归属上下文：从账户总览进入资金明细时携带的查询上下文——
 * 费用账户、商品与归属月份（月份 + 整月支出读取的事实截止日）。 */
export interface SpendCategoryView extends SpendCategory {
  /** 归属月份（YYYY-MM）。 */
  month: string;
  /** 事实截止日（YYYY-MM-DD）。 */
  asOf: string;
}

/** 资金明细页签状态：区间（UI 含端日期）、筛选、页码、流水与选中交易留在面板内存；
 * 换账本或撤销时整体清空，返回账户总览再回来时保留。 */
export interface TransactionsViewState {
  begin: string;
  end: string;
  /** 当前页码（1 起正整数）。 */
  page: number;
  /** 精确账户筛选；undefined = 全部账户。 */
  account?: string;
  /** 商品筛选；undefined = 全部商品。 */
  commodity?: string;
  /** 关键字搜索；undefined = 无关键字。 */
  search?: string;
  transactions: RegisterTransaction[];
  hasMore: boolean;
  /** 商品选项：宿主按同日期与账户范围返回（商品与搜索筛选之前），升序排列。 */
  commodityOptions: string[];
  loading: boolean;
  refreshedAt?: number;
  error?: string;
  /** 起止日期被本地预检拒绝（反向、不完整或非法）：保留原数据并提示修改，不发起请求。 */
  rangeInvalid?: boolean;
  /** 选中交易在当前列表中的下标；undefined 表示未选中。 */
  selected?: number;
  /** 选中交易内当前聚焦的分流分支（分录序号）；undefined 表示未选中或交易无分流图（换汇/证券/全零）。 */
  branch?: number;
  /** 窄屏详情屏是否打开：窄屏（≤767px）选中交易进入详情屏，返回时关闭但保留选中；
   * 宽屏同屏两栏，此值无效果。任何读取/筛选/翻页/换账本/撤销都回到列表屏。 */
  detailOpen?: boolean;
  /** 打开详情屏前的列表滚动位置：返回时恢复同一位置（窄屏逐屏切换用；宽屏同屏不消费）。 */
  listScroll?: number;
  /** 类目明细视图（从支出类目进入）：携带归属月份与事实截止日，读取走类目明细查询。 */
  spendCategory?: SpendCategoryView;
  spendRows?: SpendTransaction[];
  period?: string;
  kind?: TransactionType;
  expenseAccount?: string;
  analysisOpen?: boolean;
  accountOptions?: LedgerTransactionsPage["accountOptions"];
  matchedCount?: number;
  summary?: LedgerTransactionsPage["summary"];
  daily?: LedgerTransactionsPage["daily"];
  rows?: LedgerTransactionsPage["rows"];
}

export interface MonthlySpendViewState {
  month: string;
  months: string[];
  selectedMonth?: string;
  commodity?: string;
  result?: MonthlySpendSummary;
  baseline?: SpendBaselineState;
  pendingRefunds?: PendingRefundsViewState;
  refreshedAt?: number;
  loading: boolean;
  error?: string;
}

export interface PendingRefundsViewState {
  page: number;
  loading: boolean;
  result?: PendingRefundPage;
  error?: boolean;
}

interface SpendBaselineState {
  loading: boolean;
  period?: Pick<MonthlySpend, "begin" | "end" | "totals">;
}

export type AccountsTab = "overview" | "transactions";

export type AssetChartMode = "bar" | "map" | "ring";

export interface AssetDistributionState {
  mode: AssetChartMode;
  commodity?: string;
  excludedAccounts: readonly string[];
}

interface AssetBaselineState {
  asOf: string;
  snapshot?: BalanceSnapshot;
  loading: boolean;
}

export interface AccountsControllerState {
  /** undefined = 尚未取得候选结果；[] = 已取得但零候选。 */
  candidates?: LedgerCandidate[];
  candidatesLoading: boolean;
  /** 候选查询失败（可重试）；已有选择时仅记录，不阻断余额查询。 */
  candidatesError?: string;
  /** 当前选中的工作区 ID；undefined 表示工作区检查中、失败或没有可用账本。 */
  selection?: string;
  selectionTitle?: string;
  /** 当前选择是否为自动选择：仅本次页面运行期有效，不持久化；手动选择（含重载恢复）为 false。 */
  autoSelected: boolean;
  /** 当前页签：默认账户总览；两个页签共用所选账本与顶部选择器。 */
  tab: AccountsTab;
  assetDistribution?: AssetDistributionState;
  assetBaseline?: AssetBaselineState;
  /** 资金明细页签状态；undefined 表示尚未进入或已被清空（换账本/撤销）。 */
  transactions?: TransactionsViewState;
  monthlySpend?: MonthlySpendViewState;
  expandedSpendAccounts?: readonly string[];
  spendOverviewPosition?: { account: string; top: number };
  /** 面板是否处于窄屏（内容宽度 <768px，与 client.css 工作区容器断点一致）：由 bundle 经
   * ResizeObserver 按面板容器宽度同步，与浏览器视口无关——桌面分屏收窄面板同样进入窄屏流程。
   * 窄屏选中交易打开详情屏；宽屏同屏两栏（列表 + 详情）。跨断点只更新此标志，明细状态全部保留。 */
  narrow: boolean;
  /** 600–<1024 资产图例是否排在图下：bundle 按容器宽度与图例内容实测同步（判定在 assetLegendLayout）。
   * 与 narrow 同为持续同步的布局状态，不随选择切换重置；两端断点外此值不影响布局。 */
  legendBelow: boolean;
  snapshot?: BalanceSnapshot;
  refreshedAt?: number;
  stale: boolean;
  loading: boolean;
  error?: string;
}

export interface AccountsControllerOptions {
  rpc: LedgerRpc;
  now?: () => Date;
  visible?: () => boolean;
  storage?: Pick<Storage, "getItem" | "setItem">;
}

const WORKSPACE_KEY = "dsh-moneypal.accounts-workspace";
const ASSET_EXCLUSIONS_KEY = "dsh-moneypal.asset-exclusions.";
/** 宿主确认登记已删除或明确拒绝访问的错误码：与撤销登记同等处理——立即清空快照与选择并等待用户重新选择
 * （spec「首次选择与异常状态」5）。其余错误（连接、候选整体失败、目录离线、布局与运行时）一律保留选择。 */
const REVOKE_CODES: ReadonlySet<string> = new Set(["workspace_not_registered", "workspace_access_denied"]);

/** 独立账户页控制器：候选加载、选择规则、余额请求隔离与刷新全部集中在此处；React 只订阅此状态。
 * 进页、切换账本或手动刷新时读取，不做定时轮询。离开面板或隐藏标签时取消在途请求；
 * 标签重新可见时保留已有结果，只补读尚未加载的数据。 */
export class AccountsController {
  #state: AccountsControllerState = { candidatesLoading: false, autoSelected: false, stale: false, loading: false, tab: "overview", narrow: false, legendBelow: false };
  #listeners = new Set<(state: AccountsControllerState) => void>();
  #candidatesRequest: AbortController | undefined;
  #balanceRequest: AbortController | undefined;
  /** 同一时间至多一个有效余额请求；被替换、完成或清空时复位。 */
  #balanceInFlight = false;
  #assetBaselineRequest?: AbortController;
  #assetExclusions = new Map<string, readonly string[]>();
  #transactionsRequest: AbortController | undefined;
  #ordinaryTransactions: TransactionsViewState | undefined;
  #monthlySpendRequest: AbortController | undefined;
  #spendBaselineRequest: AbortController | undefined;
  #pendingRefundPageRequest: AbortController | undefined;
  /** 退款预览请求：同一时间至多一个；被替换、清空或撤销时取消。 */
  #refundPreviewRequest: AbortController | undefined;
  #disposed = false;
  /** 面板当前是否激活：由 activate/deactivate 维护，刷新的前置条件。 */
  #active = false;
  /** 同一轮自动回退中已失效的工作区。重新打开、恢复可见或手动重试时清空。 */
  #unavailableWorkspaceIds = new Set<string>();
  #rpc: LedgerRpc; #now: () => Date; #visible: () => boolean; #storage?: Pick<Storage, "getItem" | "setItem">;

  constructor(options: AccountsControllerOptions) {
    this.#rpc = options.rpc;
    this.#now = options.now ?? (() => new Date());
    this.#visible = options.visible ?? (() => document.visibilityState === "visible");
    this.#storage = options.storage;
  }

  get state(): AccountsControllerState { return this.#state; }
  subscribe(listener: (state: AccountsControllerState) => void): () => void { this.#listeners.add(listener); listener(this.#state); return () => { this.#listeners.delete(listener); }; }

  /** 页面激活（首次挂载或返回面板）：重取候选并按规则校验选择，再刷新所选账本余额。
   * 余额刷新为后台进行（void），页面挂载点无需等待；迟到的候选/余额结果按各自请求与当前选择丢弃。 */
  async activate(): Promise<void> {
    if (this.#disposed) return;
    if (!this.#candidatesRequest) this.#unavailableWorkspaceIds.clear();
    this.#active = true;
    await this.#checkCandidates(true);
    this.#resumeTransactions();
  }

  /** 回到面板时资金明细页签处于打开但尚无数据（上次在途读取被离开面板取消）：补一次读取。
   * 其余情况（已有数据、失败、无流水）保留面板内存状态，由手动刷新触发重读。 */
  #resumeTransactions(): void {
    const view = this.#state.transactions;
    if (this.#state.tab === "transactions" && this.#state.selection && view && !view.loading && !view.error && !view.transactions.length) {
      void this.#loadTransactions();
    }
  }

  /** 面板失活（宿主卸载独立页组件）：取消在途请求；同一账本的快照保留在页面内存，
   * 返回面板时由 activate 重新检查。失活后 refresh 不再发起新请求，在途响应按失效丢弃。 */
  deactivate(): void {
    if (this.#disposed) return;
    this.#active = false;
    this.#stopPageActivity();
  }

  /** 标签恢复可见时不刷新已加载的账本，避免打断退款操作；只补读首次加载/空状态或被取消的子视图。 */
  visibleChanged(): void {
    if (this.#disposed) return;
    if (!this.#visible()) { this.#stopPageActivity(); return; }
    if (!this.#active) return;
    if (!this.#state.snapshot) {
      if (!this.#candidatesRequest) this.#unavailableWorkspaceIds.clear();
      void this.#checkCandidates(true);
      return;
    }
    const spend = this.#state.monthlySpend;
    const pending = spend?.pendingRefunds;
    if (!spend?.result && !spend?.error) void this.refreshMonthlySpend();
    else if (pending && !pending.result && !pending.error) void this.loadPendingRefundPage(pending.page);
  }

  loadCandidates(): Promise<void> {
    return this.#checkCandidates(true);
  }

  /** 退款预览读取：请求生命周期与撤权处理集中于控制器（spec「撤销访问时丢弃旧请求和旧账本数据」）。
   * 撤销码立即清空余额、支出、流水与打开中的预览并按登记顺序自动回退；请求被替换、选择变化或已取消时
   * 响应按失效丢弃；其余错误原样抛回预览面板呈现可重试入口。 */
  async openRefundPreview(query: RefundPreviewQuery, signal?: AbortSignal): Promise<RefundPreview> {
    const selection = this.#state.selection;
    if (!selection || this.#disposed || !this.#rpc.refundPreview) throw new BalanceClientError("balance_unavailable", "当前入口无法读取退款预览。");
    this.#abortRefundPreview();
    const request = new AbortController();
    this.#refundPreviewRequest = request;
    if (signal) signal.addEventListener("abort", () => request.abort(), { once: true });
    try {
      const result = await this.#rpc.refundPreview(selection, query, request.signal);
      if (!this.#currentRefundPreview(selection, request)) throw new BalanceClientError("balance_unavailable", "退款预览已过期，请重新打开。");
      return result;
    } catch (error) {
      if (error instanceof BalanceClientError && REVOKE_CODES.has(error.code) && this.#currentRefundPreview(selection, request)) {
        // 与余额刷新一致：立即清空页面数据（预览面板随之卸载）并重取候选自动回退。
        this.#revokeSelection(selection);
        void this.loadCandidates();
      }
      throw error;
    } finally {
      if (this.#refundPreviewRequest === request) this.#refundPreviewRequest = undefined;
    }
  }

  async #checkCandidates(refreshSelection: boolean): Promise<void> {
    if (this.#disposed || !this.#active || !this.#visible() || this.#candidatesRequest) return;
    const request = new AbortController();
    this.#candidatesRequest = request;
    this.#state = {
      ...this.#state,
      candidatesLoading: true,
      candidatesError: undefined,
      stale: this.#state.stale || (refreshSelection && Boolean(this.#state.snapshot)),
    };
    this.emit();
    try {
      const { candidates } = await this.#rpc.candidates(request.signal);
      if (!this.#currentCandidates(request)) return;
      this.#applyCandidates(candidates);
    } catch (error) {
      if (!this.#currentCandidates(request)) return;
      if (error instanceof BalanceClientError && error.code === "workspace_access_denied") {
        this.#revokeSelection(undefined, safeMessage(error));
        return;
      }
      this.#state = { ...this.#state, candidatesLoading: false, candidatesError: this.#state.selection ? undefined : safeMessage(error) };
      this.emit();
    } finally {
      if (this.#candidatesRequest === request) this.#candidatesRequest = undefined;
    }
    if (refreshSelection && !request.signal.aborted) this.#refreshAfterSelection();
  }

  /** 手动选择：立即取消旧余额请求并清空其快照，仅接受候选结果中状态为 candidate 的 ID；
   * 并把该工作区 ID 写入存储供下次访问恢复（写失败降级为仅本次运行期有效）。 */
  async select(workspaceId: string): Promise<void> {
    if (this.#disposed) return;
    const target = this.#state.candidates?.find((item) => item.workspaceId === workspaceId && item.status === "candidate");
    if (!target || workspaceId === this.#state.selection) return;
    this.#unavailableWorkspaceIds.clear();
    this.#applySelection(target, false);
    this.#writeStoredWorkspace(workspaceId);
    void this.refresh();
  }

  async refresh(): Promise<void> {
    const selection = this.#state.selection;
    if (!selection || this.#disposed || !this.#active || !this.#visible()) return;
    // 同一时间只有一个有效余额请求：在途时忽略重复触发（重复点击或重合恢复通知亦然）。
    if (this.#balanceInFlight || this.#candidatesRequest) return;
    this.#abortBalance();
    const request = new AbortController(); this.#balanceRequest = request; this.#balanceInFlight = true;
    this.#state = { ...this.#state, loading: true, error: undefined }; this.emit();
    const asOf = localDate(this.#now());
    void this.refreshMonthlySpend(asOf);
    try {
      const snapshot = await this.#rpc.balances(selection, asOf, request.signal);
      if (!this.#currentBalance(selection, request)) return;
      this.#balanceInFlight = false;
      const baseline = this.#state.assetBaseline;
      this.#state = {
        ...this.#state, snapshot,
        assetBaseline: baseline?.asOf === previousMonthEnd(snapshot.asOf) ? baseline : undefined,
        refreshedAt: this.#now().getTime(), stale: false, loading: false,
      };
      this.emit();
      void this.retryAssetComparison();
    } catch (error) {
      if (!this.#currentBalance(selection, request)) return;
      if (error instanceof BalanceClientError && REVOKE_CODES.has(error.code)) {
        // 宿主确认登记已删除或明确拒绝访问：立即清空快照与选择，重取候选并自动回退。
        this.#revokeSelection(selection);
        void this.loadCandidates();
        return;
      }
      // 同一账本的临时失败保留旧余额并标记待更新；无快照时呈现可重试错误，等待手动重试。
      this.#balanceInFlight = false;
      this.#state = { ...this.#state, loading: false, stale: Boolean(this.#state.snapshot), error: safeMessage(error) }; this.emit();
    }
  }

  /** 三处异步读取（资产上期、整月支出、支出上期）共用的请求生命周期：
   * 守卫（含重入合并）→ 取消同类在途 → 登记请求指针与加载态 → 读取 → 失效核对 → 成功回写 →
   * 失败时撤销码清空选择并重取候选、其余错误交给各读取呈现可重试状态 → finally 释放请求指针。
   * 通知时机与各读取原实现一致：加载态、成功回写、失败呈现各一次，失效丢弃不发通知；
   * 各差异只在与页面状态的对接（guard/abortPrevious/loading/call/current/apply/after/fail/release）。 */
  async #runRead<T>(lifecycle: {
    guard(): boolean;
    abortPrevious?(): void;
    bind(request: AbortController): void;
    loading(): void;
    call(signal: AbortSignal): Promise<T>;
    current(request: AbortController): boolean;
    apply(value: T): void;
    after?(): void;
    fail(error: unknown): void;
    release(request: AbortController): void;
  }): Promise<void> {
    if (!lifecycle.guard()) return;
    lifecycle.abortPrevious?.();
    const request = new AbortController();
    lifecycle.bind(request);
    lifecycle.loading();
    this.emit();
    try {
      const value = await lifecycle.call(request.signal);
      if (!lifecycle.current(request)) return;
      lifecycle.apply(value);
      this.emit();
      lifecycle.after?.();
    } catch (error) {
      if (!lifecycle.current(request)) return;
      if (error instanceof BalanceClientError && REVOKE_CODES.has(error.code)) {
        // 与余额/流水一致：记录被撤销的工作区并自动回退。读取发起后选择未变（选择变化会取消请求并
        // 使 current 校验失败），此刻 state.selection 即本次读取的账本。
        this.#revokeSelection(this.#state.selection);
        void this.loadCandidates();
        return;
      }
      lifecycle.fail(error);
      this.emit();
    } finally {
      lifecycle.release(request);
    }
  }

  /** 单独读取上月末余额。商品和账户筛选使用同一份快照，在本地重算。 */
  async retryAssetComparison(): Promise<void> {
    const { selection, snapshot, assetBaseline } = this.#state;
    if (!selection || !snapshot) return;
    const asOf = previousMonthEnd(snapshot.asOf);
    await this.#runRead({
      // 同一上期已在读取中则合并本次重试；其余情况取消旧请求并重新读取。
      guard: () => !this.#disposed && this.#active && this.#visible() && !(this.#assetBaselineRequest && assetBaseline?.asOf === asOf),
      abortPrevious: () => this.#abortAssetBaseline(),
      bind: (request) => { this.#assetBaselineRequest = request; },
      loading: () => { this.#state = { ...this.#state, assetBaseline: { ...assetBaseline, asOf, loading: true } }; },
      call: (signal) => this.#rpc.balances(selection, asOf, signal),
      current: (request) => this.#assetBaselineRequest === request,
      apply: (baseline) => {
        this.#state = {
          ...this.#state,
          assetBaseline: { asOf, loading: false, snapshot: baseline.asOf === asOf ? baseline : undefined },
        };
      },
      fail: () => { this.#state = { ...this.#state, assetBaseline: { asOf, loading: false } }; },
      release: (request) => { if (this.#assetBaselineRequest === request) this.#assetBaselineRequest = undefined; },
    });
  }

  setSpendMonth(month: string): void {
    const view = this.#state.monthlySpend;
    if (!view || month === view.month || !view.months.includes(month)) return;
    const asOf = localDate(this.#now());
    this.#abortMonthlySpend();
    this.#abortRefundPreview();
    this.#state = {
      ...this.#state,
      monthlySpend: { month, months: view.months, selectedMonth: month === asOf.slice(0, 7) ? undefined : month, commodity: view.commodity, loading: true },
    };
    void this.refreshMonthlySpend(asOf);
  }

  setSpendCommodity(commodity: string): void {
    const view = this.#state.monthlySpend;
    if (!view || commodity === view.commodity) return;
    this.#state = { ...this.#state, monthlySpend: { ...view, commodity } };
    this.emit();
  }

  async refreshMonthlySpend(asOf = localDate(this.#now())): Promise<void> {
    const selection = this.#state.selection;
    if (!selection) return;
    const previous = this.#state.monthlySpend;
    const currentMonth = asOf.slice(0, 7);
    const selectedMonth = previous?.selectedMonth && previous.selectedMonth <= currentMonth ? previous.selectedMonth : undefined;
    const month = selectedMonth ?? currentMonth;
    await this.#runRead({
      // 同一时间至多一个整月请求：在途时合并本次触发（手动刷新、余额刷新联动与恢复通知重叠亦然）。
      guard: () => !this.#disposed && this.#active && this.#visible() && !this.#monthlySpendRequest,
      bind: (request) => { this.#monthlySpendRequest = request; },
      loading: () => {
        this.#state = {
          ...this.#state,
          monthlySpend: {
            ...(previous?.month === month ? previous : { commodity: previous?.commodity }),
            month, selectedMonth, months: [...new Set([currentMonth, month, ...previous?.months ?? []])].filter((value) => value <= currentMonth).sort().reverse(),
            loading: true, error: undefined,
          },
        };
      },
      call: (signal) => this.#rpc.monthlySpendSummary(selection, { month, asOf }, signal),
      current: (request) => this.#monthlySpendRequest === request,
      apply: (result) => {
        // 新结果与旧基线共用同一事实截止日时保留旧基线；否则整块重置，随后按需重读上期。
        this.#abortSpendComparison();
        this.#abortPendingRefundPage();
        this.#abortRefundPreview();
        const view = this.#state.monthlySpend!;
        this.#state = {
          ...this.#state,
          monthlySpend: {
            ...view, result, months: result.months, loading: false, refreshedAt: this.#now().getTime(),
            baseline: view.result?.asOf === result.asOf ? view.baseline : undefined,
            pendingRefunds: view.pendingRefunds && result.pendingRefundCount > 0 ? { page: 1, loading: true } : undefined,
          },
        };
      },
      after: () => {
        void this.retrySpendComparison();
        if (this.#state.monthlySpend?.pendingRefunds) void this.loadPendingRefundPage(1);
      },
      fail: () => {
        this.#state = {
          ...this.#state,
          monthlySpend: { ...this.#state.monthlySpend!, loading: false, error: "暂时无法读取月度支出，请重试。" },
        };
      },
      release: (request) => { if (this.#monthlySpendRequest === request) this.#monthlySpendRequest = undefined; },
    });
  }

  /** 上期归属区间单独读取，与已显示的本期沿用同一个事实截止日。 */
  async retrySpendComparison(): Promise<void> {
    const { selection, monthlySpend: view } = this.#state;
    const result = view?.result;
    if (!selection || !result || result.month === "0001-01") return;
    const monthEnd = previousMonthEnd(result.begin);
    const month = monthEnd.slice(0, 7);
    const matchingDay = month + "-" + result.end.slice(8);
    const periodEnd = result.month === result.asOf.slice(0, 7) && matchingDay < monthEnd ? matchingDay : monthEnd;
    await this.#runRead({
      // 上期读取在途时不重复发起：本期结果未变时无需第二次读取。
      guard: () => !this.#disposed && this.#active && this.#visible() && !this.#spendBaselineRequest,
      bind: (request) => { this.#spendBaselineRequest = request; },
      loading: () => { this.#state = { ...this.#state, monthlySpend: { ...view, baseline: { ...view.baseline, loading: true } } }; },
      call: (signal) => this.#rpc.monthlySpendSummary(selection, { month, asOf: result.asOf, periodEnd }, signal),
      current: (request) => this.#spendBaselineRequest === request,
      apply: (prior) => {
        const { begin, end, totals } = prior;
        const period = begin === month + "-01" && end === periodEnd && prior.asOf === result.asOf
          ? { begin, end, totals } : undefined;
        this.#state = { ...this.#state, monthlySpend: { ...this.#state.monthlySpend!, baseline: { loading: false, period } } };
      },
      fail: () => { this.#state = { ...this.#state, monthlySpend: { ...this.#state.monthlySpend!, baseline: { loading: false } } }; },
      release: (request) => { if (this.#spendBaselineRequest === request) this.#spendBaselineRequest = undefined; },
    });
  }

  setPendingRefundsOpen(open: boolean): void {
    const view = this.#state.monthlySpend;
    if (this.#disposed || !view?.result?.pendingRefundCount || open === Boolean(view.pendingRefunds)) return;
    this.#abortPendingRefundPage();
    this.#abortRefundPreview();
    this.#state = { ...this.#state, monthlySpend: { ...view, pendingRefunds: open ? { page: 1, loading: true } : undefined } };
    if (open) void this.loadPendingRefundPage(1);
    else this.emit();
  }

  async loadPendingRefundPage(page: number): Promise<void> {
    const { selection, monthlySpend: view } = this.#state;
    const result = view?.result;
    if (!selection || !result || !view.pendingRefunds || !Number.isSafeInteger(page) || page < 1) return;
    await this.#runRead({
      guard: () => !this.#disposed && this.#active && this.#visible() && !this.#pendingRefundPageRequest,
      bind: (request) => { this.#pendingRefundPageRequest = request; },
      loading: () => { this.#setPendingRefundPage({ page, loading: true }); },
      call: (signal) => this.#rpc.pendingRefundPage(selection, { asOf: result.asOf, month: result.month, page }, signal),
      current: (request) => this.#pendingRefundPageRequest === request,
      apply: (result) => { this.#setPendingRefundPage({ page, result, loading: false }); },
      fail: () => { this.#setPendingRefundPage({ page, loading: false, error: true }); },
      release: (request) => { if (this.#pendingRefundPageRequest === request) this.#pendingRefundPageRequest = undefined; },
    });
  }

  #setPendingRefundPage(pendingRefunds: PendingRefundsViewState): void {
    this.#state = { ...this.#state, monthlySpend: { ...this.#state.monthlySpend!, pendingRefunds } };
  }

  /** 资金明细读取：与余额相同的隔离规则——绑定当前选择、本次请求与本次查询（筛选/页码），
   * 筛选或页码变化后的迟到/失效响应按失效丢弃；撤销码清空可见数据并自动回退；临时失败呈现可重试错误。
   * 新读取立即取消在途请求：筛选与页码变化绑定本次请求，同一时间至多一个有效响应。 */
  async #loadTransactions(): Promise<void> {
    const selection = this.#state.selection;
    if (!selection || this.#disposed || !this.#active || !this.#visible()) return;
    let view = this.#state.transactions;
    if (!view) {
      // 换账本清空后立即按新账本重读：以默认区间与第一页建立状态（仅资金明细页签打开时）。
      if (this.#state.tab !== "transactions") return;
      view = this.#newTransactionsState();
      this.#state = { ...this.#state, transactions: view };
      this.emit();
    }
    const category = view.spendCategory;
    const query: TransactionsQuery = { begin: view.begin, end: view.end, page: view.page };
    if (view.account) query.account = view.account;
    if (view.commodity) query.commodity = view.commodity;
    if (view.search) query.search = view.search;
    if (view.kind) query.kind = view.kind;
    if (view.expenseAccount) query.expenseAccount = view.expenseAccount;
    if (view.period && /^\d/u.test(view.period)) query.compareMonth = true;
    this.#abortTransactions();
    const request = new AbortController();
    this.#transactionsRequest = request;
    this.#state = { ...this.#state, transactions: { ...view, transactions: [], hasMore: false, loading: true, refreshedAt: undefined, error: undefined } };
    this.emit();
    try {
      let page: LedgerTransactionsPage & { spendRows?: SpendTransaction[] };
      if (category) {
        const { month, asOf, account, commodity } = category;
        const result = await this.#rpc.monthlySpend(selection, { asOf, month, detail: { account, commodity, page: query.page } }, request.signal);
        if (!result.detail) throw new Error("Missing spend detail");
        const pageSize = 50; // 与 ledger-transactions 每页笔数一致。
        const end = query.page * pageSize;
        const matchedCount = result.detailMatchedCount ?? result.detail.length;
        // 旧宿主忽略页码并返回全部明细时，保持客户端分页兼容。
        const spendRows = result.detailMatchedCount === undefined ? result.detail.slice(end - pageSize, end) : result.detail;
        page = {
          transactions: spendRows.map(({ transaction }) => transaction),
          spendRows,
          hasMore: matchedCount > end,
          matchedCount,
          commodityOptions: [commodity],
        };
      } else {
        page = await this.#rpc.transactions(selection, query, request.signal);
      }
      if (!this.#currentTransactions(selection, request, query)) return;
      this.#applyTransactionsPage(query, page);
    } catch (error) {
      if (!this.#currentTransactions(selection, request, query)) return;
      if (error instanceof BalanceClientError && REVOKE_CODES.has(error.code)) {
        // 宿主确认登记已删除或明确拒绝访问：与余额一致清空选择与可见流水数据，重取候选并自动回退。
        this.#revokeSelection(selection);
        void this.loadCandidates();
        return;
      }
      this.#applyTransactionsPage(query, null, error instanceof BalanceClientError && error.message ? error.message : "Transactions unavailable");
    } finally {
      if (this.#transactionsRequest === request) this.#transactionsRequest = undefined;
    }
  }

  /** 统一重置形状：回第一页并清空选中、分流分支与详情屏，列表回到空、错误清除（读取即将按新条件发起）。
   * begin/end 与筛选字段由调用点经 patch 覆盖（openTransactionsForAccount 另清关键字与商品并落 loading: false）。 */
  #resetTransactionsView(view: TransactionsViewState, patch: Partial<TransactionsViewState> = {}): TransactionsViewState {
    return { ...view, ...patch, page: 1, selected: undefined, branch: undefined, detailOpen: false, analysisOpen: false, rangeInvalid: undefined, transactions: [], hasMore: false, refreshedAt: undefined, error: undefined };
  }

  /** 读取完成的统一回写：成功写入整页结果（含商品选项），失败清空列表、保留商品选项并呈现可重试错误。
   * 两者都以本次查询的区间、筛选与页码回写；不含选中/分支/详情屏字段（保持清空），失败时保留旧商品选项。 */
  #applyTransactionsPage(query: TransactionsQuery, page: (LedgerTransactionsPage & { spendRows?: SpendTransaction[] }) | null, error?: string): void {
    const previous = this.#state.transactions;
    const category = previous?.spendCategory;
    this.#state = {
      ...this.#state,
      transactions: {
        begin: query.begin,
        end: query.end,
        page: query.page,
        account: query.account,
        commodity: query.commodity,
        search: query.search,
        transactions: page?.transactions ?? [],
        hasMore: page?.hasMore ?? false,
        commodityOptions: page ? page.commodityOptions : this.#state.transactions?.commodityOptions ?? [],
        loading: false,
        ...(page ? { refreshedAt: this.#now().getTime() } : {}),
        ...(previous?.period ? { period: previous.period } : {}),
        ...(query.kind ? { kind: query.kind } : {}),
        ...(query.expenseAccount ? { expenseAccount: query.expenseAccount } : {}),
        ...(page?.summary ? { summary: page.summary, analysisOpen: previous?.analysisOpen } : {}),
        ...(page?.rows ? { rows: page.rows } : {}),
        ...(page?.daily ? { daily: page.daily } : {}),
        ...(page?.matchedCount !== undefined ? { matchedCount: page.matchedCount } : {}),
        ...(page?.accountOptions ? { accountOptions: page.accountOptions } : {}),
        ...(category ? { spendCategory: category, spendRows: page?.spendRows } : {}),
        ...(error === undefined ? {} : { error }),
      },
    };
    this.emit();
  }

  #newTransactionsState(): TransactionsViewState {
    const { begin, end } = defaultTransactionRange(this.#now());
    return { begin, end, page: 1, transactions: [], hasMore: false, commodityOptions: [], loading: false };
  }

  /** 手动重试入口：无选择时（零候选、非候选引导或候选失败）重新预检候选；已有选择时重试余额请求。
   * 登记、初始化或目录修复完成后，用户无需重开页面即可通过重试触发新的预检。 */
  async retry(): Promise<void> {
    if (this.#disposed) return;
    if (this.#state.selection) this.#refreshAfterSelection();
    else {
      if (!this.#candidatesRequest) this.#unavailableWorkspaceIds.clear();
      await this.#checkCandidates(true);
    }
  }

  setAssetChartMode(mode: AssetChartMode): void {
    const view = this.#state.assetDistribution;
    if (this.#disposed || !view || view.mode === mode) return;
    this.#state = { ...this.#state, assetDistribution: { ...view, mode } };
    this.emit();
  }

  setAssetCommodity(commodity: string): void {
    const view = this.#state.assetDistribution;
    if (this.#disposed || !view || view.commodity === commodity || !assetCommodityOptions(this.#state).includes(commodity)) return;
    this.#state = { ...this.#state, assetDistribution: { ...view, commodity } };
    this.emit();
  }

  setAssetAccountExcluded(account: string, excluded: boolean): void {
    const { selection, assetDistribution: view } = this.#state;
    if (this.#disposed || !selection || !view || !assetAccountNames(this.#state).includes(account)) return;
    if (view.excludedAccounts.includes(account) === excluded) return;
    const excludedAccounts = excluded ? [...view.excludedAccounts, account] : view.excludedAccounts.filter((item) => item !== account);
    this.#assetExclusions.set(selection, excludedAccounts);
    try {
      this.#storage?.setItem(ASSET_EXCLUSIONS_KEY + selection, JSON.stringify(excludedAccounts));
    } catch { /* 存储不可用时仍保留本次页面运行期的筛选。 */ }
    this.#state = { ...this.#state, assetDistribution: { ...view, excludedAccounts } };
    this.emit();
  }

  #readAssetExclusions(workspaceId: string): readonly string[] {
    const remembered = this.#assetExclusions.get(workspaceId);
    if (remembered) return remembered;
    try {
      const raw = this.#storage?.getItem(ASSET_EXCLUSIONS_KEY + workspaceId);
      const entries: unknown = raw ? JSON.parse(raw) : undefined;
      if (Array.isArray(entries)) return [...new Set(entries.filter((item): item is string => typeof item === "string"))];
    } catch { /* 无法读取的筛选按首次打开处理。 */ }
    return [];
  }

  /** 切换到账户总览：流水数据与筛选保留在面板内存，返回资金明细时不重复读取。 */
  async showOverview(): Promise<void> {
    if (this.#disposed || this.#state.tab === "overview") return;
    if (this.#state.transactions?.spendCategory) {
      this.#abortTransactions();
      this.#state = { ...this.#state, transactions: this.#ordinaryTransactions };
      this.#ordinaryTransactions = undefined;
    }
    this.#state = { ...this.#state, tab: "overview" };
    this.emit();
  }

  /** 切换到资金明细：尚无数据（首次进入、换账本清空或上次在途被取消）时按默认区间读取；
   * 已有数据（含失败与无流水）保留面板内存状态，由手动刷新触发重读。 */
  async showTransactions(): Promise<void> {
    if (this.#disposed || this.#state.tab === "transactions") return;
    const view = this.#state.transactions ?? this.#newTransactionsState();
    this.#state = { ...this.#state, tab: "transactions", transactions: view, spendOverviewPosition: undefined };
    this.emit();
    if (!view.transactions.length && !view.error && !view.loading) void this.#loadTransactions();
  }

  toggleSpendCategory(account: string): void {
    if (this.#disposed || this.#state.tab !== "overview" || !this.#state.selection) return;
    const expanded = this.#state.expandedSpendAccounts ?? [];
    const expandedSpendAccounts = expanded.includes(account) ? expanded.filter((item) => item !== account) : [...expanded, account];
    this.#state = { ...this.#state, expandedSpendAccounts };
    this.emit();
  }

  openSpendCategory(account: string, commodity: string, top: number): void {
    const result = this.#state.monthlySpend?.result;
    if (this.#disposed || this.#state.tab !== "overview" || !this.#state.selection || !result || !account || !commodity) return;
    this.#abortTransactions();
    const ordinary = this.#state.transactions;
    this.#ordinaryTransactions = ordinary?.loading ? { ...ordinary, loading: false } : ordinary;
    const transactions: TransactionsViewState = {
      ...this.#newTransactionsState(), begin: result.begin, end: result.end, account, commodity,
      spendCategory: { month: result.month, asOf: result.asOf, account, commodity },
    };
    this.#state = {
      ...this.#state, tab: "transactions", transactions,
      spendOverviewPosition: { account, top: Number.isFinite(top) && top > 0 ? top : 0 },
    };
    this.emit();
    void this.#loadTransactions();
  }

  /** 从账户总览进入某账户的流水：以精确账户名筛选，保留当前日期范围，清除关键字与商品筛选并回到第一页。
   * 尚未进入过资金明细时按默认区间建立状态。 */
  openTransactionsForAccount(account: string): void {
    if (this.#disposed || !account) return;
    const current = this.#state.transactions;
    const base = (current?.spendCategory ? this.#ordinaryTransactions : current) ?? this.#newTransactionsState();
    this.#ordinaryTransactions = undefined;
    const view = this.#resetTransactionsView(base, { account, commodity: undefined, search: undefined, kind: undefined, expenseAccount: undefined, loading: false });
    this.#state = { ...this.#state, tab: "transactions", transactions: view, spendOverviewPosition: undefined };
    this.emit();
    void this.#loadTransactions();
  }

  /** 筛选变更（账户/商品/关键字，可组合）：任何变化都回到第一页并重新读取；值未变化时不重复请求。 */
  setTransactionAccount(account: string | undefined): void { this.#setTransactionFilter({ account: account || undefined }); }
  setTransactionCommodity(commodity: string | undefined): void { this.#setTransactionFilter({ commodity: commodity || undefined }); }
  setTransactionSearch(search: string): void { this.#setTransactionFilter({ search: search || undefined }); }

  setTransactionKind(kind: TransactionType | undefined): void { this.#setTransactionFilter({ kind }); }
  clearTransactionExpenseAccount(): void { this.#setTransactionFilter({ expenseAccount: undefined }); }

  openTransactionExpenseAccount(expenseAccount: string, commodity: string): void {
    this.#setTransactionFilter({ expenseAccount, commodity, account: undefined, search: undefined, kind: undefined });
  }

  openTransactionAnalysis(): void {
    const view = this.#state.transactions;
    if (this.#disposed || !view?.summary || view.analysisOpen) return;
    this.#state = { ...this.#state, transactions: { ...view, detailOpen: false, analysisOpen: true } };
    this.emit();
  }

  /** 空结果入口「清除筛选」：重置账户、商品与关键字（保留日期范围），回到第一页重新读取。 */
  clearTransactionFilters(): void { this.#setTransactionFilter({ account: undefined, commodity: undefined, search: undefined, kind: undefined, expenseAccount: undefined }); }

  #setTransactionFilter(patch: Partial<Pick<TransactionsViewState, "account" | "commodity" | "search" | "kind" | "expenseAccount">>): void {
    if (this.#disposed) return;
    const view = this.#state.transactions;
    if (!view || view.spendCategory) return;
    const next = { ...view, ...patch };
    if (next.account === view.account && next.commodity === view.commodity && next.search === view.search
      && next.kind === view.kind && next.expenseAccount === view.expenseAccount && !view.analysisOpen) return;
    this.#state = { ...this.#state, transactions: this.#resetTransactionsView(next) };
    this.emit();
    void this.#loadTransactions();
  }

  /** 修改起止日期（均含当天）：反向、不完整或非法日期不发起请求，保留原数据与区间并提示修改；
   * 合法区间回到第一页并重新读取。 */
  setTransactionRecentRange(): void {
    const { begin, end } = defaultTransactionRange(this.#now());
    this.setTransactionRange(begin, end, "recent");
  }

  setTransactionMonth(month: string): void {
    const range = transactionMonthRange(month, localDate(this.#now()));
    if (range) this.setTransactionRange(range.begin, range.end, month);
  }

  setTransactionRange(begin: string, end: string, period = "custom"): void {
    if (this.#disposed) return;
    const view = this.#state.transactions;
    if (!view || view.spendCategory) return;
    if (!isValidTransactionRange(begin, end)) {
      if (!view.rangeInvalid) { this.#state = { ...this.#state, transactions: { ...view, rangeInvalid: true } }; this.emit(); }
      return;
    }
    if (begin === view.begin && end === view.end && period === (view.period ?? "recent")) {
      if (view.rangeInvalid) { this.#state = { ...this.#state, transactions: { ...view, rangeInvalid: undefined } }; this.emit(); }
      return;
    }
    this.#state = { ...this.#state, transactions: this.#resetTransactionsView(view, { begin, end, period, summary: undefined, expenseAccount: undefined }) };
    this.emit();
    void this.#loadTransactions();
  }

  /** 翻页：保持全部筛选，仅改变页码；下一页由 hasMore 驱动。快速连续翻页允许——
   * 上一请求被取消并按本次查询丢弃，同日记录由宿主保证不重不漏，客户端不重排。 */
  nextTransactionsPage(): void {
    const view = this.#state.transactions;
    if (this.#disposed || !view || !view.hasMore) return;
    this.#setTransactionsPage(view.page + 1);
  }

  previousTransactionsPage(): void {
    const view = this.#state.transactions;
    if (this.#disposed || !view || view.page <= 1) return;
    this.#setTransactionsPage(view.page - 1);
  }

  #setTransactionsPage(page: number): void {
    const view = this.#state.transactions!;
    this.#state = { ...this.#state, transactions: { ...view, page, selected: undefined, branch: undefined, detailOpen: false, analysisOpen: false, rangeInvalid: undefined } };
    this.emit();
    void this.#loadTransactions();
  }

  /** 资金明细手动刷新：从第一页重新读取当前筛选条件（spec「刷新资金明细从第一页重新读取当前条件」）。
   * 重读会替换整份列表，详情屏与选中一并回到列表屏；统一重置形状即清空旧列表，读取随后按当前条件回写。 */
  async refreshTransactions(): Promise<void> {
    if (this.#disposed || !this.#state.selection || this.#state.tab !== "transactions") return;
    const view = this.#state.transactions ?? this.#newTransactionsState();
    if (view.page !== 1 || view.rangeInvalid || view.detailOpen) {
      this.#state = { ...this.#state, transactions: this.#resetTransactionsView(view) };
      this.emit();
    }
    await this.#loadTransactions();
  }

  /** 资金明细失败重试：按失败时的页码与筛选条件原样重新读取。 */
  async retryTransactions(): Promise<void> {
    await this.#loadTransactions();
  }

  /** 同步视口模式（bundle 经 matchMedia 监听 ≤767px 断点调用）：窄屏选中交易打开详情屏，
   * 宽屏同屏两栏。模式本身不改变已有流水状态；详情屏的显隐由 transactionDetailScreen 判定。 */
  setNarrowLayout(narrow: boolean): void {
    if (this.#disposed || this.#state.narrow === narrow) return;
    this.#state = { ...this.#state, narrow };
    this.emit();
  }

  /** 同步 600–<1024 资产图例排布（bundle 经容器与内容实测调用）：true 时图例排在图下。
   * 值不变时不发通知，ResizeObserver 的重复回调不得引发渲染循环；不改变其余状态。 */
  setLegendBelow(below: boolean): void {
    if (this.#disposed || this.#state.legendBelow === below) return;
    this.#state = { ...this.#state, legendBelow: below };
    this.emit();
  }

  /** 记录列表滚动位置（窄屏打开详情屏前由 bundle 传入当前 scrollTop）：返回列表屏时恢复同一位置。
   * 非有限或负值按 0 记录；换账本/撤销/重新读取会连同其余状态一起重置。 */
  setTransactionListScroll(top: number): void {
    if (this.#disposed) return;
    const view = this.#state.transactions;
    if (!view) return;
    const listScroll = Number.isFinite(top) && top > 0 ? Math.round(top) : 0;
    if (listScroll === (view.listScroll ?? 0)) return;
    this.#state = { ...this.#state, transactions: { ...view, listScroll } };
    this.emit();
  }

  /** 选中/取消选中一笔交易（按列表下标）；换账本、撤销与重新读取时清空。
   * 选中即按默认规则定位分流分支：账户筛选视图优先该精确账户参与的分录（spec「来到账户筛选的交易时，
   * 优先定位所选账户参与的分录」），否则第一条有去向的分录；无分流图的交易（换汇/证券/全零）不定位。
   * 窄屏（state.narrow）点选任意交易（含已选中的）都打开详情屏；宽屏由 bundle 决定选中或取消。 */
  selectTransaction(index: number | undefined): void {
    if (this.#disposed) return;
    const view = this.#state.transactions;
    if (!view) return;
    const selected = index !== undefined && index >= 0 && index < view.transactions.length ? index : undefined;
    if (this.#state.narrow && selected !== undefined) {
      // 窄屏：点选即进入详情屏（滚动位置与焦点恢复由 bundle 提交后处理）。
      if (selected === view.selected && view.detailOpen && !view.analysisOpen) return;
      const flow = transactionFlow(view.transactions[selected]!);
      const branch = flow ? defaultFlowPosting(flow, view.account ?? null).postingIndex : undefined;
      this.#state = { ...this.#state, transactions: { ...view, selected, branch, detailOpen: true, analysisOpen: false } };
      this.emit();
      return;
    }
    if (selected === view.selected && !view.detailOpen && !view.analysisOpen) return;
    const flow = selected === undefined ? null : transactionFlow(view.transactions[selected]!);
    const branch = flow ? defaultFlowPosting(flow, view.account ?? null).postingIndex : undefined;
    this.#state = { ...this.#state, transactions: { ...view, selected, branch, detailOpen: false, analysisOpen: false } };
    this.emit();
  }

  /** 窄屏详情屏的「返回」：回到列表屏，保留选中交易与分支、打开前记录的滚动位置与全部筛选/页码，
   * 供 bundle 恢复列表位置并把焦点交还给所选交易（spec「返回时恢复列表位置和焦点」）。 */
  closeTransactionDetail(): void {
    if (this.#disposed) return;
    const view = this.#state.transactions;
    if (!view?.detailOpen && !view?.analysisOpen) return;
    this.#state = { ...this.#state, transactions: { ...view, detailOpen: false, analysisOpen: false } };
    this.emit();
  }

  /** 分流联动：更新选中交易内的分支（分录序号），图节点与原始分录行共用此入口。
   * 仅在已选中交易且序号确为分流分支（可绘图交易的非零分录）时接受；undefined 取消选中分支。 */
  selectBranch(postingIndex: number | undefined): void {
    if (this.#disposed) return;
    const view = this.#state.transactions;
    const selected = view?.selected;
    const transaction = selected !== undefined ? view!.transactions[selected] : undefined;
    if (!view || selected === undefined || !transaction) return;
    if (postingIndex !== undefined) {
      const flow = transactionFlow(transaction);
      if (!flow || flowBranchView(flow, postingIndex) === null) return;
    }
    if (postingIndex === view.branch) return;
    this.#state = { ...this.#state, transactions: { ...view, branch: postingIndex } };
    this.emit();
  }

  dispose(): void { this.#disposed = true; this.#active = false; this.#abortCandidates(); this.#abortBalance(); this.#abortAssetBaseline(); this.#abortTransactions(); this.#abortMonthlySpend(); this.#abortRefundPreview(); this.#listeners.clear(); }

  /** 选择存在时的统一刷新入口：旧快照先标记待更新，再发起（或在途时合并）余额请求。 */
  #refreshAfterSelection(): void {
    if (!this.#state.selection || this.#disposed) return;
    if (this.#state.snapshot && !this.#state.stale) { this.#state = { ...this.#state, stale: true }; this.emit(); }
    void this.refresh();
  }

  /** 离开面板或隐藏标签时取消在途请求，忽略迟到响应，保留同一账本已读取的快照。 */
  #stopPageActivity(): void {
    this.#abortBalance();
    this.#abortAssetBaseline();
    this.#abortCandidates();
    this.#abortTransactions();
    this.#abortMonthlySpend();
    this.#abortRefundPreview();
    const { assetBaseline, monthlySpend } = this.#state;
    if (this.#state.candidatesLoading || this.#state.loading || this.#state.transactions?.loading || assetBaseline?.loading || monthlySpend?.loading || monthlySpend?.baseline?.loading || monthlySpend?.pendingRefunds?.loading) {
      this.#state = {
        ...this.#state,
        candidatesLoading: false,
        loading: false,
        assetBaseline: assetBaseline ? { ...assetBaseline, loading: false } : undefined,
        transactions: this.#state.transactions ? { ...this.#state.transactions, loading: false } : undefined,
        monthlySpend: monthlySpend ? {
          ...monthlySpend, loading: false,
          baseline: monthlySpend.baseline ? { ...monthlySpend.baseline, loading: false } : undefined,
          pendingRefunds: monthlySpend.pendingRefunds ? { ...monthlySpend.pendingRefunds, loading: false } : undefined,
        } : undefined,
      };
      this.emit();
    }
  }

  #applyCandidates(candidates: LedgerCandidate[]): void {
    const selected = this.#state.selection;
    // 只有登记消失（不再出现在候选列表）才视为撤销：立即清空快照与选择，并自动打开下一本可用账本。
    // 仍在列表但预检降级（unavailable/invalid_layout/uninitialized）说明登记仍有效：保持选择，
    // 由余额查询呈现具体的可重试结果（spec「首次选择与异常状态」4/6），不自动改选其他候选。
    const stillListed = selected !== undefined && candidates.some((item) => item.workspaceId === selected);
    if (selected !== undefined && !stillListed) {
      this.#unavailableWorkspaceIds.add(selected);
      this.#state = { ...this.#state, candidates, candidatesLoading: false, candidatesError: undefined };
      this.#clearSelection(false);
    } else {
      this.#state = { ...this.#state, candidates, candidatesLoading: false, candidatesError: undefined };
    }
    if (this.#state.selection === undefined) {
      // 候选查询完成后优先恢复仍可用的手动选择；自动选择只在没有可恢复选择时兜底，且仅本次运行期有效。
      const remembered = this.#readStoredWorkspace();
      const available = candidates.filter((item) => item.status === "candidate" && !this.#unavailableWorkspaceIds.has(item.workspaceId));
      const restored = remembered === undefined ? undefined : available.find((item) => item.workspaceId === remembered);
      const next = restored ?? available[0];
      if (next) { this.#applySelection(next, restored === undefined); return; }
    }
    this.emit();
  }

  #applySelection(candidate: LedgerCandidate, auto: boolean): void {
    // 切换选择即取消旧余额/流水请求并清空其快照：迟到的旧结果因请求失效而丢弃。
    // 资金明细同步清空（换账本重置日期与筛选）；页签打开时立即按新账本重读，未打开则等待进入。
    this.#abortBalance();
    this.#abortAssetBaseline();
    this.#abortTransactions();
    this.#abortMonthlySpend();
    this.#abortRefundPreview();
    this.#ordinaryTransactions = undefined;
    this.#state = { ...this.#state, expandedSpendAccounts: undefined, spendOverviewPosition: undefined, selection: candidate.workspaceId, selectionTitle: candidate.title, autoSelected: auto, assetDistribution: { mode: "bar", excludedAccounts: this.#readAssetExclusions(candidate.workspaceId) }, snapshot: undefined, assetBaseline: undefined, refreshedAt: undefined, stale: false, loading: true, error: undefined, transactions: undefined, monthlySpend: undefined };
    this.emit();
    if (this.#state.tab === "transactions") void this.#loadTransactions();
  }

  #revokeSelection(workspaceId?: string, candidatesError?: string): void {
    if (workspaceId) this.#unavailableWorkspaceIds.add(workspaceId);
    this.#abortCandidates();
    this.#state = { ...this.#state, candidates: undefined, candidatesLoading: false, candidatesError, transactions: undefined };
    this.#clearSelection();
  }

  #clearSelection(emit = true): void {
    this.#abortBalance();
    this.#abortAssetBaseline();
    this.#abortTransactions();
    this.#abortMonthlySpend();
    this.#abortRefundPreview();
    this.#ordinaryTransactions = undefined;
    this.#state = { ...this.#state, expandedSpendAccounts: undefined, spendOverviewPosition: undefined, selection: undefined, selectionTitle: undefined, autoSelected: false, assetDistribution: undefined, snapshot: undefined, assetBaseline: undefined, refreshedAt: undefined, stale: false, loading: false, error: undefined, transactions: undefined, monthlySpend: undefined };
    if (emit) this.emit();
  }

  #currentCandidates(request: AbortController): boolean { return !this.#disposed && this.#candidatesRequest === request && !request.signal.aborted; }
  #currentBalance(selection: string, request: AbortController): boolean { return !this.#disposed && this.#state.selection === selection && this.#balanceRequest === request && !request.signal.aborted; }
  /** 流水响应的有效性：选择、请求指针与取消信号之外，还须与发起时的查询（区间、筛选与页码）一致；
   * 筛选或页码变化后的迟到响应因此按失效丢弃（A → B → A 同样成立）。 */
  #currentTransactions(selection: string, request: AbortController, query: TransactionsQuery): boolean {
    if (this.#disposed || this.#state.selection !== selection || this.#transactionsRequest !== request || request.signal.aborted) return false;
    const view = this.#state.transactions;
    if (!view) return false;
    return view.begin === query.begin && view.end === query.end && view.page === query.page
      && (view.account ?? undefined) === (query.account ?? undefined)
      && (view.commodity ?? undefined) === (query.commodity ?? undefined)
      && view.search === query.search && view.kind === query.kind && view.expenseAccount === query.expenseAccount;
  }
  #abortCandidates(): void { this.#candidatesRequest?.abort(); this.#candidatesRequest = undefined; }
  #abortRefundPreview(): void { this.#refundPreviewRequest?.abort(); this.#refundPreviewRequest = undefined; }
  #currentRefundPreview(selection: string, request: AbortController): boolean { return !this.#disposed && this.#state.selection === selection && this.#refundPreviewRequest === request && !request.signal.aborted; }
  #abortBalance(): void { this.#balanceRequest?.abort(); this.#balanceRequest = undefined; this.#balanceInFlight = false; }
  #abortAssetBaseline(): void { this.#assetBaselineRequest?.abort(); this.#assetBaselineRequest = undefined; }
  #abortTransactions(): void { this.#transactionsRequest?.abort(); this.#transactionsRequest = undefined; }
  #abortMonthlySpend(): void {
    this.#monthlySpendRequest?.abort();
    this.#monthlySpendRequest = undefined;
    this.#abortSpendComparison();
    this.#abortPendingRefundPage();
  }
  #abortPendingRefundPage(): void { this.#pendingRefundPageRequest?.abort(); this.#pendingRefundPageRequest = undefined; }
  #abortSpendComparison(): void { this.#spendBaselineRequest?.abort(); this.#spendBaselineRequest = undefined; }
  /** 存储读写失败一律降级为仅当前页面运行期有效：不得阻断选择与查询（spec 用户故事 9）。 */
  #writeStoredWorkspace(workspaceId: string): void { try { this.#storage?.setItem(WORKSPACE_KEY, workspaceId); } catch { /* 写失败时手动选择仅本次运行期有效 */ } }
  #readStoredWorkspace(): string | undefined { try { return this.#storage?.getItem(WORKSPACE_KEY) || undefined; } catch { return undefined; } }
  private emit(): void { for (const listener of this.#listeners) listener(this.#state); }
}

/* ═══ 页面视图模型：bundle 按此渲染；文案键是与 bundle 字典的契约 ═══ */

export type PageBodyView =
  | { kind: "details" }
  | { kind: "empty" }
  | { kind: "loading" }
  | { kind: "retryable"; message: string }
  | { kind: "zero" };

/** 页面正文判定（顺序固定）：快照（空余额单独成态）→ 选择内加载/失败 → 候选加载/失败 → 无可用账本引导。
 * 空余额与无可用账本是不同状态；retryable 携带可重试错误的安全文案。 */
export function pageBodyView(state: AccountsControllerState): PageBodyView {
  const snapshot = state.snapshot;
  if (snapshot) {
    const empty = !assetAccountNames(state).length && !snapshot.liabilities.accounts.length;
    if (empty && !state.loading) return { kind: "empty" };
    return { kind: "details" };
  }
  if (state.selection) {
    if (state.loading) return { kind: "loading" };
    if (state.error) return { kind: "retryable", message: state.error };
    return { kind: "loading" };
  }
  if (state.candidatesLoading) return { kind: "loading" };
  if (state.candidatesError) return { kind: "retryable", message: state.candidatesError };
  return { kind: "zero" };
}

interface AssetAmountEntry { account: string; amount: MoneyAmount; }

export interface AssetChartEntry extends AssetAmountEntry {
  color: string;
  foreground: "#000" | "#fff";
  fraction: string;
  percent: string;
}

export interface PeriodComparison {
  difference: MoneyAmount;
  percent?: string;
  reason?: "zero" | "negative";
}

function previousMonthEnd(asOf: string): string {
  const date = new Date(`${asOf.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
}

/** 两期金额为同一商品。先用精确金额计算差额，只在显示百分比时舍入。 */
export function periodComparison(current: MoneyAmount, previous: MoneyAmount): PeriodComparison {
  const previousNegative = previous.quantity.startsWith("-");
  const difference = {
    commodity: current.commodity,
    quantity: sumQuantities([current.quantity, previousNegative ? previous.quantity.slice(1) : `-${previous.quantity}`]),
  };
  const previousValue = decimalParts(previous.quantity).mantissa;
  if (previousValue <= 0n) return { difference, reason: previousValue === 0n ? "zero" : "negative" };
  const value = decimalParts(difference.quantity).mantissa;
  const sign = value < 0n ? "-" : value > 0n ? "+" : "";
  const tenths = scaledQuotient(absoluteQuantity(difference.quantity), previous.quantity, 3);
  return { difference, percent: `${sign}${tenths / 10n}.${tenths % 10n}` };
}

export interface AssetDistributionView {
  mode: AssetChartMode;
  commodity?: string;
  commodityOptions: string[];
  total?: MoneyAmount;
  positive: AssetChartEntry[];
  overdrafts: AssetAmountEntry[];
  accounts: { account: string; excluded: boolean }[];
  excludedCount: number;
  comparison?: PeriodComparison & {
    currentPeriod: { date: string; amount: MoneyAmount };
    previousPeriod: { date: string; amount: MoneyAmount };
  };
  comparisonLoading: boolean;
}

function assetAccountsForComparison(state: AccountsControllerState): BalanceAccount[] {
  return [...(state.snapshot?.assets.accounts ?? []), ...(state.assetBaseline?.snapshot?.assets.accounts ?? [])];
}

function assetAccountNames(state: AccountsControllerState): string[] {
  return [...new Set(assetAccountsForComparison(state).map(({ account }) => account))];
}

function assetCommodityOptions(state: AccountsControllerState): string[] {
  return [...new Set(assetAccountsForComparison(state).flatMap(({ amounts }) => amounts.map(({ commodity }) => commodity)))].sort();
}

function assetAmounts(accounts: readonly BalanceAccount[], commodity: string, excludedAccounts: readonly string[]): AssetAmountEntry[] {
  const excluded = new Set(excludedAccounts);
  return accounts.flatMap(({ account, amounts }) => excluded.has(account) ? [] : amounts
    .filter((amount) => amount.commodity === commodity)
    .map((amount) => ({ account, amount })));
}

function positiveAssetAmounts(entries: AssetAmountEntry[]): AssetAmountEntry[] {
  return entries.filter(({ amount }) => decimalParts(amount.quantity).mantissa > 0n);
}

function totalAssetAmounts(entries: AssetAmountEntry[], commodity: string): MoneyAmount {
  return { commodity, quantity: sumQuantities(entries.map(({ amount }) => amount.quantity)) };
}

/** 同一商品下，逐账户纳入正余额；用于资产图及历史比较。 */
export function positiveAssetTotal(accounts: readonly BalanceAccount[], commodity: string, excludedAccounts: readonly string[]): MoneyAmount {
  return totalAssetAmounts(positiveAssetAmounts(assetAmounts(accounts, commodity, excludedAccounts)), commodity);
}

const ASSET_COLOR_SATURATION = 52;
const ASSET_COLOR_LIGHTNESS = 37;

/** 以完整账户名取色，切换商品、图形或筛选时保持同色。 */
function assetAccountHue(account: string): number {
  let hash = 0;
  for (const char of account) hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  return hash % 360;
}

function assetAccountColor(hue: number): string {
  return `hsl(${hue} ${ASSET_COLOR_SATURATION}% ${ASSET_COLOR_LIGHTNESS}%)`;
}

function assetTileForeground(hue: number): AssetChartEntry["foreground"] {
  const lightness = ASSET_COLOR_LIGHTNESS / 100;
  const amplitude = (ASSET_COLOR_SATURATION / 100) * Math.min(lightness, 1 - lightness);
  // 将 CSS HSL 转为线性 sRGB，再按 WCAG 相对亮度比较黑白。
  const linearChannel = (offset: number) => {
    const phase = (offset + hue / 30) % 12;
    const srgb = lightness - amplitude * Math.max(-1, Math.min(phase - 3, 9 - phase, 1));
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * linearChannel(0) + 0.7152 * linearChannel(8) + 0.0722 * linearChannel(4);
  const blackContrast = (luminance + 0.05) / 0.05;
  const whiteContrast = 1.05 / (luminance + 0.05);
  return blackContrast >= whiteContrast ? "#000" : "#fff";
}

/** 两种图与图例共用同一份账户、原币金额及占比。筛选入口始终保留完整账户路径。 */
export function assetDistributionView(state: AccountsControllerState, selectedCommodity?: string): AssetDistributionView {
  const options = state.assetDistribution;
  const commodityOptions = assetCommodityOptions(state);
  const commodity = selectedCommodity ?? (options?.commodity && commodityOptions.includes(options.commodity)
    ? options.commodity : commodityOptions.includes("CNY") ? "CNY" : commodityOptions[0]);
  const excludedAccounts = options?.excludedAccounts ?? [];
  const excluded = new Set(excludedAccounts);
  const source = state.snapshot?.assets.accounts ?? [];
  const accounts = assetAccountNames(state).map((account) => ({ account, excluded: excluded.has(account) }));
  const visible = commodity ? assetAmounts(source, commodity, excludedAccounts) : [];
  const palette = [
    { color: "#225bd0", foreground: "#fff" }, { color: "#248674", foreground: "#000" },
    { color: "#7258b7", foreground: "#fff" }, { color: "#b17b20", foreground: "#000" },
    { color: "#407eae", foreground: "#000" }, { color: "#9b5579", foreground: "#fff" },
  ] as const;
  const ranked = commodity ? positiveAssetAmounts(assetAmounts(source, commodity, [])) : [];
  ranked.sort((a, b) => compareAmountsDescending(a.amount, b.amount));
  const positive = ranked.filter(({ account }) => !excluded.has(account));
  const seriesColors = new Map(ranked.slice(0, palette.length).map(({ account }, index) => [account, palette[index]!]));
  const total = commodity ? totalAssetAmounts(positive, commodity) : undefined;
  const current = state.snapshot;
  const previous = state.assetBaseline?.snapshot;
  const previousTotal = previous && total ? positiveAssetTotal(previous.assets.accounts, total.commodity, excludedAccounts) : undefined;
  return {
    mode: options?.mode ?? "bar", commodity, commodityOptions, total, accounts,
    comparisonLoading: state.assetBaseline?.loading ?? false,
    comparison: current && previous && total && previousTotal ? {
      ...periodComparison(total, previousTotal),
      currentPeriod: { date: current.asOf, amount: total },
      previousPeriod: { date: previous.asOf, amount: previousTotal },
    } : undefined,
    positive: total ? positive.map((entry) => {
      const hue = assetAccountHue(entry.account);
      return {
        ...entry,
        ...(seriesColors.get(entry.account) ?? { color: assetAccountColor(hue), foreground: assetTileForeground(hue) }),
        fraction: ratioString(entry.amount.quantity, total.quantity),
        percent: percentString(entry.amount.quantity, total.quantity),
      };
    }) : [],
    overdrafts: visible.filter(({ amount }) => decimalParts(amount.quantity).mantissa < 0n),
    excludedCount: accounts.filter((account) => account.excluded).length,
  };
}

/* CSS 仅在 600–<1024 面板应用测量结果。此处用实际绘图区宽度推算图例列宽，
 * 与图例未换行时的完整宽度比较。分栏常量由 bundle 注入 CSS。 */
export const LEGEND_COLUMN_GAP = 14;
export const LEGEND_MIN_COLUMN_WIDTH = 230;
export const LEGEND_CHART_FRACTION = 1.25;

export function assetLegendLayout(plotWidth: number, fullLegendWidth: number): "beside" | "below" {
  const column = Math.max(LEGEND_MIN_COLUMN_WIDTH, (plotWidth - LEGEND_COLUMN_GAP) / (LEGEND_CHART_FRACTION + 1));
  return column >= fullLegendWidth ? "beside" : "below";
}

export type PageFooterDot = "neutral" | "warning" | "success";
export interface PageFooterStatus { key: string; dot: PageFooterDot; }

/** 页脚唯一状态模型：自上而下首项命中，同时给出文案键与圆点类型；圆点仅是视觉辅助（aria-hidden），
 * 含义由文字表达。文案键与 bundle 字典的 footer.* 一一对应，与 pageBodyView 同为领域层判定。 */
export function pageFooterStatus(state: AccountsControllerState): PageFooterStatus {
  if (state.error || state.candidatesError) return { key: "footer.refreshFailed", dot: "warning" };
  if (state.candidatesLoading) return { key: "footer.checkingLedgers", dot: "neutral" };
  if (state.loading) return { key: state.snapshot ? "footer.refreshing" : "footer.waitingLedger", dot: "neutral" };
  if (state.stale) return { key: "footer.stale", dot: "warning" };
  if (state.snapshot && !state.snapshot.assets.accounts.length && !state.snapshot.liabilities.accounts.length) return { key: "footer.noData", dot: "neutral" };
  if (state.snapshot) return { key: "footer.updated", dot: "success" };
  return { key: state.candidates ? "footer.zero" : "footer.checkingLedgers", dot: "neutral" };
}

export function spendCommodityOptions(result: MonthlySpendSummary | undefined): string[] {
  if (!result) return [];
  const amounts = [...result.accounts.flatMap((row) => row.amounts), ...result.pendingRefundAmounts];
  return [...new Set(amounts.map(({ commodity }) => commodity))].sort();
}

/** 月度净支出摘要指标（首屏双指标卡的支出侧）：商品解析、两期比较与失败状态在此集中判定，
 * 摘要卡与支出板块共用同一份输出。比较标签按归属月选择：当前月「较上月同期」，历史月「较上月」，
 * 由所选月份与余额日期唯一决定（comparisonLabelKey），不依赖上期数据是否就绪。
 * 上期读取中 comparisonLoading；上期缺失（含单独失败）仅缺比较，不与「上期为零」混淆；
 * 整月失败无结果时 stale=false（不可用），旧结果保留时 stale=true（可标明更新时间）。 */
export interface MonthlySpendMetric {
  month: string;
  months: string[];
  commodity?: string;
  commodities: string[];
  total?: MoneyAmount;
  comparisonLabelKey: string;
  comparison?: PeriodComparison & {
    currentPeriod?: { begin: string; end: string; amount: MoneyAmount };
    previousPeriod?: { begin: string; end: string; amount: MoneyAmount };
  };
  comparisonLoading: boolean;
  loading: boolean;
  error?: string;
  stale: boolean;
  refreshedAt?: number;
}

export function monthlySpendView(state: AccountsControllerState, selectedCommodity?: string): MonthlySpendMetric | undefined {
  const view = state.monthlySpend;
  if (!view) return undefined;
  const result = view.result;
  const prior = view.baseline?.period;
  const commodities = [...new Set([...spendCommodityOptions(result), ...prior?.totals.map(({ commodity }) => commodity) ?? []])].sort();
  const currentCommodities = spendCommodityOptions(result);
  const preferred = currentCommodities.length ? currentCommodities : commodities;
  const commodity = selectedCommodity ?? (commodities.includes(view.commodity ?? "") ? view.commodity : preferred.includes("CNY") ? "CNY" : preferred[0]);
  const total = result?.totals.find((item) => item.commodity === commodity) ?? (commodity && result ? { commodity, quantity: "0" } : undefined);
  const previousTotal = total && prior ? prior.totals.find((item) => item.commodity === total.commodity) ?? { commodity: total.commodity, quantity: "0" } : undefined;
  return {
    month: view.month,
    months: view.months,
    commodity,
    commodities,
    total,
    // selectedMonth 只在用户选中早于余额月份的历史月时存在；未选中即当前月。标签因此在
    // 上期读取中、失败或不可用时同样成立（spec「净支出较上月同期」「较上月」）。
    comparisonLabelKey: view.selectedMonth !== undefined ? "comparison.spend.historical" : "comparison.spend.current",
    comparison: previousTotal && total ? {
      ...periodComparison(total, previousTotal),
      currentPeriod: { begin: result!.begin, end: result!.end, amount: total },
      previousPeriod: { begin: prior!.begin, end: prior!.end, amount: previousTotal },
    } : undefined,
    comparisonLoading: view.baseline?.loading ?? false,
    loading: view.loading,
    error: view.error,
    stale: Boolean(view.error && view.refreshedAt !== undefined),
    refreshedAt: view.refreshedAt,
  };
}

/** 两项指标共用原币。刷新或换月时保留用户已选的币种，即使该期数额为零。 */
export function overviewCurrencyView(state: AccountsControllerState, selected?: string): { commodity?: string; options: string[] } {
  const balanceUnits = [state.snapshot, state.assetBaseline?.snapshot].flatMap((snapshot) => snapshot
    ? [...snapshot.assets.accounts, ...snapshot.liabilities.accounts].flatMap(({ amounts }) => amounts.map(({ commodity }) => commodity))
    : []);
  const options = [...new Set([...balanceUnits, ...monthlySpendView(state)?.commodities ?? [], ...(selected ? [selected] : [])])].sort();
  return { commodity: selected ?? (options.includes("CNY") ? "CNY" : options[0]), options };
}

function netWorthAmounts(snapshot: BalanceSnapshot, commodity: string) {
  const amounts = assetAmounts(snapshot.assets.accounts, commodity, []);
  const positive = totalAssetAmounts(positiveAssetAmounts(amounts), commodity);
  const overdraftAccounts = amounts.filter(({ amount }) => decimalParts(amount.quantity).mantissa < 0n);
  const overdrafts = totalAssetAmounts(overdraftAccounts, commodity);
  // 余额快照保留分录符号：应还为负，溢缴为正。透支已经计入资产负余额。
  const liabilities = snapshot.liabilities.totals.find((amount) => amount.commodity === commodity) ?? { commodity, quantity: "0" };
  const debtBalance = { commodity, quantity: sumQuantities([overdrafts.quantity, liabilities.quantity]) };
  const total = { commodity, quantity: sumQuantities([positive.quantity, debtBalance.quantity]) };
  return { positive, overdrafts, liabilities, total, debtBalance, overdraftAccounts };
}

export function netWorthView(state: AccountsControllerState, commodity: string | undefined) {
  const current = state.snapshot;
  if (!current || !commodity) return undefined;
  const amounts = netWorthAmounts(current, commodity);
  const previous = state.assetBaseline?.snapshot;
  const prior = previous ? netWorthAmounts(previous, commodity).total : undefined;
  return {
    ...amounts,
    comparisonLoading: state.assetBaseline?.loading ?? false,
    comparison: previous && prior ? {
      ...periodComparison(amounts.total, prior),
      currentPeriod: { date: current.asOf, amount: amounts.total },
      previousPeriod: { date: previous.asOf, amount: prior },
    } : undefined,
  };
}

export function canExcludeAssetFromDistribution(state: AccountsControllerState, account: string, commodity: string | undefined): boolean {
  return Boolean(commodity && state.snapshot?.assets.accounts.some((entry) => entry.account === account && entry.amounts.some((amount) =>
    amount.commodity === commodity && decimalParts(amount.quantity).mantissa > 0n)));
}

/** 类目按净额降序排列，保留金额精度和同额类目的既有顺序。 */
export function compareAmountsDescending(a: MoneyAmount, b: MoneyAmount): number {
  const difference = decimalParts(sumQuantities([b.quantity, a.quantity.startsWith("-") ? a.quantity.slice(1) : "-" + a.quantity])).mantissa;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export interface SpendCategoryNode {
  account: string;
  name: string;
  total: MoneyAmount;
  direct?: MoneyAmount;
  children: SpendCategoryNode[];
}

export function spendCategoryTree(result: MonthlySpendSummary | undefined, commodity: string): SpendCategoryNode[] {
  if (!result) return [];
  const directAmounts = new Map<string, MoneyAmount>();
  for (const row of result.accounts) {
    const amount = row.amounts.find((item) => item.commodity === commodity);
    if (amount) directAmounts.set(row.account, amount);
  }
  const roots: SpendCategoryNode[] = [];
  const nodes = new Map<string, SpendCategoryNode>();
  for (const [account, direct] of [...directAmounts.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    const segments = account.split(":");
    let siblings = roots;
    let node: SpendCategoryNode | undefined;
    for (let depth = Math.min(1, segments.length - 1); depth < segments.length; depth++) {
      const path = segments.slice(0, depth + 1).join(":");
      node = nodes.get(path);
      if (!node) {
        node = { account: path, name: segments[depth]!, total: { commodity, quantity: "0" }, children: [] };
        nodes.set(path, node);
        siblings.push(node);
      }
      siblings = node.children;
    }
    if (node) node.direct = direct;
  }
  const totalFor = (node: SpendCategoryNode): string => {
    const quantities = node.children.map(totalFor);
    if (node.direct) quantities.push(node.direct.quantity);
    node.total.quantity = sumQuantities(quantities);
    return node.total.quantity;
  };
  roots.forEach(totalFor);
  return roots;
}

export interface SpendChartEntry {
  account: string;
  amount: MoneyAmount;
  /** 按正净额合计计算的百分比。零额与负额类目没有占比。 */
  percent?: string;
}

export interface SpendChartView {
  entries: SpendChartEntry[];
  positiveTotal?: MoneyAmount;
  hasNonPositive: boolean;
}

/** 类目比例条共用正净额合计。零额和负额仍保留精确金额。 */
export function spendCategoryChart(nodes: SpendCategoryNode[], commodity: string): SpendChartView {
  const positive = nodes.filter(({ total }) => decimalParts(total.quantity).mantissa > 0n);
  const positiveTotal = positive.length ? { commodity, quantity: sumQuantities(positive.map(({ total }) => total.quantity)) } : undefined;
  const entries = nodes.map(({ account, total }) => ({
    account, amount: total,
    percent: positiveTotal && decimalParts(total.quantity).mantissa > 0n
      ? percentString(total.quantity, positiveTotal.quantity) : undefined,
  }));
  return { entries, positiveTotal, hasNonPositive: positive.length < nodes.length };
}

/** 比较类目比例条的分母与摘要净支出，决定是否补充准确的分母金额。 */
export function spendChartDenominatorDiffers(positiveTotal: MoneyAmount | undefined, netTotal: MoneyAmount | undefined): boolean {
  if (!positiveTotal || !netTotal || positiveTotal.commodity !== netTotal.commodity) return false;
  return !decimalsEqual(positiveTotal.quantity, netTotal.quantity);
}

/* ═══ 退款确认命令：账户页只生成命令文本，写入由同一账本工作区的受控流程完成 ═══ */

export const REFUND_COMMAND_NAME = "moneypal-refund";

/** 退款归属的恒等投影：只保留解析契约的 account、commodity、quantity 三个字段。
 * 预览请求（宿主）、命令解析（退款命令）与命令生成（本文件）三处共用；
 * 以本文件为单一来源——客户端 bundle 独立转译、不能 require 共享模块，宿主与退款命令模块由此引入。 */
export function refundAllocationRows(allocations: readonly RefundAllocation[]): Array<{ account: string; commodity: string; quantity: string }> {
  return allocations.map(({ account, commodity, quantity }) => ({ account, commodity, quantity }));
}

/** 生成复制到同一账本 MoneyPal 会话的退款确认命令。
 * 字段与 dsh-moneypal/refund 命令的解析契约一一对应；任一字段缺失（含预览未就绪）时
 * 返回 undefined，页面不提供确认入口。命令只是转交请求，不携带账本路径。 */
export function refundConfirmCommand(input: {
  workspaceId?: string; asOf?: string; refundId?: string; purchaseId?: string;
  allocations?: RefundAllocation[]; snapshot?: string;
}): string | undefined {
  const { workspaceId, asOf, refundId, purchaseId, allocations, snapshot } = input;
  if (!workspaceId || !asOf || !refundId || !purchaseId || !snapshot || !allocations?.length) return undefined;
  return `/${REFUND_COMMAND_NAME} ${JSON.stringify({
    workspaceId,
    asOf,
    refundId,
    purchaseId,
    allocations: refundAllocationRows(allocations),
    snapshot,
  })}`;
}

/* ═══ 资金明细视图模型：bundle 按此渲染；文案键是与 bundle 字典的契约 ═══ */

export type TransactionsBodyView =
  | { kind: "loading" }
  | { kind: "retryable"; message: string }
  | { kind: "empty"; clearable: boolean }
  | { kind: "list"; transactions: RegisterTransaction[]; hasMore: boolean };

/** 资金明细正文判定（顺序固定）：加载 → 失败（可重试，携带安全文案）→ 无流水 → 列表。
 * 失败与无流水是不同状态；尚无流水状态（undefined）按加载呈现。
 * 无流水时 clearable 标记账户/商品/关键字筛选是否生效：生效的空结果提供「清除筛选」入口。 */
export function transactionsBodyView(state?: TransactionsViewState): TransactionsBodyView {
  if (!state || state.loading) return { kind: "loading" };
  if (state.error) return { kind: "retryable", message: state.error };
  if (!state.transactions.length) {
    return { kind: "empty", clearable: !state.spendCategory && Boolean(state.account || state.commodity || state.search || state.kind || state.expenseAccount) };
  }
  return { kind: "list", transactions: state.transactions, hasMore: state.hasMore };
}

/** 窄屏详情屏判定（纯函数）：资金明细页签、窄屏模式、详情屏打开且选中交易仍在列表时，
 * 工作区切换到详情屏（隐藏列表，显示返回按钮）；其余情况（含宽屏两栏同屏、未选中、页签离开）均为列表屏。
 * bundle 据此设置 data-detail、在打开时聚焦返回按钮并在返回时恢复滚动与焦点。 */
export function transactionDetailScreen(state: AccountsControllerState): boolean {
  return state.tab === "transactions" && state.narrow
    && (state.transactions?.analysisOpen === true
      || (state.transactions?.detailOpen === true && state.transactions.selected !== undefined));
}

/** 资金明细页脚状态：自上而下首项命中，同时给出文案键与圆点类型；含义由文字表达。
 * 键与 bundle 字典 footer.* 一一对应，与 pageFooterStatus 同为领域层判定。 */
export function transactionsFooterStatus(state: AccountsControllerState): PageFooterStatus {
  if (!state.selection) return pageFooterStatus(state);
  const view = state.transactions;
  if (view?.error) return { key: "footer.refreshFailed", dot: "warning" };
  if (!view || view.loading) return { key: "footer.readingTransactions", dot: "neutral" };
  if (!view.transactions.length) return { key: "footer.noTransactions", dot: "neutral" };
  return { key: "footer.transactionsUpdated", dot: "success" };
}

/** 整笔金额：按商品精确求和「去向侧」（quantity 非负）分录；仅当非零去向分录共用同一商品时返回合计，
 * 换汇/证券交易按正侧商品给出（如 10 STOCK）；多个商品视为无可确定的整笔金额（返回 null，界面以
 * 「多商品」标注并引导查看分录）。全部去向分录为零时，唯一商品返回零合计。十进制字符串全程不经浮点。 */
export function transactionTotal(transaction: RegisterTransaction): MoneyAmount | null {
  const positive = transaction.postings.map((posting) => posting.units).filter((units) => !units.quantity.startsWith("-"));
  const commodities = new Set(positive.filter((units) => units.quantity !== "0").map((units) => units.commodity));
  if (commodities.size > 1) return null;
  if (commodities.size === 1) {
    const commodity = [...commodities][0]!;
    return { commodity, quantity: sumQuantities(positive.filter((units) => units.commodity === commodity).map((units) => units.quantity)) };
  }
  const all = new Set(positive.map((units) => units.commodity));
  if (all.size !== 1) return null;
  return { commodity: [...all][0]!, quantity: "0" };
}

/** 全部账户视图的列表行金额：可绘图交易（transactionFlow 非空）显示整笔金额；
 * 不可绘图交易不显示整笔金额——正侧合计跨多个商品时显示「多商品」（kind: "multi"），
 * 单一商品但不守恒或全零（换汇、证券、不平衡）时显示「查看分录」（kind: "postings"）。
 * 整笔金额取分流图的 total，与详情头部的可确定金额同一来源。 */
export type TransactionListTotal =
  | { kind: "total"; amount: MoneyAmount }
  | { kind: "multi" }
  | { kind: "postings" };

export function transactionListTotal(transaction: RegisterTransaction): TransactionListTotal {
  const flow = transactionFlow(transaction);
  if (flow) return { kind: "total", amount: flow.total };
  return transactionTotal(transaction) ? { kind: "postings" } : { kind: "multi" };
}

/** 精确十进制求和：BigInt 尾数 + 小数位对齐（与余额快照同一表示），结果保留可用小数位。 */
function sumQuantities(quantities: string[]): string {
  let mantissa = 0n; let places = 0;
  for (const quantity of quantities) {
    const [integer, fraction = ""] = quantity.split(".");
    const parsed = BigInt(`${integer}${fraction}`);
    const target = Math.max(places, fraction.length);
    mantissa = mantissa * 10n ** BigInt(target - places) + parsed * 10n ** BigInt(target - fraction.length);
    places = target;
  }
  const negative = mantissa < 0n;
  const digits = (negative ? -mantissa : mantissa).toString().padStart(places + 1, "0");
  return `${negative ? "-" : ""}${places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits}`;
}

/** 列表行主标题：商户优先，其次摘要。 */
export function transactionLabel(transaction: RegisterTransaction): string {
  return transaction.payee ?? transaction.narration;
}

/** 列表行来源摘要：负分录（来源侧）账户名按分录顺序去重；无来源（如收入）返回空数组。 */
export function transactionSources(transaction: RegisterTransaction): string[] {
  const sources: string[] = [];
  for (const posting of transaction.postings) {
    if (posting.units.quantity.startsWith("-") && !sources.includes(posting.account)) sources.push(posting.account);
  }
  return sources;
}

/* ═══ 单笔详情分流带：资格判定、图数据与选中分支展示（bundle 按原型几何渲染 SVG） ═══ */

/** 分流带分支：交易内一条非零分录；同一账户重复出现保持分行，凭分录序号准确定位。 */
export interface FlowBranch {
  /** 分录在交易内的序号（0 起）：图节点与原始分录行经此双向定位。 */
  postingIndex: number;
  /** true = 来源侧（负分录）；false = 去向侧（正分录）。 */
  source: boolean;
  account: string;
  /** 分支金额：原始单位的绝对值，保留账本精度。 */
  amount: MoneyAmount;
  /** 带宽占比 = 金额 / 正侧合计，精确小数字符串（12 位舍入去尾零）；像素绘制允许再舍入。 */
  fraction: string;
}

/** 分流带图数据：仅当交易满足分流资格时由 transactionFlow 返回（null = 不绘图）。 */
export interface TransactionFlow {
  /** 全体分录（含零值分录）共用的唯一商品。 */
  commodity: string;
  /** 整笔金额 = 正侧合计 = |负侧合计|（非零）。 */
  total: MoneyAmount;
  /** 来源侧分支，按分录序号。 */
  sources: FlowBranch[];
  /** 去向侧分支，按分录序号。 */
  destinations: FlowBranch[];
  /** 是否多来源：多来源经汇合点，单来源直连。 */
  joined: boolean;
}

/** 选中分支展示数据：所属账户、准确金额（绝对值 + 商品）与占整笔比例。 */
export interface FlowBranchView {
  postingIndex: number;
  source: boolean;
  account: string;
  amount: MoneyAmount;
  /** 占整笔比例：100×金额/正侧合计，1 位小数半进位舍入并去尾零（如 "25"、"33.3"）。 */
  percent: string;
}

/** 精确十进制解析：整数与全部小数位合成 BigInt 尾数（含符号），与余额快照同一表示。 */
function decimalParts(quantity: string): { mantissa: bigint; places: number } {
  const [integer, fraction = ""] = quantity.split(".");
  return { mantissa: BigInt(`${integer}${fraction}`), places: fraction.length };
}

/** 同标度对齐后精确比较两个十进制字符串。 */
function decimalsEqual(a: string, b: string): boolean {
  const left = decimalParts(a);
  const right = decimalParts(b);
  const places = Math.max(left.places, right.places);
  return left.mantissa * 10n ** BigInt(places - left.places) === right.mantissa * 10n ** BigInt(places - right.places);
}

/** 精确十进制商：round(|n|/d × 10^scale)，BigInt 半进位，全程不经浮点。 */
function scaledQuotient(numerator: string, denominator: string, scale: number): bigint {
  const n = decimalParts(numerator);
  const d = decimalParts(denominator);
  const places = Math.max(n.places, d.places);
  const scaledN = n.mantissa * 10n ** BigInt(places - n.places) * 10n ** BigInt(scale);
  const scaledD = d.mantissa * 10n ** BigInt(places - d.places);
  return (2n * scaledN + scaledD) / (2n * scaledD);
}

export function transactionCategoryWidth(amount: MoneyAmount, largest: MoneyAmount): string {
  return `${scaledQuotient(amount.quantity, largest.quantity, 2)}%`;
}

/** 带宽占比：|n|/total 舍入到 12 位小数并去尾零（"0.75"、"1"、"0.333333333333"）。 */
function ratioString(numerator: string, denominator: string): string {
  const digits = scaledQuotient(numerator, denominator, 12).toString().padStart(13, "0");
  const integer = digits.slice(0, -12);
  const fraction = digits.slice(-12).replace(/0+$/u, "");
  return fraction ? `${integer}.${fraction}` : integer;
}

/** 显示占比：100×|n|/total，1 位小数半进位舍入并去尾零（"25"、"33.3"、"100"）。 */
function percentString(numerator: string, denominator: string): string {
  const mantissa = scaledQuotient(numerator, denominator, 3);
  const integer = mantissa / 10n;
  const decimal = mantissa % 10n;
  return decimal === 0n ? `${integer}` : `${integer}.${decimal}`;
}

/** 原始单位的绝对值：仅去符号，保留账本精度。 */
function absoluteQuantity(quantity: string): string { return quantity.startsWith("-") ? quantity.slice(1) : quantity; }

/** 分流资格与图数据：仅当全部分录（含零值分录）共用同一商品、正负两侧原始单位合计精确等额且非零时
 * 返回图数据；换汇、证券（units 跨商品）、全零金额与不守恒交易返回 null，详情直接逐行展示原始分录
 * （成本、价格、商品可见）。零值分录不进入分支（仍保留在原始分录列表）；判断与合计全程精确十进制。 */
export function transactionFlow(transaction: RegisterTransaction): TransactionFlow | null {
  const postings = transaction.postings;
  if (!postings.length) return null;
  const commodities = new Set(postings.map((posting) => posting.units.commodity));
  if (commodities.size !== 1) return null;
  const commodity = postings[0]!.units.commodity;
  const positive = postings.filter((posting) => !posting.units.quantity.startsWith("-"));
  const negativeAbs = postings.filter((posting) => posting.units.quantity.startsWith("-")).map((posting) => absoluteQuantity(posting.units.quantity));
  const total = sumQuantities(positive.map((posting) => posting.units.quantity));
  if (!decimalsEqual(total, sumQuantities(negativeAbs))) return null;
  if (decimalParts(total).mantissa === 0n) return null;
  const sources: FlowBranch[] = [];
  const destinations: FlowBranch[] = [];
  postings.forEach((posting, postingIndex) => {
    if (decimalParts(posting.units.quantity).mantissa === 0n) return;
    const source = posting.units.quantity.startsWith("-");
    (source ? sources : destinations).push({
      postingIndex, source, account: posting.account,
      amount: { commodity, quantity: absoluteQuantity(posting.units.quantity) },
      fraction: ratioString(absoluteQuantity(posting.units.quantity), total),
    });
  });
  return { commodity, total: { commodity, quantity: total }, sources, destinations, joined: sources.length > 1 };
}

/** 默认选中分支：优先账户筛选视图的精确账户参与的第一条分录（按分录序号；控制器传 view.account，
 * 无账户筛选时传 null），否则第一条有去向（正）的分录。守恒且非零保证去向侧非空。 */
export function defaultFlowPosting(flow: TransactionFlow, preferredAccount?: string | null): FlowBranch {
  if (preferredAccount) {
    const preferred = [...flow.sources, ...flow.destinations]
      .filter((branch) => branch.account === preferredAccount)
      .sort((left, right) => left.postingIndex - right.postingIndex)[0];
    if (preferred) return preferred;
  }
  return flow.destinations[0] ?? flow.sources[0]!;
}

/** 选中分支展示数据：所属账户、准确金额（绝对值 + 商品）与占整笔比例；
 * 序号不在图内（零值分录、越界）返回 null。 */
export function flowBranchView(flow: TransactionFlow, postingIndex: number): FlowBranchView | null {
  const branch = [...flow.sources, ...flow.destinations].find((item) => item.postingIndex === postingIndex);
  if (!branch) return null;
  return { postingIndex, source: branch.source, account: branch.account, amount: branch.amount, percent: percentString(branch.amount.quantity, flow.total.quantity) };
}

/* ═══ 资金明细筛选与日期（Ticket 02）：客户端预检与账户视图展示数据 ═══ */

/** 起止日期（均含当天）的客户端预检：两端必须是真实日历日的 YYYY-MM-DD 且 begin ≤ end。
 * 反向或非法日期不发起请求（与服务端校验一致的本地判定）。 */
export function isValidTransactionRange(begin: string, end: string): boolean {
  return isAbsoluteDate(begin) && isAbsoluteDate(end) && begin <= end;
}

export function isAbsoluteDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

/** 按账本的负债根名判定，不依赖账户是否仍出现在非零余额列表。
 * 因此信用卡余额归零后，历史还款仍按「应还余额」视角展示。 */
export function isLiabilityAccount(account: string, root = "Liabilities"): boolean {
  return account === root || account.startsWith(root + ":");
}

/** 账户视图的本笔余额变化：该精确账户分录按商品求和（同一账户多次出现时求和，分录仍保持分行）。
 * 给定商品时只汇总该商品分录（无该商品分录返回 null）；未给定时非零商品多于一个返回 null（界面以
 * 多商品标注）。十进制字符串全程不经浮点；负债取反由展示层以 negate 完成，这里不做符号改写。 */
export function transactionAccountEffect(transaction: RegisterTransaction, account: string, commodity?: string): MoneyAmount | null {
  const postings = transaction.postings.filter((posting) => posting.account === account);
  if (!postings.length) return null;
  if (commodity !== undefined) {
    const matched = postings.filter((posting) => posting.units.commodity === commodity);
    if (!matched.length) return null;
    return { commodity, quantity: sumQuantities(matched.map((posting) => posting.units.quantity)) };
  }
  const commodities = new Set(postings.filter((posting) => posting.units.quantity !== "0").map((posting) => posting.units.commodity));
  if (commodities.size > 1) return null;
  if (commodities.size === 1) {
    const only = [...commodities][0]!;
    return { commodity: only, quantity: sumQuantities(postings.filter((posting) => posting.units.commodity === only).map((posting) => posting.units.quantity)) };
  }
  const all = new Set(postings.map((posting) => posting.units.commodity));
  if (all.size !== 1) return null;
  return { commodity: [...all][0]!, quantity: sumQuantities(postings.map((posting) => posting.units.quantity)) };
}

/** 详情头部的账户余额变化：该精确账户的全部分录按商品求和并逐商品列出（商品升序），
 * 供账户筛选视图在整笔金额之外展示「该账户的变化」（spec：单笔详情保留全部商品，不受商品筛选影响）。
 * 与列表行同规则（负债按应还余额视角取反），负债的符号改写由展示层以 negate 完成，这里给原始变化。
 * 账户不参与本笔时返回空数组；同一商品的和为零（含零值分录）也按 0 列出。十进制字符串全程不经浮点。 */
export function transactionAccountEffects(transaction: RegisterTransaction, account: string): MoneyAmount[] {
  const quantities = new Map<string, string[]>();
  for (const posting of transaction.postings) {
    if (posting.account !== account) continue;
    const grouped = quantities.get(posting.units.commodity);
    if (grouped) grouped.push(posting.units.quantity);
    else quantities.set(posting.units.commodity, [posting.units.quantity]);
  }
  return [...quantities]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([commodity, grouped]) => ({ commodity, quantity: sumQuantities(grouped) }));
}
