import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, chmod, mkdtemp, mkdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { apply } from "../src/dsh.js";
import { omitSchemaDescriptions } from "./contract-fixtures.js";

let root: string; let engineRuntime: string; let originalPython: string | undefined;

type PromptSection = { name: string; order: number; text: string | (() => string) };
type Definition = { name: string; timeoutMs?: number; execute: (args: unknown, exec: unknown) => Promise<unknown> };
type QuestionRequest = { questions: Array<{ id: string; question: string; detail?: string; header?: string; options: Array<{ label: string; description: string }>; intent?: { kind: "plan-review"; approve: string } }> };

function applyPlugin(definitions: Definition[], sections: PromptSection[], userQuestions?: { ask: (request: QuestionRequest) => Promise<{ answers: Array<{ id: string; selected: string[] }> }> }): void {
  apply({
    tools: { register: (definition) => definitions.push(definition as unknown as Definition) },
    systemPrompt: { section: (section) => { sections.push(section); return () => undefined; } },
    effect: (callback) => callback(),
    ...(userQuestions ? { userQuestions } : {}),
  });
}

before(async () => {
  root = await mkdtemp(join(tmpdir(), "dsh-moneypal-dsh-"));
  engineRuntime = join(root, "engine-runtime.sh");
  await writeFile(engineRuntime, `#!/bin/sh
request=$(cat)
case "$request" in *'"operation":"list_accounts"'*) printf '%s' '{"protocolVersion":1,"runtime":{"python":"3.11.11","beancount":"3.2.3","beanquery":"0.2.0"},"ok":true,"result":{"accounts":["Assets:C-钱包"]}}' ;; *'"text":"午餐"'*) printf '%s' '{"protocolVersion":1,"runtime":{"python":"3.11.11","beancount":"3.2.3","beanquery":"0.2.0"},"ok":true,"result":{"range":{"begin":"2026-01-01","end":"2026-02-01"},"truncated":true,"transactions":[{"date":"2026-01-02","flag":"*","payee":"商店","narration":"午餐","tags":["food"],"links":["receipt-1"],"metadata":{"receipt":"A-1"},"postings":[{"account":"Assets:C-现金","units":{"commodity":"CNY","quantity":"-12.5"},"cost":{"currency":"CNY","number":"10","date":"2026-01-01","label":null},"price":{"commodity":"USD","quantity":"2"},"flag":null,"metadata":{"note":"含税"}}]}]}}' ;; *'"operation":"register"'*) printf '%s' '{"protocolVersion":1,"runtime":{"python":"3.11.11","beancount":"3.2.3","beanquery":"0.2.0"},"ok":true,"result":{"range":{"begin":null,"end":null},"truncated":false,"transactions":[]}}' ;; *'"operation":"balance"'*) printf '%s' '{"protocolVersion":1,"runtime":{"python":"3.11.11","beancount":"3.2.3","beanquery":"0.2.0"},"ok":true,"result":{"range":{"begin":null,"end":null},"accounts":[],"totals":[]}}' ;; *) printf '%s' '{"protocolVersion":1,"runtime":{"python":"3.11.11","beancount":"3.2.3","beanquery":"0.2.0"},"ok":true,"result":{"valid":true}}' ;; esac
`, { mode: 0o700 });
  await chmod(engineRuntime, 0o700); originalPython = process.env.MONEYPAL_PYTHON; process.env.MONEYPAL_PYTHON = engineRuntime;
});

after(async () => {
  if (originalPython === undefined) delete process.env.MONEYPAL_PYTHON; else process.env.MONEYPAL_PYTHON = originalPython;
  await rm(root, { recursive: true, force: true });
});

test("DSH 注册六个稳定的只读工具、受确认保护的写入和初始化工具", async () => {
  const workspace = join(root, "workspace");
  const ledger = join(workspace, "default");
  await mkdir(join(ledger, "transactions"), { recursive: true });
  await writeFile(join(ledger, "main.beancount"), 'include "accounts.beancount"\ninclude "transactions/*.beancount"\n');
  await writeFile(join(ledger, "accounts.beancount"), "2026-01-01 open Assets:C-钱包\n");
  await writeFile(join(ledger, "transactions", "2026.beancount"), "");

  const definitions: Definition[] = [];
  const sections: PromptSection[] = [];
  applyPlugin(definitions, sections);

  assert.deepEqual(definitions.map((definition) => definition.name), [
    "finance_query_register",
    "finance_get_balance",
    "finance_get_income_statement",
    "finance_get_balance_sheet",
    "finance_list_accounts",
    "finance_validate_journal",
    "finance_add_transactions",
    "finance_initialize_ledger",
  ]);
  for (const definition of definitions) {
    const schema = (definition as unknown as { parameters: { type?: unknown } }).parameters;
    assert.equal(schema.type, "object", `${definition.name} 必须注册为 object JSON Schema`);
  }
  assert.equal(definitions.find((definition) => definition.name === "finance_add_transactions")?.timeoutMs, undefined);
  assert.equal(definitions.find((definition) => definition.name === "finance_query_register")?.timeoutMs, 30_000);
  assert.deepEqual(
    omitSchemaDescriptions((definitions.find((definition) => definition.name === "finance_initialize_ledger") as unknown as { parameters: unknown }).parameters),
    omitSchemaDescriptions({ type: "object", properties: {}, additionalProperties: false }),
  );
  assert.deepEqual(
    omitSchemaDescriptions((definitions.find((definition) => definition.name === "finance_add_transactions") as unknown as { parameters: unknown }).parameters),
    omitSchemaDescriptions({
      type: "object",
      properties: {
        transactions: {
          type: "array",
          description: "同一自然年的普通候选交易；整批一次预览、一次确认、一次原子提交。",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              date: { type: "string", description: "交易日期，YYYY-MM-DD。" },
              description: { type: "string", description: "交易说明（成为 Beancount narration），非空单行文本。" },
              postings: {
                type: "array",
                description: "至少两个分录；最多一个分录可省略 amount，由 Beancount booking 推导平衡金额。",
                minItems: 2,
                items: {
                  type: "object",
                  properties: {
                    account: { type: "string", description: "已在 accounts.beancount 中声明的账户名称。" },
                    amount: { type: "string", description: "可选金额，格式如 286 CNY 或 -12.50 USD；整笔交易只能使用一种商品。" },
                  },
                  required: ["account"],
                  additionalProperties: false,
                },
              },
            },
            required: ["date", "description", "postings"],
            additionalProperties: false,
          },
        },
      },
      required: ["transactions"],
      additionalProperties: false,
    }),
  );

  const accounts = definitions.find((definition) => definition.name === "finance_list_accounts");
  assert.ok(accounts);
  assert.deepEqual(
    await accounts.execute({}, { agent: { session: { header: { cwd: workspace } } }, signal: new AbortController().signal }),
    { accounts: ["Assets:C-钱包"] },
  );

  assert.deepEqual(sections.map((section) => section.name), ["dsh-moneypal:date-defaults"]);
});

test("DSH 适配器将空流水和空余额包装为对象输出", async () => {
  const workspace = join(root, "empty-query-workspace");
  const ledger = join(workspace, "default");
  await mkdir(join(ledger, "transactions"), { recursive: true });
  await writeFile(join(ledger, "main.beancount"), 'include "accounts.beancount"\ninclude "transactions/*.beancount"\n');
  await writeFile(join(ledger, "accounts.beancount"), "2026-01-01 open Assets:C-钱包\n");
  await writeFile(join(ledger, "transactions", "2026.beancount"), "");

  const definitions: Definition[] = [];
  applyPlugin(definitions, []);
  const execution = { agent: { session: { header: { cwd: workspace } } }, signal: new AbortController().signal };
  const register = definitions.find((definition) => definition.name === "finance_query_register");
  const balance = definitions.find((definition) => definition.name === "finance_get_balance");
  assert.ok(register);
  assert.ok(balance);

  assert.deepEqual(await register.execute({}, execution), { range: { begin: null, end: null }, truncated: false, transactions: [] });
  assert.deepEqual(await balance.execute({}, execution), { range: { begin: null, end: null }, accounts: [], totals: [] });
});

const CANNONICAL_LUNCH = '2026-08-25 * "午餐"\n  Expenses:Food   12 CNY\n  Assets:Wallet  -12 CNY\n';

/** 写入路径的托管运行时假脚本：probe/preview/validate_candidates 返回固定结果，loadedFiles 指向真实账本文件。 */
async function writeFake(name: string, ledger: string, result: { transactions: string[]; transactionText: string; amountSummary: Array<Record<string, string>>; duplicateWarnings: unknown[] }): Promise<string> {
  const runtime = join(root, `${name}-write-runtime.sh`);
  const loadedFiles = [join(ledger, "main.beancount"), join(ledger, "accounts.beancount"), join(ledger, "transactions", "2026.beancount")];
  const preview = { validation: "passed", ...result, loadedFiles };
  await writeFile(runtime, `#!/bin/sh
request=$(cat)
case "$request" in
  *'"operation":"probe"'*) printf '%s' '{"protocolVersion":1,"runtime":{"python":"3.11.11","beancount":"3.2.3","beanquery":"0.2.0"},"ok":true,"result":{"pythonVersion":"3.11.0","beancountVersion":"3.2.3","beanqueryVersion":"0.2.0","beancountAvailable":true}}' ;;
  *'"operation":"preview"'*) printf '%s' '${JSON.stringify({ protocolVersion: 1, runtime: { python: "3.11.11", beancount: "3.2.3", beanquery: "0.2.0" }, ok: true, result: preview })}' ;;
  *'"operation":"validate_candidates"'*) printf '%s' '${JSON.stringify({ protocolVersion: 1, runtime: { python: "3.11.11", beancount: "3.2.3", beanquery: "0.2.0" }, ok: true, result: { valid: true, loadedFiles } })}' ;;
  *) printf '%s' '{"protocolVersion":1,"runtime":{"python":"3.11.11","beancount":"3.2.3","beanquery":"0.2.0"},"ok":true,"result":{"valid":true}}' ;;
esac
`, { mode: 0o700 });
  await chmod(runtime, 0o700);
  return runtime;
}

async function withPython(runtime: string, action: () => Promise<void>): Promise<void> {
  const original = process.env.MONEYPAL_PYTHON;
  process.env.MONEYPAL_PYTHON = runtime;
  try { await action(); } finally {
    if (original === undefined) delete process.env.MONEYPAL_PYTHON;
    else process.env.MONEYPAL_PYTHON = original;
  }
}

test("根 Agent 确认后写入交易，子 Agent 不会写入", async () => {
  const workspace = join(root, "write-workspace");
  const ledger = join(workspace, "default");
  const transactionFile = join(ledger, "transactions", "2026.beancount");
  await mkdir(join(ledger, "transactions"), { recursive: true });
  await writeFile(join(ledger, "main.beancount"), 'include "accounts.beancount"\ninclude "transactions/*.beancount"\n');
  await writeFile(join(ledger, "accounts.beancount"), "2026-01-01 open Assets:Wallet\n2026-01-01 open Expenses:Food\n");
  await writeFile(transactionFile, "");

  const definitions: Definition[] = [];
  let confirmation: QuestionRequest | undefined;
  applyPlugin(definitions, [], { ask: async (request) => {
    confirmation = request;
    return { answers: [{ id: "confirm_finance_write", selected: ["记入"] }] };
  } });
  const add = definitions.find((definition) => definition.name === "finance_add_transactions");
  assert.ok(add);
  const args = { transactions: [{ date: "2026-08-25", description: "午餐", postings: [{ account: "Expenses:Food", amount: "12 CNY" }, { account: "Assets:Wallet" }] }] };
  const runtime = await writeFake("root-write", ledger, {
    transactions: [CANNONICAL_LUNCH],
    transactionText: CANNONICAL_LUNCH,
    amountSummary: [{ commodity: "CNY", income: "0", expenses: "12", netIncome: "-12" }],
    duplicateWarnings: [],
  });
  await withPython(runtime, async () => {
    const rootResult = await add.execute(args, { agent: { session: { header: { cwd: workspace } } }, signal: new AbortController().signal });
    assert.deepEqual(rootResult, {
      targetFile: "transactions/2026.beancount",
      transactions: [CANNONICAL_LUNCH],
      transactionText: CANNONICAL_LUNCH,
    });
  });
  assert.equal(await (await import("node:fs/promises")).readFile(transactionFile, "utf8"), CANNONICAL_LUNCH);
  assert.deepEqual(confirmation?.questions, [{
      id: "confirm_finance_write",
      question: "确认执行这份记账计划吗？",
      detail: `共 **1** 笔交易。\n\n## 收支汇总\n\n| 币种 | 收入 | 支出 | 净额 |\n| --- | ---: | ---: | ---: |\n| CNY | 0 | 12 | -12 |\n\n## 交易明细\n\n\`\`\`text\n${CANNONICAL_LUNCH.trimEnd()}\n\`\`\``,
      options: [
        { label: "记入", description: "按以上内容记账。" },
        { label: "取消", description: "不写入账本，可修改后重试。" },
      ],
      intent: { kind: "plan-review", approve: "记入" },
    }]);

  const childResult = await add.execute(args, { agent: { session: { header: { cwd: workspace, parentSession: "parent" } } }, signal: new AbortController().signal });
  assert.deepEqual(childResult, { error: { code: "write_requires_root_agent", message: "子 Agent 不能写入正式账本；请将候选交易交回根 Web Agent 以生成预览并确认。" } });
});

test("整份提交只确认一次，不按数量隐式切分", async () => {
  const workspace = join(root, "no-chunk-workspace");
  const ledger = join(workspace, "default");
  const transactionFile = join(ledger, "transactions", "2026.beancount");
  await mkdir(join(ledger, "transactions"), { recursive: true });
  await writeFile(join(ledger, "main.beancount"), 'include "accounts.beancount"\ninclude "transactions/*.beancount"\n');
  await writeFile(join(ledger, "accounts.beancount"), "2026-01-01 open Assets:Wallet\n2026-01-01 open Expenses:Food\n");
  await writeFile(transactionFile, "");

  const definitions: Definition[] = [];
  let confirmationCount = 0;
  applyPlugin(definitions, [], { ask: async () => {
    confirmationCount += 1;
    return { answers: [{ id: "confirm_finance_write", selected: ["记入"] }] };
  } });
  const add = definitions.find((definition) => definition.name === "finance_add_transactions");
  assert.ok(add);
  const transactions = Array.from({ length: 101 }, (_, index) => ({
    date: "2026-08-25",
    description: `餐费 ${index + 1}`,
    postings: [{ account: "Expenses:Food", amount: "12 CNY" }, { account: "Assets:Wallet" }],
  }));
  const runtime = await writeFake("no-chunk", ledger, {
    transactions: [CANNONICAL_LUNCH],
    transactionText: CANNONICAL_LUNCH,
    amountSummary: [{ commodity: "CNY", income: "0", expenses: "12", netIncome: "-12" }],
    duplicateWarnings: [],
  });
  await withPython(runtime, async () => {
    const result = await add.execute({ transactions }, { agent: { session: { header: { cwd: workspace } } }, signal: new AbortController().signal });
    assert.equal(confirmationCount, 1);
    assert.deepEqual((result as { transactions: string[] }).transactions, [CANNONICAL_LUNCH]);
  });
  assert.equal(await (await import("node:fs/promises")).readFile(transactionFile, "utf8"), CANNONICAL_LUNCH);
});

test("取消确认框时不修改正式账本", async () => {
  const workspace = join(root, "cancel-workspace");
  const ledger = join(workspace, "default");
  const transactionFile = join(ledger, "transactions", "2026.beancount");
  await mkdir(join(ledger, "transactions"), { recursive: true });
  await writeFile(join(ledger, "main.beancount"), 'include "accounts.beancount"\ninclude "transactions/*.beancount"\n');
  await writeFile(join(ledger, "accounts.beancount"), "2026-01-01 open Assets:Wallet\n2026-01-01 open Expenses:Food\n");
  await writeFile(transactionFile, "");
  const definitions: Definition[] = [];
  applyPlugin(definitions, [], { ask: async () => ({ answers: [{ id: "confirm_finance_write", selected: ["取消"] }] }) });
  const add = definitions.find((definition) => definition.name === "finance_add_transactions");
  assert.ok(add);
  const runtime = await writeFake("cancel-confirm", ledger, {
    transactions: [CANNONICAL_LUNCH],
    transactionText: CANNONICAL_LUNCH,
    amountSummary: [{ commodity: "CNY", income: "0", expenses: "12", netIncome: "-12" }],
    duplicateWarnings: [],
  });
  await withPython(runtime, async () => {
    assert.deepEqual(
      await add.execute({ transactions: [{ date: "2026-08-25", description: "午餐", postings: [{ account: "Expenses:Food", amount: "12 CNY" }, { account: "Assets:Wallet" }] }] }, { agent: { session: { header: { cwd: workspace } } }, signal: new AbortController().signal }),
      { error: { code: "cancelled", message: "已取消写入，正式账本未修改。" } },
    );
  });
  assert.equal(await (await import("node:fs/promises")).readFile(transactionFile, "utf8"), "");
});

test("DSH 适配器把缺少工作区转换为结构化错误", async () => {
  const definitions: Definition[] = [];
  applyPlugin(definitions, []);
  const accounts = definitions.find((definition) => definition.name === "finance_list_accounts");
  assert.ok(accounts);

  assert.deepEqual(
    await accounts.execute({}, { agent: { session: { header: {} } }, signal: new AbortController().signal }),
    { error: { code: "invalid_workspace", message: "无法取得调用所属的账本工作区；请在 DSH Web 中打开账本工作区后重试。" } },
  );

  const initialize = definitions.find((definition) => definition.name === "finance_initialize_ledger");
  assert.ok(initialize);
  assert.deepEqual(
    await initialize.execute({}, { agent: { session: { header: {} } }, signal: new AbortController().signal }),
    { error: { code: "invalid_workspace", message: "无法取得调用所属的账本工作区；请在 DSH Web 中打开账本工作区后重试。" } },
  );
});

test("根 Agent 确认后初始化账本，并只返回相对路径", async () => {
  const workspace = join(root, "initialize-workspace");
  const definitions: Definition[] = [];
  let confirmation: QuestionRequest | undefined;
  applyPlugin(definitions, [], { ask: async (request) => {
    confirmation = request;
    return { answers: [{ id: "confirm_ledger_initialization", selected: ["初始化"] }] };
  } });
  const initialize = definitions.find((definition) => definition.name === "finance_initialize_ledger");
  assert.ok(initialize);
  const year = new Date().getFullYear();
  const result = await initialize.execute({}, { agent: { session: { header: { cwd: workspace } } }, signal: new AbortController().signal });
  const expected = {
    initialized: true,
    ledgerDirectory: "default",
    year,
    files: ["default/accounts.beancount", `default/transactions/${year}.beancount`, "default/main.beancount"],
    accounts: ["Assets:C-现金", "Liabilities:C-信用卡", "Equity:C-期初余额", "Expenses:C-餐饮", "Income:C-工资"],
  };
  assert.deepEqual(result, expected);
  assert.equal(JSON.stringify(result).includes(workspace), false);
  assert.equal(await readFile(join(workspace, "default", "transactions", `${year}.beancount`), "utf8"), "");
  assert.match(confirmation?.questions[0]?.detail ?? "", new RegExp(`\\*\\*${year}\\*\\* 年账本`, "u"));
  assert.match(confirmation?.questions[0]?.detail ?? "", /default\/main\.beancount/u);
  assert.match(confirmation?.questions[0]?.detail ?? "", /Assets:C-现金/u);
});

test("初始化确认取消、子 Agent 和已有账本均不写入", async () => {
  const cancelled = join(root, "initialize-cancelled");
  const definitions: Definition[] = [];
  let prompts = 0;
  applyPlugin(definitions, [], { ask: async () => {
    prompts += 1;
    return { answers: [{ id: "confirm_ledger_initialization", selected: ["取消"] }] };
  } });
  const initialize = definitions.find((definition) => definition.name === "finance_initialize_ledger");
  assert.ok(initialize);
  const execution = { agent: { session: { header: { cwd: cancelled } } }, signal: new AbortController().signal };
  assert.deepEqual(
    await initialize.execute({}, execution),
    { error: { code: "cancelled", message: "已取消初始化，工作区未修改。" } },
  );
  await assert.rejects(access(join(cancelled, "default")));

  assert.deepEqual(
    await initialize.execute({}, { agent: { session: { header: { cwd: cancelled, parentSession: "parent" } } }, signal: new AbortController().signal }),
    { error: { code: "write_requires_root_agent", message: "子 Agent 不能初始化账本；请交由根 Web Agent 发起并确认。" } },
  );
  assert.equal(prompts, 1);

  const existing = join(root, "initialize-existing");
  await mkdir(join(existing, "default"), { recursive: true });
  assert.deepEqual(
    await initialize.execute({}, { agent: { session: { header: { cwd: existing } } }, signal: new AbortController().signal }),
    { error: { code: "ledger_already_initialized", message: "账本已存在；为避免覆盖，初始化已取消。" } },
  );
  assert.equal(prompts, 1);
});

// ---- 退款确认命令（moneypal-refund）：授权、人工确认与受控写入的适配器接线 ----

type CommandOutcome = { kind: "success" | "error"; text: string };
type CommandDefinition = {
  definitionId: string; name: string; description: string;
  input: { hint: string }; recordInput: boolean;
  handler: (invocation: { rawInput: string; agent?: unknown; signal: AbortSignal }) => Promise<CommandOutcome>;
};

function applyCommandPlugin(options: {
  registry?: { get(id: string): Promise<{ id: string; path: string } | undefined> };
  userQuestions?: { ask: (request: QuestionRequest) => Promise<{ answers: Array<{ id: string; selected: string[] }> }> };
  /** 会话预设投影（真实宿主的 agentPresets 服务）：返回当前生效预设或 undefined（服务缺失/未选择）。 */
  projectedPreset?: () => string | undefined;
}): CommandDefinition[] {
  const commands: CommandDefinition[] = [];
  apply({
    tools: { register: () => undefined },
    systemPrompt: { section: () => () => undefined },
    effect: (callback: () => () => void) => callback(),
    get: (service: string) => {
      if (service === "commands") return { register: (definition: unknown) => { commands.push(definition as CommandDefinition); return () => undefined; } };
      if (service === "workspaceRegistry") return options.registry;
      if (service === "agentPresets") return { presetForSession: () => options.projectedPreset?.() };
      return undefined;
    },
    ...(options.userQuestions ? { userQuestions: options.userQuestions } : {}),
  } as unknown as Parameters<typeof apply>[0]);
  return commands;
}

const COMMAND_SNAPSHOT = "b".repeat(64);
const REFUND_ID = "1".repeat(64);
const PURCHASE_ID = "2".repeat(64);

async function commandLedger(name: string): Promise<{ workspace: string; transactionFile: string; original: string }> {
  const workspace = join(root, name);
  const ledger = join(workspace, "default");
  await mkdir(join(ledger, "transactions"), { recursive: true });
  await writeFile(join(ledger, "main.beancount"), 'include "accounts.beancount"\ninclude "transactions/*.beancount"\n');
  await writeFile(join(ledger, "accounts.beancount"), "2026-01-01 open Assets:C-现金\n2026-01-01 open Expenses:C-餐饮\n");
  const transactionFile = join(ledger, "transactions", "2026.beancount");
  const original = `2026-10-01 * "商店" "外套"
  Expenses:C-餐饮  500 CNY
  Assets:C-现金  -500 CNY
2026-11-10 * "平台" "退款"
  moneypal-refund: TRUE
  Expenses:C-餐饮  -80 CNY
  Assets:C-现金     80 CNY
`;
  await writeFile(transactionFile, original);
  return { workspace, transactionFile, original };
}

/** 退款命令假运行时：refund_preview 返回固定 ready 预览，refund_association 返回对交易文件追加注释的真实字节计划。 */
async function refundCommandFake(name: string, workspace: string): Promise<string> {
  const ledger = await realpath(join(workspace, "default"));
  const files = [join(ledger, "main.beancount"), join(ledger, "accounts.beancount"), join(ledger, "transactions", "2026.beancount")];
  const appended = "\n; 已确认关联\n";
  const original = await readFile(files[2]!, "utf8");
  const plan = {
    files: await Promise.all(files.map(async (file) => ({ file, hash: createHash("sha256").update(await readFile(file)).digest("hex") }))),
    edits: [{
      file: files[2],
      after: createHash("sha256").update(original + appended).digest("hex"),
      edits: [{ offset: Buffer.byteLength(original), length: 0, text: appended }],
    }],
  };
  const preview = {
    status: "ready",
    refund: { date: "2026-11-10", flag: "*", payee: "平台", narration: "退款", tags: [], links: [], metadata: {}, postings: [] },
    purchase: { date: "2026-10-01", flag: "*", payee: "商店", narration: "外套", tags: [], links: [], metadata: {}, postings: [] },
    month: "2026-10",
    allocations: [{ account: "Expenses:C-餐饮", commodity: "CNY", quantity: "-80" }],
    snapshot: COMMAND_SNAPSHOT,
  };
  const runtime = join(root, `${name}-refund-runtime.sh`);
  await writeFile(runtime, `#!/bin/sh
read -r request || true
case "$request" in
  *'"operation":"refund_preview"'*) printf '%s' '${JSON.stringify({ protocolVersion: 1, runtime: { python: "3.11.11", beancount: "3.2.3", beanquery: "0.2.0" }, ok: true, result: preview })}' ;;
  *'"operation":"refund_association"'*) printf '%s' '${JSON.stringify({ protocolVersion: 1, runtime: { python: "3.11.11", beancount: "3.2.3", beanquery: "0.2.0" }, ok: true, result: plan })}' ;;
  *) printf '%s' '{"protocolVersion":1,"runtime":{"python":"3.11.11","beancount":"3.2.3","beanquery":"0.2.0"},"ok":true,"result":{"valid":true}}' ;;
esac
`, { mode: 0o700 });
  await chmod(runtime, 0o700);
  return runtime;
}

const commandInput = (workspaceId: string, snapshot: string) => JSON.stringify({
  workspaceId, asOf: "2026-11-26", refundId: REFUND_ID, purchaseId: PURCHASE_ID,
  allocations: [{ account: "Expenses:C-餐饮", commodity: "CNY", quantity: "-80" }], snapshot,
});

test("moneypal-refund 命令经登记工作区授权和人工确认后执行受控写入", async () => {
  const { workspace, transactionFile, original } = await commandLedger("refund-command-ok");
  let prompts: QuestionRequest[] = [];
  const commands = applyCommandPlugin({
    registry: { get: async (id) => (id === "w-refund" ? { id, path: workspace } : undefined) },
    userQuestions: { ask: async (request) => { prompts.push(request); return { answers: [{ id: request.questions[0]!.id, selected: ["确认归属"] }] }; } },
  });
  assert.deepEqual(commands.map((definition) => definition.name), ["moneypal-refund"]);
  assert.deepEqual(commands.map((definition) => definition.definitionId), ["dsh-moneypal/refund"]);
  assert.equal(commands[0]!.recordInput, false);

  const runtime = await refundCommandFake("refund-command-ok", workspace);
  await withPython(runtime, async () => {
    // 真实宿主回归（0.2.2-rc.5 实测）：会话创建后才切换到 MoneyPal 预设时，header.agentPreset 仍是
    // 创建时快照 "standard"，当前预设只存在于 agentPresets 服务的会话投影；投影缺失或非 MoneyPal
    // 时必须在触达引擎与人工确认前拒绝（零提示、零写入）。授权放行用过期快照证明（预览核对在授权之后）。
    const projected: { preset: string | undefined } = { preset: "dsh-moneypal" };
    const switchedCommands = applyCommandPlugin({
      registry: { get: async (id) => (id === "w-refund" ? { id, path: workspace } : undefined) },
      userQuestions: { ask: async () => { throw new Error("授权探针不应触达人工确认"); } },
      projectedPreset: () => projected.preset,
    });
    const staleSnapshot = await switchedCommands[0]!.handler({
      rawInput: commandInput("w-refund", "c".repeat(64)),
      agent: { session: { header: { cwd: workspace, agentPreset: "standard" } } },
      signal: new AbortController().signal,
    });
    assert.equal(staleSnapshot.kind, "error");
    assert.match(staleSnapshot.text, /重新生成预览/u, "投影记录 dsh-moneypal 时授权放行（header 快照不是权威），到达预览核对");

    projected.preset = "standard";
    const switchedBack = await switchedCommands[0]!.handler({
      rawInput: commandInput("w-refund", COMMAND_SNAPSHOT),
      agent: { session: { header: { cwd: workspace, agentPreset: "standard" } } },
      signal: new AbortController().signal,
    });
    assert.equal(switchedBack.kind, "error");
    assert.match(switchedBack.text, /根会话/u);

    // 无 agentPresets 服务（降级路径）：按 header 快照判断。
    const fallbackCommands = applyCommandPlugin({
      registry: { get: async (id) => (id === "w-refund" ? { id, path: workspace } : undefined) },
      userQuestions: { ask: async () => { throw new Error("降级路径不应触达人工确认"); } },
    });
    const fallbackRejected = await fallbackCommands[0]!.handler({
      rawInput: commandInput("w-refund", COMMAND_SNAPSHOT),
      agent: { session: { header: { cwd: workspace, agentPreset: "standard" } } },
      signal: new AbortController().signal,
    });
    assert.equal(fallbackRejected.kind, "error");
    assert.match(fallbackRejected.text, /根会话/u);

    const outcome = await commands[0]!.handler({
      rawInput: commandInput("w-refund", COMMAND_SNAPSHOT),
      agent: { session: { header: { cwd: workspace, agentPreset: "dsh-moneypal" } } },
      signal: new AbortController().signal,
    });
    assert.equal(outcome.kind, "success");
  });
  assert.equal(prompts.length, 1);
  assert.deepEqual(prompts[0]!.questions[0]!.options.map((option) => option.label), ["确认归属", "取消"]);
  assert.deepEqual(prompts[0]!.questions[0]!.intent, { kind: "plan-review", approve: "确认归属" });
  assert.equal(await readFile(transactionFile, "utf8"), original + "\n; 已确认关联\n");
  assert.equal(await exists(join(workspace, "default", ".moneypal-write.lock")), false);
  assert.equal(await exists(join(workspace, "default", ".moneypal-refund-pending.json")), false);
});

test("取消退款确认或预览过期时不写入", async () => {
  const cancelled = await commandLedger("refund-command-cancel");
  const stale = await commandLedger("refund-command-stale");
  let prompts = 0;
  const commands = applyCommandPlugin({
    registry: {
      get: async (id) => {
        if (id === "w-refund") return { id, path: cancelled.workspace };
        if (id === "w-stale") return { id, path: stale.workspace };
        return undefined;
      },
    },
    userQuestions: { ask: async () => { prompts += 1; return { answers: [{ id: "confirm_moneypal_refund", selected: ["取消"] }] }; } },
  });
  const runtime = await refundCommandFake("refund-command-cancel", cancelled.workspace);
  await withPython(runtime, async () => {
    const cancelOutcome = await commands[0]!.handler({
      rawInput: commandInput("w-refund", COMMAND_SNAPSHOT),
      agent: { session: { header: { cwd: cancelled.workspace, agentPreset: "dsh-moneypal" } } },
      signal: new AbortController().signal,
    });
    assert.equal(cancelOutcome.kind, "error");
    assert.match(cancelOutcome.text, /已取消/u);
    assert.equal(prompts, 1);
    assert.equal(await readFile(cancelled.transactionFile, "utf8"), cancelled.original);

    // 预览快照与命令携带的不一致：在询问人工确认前拒绝，零写入。
    const staleOutcome = await commands[0]!.handler({
      rawInput: commandInput("w-stale", "c".repeat(64)),
      agent: { session: { header: { cwd: stale.workspace, agentPreset: "dsh-moneypal" } } },
      signal: new AbortController().signal,
    });
    assert.equal(staleOutcome.kind, "error");
    assert.match(staleOutcome.text, /重新生成预览/u);
    assert.equal(prompts, 1, "预览过期时不得再询问人工确认");
    assert.equal(await readFile(stale.transactionFile, "utf8"), stale.original);
  });
});

test("子代理或未登记工作区的退款确认不触达写入", async () => {
  const { workspace, transactionFile, original } = await commandLedger("refund-command-denied");
  let prompts = 0;
  const commands = applyCommandPlugin({
    registry: { get: async () => undefined },
    userQuestions: { ask: async () => { prompts += 1; return { answers: [{ id: "confirm_moneypal_refund", selected: ["确认归属"] }] }; } },
  });
  const runtime = await refundCommandFake("refund-command-denied", workspace);
  await withPython(runtime, async () => {
    const childOutcome = await commands[0]!.handler({
      rawInput: commandInput("w-refund", COMMAND_SNAPSHOT),
      agent: { session: { header: { cwd: workspace, parentSession: "parent", agentPreset: "dsh-moneypal" } } },
      signal: new AbortController().signal,
    });
    assert.equal(childOutcome.kind, "error");
    assert.match(childOutcome.text, /根会话/u);
    assert.equal(prompts, 0);
    assert.equal(await readFile(transactionFile, "utf8"), original);

    // 权限撤销：登记查无此工作区，在触达引擎前拒绝。
    const revokedOutcome = await commands[0]!.handler({
      rawInput: commandInput("w-refund", COMMAND_SNAPSHOT),
      agent: { session: { header: { cwd: workspace, agentPreset: "dsh-moneypal" } } },
      signal: new AbortController().signal,
    });
    assert.equal(revokedOutcome.kind, "error");
    assert.match(revokedOutcome.text, /工作区/u);
    assert.equal(prompts, 0);
    assert.equal(await readFile(transactionFile, "utf8"), original);
  });
});

test("退款恢复命令在没有待恢复记录时直接返回", async () => {
  const { workspace, transactionFile, original } = await commandLedger("refund-command-recover");
  const commands = applyCommandPlugin({
    registry: { get: async (id) => ({ id, path: workspace }) },
    userQuestions: { ask: async () => ({ answers: [{ id: "confirm_moneypal_refund", selected: ["确认恢复"] }] }) },
  });
  const runtime = await refundCommandFake("refund-command-recover", workspace);
  await withPython(runtime, async () => {
    // DSH 去掉命令名后的两种参数写法都进入恢复分支。
    for (const rawInput of ["recover w-refund", 'recover "w-refund"']) {
      const outcome = await commands[0]!.handler({
        rawInput,
        agent: { session: { header: { cwd: workspace, agentPreset: "dsh-moneypal" } } },
        signal: new AbortController().signal,
      });
      assert.equal(outcome.kind, "success");
      assert.match(outcome.text, /没有待恢复/u);
    }
  });
  assert.equal(await readFile(transactionFile, "utf8"), original);
});

test("写入结果不确定时给出可执行的恢复命令", async () => {
  const { workspace, transactionFile, original } = await commandLedger("refund-command-uncertain");
  const commands = applyCommandPlugin({
    registry: { get: async (id) => (id === "w-refund" ? { id, path: workspace } : undefined) },
    userQuestions: { ask: async () => ({ answers: [{ id: "confirm_moneypal_refund", selected: ["确认归属"] }] }) },
  });
  const runtime = await refundCommandFake("refund-command-uncertain", workspace);
  const previous = process.env.MONEYPAL_FAULT_REFUND_PARTIAL;
  process.env.MONEYPAL_FAULT_REFUND_PARTIAL = "1";
  try {
    await withPython(runtime, async () => {
      const outcome = await commands[0]!.handler({
        rawInput: commandInput("w-refund", COMMAND_SNAPSHOT),
        agent: { session: { header: { cwd: workspace, agentPreset: "dsh-moneypal" } } },
        signal: new AbortController().signal,
      });
      assert.equal(outcome.kind, "error");
      assert.match(outcome.text, /状态待核对/u);
      assert.match(outcome.text, /\/moneypal-refund recover w-refund/u);
    });
  } finally {
    if (previous === undefined) delete process.env.MONEYPAL_FAULT_REFUND_PARTIAL;
    else process.env.MONEYPAL_FAULT_REFUND_PARTIAL = previous;
  }
  // 记录保留等待人工恢复，已发布的文件不回滚。
  assert.equal(await exists(join(workspace, "default", ".moneypal-refund-pending.json")), true);
  assert.notEqual(await readFile(transactionFile, "utf8"), original);
});

async function exists(path: string): Promise<boolean> {
  try { await stat(path); return true; } catch { return false; }
}
