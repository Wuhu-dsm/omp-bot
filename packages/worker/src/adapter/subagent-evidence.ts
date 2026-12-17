/** 子代理只向桌面暴露白名单内的消息与行动事实，不透传模型或工具原始载荷。 */
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent";
import { isTaskToolDetails } from "@oh-my-pi/pi-coding-agent/task/task-details";
import { renderStepsBrief } from "@oh-my-pi/pi-coding-agent/task/steps";
import type { EventBody, SubagentEvent, SubagentStreamEvent } from "@omp-bot/protocol";
import { redactArgs, textContent } from "./session-events.ts";

// 锁定版 SDK 的步骤信封供父模型理解调度，桌面只显示实际报告正文。
const stepReportPrefix = "Finished a step; the next one is underway and the final result follows. Report:\n\n";

/** SDK 调用方确认结果后发送的帧，不同于执行器生命周期通知。 */
export interface SubagentOutcome {
  /** 原生调用本身的唯一身份（启动失败时也存在）。 */
  outcomeId?: string;
  /** 原生代理身份；启动前失败可能还没有分配。 */
  id?: string;
  /** SDK 解析的代理定义。 */
  agent?: string;
  /** 发起调用时的代理身份。 */
  parentId: string;
  /** 同名重新注册时，拒绝过去发起者的后续事件附到新实例。 */
  parentSessionKey?: string;
  /** 宿主发起工具的唯一身份。 */
  parentToolCallId?: string;
  /** 同一工具调用里的并发项序号。 */
  index?: number;
  /** Eval 中独立派发的批次标识。 */
  batchKey?: string;
  /** 真正交付的状态。 */
  status: "completed" | "failed" | "aborted";
  /** 真正交付的正文。 */
  output?: string;
  /** 实际失败原因，不含原始错误对象。 */
  error?: string;
  /** 已由 SDK 移交的作业。 */
  handedOffJobs?: readonly { /** 原生作业身份。 */ id: string; /** 作业展示名。 */ label: string }[];
}

export interface TaskDisplayItem {
  /** 原始派发项指定的脱敏显示名。 */ name?: string;
  /** 仅用于核对 SDK 步骤简报的来源，不单独传给桌面。 */ steps?: readonly string[];
}

/** 展示事实按原始派发项序号取值；没有显示字段的项也保留原位置。 */
export function taskDisplayItems(args: unknown, clean: (name: string) => string): (TaskDisplayItem | undefined)[] | undefined {
  if (!args || typeof args !== "object") return;
  function display(raw: unknown): TaskDisplayItem | undefined {
    if (!raw || typeof raw !== "object") return;
    const { name, steps } = raw as { name?: unknown; steps?: unknown };
    const label = typeof name === "string" && name.trim() ? clean(name.trim()) : undefined;
    const staged = Array.isArray(steps) && steps.length > 1 && steps.every(step => typeof step === "string") ? steps : undefined;
    if (label !== undefined || staged) return { name: label, steps: staged };
  }
  const { tasks } = args as { tasks?: unknown };
  if (Array.isArray(tasks)) return tasks.map(display);
  const single = display(args);
  if (single) return [single];
}

/** 只改 SDK 模板产生的标题；步骤内同形 Markdown、单任务和陌生信封一律原样交给脱敏。 */
export function displayAssignment(assignment: string, steps?: readonly string[]): string {
  if (!steps || assignment !== renderStepsBrief(steps)) return assignment;
  const template = renderStepsBrief(steps.map((_, index) => `\u0000desktop-step-${index}\u0000`));
  return template.replace(/^## Step (\d+)$/gm, "## 第 $1 步")
    .replace(/\u0000desktop-step-(\d+)\u0000/g, (_, index: string) => steps[Number(index)].trim().replace(/\r\n?/g, "\n"));
}

/** 原生取消的缺省原因只存在于错误字段，不按字面替换实际模型结果。 */
export function displayOutcome({ status, error, output }: SubagentOutcome): string | undefined {
  if (status === "completed") return output;
  if (status === "aborted" && error === "Cancelled by caller") return "调用方取消了任务";
  if (status === "aborted" && error === "Async job manager shutdown") return "作业管理器已关闭";
  return error ?? output;
}

/** 同一条 IRC 投递可由根订阅或子订阅看见，以原生信封去重。 */
export interface PeerMessage {
  /** IRC 消息的原生 ID。 */
  id: string;
  /** 发送代理的原生 ID。 */
  from: string;
  /** 消息正文。 */
  text: string;
  /** 原生发送时间。 */
  at: number;
}

/** 选取已实际进入目标会话的 IRC 消息，而非从模型工具参数推测。 */
export function peerMessage(event: AgentSessionEvent): PeerMessage | undefined {
  if (event.type !== "irc_message" || event.message.customType !== "irc:incoming") return;
  const details = event.message.details;
  if (!details || typeof details !== "object") return;
  const { id, from, message, progress } = details as Partial<Record<"id" | "from" | "message" | "progress", unknown>>;
  if (typeof id === "string" && typeof from === "string" && typeof message === "string") {
    const text = progress === true && message.startsWith(stepReportPrefix) ? message.slice(stepReportPrefix.length) : message;
    return { id, from, text, at: event.message.timestamp };
  }
}

/** 不记下输入或完整工具输出，只留真实动作的意图或短目标。 */
function childToolText(event: Extract<AgentSessionEvent, { type: "tool_execution_start" }>): string | undefined {
  if (event.intent) return event.intent;
  const args = event.args as Record<string, unknown> | undefined;
  switch (event.toolName.toLowerCase()) {
    case "read": case "write": case "edit": case "find": case "ls":
      return typeof args?.path === "string" ? args.path : undefined;
    case "grep": return typeof args?.pattern === "string" ? args.pattern : undefined;
  }
}

/** 分段 yield 是真实回报，但最终 yield 只能由提交结果独立展示。 */
function stageReport(event: Extract<AgentSessionEvent, { type: "tool_execution_end" }>): string | undefined {
  if (event.toolName.toLowerCase() !== "yield" || event.isError) return;
  const details = event.result?.details;
  if (details?.status !== "success" || !Array.isArray(details.type) || details.complete === true) return;
  const data = details.data;
  return typeof data === "string" ? data : textContent(event.result?.content);
}

/** 没有 executor 结果的实际 Task 工具拒绝；普通审批拒绝不含 Task 详情。 */
export function taskPreflightError(event: AgentSessionEvent): string | undefined {
  if (event.type !== "tool_execution_end" || event.toolName !== "task" ||
      !(event.isError || event.result?.isError)) return;
  const details = event.result?.details;
  if (isTaskToolDetails(details) && details.results.length === 0) return textContent(event.result.content);
}

/** 同一原生请求的重试边界。 */
export interface RetryEvidence {
  /** 正在退避的次数，恢复或失败后清除。 */
  retry?: number;
}

/** 将原生子会话事件提炼为真实且有限的可见事实；由调用方统一脱敏。 */
export function projectChildEvidence(
  event: AgentSessionEvent, state: RetryEvidence,
): Pick<SubagentEvent, "kind"> & Partial<SubagentEvent> | undefined {
  switch (event.type) {
    case "message_end": {
      const { message } = event;
      if (message.role !== "user" || message.attribution !== "user") return;
      const text = textContent(message.content);
      if (text) return { kind: "message", from: "user", text };
      return;
    }
    case "tool_execution_start":
      return { kind: "tool", toolName: event.toolName, text: childToolText(event) };
    case "tool_execution_end": {
      const text = stageReport(event);
      if (text) return { kind: "message", from: "child", text };
      return;
    }
    case "auto_retry_start":
      if (state.retry === event.attempt) return;
      state.retry = event.attempt;
      return { kind: "retry", attempt: event.attempt, limit: event.maxAttempts, delayMs: event.delayMs, text: event.errorMessage };
    case "auto_retry_end":
      if (event.success && state.retry === undefined) return;
      state.retry = undefined;
      return { kind: event.success ? "retry-recovered" : "retry-failed", attempt: event.attempt, text: event.finalError };
  }
}

/** SDK 与桌面终态词汇分离，工具失败不等于取消。 */
export const outcomeStatus = {
  completed: "done", failed: "failed", aborted: "stopped",
} as const satisfies Record<SubagentOutcome["status"], NonNullable<SubagentEvent["status"]>>;

/** 仅工具起止与助手消息终态值得持久化到冷历史，高频流式增量不写盘。 */
export function isDurableSubagentStream(stream: SubagentStreamEvent): boolean {
  return stream.type === "tool_start" || stream.type === "tool_end" || stream.type === "message_end";
}

/** 复用主会话投影结果并施加同级隐私脱敏与体积上限，过滤内部 yield 和用户重复回显。 */
export function sanitizeSubagentStream(
  event: EventBody, clean: (text: string, limit: number) => string,
): SubagentStreamEvent | undefined {
  switch (event.type) {
    case "turn_start":
    case "turn_end":
    case "agent_start":
    case "agent_end":
      return { type: event.type };
    case "message_start":
      return event.role === "assistant" ? { type: "message_start", role: "assistant" } : undefined;
    case "message_delta":
      if (event.role !== "assistant") return undefined;
      return {
        type: "message_delta", role: "assistant", deltaKind: event.deltaKind,
        ...(event.delta !== undefined && { delta: clean(event.delta, 16384) }),
        ...(event.thinkingId !== undefined && { thinkingId: event.thinkingId }),
        ...(event.thinkingSummary !== undefined && { thinkingSummary: event.thinkingSummary }),
        ...(event.toolName !== undefined && { toolName: clean(event.toolName, 128) }),
      };
    case "message_end": {
      if (event.role !== "assistant") return undefined;
      const raw = event.payload as { text?: string; error?: string; usage?: unknown; toolUse?: boolean } | undefined;
      const payload = raw ? {
        ...raw,
        ...(typeof raw.text === "string" && { text: clean(raw.text, 65536) }),
        ...(typeof raw.error === "string" && { error: clean(raw.error, 512) }),
      } : undefined;
      return { type: "message_end", role: "assistant", ...(payload !== undefined && { payload }) };
    }
    case "tool_start":
    case "tool_update":
    case "tool_end": {
      if (event.toolName?.toLowerCase() === "yield") return undefined;
      const limit = event.type === "tool_update" ? 32768 : 65536;
      const payload = event.payload === undefined ? undefined : redactArgs(event.payload, text => clean(text, limit));
      return {
        type: event.type,
        ...(event.toolCallId !== undefined && { toolCallId: event.toolCallId }),
        ...(event.toolName !== undefined && { toolName: clean(event.toolName, 128) }),
        ...(event.intent !== undefined && { intent: clean(event.intent, 512) }),
        ...(event.isError !== undefined && { isError: event.isError }),
        ...(payload !== undefined && { payload }),
      };
    }
    default:
      return undefined;
  }
}
