import { access } from "node:fs/promises";
import { join } from "node:path";
import { readBalanceSnapshot } from "./balance.js";
// LedgerTransactionsFilter 是资金明细筛选的领域类型单一来源；readLedgerTransactions 已是运行时依赖，类型引用不新增依赖。
import { isTransactionType, readLedgerTransactions, type LedgerTransactionsFilter } from "./transactions.js";
import { ledgerCandidates, probePath, type RegistryEntity, type WorkspaceRegistryView } from "./ledger-registry.js";
// 退款归属投影与 64 位十六进制校验为共享领域助手；客户端 bundle 的单一来源在 client.ts（见 refundAllocationRows）。
import { refundAllocationRows } from "./client.js";
import { createLedgerEngine } from "./finance/engine.js";
import { FinanceError } from "./finance/errors.js";
import { readAbsoluteDate } from "./finance/date.js";
import { isHex64 } from "./finance/ids.js";
import type { RefundAllocation } from "./finance/types.js";

type LiveSession = { header?: { cwd?: unknown } };
type BalanceResult = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string; details: Record<string, never> } };
type RpcResult = { ok: true; value: BalanceResult };
type RpcScope = "balance" | "ledger";
interface HostContext {
  sessions: { get(id: string): LiveSession | undefined };
  connection: { fetch: { register(route: { path: string; methods: string[]; requestBody: "buffered"; fetch(request: Request): Promise<Response> }): () => void | Promise<void> } };
  /** Cordis Context 服务读取入口：可选服务（workspaceRegistry 等）经此按名获取，不写入 inject。 */
  get(name: string): unknown;
  /** Cordis 内建日志服务：随 Context 必定存在，不写入 inject，直接调用。 */
  logger: { warn(message: string): void };
  /** Cordis 生命周期：注册的 disposer 随插件卸载释放。 */
  effect(callback: () => () => void | Promise<void>, name?: string): unknown;
}

export const name = "dsh-moneypal";
export const inject = ["sessions", "connection"];

/** Web profile 的全局只读入口；Agent 工具仍由 /dsh 提供。 */
export function apply(ctx: HostContext): void {
  for (const endpoint of ["capability", "balances"] as const) {
    registerRpc(ctx, `dsh-moneypal/${endpoint}`, `dsh-moneypal.${endpoint}()`, "balance", (payload, signal) => handleBalance(ctx, endpoint, payload, signal));
  }
  registerRpc(ctx, "dsh-moneypal/ledger-candidates", "dsh-moneypal.ledger-candidates()", "ledger", (payload) => handleCandidates(ctx));
  registerRpc(ctx, "dsh-moneypal/ledger-balances", "dsh-moneypal.ledger-balances()", "ledger", (payload, signal) => handleLedgerBalances(ctx, payload, signal));
  registerRpc(ctx, "dsh-moneypal/ledger-monthly-spend", "dsh-moneypal.ledger-monthly-spend()", "ledger", (payload, signal) => handleLedgerMonthlySpend(ctx, payload, signal));
  registerRpc(ctx, "dsh-moneypal/ledger-refund-preview", "dsh-moneypal.ledger-refund-preview()", "ledger", (payload, signal) => handleRefundPreview(ctx, payload, signal));
  registerRpc(ctx, "dsh-moneypal/ledger-transactions", "dsh-moneypal.ledger-transactions()", "ledger", (payload, signal) => handleLedgerTransactions(ctx, payload, signal));
}

/** 信封校验与响应封装对所有路由一致；domain 差异只在 handle 内。 */
function registerRpc(ctx: HostContext, method: string, event: string, scope: RpcScope, handle: (payload: unknown, signal: AbortSignal) => Promise<RpcResult>): void {
  ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/${method}`,
    methods: ["POST"],
    requestBody: "buffered",
    async fetch(request) {
      if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
        return new Response("content type must be application/json", { status: 415 });
      }
      let message: unknown;
      try { message = await request.json(); } catch { return new Response("invalid request", { status: 400 }); }
      if (!message || typeof message !== "object" || Array.isArray(message)) return new Response("invalid request", { status: 400 });
      const envelope = message as { type?: unknown; rpcId?: unknown; method?: unknown; payload?: unknown };
      if (envelope.type !== "client-request" || typeof envelope.rpcId !== "string" || !envelope.rpcId || envelope.method !== method) {
        return new Response("invalid request", { status: 400 });
      }
      const result = await handle(envelope.payload, request.signal);
      return Response.json({ type: "server-response", rpcId: envelope.rpcId, result });
    },
  }), event);
}

async function handleBalance(ctx: HostContext, endpoint: "capability" | "balances", payload: unknown, signal: AbortSignal): Promise<RpcResult> {
  try {
    const request = readRequest(payload);
    const session = ctx.sessions.get(request.sessionId);
    const cwd = session?.header?.cwd;
    if (typeof cwd !== "string" || !cwd) throw new BalanceRpcError("session_unavailable", "当前会话尚未挂载账本工作区，请稍后重试。");
    if (endpoint === "capability") return success({ candidate: await exists(join(cwd, "default", "main.beancount")) });
    if (endpoint === "balances") {
      if (!request.asOf) throw new BalanceRpcError("malformed_request", "余额日期必须使用 YYYY-MM-DD 格式。");
      return success(await readBalanceSnapshot(cwd, request.asOf, signal));
    }
    throw new BalanceRpcError("malformed_request", "不支持的余额请求。");
  } catch (error) {
    return failure(ctx, error, "balance");
  }
}

/** 候选查询：不接收工作区路径或筛选条件（payload 忽略），每次调用现取注册表。
 * 服务缺失或 list 故障都是整体失败（workspace_registry_unavailable），与成功返回零个候选可区分。 */
async function handleCandidates(ctx: HostContext): Promise<RpcResult> {
  try {
    const entities = await callRegistry(ctx, "list");
    return success({ candidates: await ledgerCandidates(entities) });
  } catch (error) {
    return failure(ctx, error, "ledger");
  }
}

/** 读取 workspaceRegistry 并调用指定方法：服务缺失、方法形状不符或调用故障统一抛出
 * workspace_registry_unavailable（整体失败可重试），与「登记存在但查无记录」的专用错误码可区分。 */
async function callRegistry(ctx: HostContext, method: "list" | "get", ...args: unknown[]): Promise<unknown> {
  const registry = ctx.get("workspaceRegistry") as WorkspaceRegistryView | undefined;
  if (!registry || typeof registry[method] !== "function") throw new BalanceRpcError("workspace_registry_unavailable", REGISTRY_UNAVAILABLE_MESSAGE);
  try { return await (registry[method] as (...callArgs: unknown[]) => unknown)(...args); } catch { throw new BalanceRpcError("workspace_registry_unavailable", REGISTRY_UNAVAILABLE_MESSAGE); }
}

/** 余额查询：先验证请求格式，再经登记解析链把宿主解析出的工作区交给现有余额引擎。 */
async function handleLedgerBalances(ctx: HostContext, payload: unknown, signal: AbortSignal): Promise<RpcResult> {
  try {
    const request = readLedgerRequest(payload);
    const path = await resolveWorkspacePath(ctx, request.workspaceId);
    return success(await readBalanceSnapshot(path, request.asOf, signal));
  } catch (error) {
    return failure(ctx, error, "ledger");
  }
}

async function handleLedgerMonthlySpend(ctx: HostContext, payload: unknown, signal: AbortSignal): Promise<RpcResult> {
  try {
    const { workspaceId, asOf } = readLedgerRequest(payload);
    const { month, periodEnd: inputPeriodEnd, detail, summary, pendingRefundPage } = payload as {
      month?: unknown; periodEnd?: unknown; detail?: unknown; summary?: unknown; pendingRefundPage?: unknown;
    };
    if (month !== undefined && (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/u.test(month) || month.startsWith("0000") || month > asOf.slice(0, 7))) {
      throw new BalanceRpcError("malformed_request", "支出月份必须使用 YYYY-MM 格式，且不能晚于截至日期所在月。");
    }
    const periodEnd = inputPeriodEnd === undefined ? undefined : readRpcDate(inputPeriodEnd, "支出区间结束日期");
    if (periodEnd !== undefined && (!periodEnd.startsWith((month ?? asOf.slice(0, 7)) + "-") || periodEnd > asOf)) {
      throw new BalanceRpcError("malformed_request", "支出区间结束日期必须在所选月份内，且不能晚于截至日期。");
    }
    if ((summary !== undefined && (summary !== true || detail !== undefined || pendingRefundPage !== undefined))
      || (pendingRefundPage !== undefined && detail !== undefined)) {
      throw new BalanceRpcError("malformed_request", "支出汇总、类目明细和待归属退款分页须分别查询。");
    }
    const category = readSpendCategory(detail);
    const refundPage = pendingRefundPage === undefined ? undefined : readRpcPage(pendingRefundPage);
    const path = await resolveWorkspacePath(ctx, workspaceId);
    const engine = createLedgerEngine({ ledgerWorkspace: path });
    const period = { asOf, month, periodEnd };
    if (summary === true) return success(await engine.getMonthlySpendSummary(period, signal));
    if (refundPage !== undefined) return success(await engine.getPendingRefundPage({ ...period, page: refundPage }, signal));
    return success(await engine.getMonthlySpend({ ...period, detail: category }, signal));
  } catch (error) {
    return failure(ctx, error, "ledger");
  }
}

function readSpendCategory(value: unknown) {
  if (value === undefined) return undefined;
  if (value && typeof value === "object") {
    const detail = value as { account?: unknown; commodity?: unknown; page?: unknown };
    const account = readOptionalText(detail.account, "费用账户");
    const commodity = readOptionalText(detail.commodity, "费用商品");
    if (account && commodity) return detail.page === undefined
      ? { account, commodity }
      : { account, commodity, page: readRpcPage(detail.page) };
  }
  throw new BalanceRpcError("malformed_request", "类目明细必须提供完整费用账户与商品。");
}

async function handleRefundPreview(ctx: HostContext, payload: unknown, signal: AbortSignal): Promise<RpcResult> {
  try {
    const { workspaceId, asOf } = readLedgerRequest(payload);
    const request = payload as { refundId?: unknown; purchaseId?: unknown; allocations?: unknown };
    const { refundId, purchaseId, allocations } = request;
    if (!isHex64(refundId) || (purchaseId !== undefined && !isHex64(purchaseId))
      || (allocations !== undefined && (!purchaseId || !Array.isArray(allocations) || !allocations.every(isRefundAllocation)))) {
      throw new BalanceRpcError("malformed_request", "退款预览请求格式无效。");
    }
    const path = await resolveWorkspacePath(ctx, workspaceId);
    const rows = allocations === undefined ? undefined : refundAllocationRows(allocations as RefundAllocation[]);
    return success(await createLedgerEngine({ ledgerWorkspace: path }).getRefundPreview({ asOf, refundId, purchaseId, allocations: rows }, signal));
  } catch (error) {
    return failure(ctx, error, "ledger");
  }
}

function isRefundAllocation(value: unknown): value is RefundAllocation {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<RefundAllocation>;
  return typeof item.account === "string" && typeof item.commodity === "string" && typeof item.quantity === "string";
}

/** 资金明细查询：按登记解析工作区并校验含端日期与筛选条件；bridge 在返回前筛选、汇总与分页。 */
async function handleLedgerTransactions(ctx: HostContext, payload: unknown, signal: AbortSignal): Promise<RpcResult> {
  try {
    const request = readLedgerTransactionsRequest(payload);
    const path = await resolveWorkspacePath(ctx, request.workspaceId);
    return success(await readLedgerTransactions(path, request.begin, request.end, request.filter, signal));
  } catch (error) {
    return failure(ctx, error, "ledger");
  }
}

/** 登记解析链（ledger-balances 与 ledger-transactions 共享）：按工作区 ID 读取登记记录，取宿主解析出的
 * 工作区路径并探测可用性。登记缺失或路径为空抛 workspace_not_registered；目录不可访问抛 workspace_unavailable。 */
async function resolveWorkspacePath(ctx: HostContext, workspaceId: string): Promise<string> {
  const entity = await callRegistry(ctx, "get", workspaceId);
  const workspace = (entity ?? {}) as RegistryEntity;
  const path = typeof workspace.path === "string" ? workspace.path : "";
  if (!path) throw new BalanceRpcError("workspace_not_registered", "该账本工作区已不在 DSH 登记中，请重新选择。");
  if (await probePath(path) !== "ok") throw new BalanceRpcError("workspace_unavailable", "账本工作区暂时无法访问，请稍后重试。");
  return path;
}

function success(value: unknown): RpcResult { return { ok: true, value: { ok: true, value } }; }

function failure(ctx: HostContext, error: unknown, scope: RpcScope): RpcResult {
  const safe = safeError(error);
  ctx.logger.warn(`dsh-moneypal ${scope} RPC ${safe.code}`);
  return { ok: true, value: { ok: false, error: { code: safe.code, message: safe.message, details: {} } } };
}

function readRequest(payload: unknown): { sessionId: string; asOf?: string } {
  if (!payload || typeof payload !== "object") throw new BalanceRpcError("malformed_request", "余额请求格式无效。");
  const request = payload as { sessionId?: unknown; asOf?: unknown };
  if (typeof request.sessionId !== "string" || !request.sessionId) throw new BalanceRpcError("malformed_request", "余额请求格式无效。");
  if (request.asOf !== undefined) {
    try { readAbsoluteDate(request.asOf, "余额日期"); } catch { throw new BalanceRpcError("malformed_request", "余额日期必须使用 YYYY-MM-DD 格式。"); }
  }
  if (request.asOf === undefined && request.sessionId) return { sessionId: request.sessionId };
  return { sessionId: request.sessionId, asOf: request.asOf as string };
}

function readLedgerRequest(payload: unknown): { workspaceId: string; asOf: string } {
  if (!payload || typeof payload !== "object") throw new BalanceRpcError("malformed_request", "余额请求格式无效。");
  const request = payload as { workspaceId?: unknown; asOf?: unknown };
  if (typeof request.workspaceId !== "string" || !request.workspaceId) throw new BalanceRpcError("malformed_request", "余额请求格式无效。");
  try { readAbsoluteDate(request.asOf, "余额日期"); } catch { throw new BalanceRpcError("malformed_request", "余额日期必须使用 YYYY-MM-DD 格式。"); }
  return { workspaceId: request.workspaceId, asOf: request.asOf as string };
}

/** 资金明细请求：工作区 ID 与两端含端日期均为必填；筛选与页码可选且全部服务端校验，
 * 校验产物直接组装为领域筛选类型 LedgerTransactionsFilter（与 readLedgerTransactions 同一形状）。
 * 反向区间拒绝（参照 readStatementRange 的 invalid 处理）；起止同日合法（单日区间）；
 * 引擎的排他次日边界由领域层转换。公开契约只新增字段，不改名或删除既有字段。 */
function readLedgerTransactionsRequest(payload: unknown): { workspaceId: string; begin: string; end: string; filter: LedgerTransactionsFilter } {
  if (!payload || typeof payload !== "object") throw new BalanceRpcError("malformed_request", "流水请求格式无效。");
  const request = payload as { workspaceId?: unknown; begin?: unknown; end?: unknown; account?: unknown; commodity?: unknown; search?: unknown; kind?: unknown; expenseAccount?: unknown; compareMonth?: unknown; page?: unknown };
  if (typeof request.workspaceId !== "string" || !request.workspaceId) throw new BalanceRpcError("malformed_request", "流水请求格式无效。");
  const begin = readRpcDate(request.begin, "开始日期");
  const end = readRpcDate(request.end, "结束日期");
  if (begin > end) throw new BalanceRpcError("invalid_request", "开始日期不能晚于结束日期。");
  const kind = request.kind;
  if (kind !== undefined && !isTransactionType(kind)) throw new BalanceRpcError("malformed_request", "交易类型无效。");
  if (request.compareMonth !== undefined && typeof request.compareMonth !== "boolean") {
    throw new BalanceRpcError("malformed_request", "月份比较选项必须为布尔值。");
  }
  return {
    workspaceId: request.workspaceId,
    begin,
    end,
    filter: {
      account: readOptionalText(request.account, "账户筛选"),
      commodity: readOptionalText(request.commodity, "商品筛选"),
      search: readOptionalText(request.search, "搜索关键字"),
      kind,
      expenseAccount: readOptionalText(request.expenseAccount, "支出类目"),
      compareMonth: request.compareMonth === true,
      page: readRpcPage(request.page),
    },
  };
}

/** 可选文本筛选：缺省表示不筛选；出现时必须是非空字符串（空字符串无法表达筛选意图，按无效处理）。 */
function readOptionalText(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value) throw new BalanceRpcError("malformed_request", `${label}必须是非空字符串。`);
  return value;
}

/** 页码：缺省为第 1 页；出现时必须是 1 起的正整数。 */
function readRpcPage(value: unknown): number {
  if (value === undefined) return 1;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) throw new BalanceRpcError("malformed_request", "页码必须是从 1 开始的正整数。");
  return value;
}

function readRpcDate(value: unknown, label: string): string {
  try { return readAbsoluteDate(value, label); } catch { throw new BalanceRpcError("malformed_request", `${label}必须使用 YYYY-MM-DD 格式。`); }
}

const REGISTRY_UNAVAILABLE_MESSAGE = "暂时无法获取工作区列表，请稍后重试。";

class BalanceRpcError extends Error { constructor(readonly code: string, message: string) { super(message); } }
function safeError(error: unknown): { code: string; message: string } {
  if (error instanceof BalanceRpcError) return error;
  if (error instanceof FinanceError) return { code: error.code, message: error.message };
  return { code: "balance_unavailable", message: "暂时无法读取账户余额，请稍后重试。" };
}
async function exists(path: string): Promise<boolean> { try { await access(path); return true; } catch { return false; } }
