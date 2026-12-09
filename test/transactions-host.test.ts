import assert from "node:assert/strict";
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { apply } from "../src/host.js";
import type { RegisterTransaction } from "../src/finance/types.js";

let root: string; let runtime: string; let capture: string; let originalPython: string | undefined;

/** 固定分页响应仅覆盖适配器透传；筛选、排序与分页在真实运行时套件验证。 */
const page: { transactions: RegisterTransaction[]; hasMore: boolean; commodityOptions: string[]; matchedCount: number } = {
  transactions: [{
    date: "2026-08-27", flag: "*", payee: "区间", narration: "", tags: [], links: [], metadata: {},
    postings: [{
      account: "Assets:C-股票", units: { commodity: "STOCK", quantity: "10" },
      cost: { currency: "CNY", number: "12", date: "2026-06-01", label: "lot-a" },
      price: { commodity: "CNY", quantity: "15" }, flag: null, metadata: {},
    }],
  }],
  hasMore: true, commodityOptions: ["CNY", "STOCK"], matchedCount: 51,
};
const pageFixture = JSON.stringify({
  protocolVersion: 1, runtime: { python: "3.11.11", beancount: "3.2.3", beanquery: "0.2.0" },
  ok: true, result: page,
});

const BROKEN_LAYOUT = `{"protocolVersion":1,"runtime":{"python":"3.11.11","beancount":"3.2.3","beanquery":"0.2.0"},"ok":false,"error":{"code":"invalid_ledger_layout"}}`;

before(async () => {
  root = await mkdtemp(join(tmpdir(), "dsh-moneypal-transactions-"));
  capture = join(root, "last-transactions-page-request.json");
  runtime = join(root, "runtime.sh");
  await writeFile(runtime, `#!/bin/sh
request=$(cat)
printf '%s' "$request" > '${capture}'
case "$request" in
  *'"operation":"transactions_page"'*'"begin":"2026-07-29"'*) printf '%s' '${pageFixture}' ;;
  *broken*) printf '%s' '${BROKEN_LAYOUT}' ;;
  *) printf '%s' '{"protocolVersion":1,"runtime":{"python":"3.11.11","beancount":"3.2.3","beanquery":"0.2.0"},"ok":false,"error":{"code":"invalid_request"}}' ;;
esac
`, { mode: 0o700 });
  await chmod(runtime, 0o700);
  originalPython = process.env.MONEYPAL_PYTHON;
  process.env.MONEYPAL_PYTHON = runtime;
});
after(async () => { if (originalPython === undefined) delete process.env.MONEYPAL_PYTHON; else process.env.MONEYPAL_PYTHON = originalPython; await rm(root, { recursive: true, force: true }); });

async function workspace(name: string): Promise<string> {
  const value = join(root, name); const ledger = join(value, "default");
  await mkdir(join(ledger, "transactions"), { recursive: true });
  await writeFile(join(ledger, "main.beancount"), 'include "accounts.beancount"\ninclude "transactions/*.beancount"\n');
  await writeFile(join(ledger, "accounts.beancount"), "2026-01-01 open Assets:C-现金\n");
  await writeFile(join(ledger, "transactions", "2026.beancount"), "");
  return value;
}

function entity(id: string, path: string, title = id): { id: string; path: string; title: string } { return { id, path, title }; }

function registry(entities: Array<{ id: string; path: string; title: string }>, overrides: { get?: (id: string) => unknown } = {}) {
  const calls: string[] = [];
  const get = (id: string): unknown => { calls.push(id); return overrides.get ? overrides.get(id) : entities.find((candidate) => candidate.id === id); };
  return { list: () => entities, get, calls: () => calls };
}

function rpc(services: Record<string, unknown> = {}) {
  const routes = new Map<string, (request: Request) => Promise<Response>>(); const warnings: string[] = []; const disposers: Array<() => void | Promise<void>> = [];
  const context = { sessions: { get: () => undefined }, connection: { fetch: { register: (route: { path: string; methods: string[]; requestBody: "buffered"; fetch(request: Request): Promise<Response> }) => { assert.deepEqual(route.methods, ["POST"]); assert.equal(route.requestBody, "buffered"); if (routes.has(route.path)) throw new Error("duplicate route"); routes.set(route.path, route.fetch); return () => { routes.delete(route.path); }; } } }, get: (name: string) => services[name], logger: { warn: (message: string) => { warnings.push(message); } }, effect: (callback: () => () => void | Promise<void>) => { const dispose = callback(); disposers.push(dispose); return dispose; } };
  apply(context);
  const call = async (payload: unknown, signal?: AbortSignal) => {
    const response = await routes.get("/api/dsh-moneypal/ledger-transactions")!(new Request("http://localhost/api/dsh-moneypal/ledger-transactions", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "client-request", rpcId: "test-id", method: "dsh-moneypal/ledger-transactions", payload }), signal,
    }));
    assert.equal(response.status, 200);
    const message = await response.json() as { type: string; rpcId: string; result: unknown };
    assert.equal(message.type, "server-response");
    assert.equal(message.rpcId, "test-id");
    return message.result as { ok: true; value: { ok: true; value: unknown } | { ok: false; error: { code: string; message: string; details: Record<string, never> } } };
  };
  return { call, warnings, disposers, routes };
}

type Failed = { ok: true; value: { ok: false; error: { code: string; message: string } } };

test("流水路由转交含端日期、组合筛选和页码，并透传完整页 DTO", async () => {
  const ledger = await workspace("range");
  const service = rpc({ workspaceRegistry: registry([entity("ledger", ledger)]) });
  const filter = { account: "Assets:C-股票", commodity: "STOCK", search: "区间", kind: "expense", expenseAccount: "Expenses:C-日用", page: 2 };
  const result = await service.call({ workspaceId: "ledger", begin: "2026-07-29", end: "2026-08-27", ...filter });
  assert.deepEqual(result.value, { ok: true, value: page });
  const bridgeRequest = JSON.parse(await readFile(capture, "utf8")) as { operation: string; payload: { ledgerDirectory: string; begin: string; end: string } };
  assert.equal(bridgeRequest.operation, "transactions_page");
  assert.deepEqual(bridgeRequest.payload, {
    ledgerDirectory: join(ledger, "default"), begin: "2026-07-29", end: "2026-08-28", ...filter,
  }, "UI 起始日含当天，结束日转换为排他次日边界");
  assert.equal(JSON.stringify(result).includes(root), false, "响应不得携带工作区绝对路径");
});

test("流水请求要求工作区 ID、合法日期与正序区间", async () => {
  const ledger = await workspace("validation");
  const registryService = registry([entity("ledger", ledger)]);
  const service = rpc({ workspaceRegistry: registryService });
  for (const [payload, code] of [
    [{}, "malformed_request"],
    [{ workspaceId: "ledger" }, "malformed_request"],
    [{ begin: "2026-08-01", end: "2026-08-31" }, "malformed_request"],
    [{ workspaceId: "ledger", begin: "2026-13-01", end: "2026-08-31" }, "malformed_request"],
    [{ workspaceId: "ledger", begin: "2026-08-01", end: "not-a-date" }, "malformed_request"],
    [{ workspaceId: "ledger", begin: "2026-08-02", end: "2026-08-01" }, "invalid_request"],
  ] as Array<[unknown, string]>) {
    const result = await service.call(payload) as Failed;
    assert.equal(result.value.error.code, code, JSON.stringify(payload));
  }
  assert.deepEqual(registryService.calls(), [], "校验失败不得触达注册表或引擎");
});

test("登记缺失、目录离线与注册表故障返回专用错误码", async () => {
  const ledger = await workspace("codes");
  const service = rpc({ workspaceRegistry: registry([entity("ledger", ledger), entity("gone", join(root, "ledger-gone"))]) });
  const unregistered = await service.call({ workspaceId: "missing", begin: "2026-08-01", end: "2026-08-31" }) as Failed;
  assert.equal(unregistered.value.error.code, "workspace_not_registered");
  const offline = await service.call({ workspaceId: "gone", begin: "2026-08-01", end: "2026-08-31" }) as Failed;
  assert.equal(offline.value.error.code, "workspace_unavailable");
  const broken = rpc({ workspaceRegistry: registry([], { get: () => { throw new Error("registry down"); } }) });
  const registryFailure = await broken.call({ workspaceId: "ledger", begin: "2026-08-01", end: "2026-08-31" }) as Failed;
  assert.equal(registryFailure.value.error.code, "workspace_registry_unavailable");
  assert.equal(JSON.stringify(registryFailure).includes("registry down"), false);
});

test("布局错误沿用引擎净化码且不暴露路径", async () => {
  const broken = await workspace("broken");
  await writeFile(join(broken, "default", "main.beancount"), 'include "missing.beancount"\n');
  const service = rpc({ workspaceRegistry: registry([entity("broken", broken)]) });
  const result = await service.call({ workspaceId: "broken", begin: "2026-08-01", end: "2026-08-31" }) as Failed;
  assert.equal(result.value.error.code, "invalid_ledger_layout");
  assert.equal(result.value.error.message, "账本布局不符合 MoneyPal 的 Beancount 约束；请修复后重试。");
  assert.equal(JSON.stringify(result).includes(broken), false);
});

test("流水查询取消信号传到运行时", async () => {
  const ledger = await workspace("cancelled");
  const service = rpc({ workspaceRegistry: registry([entity("ledger", ledger)]) });
  const controller = new AbortController();
  controller.abort();
  const result = await service.call({ workspaceId: "ledger", begin: "2026-08-01", end: "2026-08-31" }, controller.signal) as Failed;
  assert.equal(result.value.error.code, "cancelled");
});

test("内部错误净化为稳定响应，警告只记录稳定事件码", async () => {
  const ledger = await workspace("host-error");
  const service = rpc({ workspaceRegistry: registry([entity("ledger", ledger)], { get: () => { throw new Error(`内部探测 ${ledger}`); } }) });
  const result = await service.call({ workspaceId: "ledger", begin: "2026-08-01", end: "2026-08-31" }) as Failed;
  assert.deepEqual(result.value.error, { code: "workspace_registry_unavailable", message: "暂时无法获取工作区列表，请稍后重试。", details: {} });
  assert.equal(JSON.stringify(result).includes(ledger), false);
  assert.deepEqual(service.warnings, ["dsh-moneypal ledger RPC workspace_registry_unavailable"]);
});

test("筛选与页码请求字段全部服务端校验，失败不触达注册表", async () => {
  const ledger = await workspace("filter-validation");
  const registryService = registry([entity("ledger", ledger)]);
  const service = rpc({ workspaceRegistry: registryService });
  for (const [payload, code] of [
    [{ page: 0 }, "malformed_request"],
    [{ page: -1 }, "malformed_request"],
    [{ page: 1.5 }, "malformed_request"],
    [{ page: "2" }, "malformed_request"],
    [{ account: 42 }, "malformed_request"],
    [{ account: "" }, "malformed_request"],
    [{ commodity: true }, "malformed_request"],
    [{ search: 7 }, "malformed_request"],
    [{ kind: "unknown" }, "malformed_request"],
    [{ expenseAccount: "" }, "malformed_request"],
    [{ compareMonth: "true" }, "malformed_request"],
    [{ account: "Assets:C-现金", commodity: "CNY", search: "x", page: 2 }, "invalid_request"],
  ] as Array<[Record<string, unknown>, string]>) {
    const result = await service.call({ workspaceId: "ledger", begin: "2026-08-01", end: "2026-08-31", ...payload }) as Failed;
    assert.equal(result.value.error.code, code, JSON.stringify(payload));
    // 末组组合筛选为合法请求：校验通过后触达 bridge（无匹配分支返回 invalid_request），证明合法字段可通行。
  }
  assert.deepEqual(registryService.calls(), ["ledger"], "非法筛选/页码不得触达注册表，合法组合恰好触达一次");
});
