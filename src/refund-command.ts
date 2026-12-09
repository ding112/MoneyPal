import { realpath } from "node:fs/promises";
import type { DshContext, DshExecution } from "./dsh.js";
// 退款归属投影的单一来源在 client.ts（见 refundAllocationRows）；64 位十六进制标识为共享校验。
import { REFUND_COMMAND_NAME, refundAllocationRows } from "./client.js";
import { readAbsoluteDate } from "./finance/date.js";
import { createLedgerEngine } from "./finance/engine.js";
import { asFinanceError, FinanceError } from "./finance/errors.js";
import { isHex64 } from "./finance/ids.js";
import { commitRefundAssociation, recoverRefundAssociation, refundRecoveryPending, refundRecoveryProgress, type RefundAssociation } from "./finance/refund-write.js";
import type { RegisterTransaction } from "./finance/types.js";
import type { RegistryEntity, WorkspaceRegistryView } from "./ledger-registry.js";

interface CommandInvocation extends DshExecution { rawInput: string; }
type CommandOutcome = { kind: "success" | "error"; text: string };
interface CommandService {
  register(definition: {
    definitionId: string;
    name: string;
    description: string;
    input: { hint: string };
    recordInput: false;
    handler(invocation: CommandInvocation): Promise<CommandOutcome>;
  }): () => void;
}

const usage = "请从账户页复制退款确认命令，在同一账本的 MoneyPal 会话中提交。";
const inaccessible = () => new FinanceError("invalid_workspace", "当前会话与登记的退款工作区不一致，或该工作区已无法访问。");

export function registerRefundCommand(ctx: DshContext): void {
  const commands = ctx.get?.("commands") as CommandService | undefined;
  if (typeof commands?.register !== "function") return;
  // DSH 的 commands/execute 和 userQuestions/answer 仅向 owner 开放。
  // 注册随 MoneyPal 会话的 Cordis 作用域释放，且不将命令参数记录到会话历史。
  ctx.effect(() => commands.register({
    definitionId: "dsh-moneypal/refund",
    name: REFUND_COMMAND_NAME,
    description: "确认已预览的退款归属，或恢复中断的退款关联",
    input: { hint: "账户页复制的确认命令参数" },
    recordInput: false,
    handler: (invocation) => confirmRefund(ctx, invocation),
  }), "dsh-moneypal.refund-command()");
}

/** 会话当前生效的 Agent 预设：真实宿主在会话创建后才切换预设时，header.agentPreset 仍是创建时快照
 * （0.2.2-rc.5 实测：会话行记录 "standard"，切换经 agent-preset/selected 事件进入会话投影），
 * 当前预设须向 agentPresets 服务的会话投影（presetForSession）读取，缺失或未选择时回退 header 快照。 */
function sessionAgentPreset(ctx: DshContext, session: unknown): string | undefined {
  const header = (session as { header?: { agentPreset?: unknown } } | undefined)?.header;
  const presets = ctx.get?.("agentPresets") as { presetForSession?(value: unknown): string | null | undefined } | undefined;
  const selected = typeof presets?.presetForSession === "function" ? presets.presetForSession(session) : undefined;
  if (typeof selected === "string") return selected;
  return typeof header?.agentPreset === "string" ? header.agentPreset : undefined;
}

type ConfirmationRequest = { workspaceId: string } & ({ recovery: true } | { recovery: false; association: RefundAssociation });

/** 生成可在会话中直接执行的恢复命令；含空白或结构字符的工作区 ID 用 JSON 字符串写法。 */
function recoverCommand(workspaceId: string): string {
  const plain = /^[^\s"'{}[\]]+$/u.test(workspaceId);
  return `/${REFUND_COMMAND_NAME} recover ${plain ? workspaceId : JSON.stringify(workspaceId)}`;
}

function readCommand(input: string): ConfirmationRequest {
  try {
    const text = input.trim();
    if (text.startsWith("recover ")) {
      const value = text.slice(8).trim();
      // DSH 已去掉斜杠命令名；恢复参数继续兼容普通值和历史 JSON 双引号写法。
      const plain = /^[^\s"'{}[\]]+$/u.test(value) ? value : undefined;
      const parsed = plain ?? JSON.parse(value);
      if (typeof parsed !== "string" || !parsed) throw new Error();
      return { workspaceId: parsed, recovery: true };
    }
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    const row = value as Partial<RefundAssociation> & { workspaceId?: unknown };
    const { workspaceId, refundId, purchaseId, allocations, snapshot } = row;
    if (typeof workspaceId !== "string" || !workspaceId || !isHex64(refundId)
        || !isHex64(purchaseId) || !isHex64(snapshot)
        || !Array.isArray(allocations) || !allocations.length || !allocations.every((allocation) => allocation
          && typeof allocation.account === "string" && typeof allocation.commodity === "string"
          && typeof allocation.quantity === "string")) throw new Error();
    return {
      workspaceId,
      recovery: false,
      association: { asOf: readAbsoluteDate(row.asOf, "截至日期"), refundId, purchaseId, snapshot,
        allocations: refundAllocationRows(allocations) },
    };
  } catch {
    throw new FinanceError("invalid_request", usage);
  }
}

async function authorizeWorkspace(ctx: DshContext, invocation: CommandInvocation, workspaceId: string): Promise<string> {
  const session = invocation.agent?.session;
  const header = session?.header;
  if (header === undefined || header.origin === "subagent" || header.parentSession !== undefined || sessionAgentPreset(ctx, session) !== "dsh-moneypal") {
    throw new FinanceError("write_requires_root_agent", "请在同一账本工作区的 MoneyPal 根会话中执行退款确认。");
  }
  const registry = ctx.get?.("workspaceRegistry") as WorkspaceRegistryView | undefined;
  if (typeof registry?.get !== "function") throw inaccessible();
  const directory = ctx.get?.("workingDirectory") as { get(session: unknown): string } | undefined;
  try {
    const registered = await (registry.get as (id: string) => RegistryEntity | undefined)(workspaceId);
    if (registered?.id !== workspaceId || typeof registered.path !== "string" || typeof header.cwd !== "string") throw inaccessible();
    const workspace = await realpath(registered.path);
    const effective = directory?.get(session) ?? header.cwd;
    if (workspace !== await realpath(header.cwd) || workspace !== await realpath(effective)) throw inaccessible();
    return workspace;
  } catch {
    throw inaccessible();
  }
}

function displayTransaction(transaction: RegisterTransaction): string {
  return [transaction.date, transaction.payee, transaction.narration].filter(Boolean).join(" · ");
}

async function confirmRefund(ctx: DshContext, invocation: CommandInvocation): Promise<CommandOutcome> {
  const { signal, agent } = invocation;
  let failureContext: { request: ConfirmationRequest; ledgerWorkspace: string } | undefined;
  try {
    const request = readCommand(invocation.rawInput);
    const ledgerWorkspace = await authorizeWorkspace(ctx, invocation, request.workspaceId);
    failureContext = { request, ledgerWorkspace };
    const authorize = async () => {
      if (await authorizeWorkspace(ctx, invocation, request.workspaceId) !== ledgerWorkspace) throw inaccessible();
    };
    if (!ctx.userQuestions) throw new FinanceError("invalid_configuration", "当前 DSH 会话无法显示人工确认。请检查 MoneyPal 预设。");
    const questionId = "confirm_moneypal_refund";
    let detail: string;
    if (request.recovery) {
      if (!(await refundRecoveryPending(ledgerWorkspace))) return { kind: "success", text: "当前账本没有待恢复的退款关联。" };
      detail = "检查账本文件和原先准备的替换内容。仅在所有文件与已记录的摘要一致时，完成中断的关联。";
    } else {
      const preview = await createLedgerEngine({ ledgerWorkspace }).getRefundPreview(request.association, signal);
      if (preview.status !== "ready" || preview.snapshot !== request.association.snapshot) {
        throw new FinanceError("preview_stale", "退款预览已失效。请刷新账户页，重新生成预览。");
      }
      detail = [
        "到账退款 " + displayTransaction(preview.refund),
        "原消费 " + displayTransaction(preview.purchase),
        "归属月份 " + preview.month,
        ...preview.allocations.map(({ account, quantity, commodity }) => "- " + account + "  " + quantity + " " + commodity),
      ].join("\n\n");
    }
    const approval = request.recovery ? "确认恢复" : "确认归属";
    const answer = await ctx.userQuestions.ask({
      questions: [{
        id: questionId,
        question: request.recovery ? "恢复中断的退款关联吗？" : "将这笔退款关联到所选原消费吗？",
        detail,
        options: [{ label: approval, description: request.recovery ? "完成已开始的关联。" : "按此分配冲减原消费月份。" },
          { label: "取消", description: "保留当前账本。" }],
        intent: { kind: "plan-review", approve: approval },
      }],
      agent,
      signal,
    });
    const selection = answer.answers.filter(({ id }) => id === questionId);
    if (signal.aborted || selection.length !== 1 || selection[0]!.selected.length !== 1 || selection[0]!.selected[0] !== approval) {
      throw new FinanceError("cancelled", "已取消，正式账本未修改。");
    }
    await authorize();
    if (request.recovery) {
      const outcome = await recoverRefundAssociation({ ledgerWorkspace }, authorize, signal);
      // 暂存阶段中断：未写入正式账本，用户重新预览后即可正常记账。
      if (outcome === "cleaned") return { kind: "success", text: "未写入正式账本，请重新预览后再记账。" };
      // 登记状态在确认后被并发流程清理：按无待恢复处理。
      if (outcome === "none") return { kind: "success", text: "当前账本没有待恢复的退款关联。" };
    } else {
      await commitRefundAssociation({ ledgerWorkspace }, request.association, authorize, signal);
    }
    return { kind: "success", text: "退款关联已写入。返回账户页刷新，即可从正式账本核对净支出与到账流水。" };
  } catch (error) {
    const financeError = asFinanceError(error);
    if (signal.aborted && !(error instanceof FinanceError)) return { kind: "error", text: "已取消退款确认。" };
    let text = financeError.message;
    // 写入结果不确定时给出可直接执行的恢复命令；恢复被占用时报告已完成的发布进度。
    const request = failureContext?.request;
    if (financeError.code === "write_outcome_uncertain" && request) {
      text += `\n\n确认账本无其他 MoneyPal 操作后，可提交 ${recoverCommand(request.workspaceId)} 完成恢复。`;
    } else if (financeError.code === "ledger_locked" && request?.recovery && failureContext) {
      const progress = await refundRecoveryProgress(failureContext.ledgerWorkspace).catch(() => undefined);
      if (progress) text += `（已完成 ${progress.published}/${progress.total} 个文件的发布）`;
    }
    return { kind: "error", text };
  }
}
