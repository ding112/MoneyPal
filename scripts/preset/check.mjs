// npm run preset:check —— 离线只读校验：来源记录、快照摘要与仓库预设三方一致。
// 只读文件、不联网、不依赖构建产物；重建在内存完成，失败时报告文件与首处差异。
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { loadSource } from "./download.mjs";
import { generateMoneyPalPreset } from "./generate.mjs";

const workspace = fileURLToPath(new URL("../..", import.meta.url));

export async function runCheck({ sourceFile, snapshotFile, presetFile, log = console } = {}) {
  const source = await loadSource(sourceFile ?? join(workspace, "scripts", "preset", "source.json"));
  const snapshotPath = snapshotFile ?? join(workspace, "scripts", "preset", "standard.patch.yml");
  const presetPath = presetFile ?? join(workspace, "packages", "dsh-moneypal", "presets", "moneypal.patch.yml");

  const snapshotBytes = await readFile(snapshotPath);
  const snapshotSha256 = createHash("sha256").update(snapshotBytes).digest("hex");
  if (snapshotSha256 !== source.snapshotSha256) {
    fail(`快照 SHA-256 与来源记录不一致：记录 ${source.snapshotSha256}，实际 ${snapshotSha256}（${snapshotPath}）`);
  }

  const expected = generateMoneyPalPreset(snapshotBytes.toString("utf8"), source);
  const actual = (await readFile(presetPath)).toString("utf8");
  if (actual !== expected) {
    fail(`仓库预设与离线重建不一致（${presetPath}）。\n${firstDifference(expected, actual)}`);
  }
  log.log?.(`预设校验通过：${presetPath} 与 ${source.package}@${source.version} 的离线重建逐字节一致。`);
  return { source, expected, actual };
}

function firstDifference(expected, actual) {
  const want = expected.split("\n");
  const got = actual.split("\n");
  for (let line = 0; line < Math.max(want.length, got.length); line++) {
    if (want[line] !== got[line]) {
      return `第 ${line + 1} 行不同：\n  期望 ${JSON.stringify(want[line] ?? "<文件结束>")}\n  实际 ${JSON.stringify(got[line] ?? "<文件结束>")}`;
    }
  }
  return "行数一致但内容不同";
}

function fail(message) {
  throw new Error(`预设检查失败：${message}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runCheck({ log: console }).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
