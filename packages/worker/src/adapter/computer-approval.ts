/** 保留 SDK 审批代理、流水和时限；只在原生请求到达时按实际敏感类别询问桌面用户。 */
import type { AgentSession, ExtensionUIContext } from "@oh-my-pi/pi-coding-agent";
import type { EvalPreludeContext } from "@oh-my-pi/pi-coding-agent/eval/preludes";
// 引入 SDK 对 AgentToolContext 的模块增强（补充 ui/settings/hasUI 字段声明）。
import type {} from "@oh-my-pi/pi-coding-agent/tools/context";
import type { ComputerActivity } from "@omp-bot/protocol";
import type { ComputerTrace } from "./computer-trace.ts";

type Broker = NonNullable<AgentSession["extensionRunner"]>["approvalBroker"];
type Confirm = ExtensionUIContext["confirm"];
type ConfirmationKind = NonNullable<ComputerActivity["confirmation"]>;
type Dialog = Pick<ExtensionUIContext, "confirm">;

/** 单类原生敏感确认的简体中文提示与活动分类。 */
interface ConsentCopy {
  /** 投递至桌面操作时间线的确认类别。 */ source: ConfirmationKind;
  /** 面向用户的简体中文确认标题。 */ title: string;
  /** 不披露原始剪贴板或目标文本的安全范围说明。 */ message: string;
}

const CONSENT_BY_SDK_TITLE: Readonly<Record<string, ConsentCopy>> = {
  "Allow foreground computer control?": {
    source: "takeover",
    title: "允许前台接管键鼠？",
    message: "只对当前任务有效。停止本轮可撤销控制；这不授权任何对外操作。",
  },
  "Capture this exact screen target?": {
    source: "capture",
    title: "允许截取指定屏幕目标？",
    message: "仅允许这一次截取所选窗口或屏幕目标；这不授权额外传输、输入或对外操作。",
  },
  "Allow continuous screen capture?": {
    source: "frames",
    title: "允许连续截取画面？",
    message: "仅允许这一次连续采样当前窗口画面；停止本轮可立即中止。",
  },
  "Send this gesture to the selected window?": {
    source: "gesture",
    title: "允许向所选窗口发送此手势？",
    message: "仅允许这一次向目标窗口发送手势输入；这不授权额外输入或对外操作。",
  },
  "Paste this exact content into the selected field?": {
    source: "paste",
    title: "允许向所选字段粘贴内容？",
    message: "仅允许这一次向目标输入框粘贴内容；这不授权额外输入或对外操作。",
  },
  "Read this connected remote viewer window?": {
    source: "viewer",
    title: "允许读取此远端视图窗口？",
    message: "仅允许这一次读取已连接的远端视图内容，不向其发送输入。",
  },
  "Record machine-wide audio output?": {
    source: "audio",
    title: "允许录制系统全局音频？",
    message: "仅允许这一次录制本机音频输出并保存音频文件；这不授权额外传输或对外操作。",
  },
};

const APPROVAL_COPY: ConsentCopy = {
  source: "approval",
  title: "允许本次电脑操作？",
  message: "仅允许这一条 Eval 电脑操作；这不代表允许前台接管。",
};

const FALLBACK_CONSENT_COPY: ConsentCopy = {
  source: "consent",
  title: "允许此项敏感电脑操作？",
  message: "仅允许这一次敏感电脑操作；这不授权额外传输、输入或对外操作。",
};

/** 附在原生 UI 参数上的可信父调用身份，不从标题或模型内容提取。 */
export const computerApprovalTarget = Symbol("computer-approval-target");
type DialogOptions = NonNullable<Parameters<Confirm>[2]> & {
  /** 当前确认所属的外层 Eval 调用。 */ [computerApprovalTarget]?: string;
};

async function confirm(ui: Dialog, trace: ComputerTrace, parent: string | undefined, callId: string,
  copy: ConsentCopy, signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted();
  if (parent) trace.confirm(parent, callId, "awaiting", copy.source);
  let approved = false;
  let answered = false;
  try {
    const options: DialogOptions = { signal, [computerApprovalTarget]: parent };
    approved = await ui.confirm(copy.title, copy.message, options);
    answered = true;
    return !signal.aborted && approved === true;
  } finally {
    if (parent) trace.confirm(parent, callId,
      signal.aborted || !answered ? "stopped" : approved === true ? "approved" : "denied", copy.source);
  }
}

/** 将 SDK supervisor 发出的英文标题映射为对应中文敏感确认文案，不暴露原始理由文本。 */
export function resolveComputerConsentCopy(title: string): ConsentCopy {
  return Object.hasOwn(CONSENT_BY_SDK_TITLE, title) ? CONSENT_BY_SDK_TITLE[title]! : FALLBACK_CONSENT_COPY;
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
            return await confirm(confirmUi, trace, subject.parentToolCallId, subject.toolCallId, APPROVAL_COPY, pending)
              ? "once" as const : "deny" as const;
          },
        }
      : undefined;
    return request.call(this, dialog, buildPrompt, { ...options, signal, answerable: false });
  };
}

/** 在原生敏感确认回调上按真实类别显示中文提示；19.7.1 原生 supervisor 已拒绝 allow 跳过确认。 */
export function computerInvocationContext(ctx: EvalPreludeContext, trace: ComputerTrace,
  signal: AbortSignal): EvalPreludeContext {
  const context = ctx.context ?? ctx.session.getToolContext?.();
  if (!context) return { ...ctx, signal };
  const ui = context.ui;
  return {
    ...ctx,
    signal,
    context: {
      ...context,
      ui: ui && {
        ...ui,
        confirm: (title, _message, opts) => confirm(
          ui,
          trace,
          ctx.parentToolCallId,
          ctx.toolCallId,
          resolveComputerConsentCopy(title),
          opts?.signal ? AbortSignal.any([signal, opts.signal]) : signal,
        ),
      },
    },
  };
}
