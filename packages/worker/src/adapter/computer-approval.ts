/** 保留 SDK 审批代理、流水和时限；只在原生请求到达时询问桌面用户。 */
import type { AgentSession, ExtensionUIContext } from "@oh-my-pi/pi-coding-agent";
import type { EvalPreludeContext } from "@oh-my-pi/pi-coding-agent/eval/preludes";
import type {} from "@oh-my-pi/pi-coding-agent/tools/context";
import { cfgToolsApproval } from "@oh-my-pi/pi-coding-agent/tools/settings";
import type { ComputerTrace } from "./computer-trace.ts";

type Broker = NonNullable<AgentSession["extensionRunner"]>["approvalBroker"];
type Confirm = ExtensionUIContext["confirm"];
type Source = "approval" | "takeover";
type Dialog = Pick<ExtensionUIContext, "confirm">;

/** 附在原生 UI 参数上的可信父调用身份，不从标题或模型内容提取。 */
export const computerApprovalTarget = Symbol("computer-approval-target");
type DialogOptions = NonNullable<Parameters<Confirm>[2]> & {
  /** 当前确认所属的外层 Eval 调用。 */ [computerApprovalTarget]?: string;
};

async function confirm(ui: Dialog, trace: ComputerTrace, parent: string | undefined, callId: string,
  source: Source, signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted();
  if (parent) trace.confirm(parent, callId, "awaiting", source);
  const takeover = source === "takeover";
  let approved = false;
  let answered = false;
  try {
    const options: DialogOptions = { signal, [computerApprovalTarget]: parent };
    approved = await ui.confirm(takeover ? "允许前台接管键鼠？" : "允许本次电脑操作？", takeover
      ? "只对当前任务有效。停止本轮可撤销控制；这不授权任何对外操作。"
      : "仅允许这一条 Eval 电脑操作；这不代表允许前台接管。", options);
    answered = true;
    return !signal.aborted && approved === true;
  } finally {
    if (parent) trace.confirm(parent, callId,
      signal.aborted || !answered ? "stopped" : approved === true ? "approved" : "denied", source);
  }
}

/** 以原生 broker 提供的调用身份关联审批，扩展不能替用户放行。 */
export function bindComputerApprovals(broker: Broker, trace: ComputerTrace, getSignal: () => AbortSignal): void {
  const request = broker.request;
  broker.request = function (ui, buildPrompt, options) {
    const { subject } = options;
    if (subject.toolName !== "computer") return request.call(this, ui, buildPrompt, options);
    const lifetime = getSignal();
    const signal = options.signal ? AbortSignal.any([lifetime, options.signal]) : lifetime;
    // 只有桌面 UI 有 confirm；其他宿主上下文不承担本会话的电脑操作确认。
    const confirmUi = ui && "confirm" in ui && typeof ui.confirm === "function" ? ui as Dialog : undefined;
    const dialog = ui && confirmUi
      ? {
          select: ui.select.bind(ui),
          async approve(_prompt: unknown, opts?: Parameters<Confirm>[2]) {
            const pending = opts?.signal ? AbortSignal.any([signal, opts.signal]) : signal;
            return await confirm(confirmUi, trace, subject.parentToolCallId, subject.toolCallId, "approval", pending)
              ? "once" as const : "deny" as const;
          },
        }
      : undefined;
    return request.call(this, dialog, buildPrompt, { ...options, signal, answerable: false });
  };
}

/** 在实际原生接管回调上显示确认；仅收紧持久放行，保留原生 deny 和四种路由。 */
export function computerInvocationContext(ctx: EvalPreludeContext, trace: ComputerTrace,
  signal: AbortSignal): EvalPreludeContext {
  const context = ctx.context ?? ctx.session.getToolContext?.();
  if (!context) return { ...ctx, signal };
  const settings = ctx.session.settings;
  const userPolicies: Readonly<Record<string, unknown>> = cfgToolsApproval.get(settings);
  const configured = userPolicies["computer.control"];
  const controlSettings = typeof configured === "string" && configured.trim().toLowerCase() === "allow"
    ? settings.overlay({ "tools.approval": { ...userPolicies, "computer.control": "prompt" } }) : settings;
  const ui = context.ui;
  // 锁定版 SDK 的上下文声明来自源码增强，而配置 API 来自发布声明；运行时都是同一个 Settings。
  return { ...ctx, signal, context: { ...context, settings: controlSettings as unknown as typeof context.settings,
    ui: ui && { ...ui, confirm: (_title, _message, opts) => confirm(ui, trace, ctx.parentToolCallId, ctx.toolCallId,
      "takeover", opts?.signal ? AbortSignal.any([signal, opts.signal]) : signal) } } };
}
