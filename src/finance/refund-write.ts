import { createHash, randomUUID } from "node:crypto";
import { link, lstat, readFile, realpath, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { runBridge, type BridgeProcessOptions, type LedgerEngineOptions } from "./engine.js";
import { FinanceError } from "./errors.js";
import { isHex64 } from "./ids.js";
import { runtimeInvocation } from "./invocation.js";
import type { RefundAllocation, RefundPreviewQuery } from "./types.js";
import { injectedFault, syncDirectory, writeReplacement } from "./write.js";

export interface RefundAssociation extends RefundPreviewQuery {
  purchaseId: string;
  allocations: RefundAllocation[];
  snapshot: string;
}

interface FileHash { file: string; hash: string; }
interface FileEdit {
  file: string;
  after: string;
  edits: Array<{ offset: number; length: number; text: string }>;
}
interface RefundPlan { files: FileHash[]; edits: FileEdit[]; }
interface RecoveryEntry { file: string; before: string; after: string; }
interface RecoveryJournal { id: string; pid: number; files: RecoveryEntry[]; }

/** 通用写锁中的退款操作记录。中断后由恢复流程核验身份并接管：
 * kind=退款操作标记；id=事务 ID（与恢复记录一致）；holder=本次持有者 ID；
 * pid=持有进程；state 记录当前持有状态。phase 与 files 记录事务阶段和文件摘要，
 * 先于暂存文件写入，并在持有者交接后保留。旧版 prepare/publish 锁可从 state 读取阶段。 */
interface RefundLockRecord {
  kind: "refund";
  id: string;
  holder: string;
  pid: number;
  state: "prepare" | "publish" | "recover" | "takeover";
  phase?: "prepare" | "publish";
  files?: RecoveryEntry[];
}

type ExistingLock =
  | { kind: "refund"; text: string; record: RefundLockRecord }
  | { kind: "legacy"; text: string; record: { id: string; pid: number } }
  | { kind: "unknown"; text: string };

const REFUND_JOURNAL = ".moneypal-refund-pending.json";
const WRITE_LOCK = ".moneypal-write.lock";
const RECOVERY_LOCK = ".moneypal-refund-recovery.lock";
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const uuid = /^[0-9a-f-]{36}$/u;
const LOCK_STATES = ["prepare", "publish", "recover", "takeover"] as const;

const stale = () => new FinanceError("preview_stale", "账本或退款归属已变化，请重新读取并生成预览。");
const uncertain = () => new FinanceError("write_outcome_uncertain",
  "退款关联的写入状态待核对。请勿重新提交。请在同一账本的 MoneyPal 会话中检查并确认恢复，再重读正式账本。");
const cancelled = () => new FinanceError("cancelled", "已取消退款关联，正式账本未修改。");
/** 发布开始前的意外错误（权限、磁盘等）：账本未修改、可重试。preview_stale 只留给快照与预览不匹配。 */
const unwritable = () => new FinanceError("internal_error", "退款关联未能完成，正式账本未修改；请检查账本文件与运行环境后重试。");
const lockBusy = () => new FinanceError("ledger_locked",
  "账本正由另一笔操作占用，或遗留的写锁需要检查；请通过账本维护处理后再试。");
const unknownLock = () => new FinanceError("ledger_locked",
  "遗留的账本写锁缺少可验证的所有者；请确认没有其他 MoneyPal 进程运行后，通过账本维护清理遗留锁再重试。");

async function ledgerRoot(workspace: string): Promise<string> {
  const root = join(await realpath(workspace), "default");
  if (!(await lstat(root)).isDirectory() || await realpath(root) !== root) {
    throw new FinanceError("invalid_ledger_layout", "账本目录必须是实际目录。");
  }
  return root;
}

async function regularFile(path: string): Promise<number> {
  const stat = await lstat(path);
  if (!stat.isFile() || (await realpath(path)) !== path) {
    throw new FinanceError("invalid_ledger_layout", "退款关联只能修改账本内的普通文件。");
  }
  return stat.mode;
}

function fileIn(root: string, file: string): string {
  const absolute = resolve(root, file);
  if (isAbsolute(file) || absolute !== join(root, file) || !absolute.startsWith(root + sep)) {
    throw new FinanceError("invalid_ledger_layout", "退款关联文件超出了账本目录。");
  }
  return absolute;
}

async function present(path: string): Promise<boolean> {
  try { await lstat(path); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function buildReplacement(bytes: Buffer, edit: FileEdit): Buffer {
  let result = bytes;
  for (const { offset, length, text } of edit.edits) {
    result = Buffer.concat([result.subarray(0, offset), Buffer.from(text, "utf8"), result.subarray(offset + length)]);
  }
  if (hash(result) !== edit.after) throw stale();
  return result;
}

function stagingFile(target: string, id: string, index: number): string {
  return join(dirname(target), ".moneypal-refund-" + id + "-" + index + ".tmp");
}

const lockRecordTemp = (lockPath: string, holder: string): string =>
  join(dirname(lockPath), `.moneypal-write-lock-${holder}.tmp`);

/** 首次获取通用写锁：先写入并同步所有者记录，再以独占硬链接发布锁文件。
 * 进程在创建锁与写入身份之间退出不再留下无法识别的空锁；锁文件存在即占用，
 * 与 MCP、CLI 沿用的独占创建写入协议兼容。返回 false 表示已被其他进程占用。 */
async function acquireRefundWriteLock(lockPath: string, record: RefundLockRecord): Promise<boolean> {
  const temporary = lockRecordTemp(lockPath, record.holder);
  await writeReplacement(temporary, JSON.stringify(record), 0o600);
  try {
    await link(temporary, lockPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return false;
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
  return true;
}

/** 原子替换锁文件中的所有者记录（状态迁移与接管交接共用）；锁文件始终存在。 */
async function writeRefundLockRecord(lockPath: string, record: RefundLockRecord): Promise<void> {
  if (record.state === "takeover" && injectedFault("REFUND_TAKEOVER_RECORD")) throw unwritable();
  const temporary = lockRecordTemp(lockPath, record.holder);
  await writeReplacement(temporary, JSON.stringify(record), 0o600);
  try {
    await rename(temporary, lockPath);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  await syncDirectory(dirname(lockPath));
}

async function readLockRecord(lockPath: string): Promise<ExistingLock | undefined> {
  if (!(await present(lockPath))) return undefined;
  await regularFile(lockPath);
  const text = await readFile(lockPath, "utf8");
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const { kind, id, holder, pid, state, phase, files } = parsed as Partial<RefundLockRecord>;
    if (typeof id !== "string" || !uuid.test(id) || typeof pid !== "number" || !Number.isSafeInteger(pid) || pid < 1) {
      return { kind: "unknown", text };
    }
    if (kind === "refund" && typeof holder === "string" && uuid.test(holder)
        && typeof state === "string" && (LOCK_STATES as readonly string[]).includes(state)
        && (phase === undefined || phase === "prepare" || phase === "publish")
        && (files === undefined || (Array.isArray(files) && files.every((entry) =>
          entry && typeof entry.file === "string" && entry.file.endsWith(".beancount")
          && isHex64(entry.before) && isHex64(entry.after))))) {
      return { kind: "refund", text, record: parsed as unknown as RefundLockRecord };
    }
    return kind === undefined && Object.keys(parsed).length === 2
      ? { kind: "legacy", text, record: { id, pid } }
      : { kind: "unknown", text };
  } catch {
    return { kind: "unknown", text };
  }
}

/** 经短时 bridge 操作原子交接遗留写锁：互斥区内比对已核验的旧所有者记录，
 * 内容一致才以原子替换发布新记录；内容已被改写时报告未接管，由调用方重新
 * 判定。正式文件的发布始终由持锁的 Node 进程完成。 */
async function takeoverRefundWriteLock(
  invocation: BridgeProcessOptions, ledgerDirectory: string, expected: string, replacement: RefundLockRecord,
  signal?: AbortSignal,
): Promise<boolean> {
  const result = await runBridge<{ tookOver?: unknown }>(invocation, "takeover_write_lock",
    { ledgerDirectory, expected, replacement }, signal);
  return result?.tookOver === true;
}

async function ownsRefundLock(lockPath: string, holder: string): Promise<boolean> {
  const current = await readLockRecord(lockPath);
  return current?.kind === "refund" && current.record.holder === holder;
}

async function releaseRefundLock(lockPath: string, holder: string): Promise<void> {
  if (!(await ownsRefundLock(lockPath, holder))) throw uncertain();
  await rm(lockPath);
}

function processExists(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}

/** 在已确认后持通用写锁完成关联：计划生成后先在锁内写入暂存记录，再暂存替换
 * 文件；最终校验通过后复核授权，然后发布恢复记录并逐文件替换。发布开始后
 * 结果不确定时保留恢复记录、把锁标记为待接管，等待人工确认恢复。 */
export async function commitRefundAssociation(
  options: LedgerEngineOptions, request: RefundAssociation, authorize: () => Promise<void>, signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) throw cancelled();
  const root = await ledgerRoot(options.ledgerWorkspace);
  const journalPath = join(root, REFUND_JOURNAL);
  if (await present(journalPath)) throw uncertain();
  const invocation = runtimeInvocation(options);
  const id = randomUUID();
  const holder = randomUUID();
  const lockPath = join(root, WRITE_LOCK);
  const journalTemp = stagingFile(journalPath, id, 0);
  const staged: string[] = [];
  let record: RefundLockRecord = { kind: "refund", id, holder, pid: process.pid, state: "prepare", phase: "prepare" };
  let owned = false;
  let abandoned = false;
  let publishedJournal = false;
  try {
    if (await present(journalPath)) throw uncertain();
    if (!(await acquireRefundWriteLock(lockPath, record))) {
      throw new FinanceError("ledger_locked", "另一笔退款关联或恢复正在进行；请稍后重试。");
    }
    owned = true;
    await syncDirectory(root);
    const plan = await runBridge<RefundPlan>(invocation, "refund_association", { ledgerDirectory: root, ...request }, signal);
    const journal: RecoveryJournal = { id, pid: process.pid, files: [] };
    const fileHashes = new Map(plan.files.map(({ file, hash }) => [file, hash]));
    // 先核验全部目标并构建暂存记录（目标路径与前后摘要），再开始暂存替换文件：
    // 中断后恢复能定位临时文件，并在清理前证明正式账本尚未修改。
    const verified: Array<{ edit: FileEdit; target: string; mode: number }> = [];
    for (const edit of plan.edits) {
      const file = relative(root, edit.file);
      const target = fileIn(root, file);
      const mode = await regularFile(target);
      const bytes = await readFile(target);
      if (hash(bytes) !== fileHashes.get(edit.file)) throw stale();
      verified.push({ edit, target, mode });
      journal.files.push({ file, before: hash(bytes), after: edit.after });
    }
    record = { ...record, files: journal.files };
    await writeRefundLockRecord(lockPath, record);
    for (const [index, { edit, target, mode }] of verified.entries()) {
      const bytes = await readFile(target);
      if (hash(bytes) !== fileHashes.get(edit.file)) throw stale();
      const replacement = buildReplacement(bytes, edit);
      const temporary = stagingFile(target, id, index + 1);
      staged.push(temporary);
      await writeReplacement(temporary, replacement, mode);
      await syncDirectory(dirname(temporary));
    }
    // 测试专用故障注入：模拟暂存完成、恢复记录发布前进程被强制终止。
    if (injectedFault("REFUND_STAGED_HANG")) await new Promise<never>(() => undefined);

    await writeReplacement(journalTemp, JSON.stringify(journal), 0o600);
    // 外部编辑器可能不使用 MoneyPal 的锁。在发布前复核已加载文件的字节。
    for (const [file, expected] of fileHashes) {
      const target = fileIn(root, relative(root, file));
      await regularFile(target);
      if (hash(await readFile(target)) !== expected) throw stale();
    }
    await authorize();
    if (signal?.aborted) throw cancelled();

    // 授权期间复核已结束：外部编辑器不使用 MoneyPal 的锁，也可能新增被通配
    // include 匹配的文件。发布前由 bridge 重新枚举完整 include 图，按路径
    // 比较文件集合与逐文件摘要；任何变化都放弃发布并清理暂存文件。
    await runBridge(invocation, "validate_refund_files", {
      ledgerDirectory: root,
      files: [...fileHashes].map(([file, hash]) => ({ file, hash })),
    }, signal);
    // 最终校验通过后、首次发布前复核工作区授权与取消信号。
    await authorize();
    if (signal?.aborted) throw cancelled();

    await rename(journalTemp, journalPath);
    publishedJournal = true;
    record = { ...record, state: "publish", phase: "publish" };
    await syncDirectory(root);
    await writeRefundLockRecord(lockPath, record);
    // 测试专用故障注入：模拟恢复记录已发布、文件替换完成前进程被强制终止。
    if (injectedFault("REFUND_HANG")) await new Promise<never>(() => undefined);
    await publishPending(await verifyJournalTargets(root, journal), true);
    await rm(journalPath);
    await syncDirectory(root);
  } catch (error) {
    if (publishedJournal) {
      // 发布开始后结果不确定：停止写入并把锁标记为待接管；恢复记录与暂存文件
      // 保留给恢复流程核对，重复提交不自动重试。
      abandoned = true;
      await writeRefundLockRecord(lockPath, { ...record, state: "takeover" }).catch(() => undefined);
      throw uncertain();
    }
    if (error instanceof FinanceError) throw error;
    if (signal?.aborted) throw cancelled();
    throw unwritable();
  } finally {
    if (owned && !abandoned && await present(journalPath).then((exists) => !exists, () => false)) {
      try {
        if (!publishedJournal) {
          for (const path of [...staged, journalTemp]) await rm(path, { force: true });
        }
        await releaseRefundLock(lockPath, holder);
      } catch {
        // 清理失败时保留暂存清单，供下一次恢复继续处理。
        if (await ownsRefundLock(lockPath, holder).catch(() => false)) {
          await writeRefundLockRecord(lockPath, { ...record, state: "takeover" }).catch(() => undefined);
        }
      }
      await syncDirectory(root).catch(() => undefined);
    }
  }
}

interface PendingReplacement { target: string; temporary: string; before: string; }

/** 只读核对恢复记录：原件必须等于 before 摘要（已发布的等于 after 则跳过），
 * 待替换文件的暂存内容必须等于 after 摘要；返回待发布清单。 */
async function verifyJournalTargets(root: string, journal: RecoveryJournal): Promise<PendingReplacement[]> {
  const pending: PendingReplacement[] = [];
  for (const [index, { file, before, after }] of journal.files.entries()) {
    const target = fileIn(root, file);
    const temporary = stagingFile(target, journal.id, index + 1);
    await regularFile(target);
    const current = hash(await readFile(target));
    if (current === after) continue;
    if (current !== before) throw uncertain();
    await regularFile(temporary);
    if (hash(await readFile(temporary)) !== after) throw uncertain();
    pending.push({ target, temporary, before });
  }
  return pending;
}

/** 逐个原子替换：发布前最后一次核对原件摘要，拒绝覆盖其他修改。 */
async function publishPending(pending: PendingReplacement[], injectFault = false): Promise<void> {
  for (const { target, temporary, before } of pending) {
    if (hash(await readFile(target)) !== before) throw uncertain();
    await rename(temporary, target);
    await syncDirectory(dirname(target));
    if (injectFault && injectedFault("REFUND_PARTIAL")) throw uncertain();
    // 测试专用故障注入：模拟只发布一个文件后进程被强制终止。
    if (injectFault && injectedFault("REFUND_PARTIAL_HANG")) await new Promise<never>(() => undefined);
  }
}

async function readJournal(root: string): Promise<RecoveryJournal | undefined> {
  const path = join(root, REFUND_JOURNAL);
  if (!(await present(path))) return undefined;
  await regularFile(path);
  const journal = JSON.parse(await readFile(path, "utf8")) as Partial<RecoveryJournal>;
  if (!journal || typeof journal.id !== "string" || !uuid.test(journal.id) ||
      !Number.isSafeInteger(journal.pid) || journal.pid! < 1 ||
      !Array.isArray(journal.files) || journal.files.length < 1 || journal.files.length > 2 ||
      !journal.files.every((entry) => entry && typeof entry.file === "string" && entry.file.endsWith(".beancount")
        && isHex64(entry.before) && isHex64(entry.after))) {
    throw uncertain();
  }
  if (new Set(journal.files.map(({ file }) => file)).size !== journal.files.length) throw uncertain();
  return journal as RecoveryJournal;
}

export async function refundRecoveryPending(workspace: string): Promise<boolean> {
  const root = await ledgerRoot(workspace);
  if (await present(join(root, REFUND_JOURNAL))) return true;
  try {
    const existing = await readLockRecord(join(root, WRITE_LOCK));
    return existing?.kind === "refund" || existing?.kind === "legacy";
  } catch {
    // 锁存在但无法核验：按待恢复处理，由恢复入口给出准确错误。
    return true;
  }
}

/** 待恢复记录的发布进度：恢复被占用时向用户报告已完成比例。 */
export async function refundRecoveryProgress(workspace: string): Promise<{ published: number; total: number } | undefined> {
  const root = await ledgerRoot(workspace);
  const journal = await readJournal(root);
  if (!journal) return undefined;
  let published = 0;
  for (const { file, after } of journal.files) {
    try {
      if (hash(await readFile(fileIn(root, file))) === after) published += 1;
    } catch { /* 文件不可读时按未发布处理 */ }
  }
  return { published, total: journal.files.length };
}

export type RefundRecoveryOutcome = "completed" | "cleaned" | "none";

/** 已确认的恢复持通用写锁完成：先只读核对原件与暂存文件摘要，复核授权后
 * 补齐发布。遗留写锁仅在持有者退出或已标记待接管时，经短时 bridge 操作原子
 * 交接；旧版空锁、陌生锁与仍在使用的锁给出账本维护指引。恢复记录不存在时
 * 清理暂存阶段中断遗留的暂存文件并证明正式账本零修改。 */
export async function recoverRefundAssociation(
  options: LedgerEngineOptions, authorize: () => Promise<void>, signal?: AbortSignal,
): Promise<RefundRecoveryOutcome> {
  if (signal?.aborted) throw cancelled();
  const root = await ledgerRoot(options.ledgerWorkspace);
  const invocation = runtimeInvocation(options);
  const lockPath = join(root, WRITE_LOCK);
  const journalPath = join(root, REFUND_JOURNAL);
  const holder = randomUUID();
  let record: RefundLockRecord | undefined;
  let legacyPid: number | undefined;
  let owned = false;
  try {
    // 锁前读取的日志只用于竞争写锁。取得写锁后重新读取才可决定恢复动作。
    for (let attempts = 0; !owned; attempts += 1) {
      if (signal?.aborted) throw cancelled();
      if (attempts > 8) throw lockBusy();
      const hint = await readJournal(root);
      const existing = await readLockRecord(lockPath);
      legacyPid = undefined;
      if (!existing) {
        if (!hint) return "none";
        record = { kind: "refund", id: hint.id, holder, pid: process.pid, state: "recover", phase: "publish", files: hint.files };
        if (!(await acquireRefundWriteLock(lockPath, record))) continue;
      } else {
        if (existing.kind === "unknown") throw unknownLock();
        if (existing.kind === "legacy") {
          const previous = existing.record;
          if (!hint || hint.id !== previous.id || hint.pid !== previous.pid || processExists(previous.pid)) throw lockBusy();
          legacyPid = previous.pid;
          record = { kind: "refund", id: previous.id, holder, pid: process.pid, state: "recover", phase: "publish", files: hint.files };
        } else {
          const previous = existing.record;
          if (previous.state !== "takeover" && processExists(previous.pid)) throw lockBusy();
          const phase = previous.phase ?? (previous.state === "prepare" || previous.state === "publish" ? previous.state : undefined);
          record = { ...previous, holder, pid: process.pid, state: "recover", phase };
        }
        // bridge 可能已交接锁却未成功返回。回读本次所有者，失败路径仍保留锁。
        try {
          if (!(await takeoverRefundWriteLock(invocation, root, existing.text, record, signal))) continue;
        } catch (error) {
          owned = await ownsRefundLock(lockPath, holder).catch(() => false);
          throw error;
        }
      }
      owned = true;
    }

    const journal = await readJournal(root);
    if (!record) throw uncertain();
    if (legacyPid !== undefined && journal?.pid !== legacyPid) throw uncertain();
    if (journal && journal.id !== record.id) throw uncertain();
    if (journal) {
      record = { ...record, phase: "publish", files: journal.files };
      await writeRefundLockRecord(lockPath, record);
    } else {
      await syncDirectory(root);
    }
    // 只有当前持锁的恢复操作才清理旧版遗留恢复锁。
    await rm(join(root, RECOVERY_LOCK), { force: true }).catch(() => undefined);

    if (!journal) {
      if (record.phase === "prepare") {
        const targets = await verifyRecordedFiles(root, record.files ?? [], "before");
        await authorize();
        if (signal?.aborted) throw cancelled();
        for (const [index, target] of targets.entries()) {
          await rm(stagingFile(target, record.id, index + 1), { force: true });
        }
        await rm(stagingFile(journalPath, record.id, 0), { force: true });
        for (const directory of new Set(targets.map(dirname))) await syncDirectory(directory);
        await syncDirectory(root);
        await releaseRefundLock(lockPath, holder);
        return "cleaned";
      }
      if (record.phase !== "publish" || !record.files?.length) throw uncertain();
      await verifyRecordedFiles(root, record.files, "after");
      await authorize();
      if (signal?.aborted) throw cancelled();
    } else {
      const pending = await verifyJournalTargets(root, journal);
      await authorize();
      if (signal?.aborted) throw cancelled();
      await publishPending(pending);
      if (injectedFault("REFUND_RECOVERY_HANG")) await new Promise<never>(() => undefined);
    }

    // 也同步已发布的文件所在目录，覆盖上次在 rename 之后、同步之前退出的情况。
    const directories = new Set(record.files?.map(({ file }) => dirname(fileIn(root, file))));
    for (const directory of directories) await syncDirectory(directory);
    if (journal) await rm(journalPath);
    await syncDirectory(root);
    await releaseRefundLock(lockPath, holder);
    await syncDirectory(root).catch(() => undefined);
    return "completed";
  } catch (error) {
    if (owned && record) {
      // 即使标记失败，也要留下通用锁，继续阻止普通写入。
      await writeRefundLockRecord(lockPath, { ...record, state: "takeover" }).catch(() => undefined);
    }
    if (error instanceof FinanceError) throw error;
    throw uncertain();
  }
}

async function verifyRecordedFiles(root: string, files: RecoveryEntry[], version: "before" | "after"): Promise<string[]> {
  const targets: string[] = [];
  for (const entry of files) {
    const target = fileIn(root, entry.file);
    await regularFile(target);
    if (hash(await readFile(target)) !== entry[version]) throw uncertain();
    targets.push(target);
  }
  return targets;
}
