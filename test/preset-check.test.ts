import assert from "node:assert/strict";
import { execFile, fork, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rename as renameReal, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";

const execute = promisify(execFile);
const workspace = fileURLToPath(new URL("../..", import.meta.url));

interface ParsedPlugin {
  id: string;
  name: string;
  group?: boolean;
  config?: unknown;
}

const { composeDocument, flattenPlugins, diffDeclarationPlugins } = (await import(
  pathToFileURL(join(workspace, "scripts", "preset", "generate.mjs")).href
)) as {
  composeDocument: (text: string) => {
    toJS: () => Array<{ insert: Array<{ id: string; name: string; config: { id: string; plugins: ParsedPlugin[] } }> }>;
  };
  flattenPlugins: (text: string) => Map<string, string>;
  diffDeclarationPlugins: (before: string, after: string) => string[];
};

const { runCheck } = (await import(pathToFileURL(join(workspace, "scripts", "preset", "check.mjs")).href)) as {
  runCheck: (options?: { sourceFile?: string; snapshotFile?: string; presetFile?: string; log?: { log?: (...args: unknown[]) => void } }) => Promise<{ source: { package: string; version: string }; expected: string; actual: string }>;
};
const { writeResults } = (await import(pathToFileURL(join(workspace, "scripts", "preset", "sync.mjs")).href)) as {
  writeResults: (input: {
    snapshotFile: string;
    presetFile: string;
    snapshotBytes: Buffer;
    generated: string;
    hooks?: {
      rename?: (from: string, to: string) => Promise<void>;
      onBeforeSecondReplace?: () => Promise<void> | void;
    };
  }) => Promise<Buffer | null>;
};

const SOURCE_FILE = join(workspace, "scripts", "preset", "source.json");
const SNAPSHOT_FILE = join(workspace, "scripts", "preset", "standard.patch.yml");
const PRESET_FILE = join(workspace, "packages", "dsh-moneypal", "presets", "moneypal.patch.yml");

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const silentLog = { log: () => {} };

async function tempCopy(t: { after: (hook: () => Promise<void> | void) => void }, files: Record<string, string>) {
  const directory = await mkdtemp(join(tmpdir(), "mp-preset-check-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const paths: Record<string, string> = {};
  for (const [name, origin] of Object.entries(files)) {
    paths[name] = join(directory, name);
    await writeFile(paths[name], await readFile(origin));
  }
  return paths;
}

test("preset:check 禁用网络后通过，且检查前后文件摘要不变", async (t) => {
  const before = await Promise.all([readFile(SNAPSHOT_FILE), readFile(PRESET_FILE)]);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (() => {
    throw new Error("检查不得访问网络");
  }) as typeof fetch;
  try {
    const cli = await execute(process.execPath, [join(workspace, "scripts", "preset", "check.mjs")], { cwd: workspace });
    assert.match(cli.stdout, /预设校验通过/u);
    const inProcess = await runCheck({ log: silentLog });
    const fixed = JSON.parse(await readFile(SOURCE_FILE, "utf8")) as { version: string };
    assert.equal(inProcess.source.version, fixed.version);
  } finally {
    globalThis.fetch = realFetch;
  }
  const after = await Promise.all([readFile(SNAPSHOT_FILE), readFile(PRESET_FILE)]);
  assert.deepEqual(after, before, "检查必须只读：前后文件字节一致。");
});

test("快照摘要与来源记录不一致时检查失败", async (t) => {
  const paths = await tempCopy(t, { "source.json": SOURCE_FILE, "snapshot.yml": SNAPSHOT_FILE, "preset.yml": PRESET_FILE });
  const source = JSON.parse(await readFile(paths["source.json"] as string, "utf8")) as { snapshotSha256: string };
  source.snapshotSha256 = "0".repeat(64);
  await writeFile(paths["source.json"] as string, JSON.stringify(source));
  await assert.rejects(
    runCheck({ sourceFile: paths["source.json"], snapshotFile: paths["snapshot.yml"], presetFile: paths["preset.yml"], log: silentLog }),
    /快照 SHA-256 与来源记录不一致/u,
  );
});

test("上游快照被篡改时检查失败且临时副本保持原样", async (t) => {
  const paths = await tempCopy(t, { "source.json": SOURCE_FILE, "snapshot.yml": SNAPSHOT_FILE, "preset.yml": PRESET_FILE });
  const snapshot = await readFile(paths["snapshot.yml"] as string);
  const tampered = Buffer.from(snapshot.toString("utf8").replace("maxBytes: 65536", "maxBytes: 16384"), "utf8");
  await writeFile(paths["snapshot.yml"] as string, tampered);
  const source = JSON.parse(await readFile(paths["source.json"] as string, "utf8")) as { snapshotSha256: string };
  source.snapshotSha256 = sha256(tampered);
  await writeFile(paths["source.json"] as string, JSON.stringify(source));
  await assert.rejects(
    runCheck({ sourceFile: paths["source.json"], snapshotFile: paths["snapshot.yml"], presetFile: paths["preset.yml"], log: silentLog }),
    /与离线重建不一致/u,
    "上游内容变化若未同步到仓库预设，检查必须失败。",
  );
  assert.equal((await readFile(paths["preset.yml"] as string)).toString("utf8"), (await readFile(PRESET_FILE)).toString("utf8"), "检查失败时不得改动仓库预设。");
});

async function assertRejectedCheck(t: { after: (hook: () => Promise<void> | void) => void }, label: RegExp, mutate: (text: string) => string) {
  const paths = await tempCopy(t, { "source.json": SOURCE_FILE, "snapshot.yml": SNAPSHOT_FILE, "preset.yml": PRESET_FILE });
  await writeFile(paths["preset.yml"] as string, mutate((await readFile(paths["preset.yml"] as string)).toString("utf8")));
  const tampered = (await readFile(paths["preset.yml"] as string)).toString("utf8");
  await assert.rejects(
    runCheck({ sourceFile: paths["source.json"], snapshotFile: paths["snapshot.yml"], presetFile: paths["preset.yml"], log: silentLog }),
    label,
    `篡改场景必须被拒绝：${label}`,
  );
  assert.equal((await readFile(paths["preset.yml"] as string)).toString("utf8"), tampered, "检查只读：不得改动被检文件。");
}

test("手改生成文件、漏插件、改组内配置、重复时间上下文与覆盖 standard 均被拒绝", async (t) => {
  await assertRejectedCheck(t, /与离线重建不一致[\s\S]*maxBytes/u, (text) => text.replace("maxBytes: 65536", "maxBytes: 65535"));
  await assertRejectedCheck(t, /与离线重建不一致/u, (text) => text.replace("          - id: tool-schedule\n            name: '@deepseek-ai/dsh-tool-schedule'\n", ""));
  await assertRejectedCheck(t, /与离线重建不一致/u, (text) => text.replace("thresholdChars: 8192", "thresholdChars: 4096"));
  await assertRejectedCheck(t, /与离线重建不一致/u, (text) => `${text}          - id: time-context\n            name: '@deepseek-ai/dsh-time-context'\n`);
  await assertRejectedCheck(t, /与离线重建不一致/u, (text) => text.replace("- id: preset-dsh-moneypal", "- id: preset-standard"));
});

// 篡改快照副本并重算来源摘要，使校验走到结构检查而非摘要比对，然后断言重建被拒绝。
async function assertRejectedGeneration(t: { after: (hook: () => Promise<void> | void) => void }, label: RegExp, mutate: (text: string) => string) {
  const paths = await tempCopy(t, { "source.json": SOURCE_FILE, "snapshot.yml": SNAPSHOT_FILE, "preset.yml": PRESET_FILE });
  const tampered = mutate((await readFile(paths["snapshot.yml"] as string)).toString("utf8"));
  await writeFile(paths["snapshot.yml"] as string, tampered);
  const source = JSON.parse(await readFile(paths["source.json"] as string, "utf8")) as { snapshotSha256: string };
  source.snapshotSha256 = sha256(Buffer.from(tampered, "utf8"));
  await writeFile(paths["source.json"] as string, JSON.stringify(source));
  await assert.rejects(
    runCheck({ sourceFile: paths["source.json"], snapshotFile: paths["snapshot.yml"], presetFile: paths["preset.yml"], log: silentLog }),
    label,
    `篡改场景必须被拒绝：${label}`,
  );
}

test("快照声明不唯一、插件 ID 重复、缺少时间上下文时重建失败并阻断检查", async (t) => {
  const mutations: Array<[RegExp, (text: string) => string]> = [
    [/insert 必须是恰好包含一条声明/u, (text) => text.replace("- id: preset-standard", "- id: preset-other\n      name: '@deepseek-ai/dsh-agent-preset'\n      config:\n        id: other\n        order: 9\n        plugins:\n          - id: other-plugin\n            name: '@deepseek-ai/dsh-other'\n    - id: preset-standard")],
    [/插件 ID 重复/u, (text) => text.replace("          - id: tool-schedule\n            name: '@deepseek-ai/dsh-tool-schedule'", "          - id: tool-bash\n            name: '@deepseek-ai/dsh-tool-schedule-x'")],
    [/必须恰好存在一个 time-context/u, (text) => text.replace(/          - id: time-context\n            name: '@deepseek-ai\/dsh-time-context'\n/u, "")],
  ];
  for (const [label, mutate] of mutations) {
    await assertRejectedGeneration(t, label, mutate);
  }
});

test("官方快照声明身份或结构异常时在改写前失败", async (t) => {
  const mutations: Array<[RegExp, (text: string) => string]> = [
    [/config\.id 应为 standard，实际为 缺失/u, (text) => text.replace("        id: standard\n", "")],
    [/config\.id 应为 standard，实际为 "finance"/u, (text) => text.replace("        id: standard", "        id: finance")],
    [/声明 name 应为 @deepseek-ai\/dsh-agent-preset，实际为 "@deepseek-ai\/dsh-other"/u, (text) => text.replace("name: '@deepseek-ai/dsh-agent-preset'", "name: '@deepseek-ai/dsh-other'")],
    [/官方快照只允许 insert 操作，发现 "remove"/u, (text) => `${text.trimEnd()}\n  remove:\n    - id: gone\n`],
    [/config\.plugins 必须是非空序列/u, (text) => `${text.slice(0, text.indexOf("        plugins:\n"))}        plugins: {}\n`],
  ];
  for (const [label, mutate] of mutations) {
    await assertRejectedGeneration(t, label, mutate);
  }
});

// 关键插件候选场景的篡改锚点：compaction 分组的第一个子插件条目。
const NESTED_ANCHOR = "              - id: compaction-basic\n                name: '@deepseek-ai/dsh-compaction-basic'\n";
const TIME_CONTEXT_BLOCK = "          - id: time-context\n            name: '@deepseek-ai/dsh-time-context'\n";

test("关键插件候选异常（包名、ID、嵌套、位置）时在写入前失败", async (t) => {
  const mutations: Array<[RegExp, (text: string) => string]> = [
    [/time-context 身份不完整[\s\S]*name 为 "@deepseek-ai\/dsh-other"/u, (text) => text.replace("            name: '@deepseek-ai/dsh-time-context'", "            name: '@deepseek-ai/dsh-other'")],
    [/time-context 身份不完整[\s\S]*id 为 "time-context-x"/u, (text) => text.replace("- id: time-context", "- id: time-context-x")],
    [/time-context 插件必须位于顶层[\s\S]*compaction/u, (text) => text.replace(TIME_CONTEXT_BLOCK, "").replace(NESTED_ANCHOR, `${NESTED_ANCHOR}              - id: time-context\n                name: '@deepseek-ai/dsh-time-context'\n`)],
    [/必须恰好存在一个 time-context 插件，实际 2 个/u, (text) => text.replace(NESTED_ANCHOR, `${NESTED_ANCHOR}              - id: time-context-x\n                name: '@deepseek-ai/dsh-time-context'\n`)],
    [/上游快照不得已包含财务插件[\s\S]*compaction/u, (text) => text.replace(NESTED_ANCHOR, `${NESTED_ANCHOR}              - id: dsh-moneypal-readonly\n                name: 'dsh-moneypal/dsh'\n`)],
    [/上游快照不得已包含财务插件[\s\S]*"@deepseek-ai\/dsh-other"/u, (text) => `${text.trimEnd()}\n          - id: dsh-moneypal-readonly\n            name: '@deepseek-ai/dsh-other'\n`],
  ];
  for (const [label, mutate] of mutations) {
    await assertRejectedGeneration(t, label, mutate);
  }
});

test("原始快照生成保留两个子 Agent，时间与财务插件各恰好一次", async (t) => {
  const paths = await tempCopy(t, { "source.json": SOURCE_FILE, "snapshot.yml": SNAPSHOT_FILE, "preset.yml": PRESET_FILE });
  const result = await runCheck({ sourceFile: paths["source.json"], snapshotFile: paths["snapshot.yml"], presetFile: paths["preset.yml"], log: silentLog });
  const declaration = composeDocument(result.expected).toJS()[0]!.insert[0]!;
  assert.equal(declaration.id, "preset-dsh-moneypal");
  assert.equal(declaration.name, "@deepseek-ai/dsh-agent-preset");
  assert.equal(declaration.config.id, "dsh-moneypal");
  const roots = declaration.config.plugins;
  function walk(plugins: ParsedPlugin[]): ParsedPlugin[] {
    return plugins.flatMap((plugin) => plugin.group ? [plugin, ...walk(plugin.config as ParsedPlugin[])] : [plugin]);
  }
  const all = walk(roots);
  const byName = (name: string) => all.filter((plugin) => plugin.name === name);
  const subagents = byName("@deepseek-ai/dsh-tool-subagent");
  assert.deepEqual(subagents.map(({ id, config }) => [id, (config as { provider: string }).provider]), [
    ["tool-subagent", "spawn"], ["tool-subagent-fork", "fork"],
  ]);
  const time = byName("@deepseek-ai/dsh-time-context");
  assert.deepEqual(time.map(({ id, config }) => [id, config]), [["time-context", { timeZone: "Asia/Shanghai" }]]);
  assert.ok(roots.includes(time[0]!));
  assert.deepEqual(byName("dsh-moneypal/dsh"), [{ id: "dsh-moneypal-readonly", name: "dsh-moneypal/dsh" }]);
  assert.equal(roots.at(-1), byName("dsh-moneypal/dsh")[0]);
});

test("预设临时文件无法准备时保留旧快照，成功时替换两份输出", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "mp-preset-write-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const snapshotBytes = await readFile(SNAPSHOT_FILE);
  const generated = (await readFile(PRESET_FILE)).toString("utf8");

  const rollbackSnapshot = join(directory, "rollback-snapshot.yml");
  await writeFile(rollbackSnapshot, Buffer.from("旧快照内容\n", "utf8"));
  const brokenPreset = join(directory, "missing-dir", "preset.yml");
  await assert.rejects(
    writeResults({ snapshotFile: rollbackSnapshot, presetFile: brokenPreset, snapshotBytes, generated }),
  );
  assert.equal((await readFile(rollbackSnapshot)).toString("utf8"), "旧快照内容\n", "准备失败时旧快照必须保持原样。");
  assertNoLeftovers(await leftoverTempsAndLocks(directory));

  const successSnapshot = join(directory, "success-snapshot.yml");
  const successPreset = join(directory, "success-preset.yml");
  await writeFile(successSnapshot, Buffer.from("旧快照内容\n", "utf8"));
  const returned = await writeResults({ snapshotFile: successSnapshot, presetFile: successPreset, snapshotBytes, generated });
  assert.deepEqual(await readFile(successSnapshot), snapshotBytes, "快照必须被替换为官方原文。");
  assert.equal(await readFile(successPreset, "utf8"), generated, "预设必须被替换为生成结果。");
  assert.equal(returned?.toString("utf8"), "旧快照内容\n", "写入函数必须返回旧快照供上层回滚。");
});

// ─── P1-01：并发互斥与回滚 ───

const eioError = (message: string) => Object.assign(new Error(message), { code: "EIO" });

function assertNoLeftovers(leftovers: string[], allowed: string[] = []) {
  assert.deepEqual(
    leftovers.sort(),
    [...allowed].sort(),
    "同步结束后不得遗留锁文件或本次临时文件。",
  );
}

async function leftoverTempsAndLocks(directory: string) {
  return (await readdir(directory)).filter((name) => name.endsWith(".lock") || /\.tmp$/.test(name));
}

test("准备阶段失败时两份目标保持原样、锁已释放且不触碰哨兵临时文件", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "mp-preset-prep-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const snapshotBytes = await readFile(SNAPSHOT_FILE);
  const snapshotDir = join(directory, "snapshot.yml");
  await mkdir(snapshotDir); // 快照目标为目录：读取错误非 ENOENT，必须原样抛出
  const preset = join(directory, "preset.yml");
  await writeFile(preset, "旧预设\n");
  const sentinel = join(directory, "snapshot.yml.tmp");
  await writeFile(sentinel, "哨兵\n");
  await assert.rejects(
    writeResults({ snapshotFile: snapshotDir, presetFile: preset, snapshotBytes, generated: "生成预设\n" }),
    (error: NodeJS.ErrnoException) => error.code === "EISDIR",
    "仅 ENOENT 可视为文件缺失，其他读取错误必须失败。",
  );
  assert.equal(await readFile(preset, "utf8"), "旧预设\n", "准备阶段失败时预设必须保持原样。");
  assert.equal(await readFile(sentinel, "utf8"), "哨兵\n", "写入不得触碰同名 .tmp 哨兵文件。");
  assert.equal(existsSync(`${resolve(snapshotDir)}.lock`), false, "失败后锁必须释放。");
  assertNoLeftovers(await leftoverTempsAndLocks(directory), ["snapshot.yml.tmp"]);
});

test("预设替换失败时恢复旧快照，首次同步回滚必须移除本次新增的快照", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "mp-preset-rollback-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const snapshotBytes = await readFile(SNAPSHOT_FILE);
  const generated = "生成预设\n";
  const injectEio = (snapshotTarget: string, presetTarget: string) => ({
    onBeforeSecondReplace: async () => {
      assert.deepEqual(await readFile(snapshotTarget), snapshotBytes, "第二次替换前新快照必须已落盘。");
    },
    rename: async (from: string, to: string) => {
      if (to === presetTarget) throw eioError("模拟预设替换 EIO");
      return renameReal(from, to);
    },
  });

  const existingSnapshot = join(directory, "existing.yml");
  const existingPreset = join(directory, "existing-preset.yml");
  await writeFile(existingSnapshot, "旧快照\n");
  await writeFile(existingPreset, "旧预设\n");
  await assert.rejects(
    writeResults({ snapshotFile: existingSnapshot, presetFile: existingPreset, snapshotBytes, generated, hooks: injectEio(existingSnapshot, existingPreset) }),
    (error: NodeJS.ErrnoException & { preserved?: boolean }) => error.code === "EIO" && error.preserved === true,
    "回滚成功时必须保留原始写入错误并标记已保留。",
  );
  assert.equal(await readFile(existingSnapshot, "utf8"), "旧快照\n", "预设替换失败必须恢复旧快照。");
  assert.equal(await readFile(existingPreset, "utf8"), "旧预设\n");

  const freshSnapshot = join(directory, "fresh.yml");
  const freshPreset = join(directory, "fresh-preset.yml");
  await writeFile(freshPreset, "旧预设\n");
  await assert.rejects(
    writeResults({ snapshotFile: freshSnapshot, presetFile: freshPreset, snapshotBytes, generated, hooks: injectEio(freshSnapshot, freshPreset) }),
    (error: NodeJS.ErrnoException) => error.code === "EIO",
  );
  assert.equal(existsSync(freshSnapshot), false, "快照原本不存在时回滚必须移除本次新增的快照。");
  assert.equal(await readFile(freshPreset, "utf8"), "旧预设\n");
  assertNoLeftovers(await leftoverTempsAndLocks(directory));
});

test("回滚失败时合并报告写入与恢复错误并如实呈现文件现状", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "mp-preset-manual-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const snapshotBytes = await readFile(SNAPSHOT_FILE);
  const snapshot = join(directory, "snapshot.yml");
  const preset = join(directory, "preset.yml");
  await writeFile(snapshot, "旧快照\n");
  await writeFile(preset, "旧预设\n");
  let snapshotRenames = 0;
  const hooks = {
    rename: async (from: string, to: string) => {
      if (to === preset) throw eioError("模拟预设替换 EIO");
      if ((snapshotRenames += 1) > 1) throw eioError("模拟恢复 EIO");
      return renameReal(from, to);
    },
  };
  await assert.rejects(
    writeResults({ snapshotFile: snapshot, presetFile: preset, snapshotBytes, generated: "生成预设\n", hooks }),
    (error: Error & { preserved?: boolean }) => {
      assert.match(error.message, /预设写入失败（.*模拟预设替换 EIO/u);
      assert.match(error.message, /恢复旧快照也失败（.*模拟恢复 EIO/u);
      assert.match(error.message, /人工核对/u);
      assert.equal(error.preserved, false, "回滚失败时禁止声称已保留上一次有效结果。");
      return true;
    },
  );
  assert.equal(await readFile(snapshot, "utf8"), snapshotBytes.toString("utf8"), "第一次替换已发生，现状必须如实呈现。");
  assert.equal(await readFile(preset, "utf8"), "旧预设\n");
  assertNoLeftovers(await leftoverTempsAndLocks(directory));
});

// 并发测试只通过 IPC 暂停写入。正式 CLI 的退出行为由独立用例验证。
const DRIVER_SOURCE = String.raw`
import { readFile } from "node:fs/promises";
const [syncUrl, mode, snapshot, preset, snapshotNew, generatedPath] = process.argv.slice(2);
const { writeResults } = await import(syncUrl);

await writeResults({
  snapshotFile: snapshot,
  presetFile: preset,
  snapshotBytes: await readFile(snapshotNew),
  generated: await readFile(generatedPath, "utf8"),
  hooks: mode === "paused" ? {
    onBeforeSecondReplace: () => new Promise((resume) => {
      process.once("message", resume);
      process.send({ type: "ready" });
    }),
  } : {},
});
process.disconnect();
`;

function waitForChild(child: ChildProcess) {
  return new Promise<{ code: number | null; error?: Error }>((resolveExit) => {
    let error: Error | undefined;
    child.once("error", (cause) => { error = cause; });
    child.once("close", (code) => resolveExit({ code, error }));
  });
}

test("并发同步互斥：锁占用时另一进程立即失败且不破坏在写进程的锁与输出", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "mp-preset-lock-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const snapshot = join(directory, "snapshot.yml");
  const preset = join(directory, "preset.yml");
  const sentinel = join(directory, "snapshot.yml.tmp");
  const driver = join(directory, "driver.mjs");
  await writeFile(snapshot, "旧快照\n");
  await writeFile(preset, "旧预设\n");
  await writeFile(sentinel, "哨兵\n");
  await writeFile(driver, DRIVER_SOURCE);
  const syncUrl = pathToFileURL(join(workspace, "scripts", "preset", "sync.mjs")).href;
  const inputs = async (tag: string) => {
    const snapshotNew = join(directory, `new-snapshot-${tag}.yml`);
    const generatedPath = join(directory, `generated-${tag}.txt`);
    await writeFile(snapshotNew, `新快照 ${tag}\n`);
    await writeFile(generatedPath, `预设 ${tag}\n`);
    return { snapshotNew, generatedPath };
  };
  const a = await inputs("a");
  const b = await inputs("b");
  const launch = (mode: string, paths: { snapshotNew: string; generatedPath: string }) => {
    const child = fork(driver, [syncUrl, mode, snapshot, preset, paths.snapshotNew, paths.generatedPath], {
      timeout: 10_000,
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    let stderr = "";
    child.stderr?.setEncoding("utf8").on("data", (text: string) => { stderr += text; });
    const closed = waitForChild(child);
    return { child, closed, stderr: () => stderr };
  };

  const writer = launch("paused", a);
  try {
    const ready = new Promise<string>((resolveReady) => {
      writer.child.once("message", (message: { type?: string }) => resolveReady(message.type ?? ""));
    });
    const signal = await Promise.race([ready, writer.closed.then(() => "closed")]);
    assert.equal(signal, "ready", writer.stderr());
    assert.equal(await readFile(snapshot, "utf8"), "新快照 a\n");
    const lockPath = `${resolve(snapshot)}.lock`;
    const originalLock = await readFile(lockPath, "utf8");

    const blocked = launch("direct", b);
    const rejected = await blocked.closed;
    assert.equal(rejected.error, undefined);
    assert.equal(rejected.code, 1, blocked.stderr());
    assert.match(blocked.stderr(), /同步锁已存在/u);
    assert.equal(await readFile(lockPath, "utf8"), originalLock);
    assert.equal(await readFile(preset, "utf8"), "旧预设\n");

    writer.child.send({ type: "go" });
    const committed = await writer.closed;
    assert.equal(committed.error, undefined);
    assert.equal(committed.code, 0, writer.stderr());
    assert.equal(await readFile(snapshot, "utf8"), "新快照 a\n");
    assert.equal(await readFile(preset, "utf8"), "预设 a\n");
    assert.equal(await readFile(sentinel, "utf8"), "哨兵\n");

    const retry = launch("direct", b);
    const retried = await retry.closed;
    assert.equal(retried.error, undefined);
    assert.equal(retried.code, 0, retry.stderr());
    assert.equal(await readFile(snapshot, "utf8"), "新快照 b\n");
    assert.equal(await readFile(preset, "utf8"), "预设 b\n");
    assertNoLeftovers(await leftoverTempsAndLocks(directory), ["snapshot.yml.tmp"]);
  } finally {
    if (writer.child.exitCode === null && writer.child.signalCode === null) writer.child.kill("SIGKILL");
    await writer.closed;
  }
});

const CLI_PRELOAD = String.raw`
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";

const scenario = process.env.MP_PRESET_TEST_SCENARIO;
const snapshot = resolve("scripts/preset/standard.patch.yml");
const preset = resolve("packages/dsh-moneypal/presets/moneypal.patch.yml");
const lock = snapshot + ".lock";
const ioError = (message) => Object.assign(new Error(message), { code: "EIO" });
const originalOpen = fs.open;
const originalRename = fs.rename;
const originalRemove = fs.rm;

globalThis.fetch = async (url) => {
  if (url !== process.env.MP_PRESET_TEST_URL) throw new Error("意外的下载地址");
  return new Response(await fs.readFile("fixture.tgz"));
};

if (scenario === "temp-collision") crypto.randomBytes = (length) => Buffer.alloc(length);
fs.open = async (path, ...args) => {
  const handle = await originalOpen(path, ...args);
  if (path === lock && scenario === "lock-pid") {
    handle.writeFile = async () => { throw ioError("模拟写入进程号失败"); };
  }
  if (String(path).startsWith(snapshot + ".") && String(path).endsWith(".tmp")) {
    if (scenario === "temp-write") handle.writeFile = async () => { throw ioError("模拟写入临时文件失败"); };
    if (scenario === "temp-close") {
      const close = handle.close.bind(handle);
      handle.close = async () => {
        await close();
        throw ioError("模拟关闭临时文件失败");
      };
    }
  }
  return handle;
};
let snapshotRenames = 0;
fs.rename = async (from, to) => {
  if (to === snapshot) {
    snapshotRenames++;
    if (scenario === "first-rename") throw ioError("模拟首次替换失败");
    if (scenario === "combined" && snapshotRenames === 2) throw ioError("模拟回滚失败");
  }
  if (to === preset && ["rollback", "combined"].includes(scenario)) {
    throw ioError("模拟第二次替换失败");
  }
  return originalRename(from, to);
};
let lockRemovals = 0;
fs.rm = async (path, ...args) => {
  if (path !== lock) return originalRemove(path, ...args);
  if (["combined", "updated"].includes(scenario)) throw ioError("模拟锁清理失败");
  await originalRemove(path, ...args);
  if (scenario === "lock-pid" && ++lockRemovals === 1) {
    // 模拟另一进程在释放后立即取得同一把锁。
    await fs.writeFile(lock, "继任锁\n", { flag: "wx" });
  }
};
syncBuiltinESMExports();
`;

async function prepareSyncCli(t: { after: (hook: () => Promise<void>) => void }, upstream?: string) {
  const directory = await mkdtemp(join(await realpath(tmpdir()), "mp-preset-cli-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const scripts = join(directory, "scripts", "preset");
  await mkdir(scripts, { recursive: true });
  await cp(join(workspace, "scripts", "preset"), scripts, {
    recursive: true,
    filter: (path) => !path.endsWith(".lock") && !path.endsWith(".tmp"),
  });
  await symlink(join(workspace, "node_modules"), join(directory, "node_modules"), "dir");

  const snapshot = join(scripts, "standard.patch.yml");
  const presetDirectory = join(directory, "packages", "dsh-moneypal", "presets");
  const preset = join(presetDirectory, "moneypal.patch.yml");
  const official = upstream ?? await readFile(SNAPSHOT_FILE, "utf8");
  const oldSnapshot = (await readFile(SNAPSHOT_FILE, "utf8")).replace("maxBytes: 65536", "maxBytes: 65535");
  const officialPreset = await readFile(PRESET_FILE, "utf8");
  const oldPreset = officialPreset.replace("maxBytes: 65536", "maxBytes: 65535");
  await mkdir(presetDirectory, { recursive: true });
  await writeFile(snapshot, oldSnapshot);
  await writeFile(preset, oldPreset);

  const source = JSON.parse(await readFile(SOURCE_FILE, "utf8")) as {
    package: string; version: string; tarballUrl: string; snapshotSha256: string; integrity: string;
  };
  const originalIntegrity = source.integrity;
  const memberDir = join(directory, "package", "presets");
  await mkdir(memberDir, { recursive: true });
  await writeFile(join(memberDir, "standard.patch.yml"), official);
  await writeFile(join(directory, "package", "package.json"), JSON.stringify({ name: source.package, version: source.version }));
  await execute("tar", ["-czf", "fixture.tgz", "package"], { cwd: directory });
  source.snapshotSha256 = sha256(Buffer.from(official));
  source.integrity = "sha512-" + createHash("sha512").update(await readFile(join(directory, "fixture.tgz"))).digest("base64");
  const generated = officialPreset.replace(originalIntegrity, source.integrity);
  await writeFile(join(scripts, "source.json"), JSON.stringify(source));
  const preload = join(directory, "preload.mjs");
  await writeFile(preload, CLI_PRELOAD);

  async function run(scenario: string) {
    try {
      await execute(process.execPath, ["--import", preload, join(scripts, "sync.mjs")], {
        cwd: directory,
        env: { ...process.env, MP_PRESET_TEST_SCENARIO: scenario, MP_PRESET_TEST_URL: source.tarballUrl },
        timeout: 10_000,
      });
    } catch (error) {
      const result = error as { code?: number; signal?: string | null; stderr: string };
      assert.equal(result.code, 1, result.stderr);
      assert.equal(result.signal ?? null, null, "CLI 必须主动返回失败状态");
      return result.stderr;
    }
    assert.fail("预期正式 CLI 失败");
  }
  return { scripts, snapshot, preset, presetDirectory, oldSnapshot, oldPreset, official, generated, run };
}

test("正式同步命令在锁和准备阶段失败时只清理本次资源", async (t) => {
  for (const [scenario, message, leftover] of [
    ["lock-pid", /写入进程号失败/u, "standard.patch.yml.lock"],
    ["temp-collision", /EEXIST/u, "standard.patch.yml.0000000000000000.tmp"],
    ["temp-write", /写入临时文件失败/u, null],
    ["temp-close", /关闭临时文件失败/u, null],
    ["first-rename", /首次替换失败/u, null],
  ] as const) {
    await t.test(scenario, async (caseTest) => {
      const fixture = await prepareSyncCli(caseTest);
      if (scenario === "temp-collision") await writeFile(join(fixture.scripts, leftover!), "已有临时文件\n");
      const stderr = await fixture.run(scenario);
      assert.match(stderr, message);
      assert.match(stderr, /已保留上一次有效结果/u);
      assert.equal(await readFile(fixture.snapshot, "utf8"), fixture.oldSnapshot);
      assert.equal(await readFile(fixture.preset, "utf8"), fixture.oldPreset);
      assertNoLeftovers(await leftoverTempsAndLocks(fixture.scripts), leftover === null ? [] : [leftover]);
      assertNoLeftovers(await leftoverTempsAndLocks(fixture.presetDirectory));
      if (leftover !== null) {
        assert.equal(await readFile(join(fixture.scripts, leftover), "utf8"),
          scenario === "lock-pid" ? "继任锁\n" : "已有临时文件\n");
      }
    });
  }
});

test("正式同步命令按输出状态报告回滚和解锁失败", async (t) => {
  for (const scenario of ["rollback", "combined", "updated"]) {
    await t.test(scenario, async (caseTest) => {
      const fixture = await prepareSyncCli(caseTest);
      const stderr = await fixture.run(scenario);
      const lock = fixture.snapshot + ".lock";
      if (scenario === "rollback") {
        assert.match(stderr, /第二次替换失败/u);
        assert.match(stderr, /已保留上一次有效结果/u);
      } else {
        assert.match(stderr, /模拟锁清理失败/u);
        assert.ok(stderr.includes(lock));
        assert.doesNotMatch(stderr, /已保留上一次有效结果/u);
        if (scenario === "combined") {
          assert.match(stderr, /第二次替换失败[\s\S]*模拟回滚失败[\s\S]*模拟锁清理失败/u);
          assert.match(stderr, /人工核对/u);
        } else {
          assert.match(stderr, /快照和预设已更新/u);
        }
      }
      assert.equal(await readFile(fixture.snapshot, "utf8"), scenario === "rollback" ? fixture.oldSnapshot : fixture.official);
      assert.equal(await readFile(fixture.preset, "utf8"), scenario === "updated" ? fixture.generated : fixture.oldPreset);
      assertNoLeftovers(await leftoverTempsAndLocks(fixture.scripts), scenario === "rollback" ? [] : ["standard.patch.yml.lock"]);
      assertNoLeftovers(await leftoverTempsAndLocks(fixture.presetDirectory));
    });
  }
});

test("插件身份字段拒绝别名和动态标签", async (t) => {
  const financeAlias = (text: string) => text.replace(NESTED_ANCHOR,
    `${NESTED_ANCHOR}              - id: &finance 'dsh-moneypal/dsh'\n                name: *finance\n`);
  const mutations: Array<[RegExp, (text: string) => string]> = [
    [/plugins\[\d+\]\.id 必须是非空字符串标量/u, (text) => text.replace(
      "- id: time-context", "- id: *time-id").replace("id: agent-instructions", "id: &time-id agent-instructions")],
    [/plugins\[\d+\]\.name 必须是非空字符串标量/u, (text) => text.replace(
      "name: '@deepseek-ai/dsh-time-context'", "name: &clock '@deepseek-ai/dsh-time-context'").replace(
      "name: '@deepseek-ai/dsh-tool-bash'", "name: *clock")],
    [/compaction\[\d+\]\.name 必须是非空字符串标量/u, financeAlias],
    [/compaction\[\d+\]\.id 必须是非空字符串标量/u, (text) => text.replace(NESTED_ANCHOR,
      `${NESTED_ANCHOR.replace("id: compaction-basic", "id: &basic-id compaction-basic")}              - id: *basic-id\n                name: 'dsh-moneypal/dsh'\n`)],
    [/\.name 必须是非空字符串标量/u, (text) => text.replace(
      "name: '@deepseek-ai/dsh-time-context'", "name: !!js '@deepseek-ai/dsh-time-context'")],
    [/\.name 必须是非空字符串标量/u, (text) => text.replace(
      "            name: '@deepseek-ai/dsh-tool-bash'\n", "")],
    [/\.name 必须是非空字符串标量/u, (text) => text.replace(
      "name: '@deepseek-ai/dsh-tool-bash'", "name: [bash]")],
  ];
  for (const [label, mutate] of mutations) await assertRejectedGeneration(t, label, mutate);

  const fixture = await prepareSyncCli(t, financeAlias(await readFile(SNAPSHOT_FILE, "utf8")));
  assert.match(await fixture.run("reject-identity"), /compaction\[\d+\]\.name 必须是非空字符串标量/u);
  assert.equal(await readFile(fixture.snapshot, "utf8"), fixture.oldSnapshot);
  assert.equal(await readFile(fixture.preset, "utf8"), fixture.oldPreset);
  assertNoLeftovers(await leftoverTempsAndLocks(fixture.scripts));
  assertNoLeftovers(await leftoverTempsAndLocks(fixture.presetDirectory));
});

test("离线检查拒绝声明和插件映射中的 YAML 别名键", async (t) => {
  const mutations: Array<[string, RegExp, (text: string) => string]> = [
    ["声明 ID", /insert\[0\] 不允许 YAML 别名键 \*declaration-id/u, (text) => text.replace(
      "    - id: preset-standard\n",
      "    - &declaration-id id: preset-standard\n      *declaration-id : fixture-preset\n")],
    ["预设 ID", /insert\[0\]\.config 不允许 YAML 别名键 \*preset-id/u, (text) => text.replace(
      "        id: standard\n",
      "        &preset-id id: standard\n        *preset-id : fixture-config\n")],
    ["顶层插件包名", /plugins\[\d+\] 不允许 YAML 别名键 \*plugin-name/u, (text) => text.replace(
      "            name: '@deepseek-ai/dsh-tool-bash'\n",
      "            &plugin-name name: '@deepseek-ai/dsh-tool-bash'\n            *plugin-name : '@deepseek-ai/dsh-time-context'\n")],
    ["嵌套插件 ID", /plugins\[\d+\]\/compaction\[\d+\] 不允许 YAML 别名键 \*plugin-id/u, (text) => text.replace(
      "              - id: compaction-basic\n",
      "              - &plugin-id id: compaction-basic\n                *plugin-id : time-context\n")],
  ];
  for (const [area, error, mutate] of mutations) {
    await t.test(area, (caseTest) => assertRejectedGeneration(caseTest, error, mutate));
  }
});

test("正式同步命令拒绝嵌套插件别名键并保留两份输出", async (t) => {
  const original = await readFile(SNAPSHOT_FILE, "utf8");
  const upstream = original.replace(
    "                name: '@deepseek-ai/dsh-compaction-basic'\n",
    "                &package-name name: '@deepseek-ai/dsh-compaction-basic'\n" +
      "                *package-name : 'dsh-moneypal/dsh'\n",
  );
  assert.notEqual(upstream, original);
  const fixture = await prepareSyncCli(t, upstream);
  assert.match(await fixture.run("reject-alias-key"), /plugins\[\d+\]\/compaction\[\d+\] 不允许 YAML 别名键 \*package-name/u);
  assert.equal(await readFile(fixture.snapshot, "utf8"), fixture.oldSnapshot);
  assert.equal(await readFile(fixture.preset, "utf8"), fixture.oldPreset);
  assertNoLeftovers(await leftoverTempsAndLocks(fixture.scripts));
  assertNoLeftovers(await leftoverTempsAndLocks(fixture.presetDirectory));
});

test("差异报告按完整路径保留顶层与分组成员的新增、移除和配置变化", async () => {
  const original = await readFile(SNAPSHOT_FILE, "utf8");
  const flat = flattenPlugins(original);
  for (const path of [
    "plugins/persona", "plugins/tool-bash", "plugins/planning", "plugins/planning/plan-mode",
    "plugins/tool-subagent", "plugins/compaction/compaction-basic",
  ]) {
    assert.ok(flat.has(path), path);
  }
  const altered = original.replace("maxBytes: 65536", "maxBytes: 65535");
  assert.deepEqual(diffDeclarationPlugins(original, altered), ["修改 plugins/agent-instructions"]);
  const removed = original.replace(/          - id: tool-schedule\n[^\n]+\n/u, "");
  assert.deepEqual(diffDeclarationPlugins(original, removed), ["移除 plugins/tool-schedule"]);
  assert.deepEqual(diffDeclarationPlugins(removed, original), ["新增 plugins/tool-schedule"]);
  const nestedChange = original.replace("modelSelection: true", "modelSelection: false");
  assert.deepEqual(diffDeclarationPlugins(original, nestedChange), ["修改 plugins/tool-subagent"]);
  const nestedGroupChange = original.replace("thresholdChars: 8192", "thresholdChars: 8191");
  assert.deepEqual(diffDeclarationPlugins(original, nestedGroupChange), ["修改 plugins/compaction/tool-result-pruner"]);
  assert.deepEqual(diffDeclarationPlugins(original, original), []);
});

test("同一报告路径对应两个插件时拒绝覆盖记录", () => {
  const ambiguous = `
- insert:
    - id: preset-standard
      config:
        plugins:
          - id: nested/leaf
            name: tool-a
          - id: nested
            name: cordis:group
            group: true
            config:
              - id: leaf
                name: tool-b
`;
  assert.throws(() => flattenPlugins(ambiguous), /插件路径重复：plugins\/nested\/leaf/u);
});
