import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { exportTarballs, filesUnder, integrity } from "./release-utils.mjs";
import { generateMoneyPalPreset } from "./preset/generate.mjs";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("..", import.meta.url));
const packages = ["dsh-moneypal"];
const rootPackage = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const expectedVersion = rootPackage.version;
const output = process.env.MONEYPAL_TARBALL_OUTPUT;
assert(typeof expectedVersion === "string" && expectedVersion.length > 0, "package.json 必须提供非空 version。");
const temporary = await mkdtemp(join(tmpdir(), "moneypal-tarballs-"));

// 离线重建完整预设声明，作为发布包内容的最终权威（缺失或不一致直接终止）。
const presetSource = JSON.parse(await readFile(join(root, "scripts", "preset", "source.json"), "utf8"));
const rebuiltPreset = Buffer.from(generateMoneyPalPreset(await readFile(join(root, "scripts", "preset", "standard.patch.yml"), "utf8"), presetSource), "utf8");

try {
  const packed = await Promise.all(packages.map(pack));
  for (const item of packed) await audit(item);
  for (const item of packed) item.integrity = integrity(await readFile(item.tarball));
  if (output) await exportTarballs(packed, output);
  console.log(JSON.stringify({ ok: true, version: expectedVersion, output: output ?? null, packages: packed.map(({ name, tarball, files, integrity: sha512 }) => ({ name, tarball, files, integrity: sha512 })) }, null, 2));
} finally {
  await rm(temporary, { recursive: true, force: true });
}

async function pack(name) {
  const directory = join(root, "dist", "packages", name);
  const { stdout } = await exec("npm", ["pack", "--json", "--pack-destination", temporary], { cwd: directory, env: npmEnvironment() });
  const [result] = JSON.parse(stdout);
  return { name, tarball: join(temporary, result.filename), files: result.files.map((file) => file.path) };
}

async function audit(item) {
  const required = ["README.md", "dist/src/finance/bridge.py", "dist/src/client.bundle.cjs"];
  required.forEach((file) => assert(item.files.includes(file), `${item.name} tarball 缺少 ${file}。`));
  item.files.forEach((file) => assert(!/^(?:test|src)\//u.test(file) && (!file.endsWith(".ts") || file.endsWith(".d.ts")) && !file.endsWith(".map"), `${item.name} tarball 包含开发残留 ${file}。`));
  ["scripts/", "standard.patch.yml", "source.json"].forEach((artifact) => {
    item.files.forEach((file) => assert(!file.includes(artifact), `${item.name} tarball 混入开发文件 ${file}。`));
  });
  const install = join(temporary, `${item.name}-install`);
  await mkdir(install, { recursive: true });
  await run("npm", ["init", "--yes"], install);
  await run("npm", ["install", "--ignore-scripts", item.tarball], install);
  const packageDirectory = join(install, "node_modules", item.name);
  await access(join(packageDirectory, "package.json"));
  const manifest = JSON.parse(await readFile(join(packageDirectory, "package.json"), "utf8"));
  assert(manifest.version === expectedVersion, `${item.name} 隔离安装的版本错误。`);
  ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "bundledDependencies"].forEach((field) => {
    assert(manifest[field] === undefined, `${item.name} 安装包声明了依赖字段 ${field}。`);
  });
  const installedPreset = join(packageDirectory, "presets", "moneypal.patch.yml");
  const installed = await readFile(installedPreset).catch(() => null);
  assert(installed !== null, `${item.name} 安装包缺少 presets/moneypal.patch.yml。`);
  assert(installed.equals(rebuiltPreset), `${item.name} 安装后的预设与离线重建逐字节不一致。`);
  await assertNoSourceMaps(packageDirectory, item.name);
  await run(process.execPath, [join(install, "node_modules", ".bin", item.name), "runtime-status"], install);
  await assertExportsLoadable(install, item.name, manifest.exports);
  await assertLegacyClientTypes(install);
  await access(join(install, "node_modules", item.name, "dist", "src", "client.bundle.cjs"));
  await run(process.execPath, ["--check", join(install, "node_modules", item.name, "dist", "src", "client.bundle.cjs")], install);
}

async function assertLegacyClientTypes(install) {
  const source = join(install, "legacy-client.mts");
  await writeFile(source, `
import type {
  BalanceControllerOptions, BalanceControllerState,
  BalanceRpc, Capability, FooterDot, FooterStatus, PreviewEntry,
} from "dsh-moneypal/client";
import {
  BalanceController,
  footerStatus, selectMainSessionId, selectPreviewAccounts, selectSessionPreset,
} from "dsh-moneypal/client";
export type LegacyClient = [
  BalanceController, BalanceControllerOptions, BalanceControllerState,
  BalanceRpc, Capability, FooterDot, FooterStatus, PreviewEntry,
];
// 旧客户端兼容面：弃用类的构造签名与四个弃用函数的导入必须继续可用。
export type LegacyFunctions = [
  typeof selectMainSessionId,
  typeof selectSessionPreset,
  typeof footerStatus,
  typeof selectPreviewAccounts,
];
export function constructLegacyController(options: BalanceControllerOptions): BalanceController {
  return new BalanceController(options);
}
export async function exercise(controller: BalanceController, options: BalanceControllerOptions) {
  const state: BalanceControllerState = controller.state;
  await options.rpc.capability("session", new AbortController().signal);
  await controller.setSession("session");
  await controller.toggle();
  return state.capability;
}
`);
  await run(process.execPath, [
    join(root, "node_modules", "typescript", "bin", "tsc"),
    "--strict", "--noEmit", "--target", "ES2024", "--module", "NodeNext", source,
  ], install);
}

async function assertNoSourceMaps(directory, name) {
  for (const file of await filesUnder(directory)) {
    assert(!file.endsWith(".map"), `${name} 的 tarball 包含 source map：${file}。`);
    if (!file.endsWith(".js") && !file.endsWith(".cjs")) continue;
    const source = await readFile(join(directory, file), "utf8");
    assert(!source.includes("sourceMappingURL="), `${name} 的 tarball 包含 source map 引用：${file}。`);
  }
}

async function assertExportsLoadable(install, name, exports) {
  assert(exports && typeof exports === "object", `${name} 缺少声明的 exports。`);
  for (const [key, value] of Object.entries(exports)) {
    const entry = typeof value === "string" ? value : value?.import ?? value?.default;
    const types = typeof value === "object" && value ? value.types : undefined;
    assert(typeof entry === "string", `${name} 的 ${key} 缺少可加载 ESM 入口。`);
    if (!entry.endsWith(".json")) {
      const prelude = entry.endsWith(".cjs") ? "globalThis.window={__ModuleLoader__:{load(){}}};" : "";
      await run(process.execPath, ["--input-type=module", "--eval", `${prelude}import(${JSON.stringify(`${name}${key === "." ? "" : key.slice(1)}`)})`], install);
    }
    else await stat(join(install, "node_modules", name, entry));
    if (typeof types === "string") await stat(join(install, "node_modules", name, types));
  }
}

async function run(command, args, cwd = root) { await exec(command, args, { cwd, env: npmEnvironment() }); }
function npmEnvironment() { return { ...process.env, npm_config_cache: join(temporary, "npm-cache") }; }
function assert(condition, message) { if (!condition) throw new Error(message); }
