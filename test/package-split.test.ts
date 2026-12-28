import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";

const workspacePackage = new URL("../../package.json", import.meta.url);
const releaseRoot = fileURLToPath(new URL("../packages/", import.meta.url));

const { generateMoneyPalPreset } = (await import(new URL("../../scripts/preset/generate.mjs", import.meta.url).href)) as {
  generateMoneyPalPreset: (snapshotText: string, source: Record<string, string>) => string;
};

// 离线重建完整声明：仓库预设与发布包都必须与"官方快照 + 固定增量"的生成结果逐字节一致。
// （本文件编译后在 dist/test/ 运行，仓库源码文件需从 ../../ 解析；dist/packages/ 为发布包内容。）
const presetSource = JSON.parse(await readFile(new URL("../../scripts/preset/source.json", import.meta.url), "utf8")) as Record<string, string>;
const rebuiltPreset = generateMoneyPalPreset(await readFile(new URL("../../scripts/preset/standard.patch.yml", import.meta.url), "utf8"), presetSource);

test("根工作区不可发布且只生成 DSH npm 包", async () => {
  const root = JSON.parse(await readFile(workspacePackage, "utf8")) as { private?: boolean; scripts?: Record<string, string> };
  assert.equal(root.private, true);

  const dsh = await packageJson("dsh-moneypal");
  assert.equal(dsh.name, "dsh-moneypal");
  assert.deepEqual(dsh.bin, { "dsh-moneypal": "dist/src/main.js" });
  await present("dsh-moneypal/dist/src/dsh.js");
  await present("dsh-moneypal/dist/src/client.bundle.cjs");
  await absent("dsh-moneypal/dist/src/cli/finance.js");
  await present("dsh-moneypal/dist/src/cli/runtime-arguments.js");
  await absent("dsh-moneypal/skills");
  await present("dsh-moneypal/dist/src/finance/bridge.py");

  assert.deepEqual(await readdir(releaseRoot), ["dsh-moneypal"], "构建结果只包含 DSH 发布包。");
  await assertPublishedJavaScriptHasNoSourceMap(`${releaseRoot}/dsh-moneypal/dist/src`);
});

test("DSH 客户端可解析包元数据与客户端入口", async () => {
  const packageJson = JSON.parse(await readFile(new URL("../packages/dsh-moneypal/package.json", import.meta.url), "utf8")) as { exports: Record<string, unknown>; dsh: { client: unknown } };
  assert.equal(packageJson.exports["./package.json"], "./package.json");
  assert.ok(packageJson.exports["."]);
  assert.equal(packageJson.exports["./host"], undefined);
  assert.ok(packageJson.exports["./client"]);
  assert.ok(packageJson.dsh.client);
  const patch = await readFile(new URL("../packages/dsh-moneypal/cordis.patch.yml", import.meta.url), "utf8");
  const patchEntries = patch.replace(/^#.*$/gmu, "");
  assert.doesNotMatch(patchEntries, /^- id: connection\s*$/mu, "bundle 不得修改宿主 connection。");
  assert.match(patchEntries, /- id: dsh-moneypal\n\s+name: dsh-moneypal/u);
});

test("发布包包含 MoneyPal 预设补丁并按 bundle 顺序注册", async () => {
  const rootManifest = JSON.parse(await readFile(workspacePackage, "utf8")) as { dsh: { bundle: { patch: string[] } } };
  const subManifest = JSON.parse(await readFile(new URL("../packages/dsh-moneypal/package.json", import.meta.url), "utf8")) as { dsh: { bundle: { patch: string[] } }; files: string[] };
  const expectedRootPatches = ["./packages/dsh-moneypal/cordis.patch.yml", "./packages/dsh-moneypal/presets/moneypal.patch.yml"];
  const expectedSubPatches = ["./cordis.patch.yml", "./presets/moneypal.patch.yml"];
  assert.deepEqual(rootManifest.dsh.bundle.patch, expectedRootPatches);
  assert.deepEqual(subManifest.dsh.bundle.patch, expectedSubPatches);
  assert.ok(subManifest.files.includes("presets/moneypal.patch.yml"));

  const releaseManifest = await packageJson("dsh-moneypal") as { dsh?: { bundle?: { patch?: string[] } } };
  assert.deepEqual(releaseManifest.dsh?.bundle?.patch, expectedSubPatches);

  // 仓库预设与发布包预设都必须与离线重建逐字节一致：完整声明比较替代手工枚举插件列表。
  const repoPreset = await readFile(new URL("../../packages/dsh-moneypal/presets/moneypal.patch.yml", import.meta.url), "utf8");
  assert.equal(repoPreset, rebuiltPreset, "仓库预设必须与官方快照加固定增量的离线重建逐字节一致。");
  const packagedPreset = await readFile(`${releaseRoot}/dsh-moneypal/presets/moneypal.patch.yml`, "utf8");
  assert.equal(packagedPreset, rebuiltPreset, "发布包预设必须与仓库预设逐字节一致。");

  // 提示词变量：预设只允许引用宿主注册的模板变量。
  const promptVariables = new Set(["provider", "model"]);
  for (const reference of packagedPreset.matchAll(/\{\{([^{}]+)\}\}/gu)) {
    assert.ok(promptVariables.has(reference[1] ?? ""), `MoneyPal 预设引用了宿主未注册的提示词变量：${reference[0]}。`);
  }
  // 预设身份：MoneyPal 声明自身的 ID、名称与排序，不覆盖宿主 standard。
  assert.match(packagedPreset, /id: preset-dsh-moneypal\n\s+name: '@deepseek-ai\/dsh-agent-preset'\n\s+config:\n\s+id: dsh-moneypal/u);
  assert.match(packagedPreset, /name: MoneyPal\n\s+description: MoneyPal 财务工具与完整 DSH 标准能力\n\s+order: 10/u);
  assert.doesNotMatch(packagedPreset, /id: preset-standard\n/u);
  // 时间上下文与财务插件各恰好一次。
  assert.equal(packagedPreset.match(/- id: time-context\n/gu)?.length, 1, "时间上下文必须只注册一次。");
  assert.match(packagedPreset, /- id: time-context\n\s+name: '@deepseek-ai\/dsh-time-context'\n\s+config:\n\s+timeZone: Asia\/Shanghai/u);
  assert.equal(packagedPreset.match(/name: 'dsh-moneypal\/dsh'\n/gu)?.length, 1, "财务插件必须只注册一次。");
  assert.match(packagedPreset, /- id: dsh-moneypal-readonly\n\s+name: 'dsh-moneypal\/dsh'/u);
});

test("发布包的根入口导出可调用的宿主装配契约", async () => {
  const entry = await import(pathToFileURL(join(releaseRoot, "dsh-moneypal", "dist", "src", "index.js")).href);
  assert.equal(typeof entry.apply, "function", "发布包根必须导出可调用的 apply。");
  assert.deepEqual(entry.inject, ["sessions", "connection"]);
  assert.equal(entry.name, "dsh-moneypal");
});

test("根工作区使用 npm，发布包清单不含依赖与安装期脚本", async () => {
  const root = JSON.parse(await readFile(workspacePackage, "utf8")) as { packageManager?: string };
  assert.match(root.packageManager ?? "", /^npm@/u, "根工作区必须使用 npm 作为 packageManager。");
  await rootAbsent("pnpm-lock.yaml");
  await rootAbsent("pnpm-workspace.yaml");

  const dependencyFields = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "bundledDependencies", "bundleDependencies"];
  const installScripts = ["preinstall", "install", "postinstall"];
  const manifest = JSON.parse(await readFile(`${releaseRoot}/dsh-moneypal/package.json`, "utf8")) as Record<string, unknown> & { scripts?: Record<string, string> };
  for (const field of dependencyFields) assert.equal(manifest[field], undefined, `dsh-moneypal 不得声明 ${field}。`);
  for (const script of installScripts) assert.equal(manifest.scripts?.[script], undefined, `dsh-moneypal 不得声明 ${script} 安装期脚本。`);
});

async function packageJson(name: string): Promise<{ name?: string; version?: string; bin?: Record<string, string>; dsh?: { bundle?: { patch?: string[] } } }> {
  return JSON.parse(await readFile(`${releaseRoot}/${name}/package.json`, "utf8")) as {
    name?: string;
    version?: string;
    bin?: Record<string, string>;
    dsh?: { bundle?: { patch?: string[] } };
  };
}

async function present(path: string): Promise<void> {
  await access(`${releaseRoot}/${path}`);
}

async function absent(path: string): Promise<void> {
  await assert.rejects(access(`${releaseRoot}/${path}`));
}

async function rootAbsent(path: string): Promise<void> {
  await assert.rejects(access(new URL(`../../${path}`, import.meta.url)));
}

async function assertPublishedJavaScriptHasNoSourceMap(directory: string): Promise<void> {
  for (const file of await filesUnder(directory)) {
    assert.equal(file.endsWith(".map"), false, `发布包不应包含 source map：${file}`);
    if (!file.endsWith(".js") && !file.endsWith(".cjs")) continue;
    assert.doesNotMatch(await readFile(`${directory}/${file}`, "utf8"), /sourceMappingURL=/u, `发布包不应保留 source map 引用：${file}`);
  }
}

async function filesUnder(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.map(async (entry) => entry.isDirectory()
    ? (await filesUnder(`${directory}/${entry.name}`)).map((file) => `${entry.name}/${file}`)
    : [entry.name]))).flat();
}
