// npm run preset:sync —— 按固定版本获取官方基准，应用增量，生成完整 MoneyPal 预设。
// 相同输入连续运行两次，输出（含文件字节与报告文本）完全一致；执行全程持有输出锁，
// 并发同步在锁处互斥；任一步失败恢复上一次有效结果，恢复失败时明确要求人工核对。
// runSync 接受注入路径与日志出口，供测试用临时副本复现各失败场景。
import { rename } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { diffDeclarationPlugins, generateMoneyPalPreset, MONEY_PAL } from "./generate.mjs";
import { extractStandardPatch, fetchVerifiedTarball, loadSource } from "./download.mjs";
import { combineErrors, readExistingBytes, removeTempFile, restoreFile, stageTempFile, withCleanup, withOutputLock } from "./write.mjs";

const workspace = fileURLToPath(new URL("../..", import.meta.url));

const REVIEW_FOCUS = [
  "定时任务（tool-schedule）",
  "插件市场（tool-plugin-market）",
  "官方 Skill 目录（skill-filesystem customSkillDirs）",
  "子 Agent 参数（tool-subagent 系列）",
  "计划模式提示词（planning 分组）",
  "Cordis 与文档工具（tool-cordis / tool-document）",
];

async function readTextIfExists(path) {
  const bytes = await readExistingBytes(path);
  return bytes === null ? null : bytes.toString("utf8");
}

export async function runSync({ sourceFile, snapshotFile, presetFile, log = console } = {}) {
  const printSection = (title, lines) => {
    log.log?.(`\n## ${title}`);
    for (const line of lines) log.log?.(`- ${line}`);
  };

  const sourcePath = sourceFile ?? join(workspace, "scripts", "preset", "source.json");
  const snapshot = snapshotFile ?? join(workspace, "scripts", "preset", "standard.patch.yml");
  const preset = presetFile ?? join(workspace, "packages", "dsh-moneypal", "presets", "moneypal.patch.yml");

  // 解析目标路径后先取输出锁，再读取来源、下载、校验、生成、对比、替换与回滚。
  const result = await withOutputLock(snapshot, async (output) => {
    const source = await loadSource(sourcePath);
    log.log?.(`固定来源：${source.package}@${source.version}`);

    const tarballBytes = await fetchVerifiedTarball(source);
    const snapshotBytes = await extractStandardPatch(tarballBytes, source);
    const snapshotText = snapshotBytes.toString("utf8");

    const previousSnapshot = await readTextIfExists(snapshot);
    const previousPreset = await readTextIfExists(preset);
    const generated = generateMoneyPalPreset(snapshotText, source);

    printSection("上游变化（上一快照 → 本次快照）", previousSnapshot === null
      ? [`首次同步：没有历史快照可比对，本次基线即 ${source.package}@${source.version}`]
      : diffDeclarationPlugins(previousSnapshot, snapshotText));
    printSection("本地增量（上一生成结果 → 本次生成结果）", previousPreset === null
      ? ["首次生成：以本次结果为准"]
      : diffDeclarationPlugins(previousPreset, generated));
    printSection("固定增量（每次同步都会应用）", [
      `声明 ${MONEY_PAL.declarationId}，预设 ID ${MONEY_PAL.presetId}，名称 ${MONEY_PAL.displayName}，排序值 ${MONEY_PAL.order}`,
      `唯一 time-context 原位设置 timeZone: ${MONEY_PAL.timeZone}（保留官方 ID）`,
      `末尾追加一次 ${MONEY_PAL.financePluginName}（ID ${MONEY_PAL.financePluginId}），不覆盖宿主 standard`,
    ]);
    printSection("本次审查要点", REVIEW_FOCUS);

    await writeBothFiles({ snapshotFile: snapshot, presetFile: preset, snapshotBytes, generated }, output);

    return { source, snapshotBytes, generated, snapshotChanged: previousSnapshot !== snapshotText, presetChanged: previousPreset !== generated };
  });
  log.log?.(`已写入（快照${result.snapshotChanged ? "已更新" : "无变化"}）：${snapshot}`);
  log.log?.(`已写入（预设${result.presetChanged ? "已更新" : "无变化"}）：${preset}`);
  log.log?.("请用 git diff 逐项核对上游变化与 MoneyPal 例外，再进入发布验证。");
  return result;
}

// 调用方持有输出锁。临时文件在成功改名后即不再归本次清理。
async function writeBothFiles({ snapshotFile, presetFile, snapshotBytes, generated, hooks = {} }, output) {
  const doRename = hooks.rename ?? rename;
  const oldSnapshot = await readExistingBytes(snapshotFile);
  await readExistingBytes(presetFile);
  let snapshotTemp;
  let presetTemp;

  return withCleanup(async () => {
    snapshotTemp = await stageTempFile(snapshotFile, snapshotBytes);
    presetTemp = await stageTempFile(presetFile, Buffer.from(generated, "utf8"));
    await doRename(snapshotTemp, snapshotFile);
    snapshotTemp = undefined;
    output.state = "uncertain";
    try {
      await hooks.onBeforeSecondReplace?.();
      await doRename(presetTemp, presetFile);
      presetTemp = undefined;
      output.state = "updated";
    } catch (error) {
      const writeError = Object.assign(
        new Error(`预设写入失败（${error.message}）`, { cause: error }), { code: error.code },
      );
      try {
        await restoreFile(snapshotFile, oldSnapshot, doRename);
        output.state = "unchanged";
      } catch (error) {
        const restoreError = new Error(`恢复旧快照也失败（${error.message}）。请人工核对快照与预设。`, { cause: error });
        throw combineErrors(writeError, restoreError);
      }
      throw writeError;
    }
    return oldSnapshot;
  }, () => removeTempFile(snapshotTemp), () => removeTempFile(presetTemp));
}

export async function writeResults(input) {
  return withOutputLock(input.snapshotFile, (output) => writeBothFiles(input, output));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runSync({ log: console }).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    switch (error?.outputState) {
      case "unchanged":
        console.error("同步中止，已保留上一次有效结果。");
        break;
      case "updated":
        console.error("快照和预设已更新，但清理失败。");
        break;
      case "uncertain":
        console.error("同步中止：未能确认输出文件状态，请人工核对快照、预设与来源记录后再重试。");
        break;
    }
    process.exitCode = 1;
  });
}
