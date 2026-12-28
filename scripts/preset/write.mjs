// 预设输出的互斥锁与原子替换工具。锁以快照绝对路径加 .lock 命名，open(wx) 独占创建，
// 只有成功创建锁的调用方可以释放；进程被强制终止可能遗留锁与临时文件，后续同步会
// 立即失败并提示维护者确认进程已退出、人工核对后再清理。新文件先在目标目录内以
// 随机后缀独占创建并写完关闭，再由调用方按顺序 rename 替换；仅将 ENOENT 视为文件缺失。
import { randomBytes } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { open, readFile, rename, rm } from "node:fs/promises";

// 仅将 ENOENT 视为文件缺失；其他读取错误（权限、目标为目录等）原样抛出，
// 避免把读不出来的旧文件误判为"原本不存在"而在回滚时误删。
export async function readExistingBytes(target) {
  try {
    return await readFile(target);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// 清理失败时保留主错误，并尝试执行其余清理步骤。
export async function withCleanup(task, ...cleanups) {
  let failure;
  try {
    return await task();
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    const errors = [];
    for (const cleanup of cleanups) {
      try {
        await cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      if (failure) errors.unshift(failure);
      throw combineErrors(...errors);
    }
  }
}

export function combineErrors(...errors) {
  if (errors.length === 1) return errors[0];
  return Object.assign(
    new AggregateError(errors, errors.map((error) => error.message).join("。")),
    { code: errors[0].code },
  );
}

function cleanupFile(path, type) {
  return rm(path, { force: true }).catch((error) => {
    throw Object.assign(new Error(`无法清理${type} ${path}（${error.message}）`, { cause: error }), { code: error.code });
  });
}

export function removeTempFile(path) {
  if (path !== undefined) return cleanupFile(path, "临时文件");
}

// 只有成功独占创建的文件才由本次调用清理。
export async function stageTempFile(target, content) {
  const temp = join(dirname(target), `${basename(target)}.${randomBytes(8).toString("hex")}.tmp`);
  const handle = await open(temp, "wx", 0o644);
  try {
    await withCleanup(() => handle.writeFile(content), () => handle.close());
    return temp;
  } catch (error) {
    await withCleanup(() => { throw error; }, () => removeTempFile(temp));
  }
}

export async function restoreFile(target, previous, doRename = rename) {
  if (previous === null) {
    await rm(target, { force: true });
    return;
  }
  let temp = await stageTempFile(target, previous);
  await withCleanup(async () => {
    await doRename(temp, target);
    temp = undefined;
  }, () => removeTempFile(temp));
}

// 锁已存在时立即失败。只在本次取得锁后执行一次释放。
export async function withOutputLock(snapshotFile, task) {
  const lockPath = `${resolve(snapshotFile)}.lock`;
  let handle;
  try {
    handle = await open(lockPath, "wx");
  } catch (error) {
    if (error.code === "EEXIST") {
      throw Object.assign(
        new Error(`同步锁已存在：${lockPath}。请先确认没有其他 preset:sync 进程正在运行。若进程已退出，人工核对两份输出与来源记录后再清理锁文件。`),
        { code: "EEXIST" },
      );
    }
    throw error;
  }

  const output = { state: "unchanged" };
  try {
    return await withCleanup(async () => {
      await handle.writeFile(`${process.pid}\n`);
      return task(output);
    }, () => handle.close(), () => cleanupFile(lockPath, "同步锁"));
  } catch (error) {
    error.outputState = output.state;
    if (output.state !== "updated") error.preserved = output.state === "unchanged";
    throw error;
  }
}
