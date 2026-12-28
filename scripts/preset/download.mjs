// 固定来源加载与官方 tarball 下载校验（仅开发同步使用，不属于发布运行时）。
// 只从官方 npm registry 获取 source.json 固定的精确版本，先验摘要再解包。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REGISTRY_PREFIX = "https://registry.npmjs.org/";
const PATCH_MEMBER = "package/presets/standard.patch.yml";

function fail(message) {
  throw new Error(`预设来源无效：${message}`);
}

// 读取并校验固定输入。禁止浮动标签：版本必须是 x.y.z 形式的精确版本号。
export async function loadSource(sourcePath) {
  let raw;
  try {
    raw = JSON.parse(await readFile(sourcePath, "utf8"));
  } catch (error) {
    fail(`无法读取 source.json：${error.message}`);
  }
  const { package: pkg, version, tarballUrl, integrity, snapshotSha256 } = raw;
  if (typeof pkg !== "string" || !pkg.startsWith("@deepseek-ai/")) fail(`包名不合法：${pkg}`);
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+[-.\w]*$/.test(version)) fail(`必须是精确版本号：${version}`);
  if (typeof tarballUrl !== "string" || !tarballUrl.startsWith(`${REGISTRY_PREFIX}${pkg}/-/`) || !tarballUrl.endsWith(`-${version}.tgz`)) {
    fail(`下载地址必须是官方 registry 的 ${pkg} ${version} tarball：${tarballUrl}`);
  }
  if (typeof integrity !== "string" || !/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(integrity)) fail(`npm 完整性摘要不合法：${integrity}`);
  if (typeof snapshotSha256 !== "string" || !/^[0-9a-f]{64}$/.test(snapshotSha256)) fail(`快照 SHA-256 不合法：${snapshotSha256}`);
  return { package: pkg, version, tarballUrl, integrity, snapshotSha256 };
}

// 下载 tarball 原文字节并校验 npm 完整性摘要（SHA-512）。
export async function fetchVerifiedTarball(source) {
  let response;
  try {
    response = await fetch(source.tarballUrl, { redirect: "follow" });
  } catch (error) {
    fail(`下载失败（${source.tarballUrl}）：${error.cause?.message ?? error.message}`);
  }
  if (!response.ok) fail(`下载失败：HTTP ${response.status}（${source.tarballUrl}）`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = createHash("sha512").update(bytes).digest("base64");
  if (`sha512-${digest}` !== source.integrity) {
    fail(`npm 完整性摘要不匹配：期望 ${source.integrity}，实际 sha512-${digest}`);
  }
  return bytes;
}

// 解包并核对包清单与唯一 standard.patch.yml，校验原文 SHA-256，返回快照原文字节。
export async function extractStandardPatch(tarballBytes, source) {
  const dir = await mkdtemp(join(tmpdir(), "moneypal-preset-"));
  try {
    const tgz = join(dir, "package.tgz");
    await writeFile(tgz, tarballBytes);
    const list = spawnSync("tar", ["-tzf", tgz], { encoding: "utf8" });
    if (list.status !== 0) fail(`无法读取 tarball 成员列表：${list.stderr?.trim()}`);
    const matches = list.stdout.split("\n").filter((member) => member === PATCH_MEMBER);
    if (matches.length !== 1) fail(`${PATCH_MEMBER} 必须恰好出现一次，实际 ${matches.length} 次`);
    const extract = spawnSync("tar", ["-xzf", tgz, "-C", dir, PATCH_MEMBER, "package/package.json"], { encoding: "utf8" });
    if (extract.status !== 0) fail(`解压失败：${extract.stderr?.trim()}`);
    let manifest;
    try {
      manifest = JSON.parse(await readFile(join(dir, "package/package.json"), "utf8"));
    } catch (error) {
      fail(`包清单不可读：${error.message}`);
    }
    if (manifest.name !== source.package || manifest.version !== source.version) {
      fail(`包清单不匹配：期望 ${source.package}@${source.version}，实际 ${manifest.name}@${manifest.version}`);
    }
    const bytes = await readFile(join(dir, PATCH_MEMBER));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (sha256 !== source.snapshotSha256) {
      fail(`快照 SHA-256 不匹配：期望 ${source.snapshotSha256}，实际 ${sha256}`);
    }
    return bytes;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
