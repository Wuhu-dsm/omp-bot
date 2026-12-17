/** 主轮结算后送达的委派事实，不是发给模型的消息。 */
export const DESKTOP_SUBAGENT = "omp-bot.subagent.v1";

/** 子代理的跨进程身份仅作路由；SDK 实例、作业引用和授权令牌始终留在内核。 */
export interface SubagentOrigin {
  /** 本轮内的实例身份，不按显示名称合并。 */ agentId: string;
  /** 主请求标识。 */ turnId: string;
  /** 可见的代理名称。 */ name: string;
}

/** 仅供停驻卡核对的单项实际委派，不携带 SDK 执行器或授权。 */
export interface DelegationItem {
  /** 指定的代理定义。 */ agent?: string;
  /** 本次派发的显示名称。 */ name?: string;
  /** 单项职责。 */ task?: string;
  /** 依次执行的步骤。 */ steps?: string[];
  /** 约束范围。 */ solutionSpace?: string;
  /** 请求使用的工具；最终仍受父级和角色约束。 */ tools?: string[];
  /** 调用中明确指定的模型。 */ model?: string;
  /** 调用中明确指定的思考档位。 */ effort?: string;
  /** 是否请求独立工作树。 */ isolated?: boolean;
}

/** 单任务与批量任务使用 SDK 当前选择的同一种参数布局。 */
export interface DelegationPreview extends DelegationItem {
  /** 同批共享的说明。 */ context?: string;
  /** 需要一起确认的派发项。 */ tasks?: DelegationItem[];
}

/** 仅能补充用户消息或请求停止指定实例。 */
export type SubagentCommand = Pick<SubagentOrigin, "turnId" | "agentId"> & ({
  /** 请求停止，不等于已停止。 */ action: "stop";
} | {
  /** 定向投递。 */ action: "send";
  /** 用户的补充消息。 */ text: string;
});

/** 路由由宿主和内核各自验证，不能由页面增补能力、目标目录或模型。 */
export function isSubagentCommand(value: unknown): value is SubagentCommand {
  if (!value || typeof value !== "object") return false;
  const cmd = value as Record<string, unknown>;
  if (!identifier(cmd.turnId) || !identifier(cmd.agentId)) return false;
  return cmd.action === "stop" ? Object.keys(cmd).length === 3
    : cmd.action === "send" && typeof cmd.text === "string" && /\S/.test(cmd.text) && Object.keys(cmd).length === 4;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length <= 512 && /\S/.test(value);
}

/** 子代理可投影的主会话流式事件类型白名单。 */
export type SubagentStreamEventType =
  | "agent_start"
  | "agent_end"
  | "turn_start"
  | "turn_end"
  | "message_start"
  | "message_delta"
  | "message_end"
  | "tool_start"
  | "tool_update"
  | "tool_end"
  | "notice";

/** 子代理内部投影出的主会话兼容流式事件，不嵌套子代理或主轮结算。 */
export interface SubagentStreamEvent {
  /** 子会话事件类型。 */ type: SubagentStreamEventType;
  /** 消息角色（如 assistant）。 */ role?: string;
  /** 可见正文或思考增量。 */ delta?: string;
  /** 思考、参数或正文增量类别。 */ deltaKind?: "text" | "thinking" | "thinking_end" | "tool_call";
  /** 当前消息内的公开思考块序号。 */ thinkingId?: number;
  /** 仅 SDK 明示为真时才作为服务商摘要。 */ thinkingSummary?: boolean;
  /** SDK 分离的脱敏工具意图。 */ intent?: string;
  /** 工具调用唯一标识。 */ toolCallId?: string;
  /** 工具名称。 */ toolName?: string;
  /** 工具参数或终态结果载荷。 */ payload?: unknown;
  /** 工具执行是否报错。 */ isError?: boolean;
  /** 附加提示文案。 */ message?: string;
}

const streamTypes: Record<SubagentStreamEventType, true> = {
  agent_start: true, agent_end: true, turn_start: true, turn_end: true,
  message_start: true, message_delta: true, message_end: true,
  tool_start: true, tool_update: true, tool_end: true, notice: true,
};

/** 校验子会话流式事件结构，仅接受允许的字段和类型，拒绝嵌套子代理与结算。 */
export function isSubagentStreamEvent(value: unknown): value is SubagentStreamEvent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const event = value as Record<string, unknown>;
  if (typeof event.type !== "string" || !Object.hasOwn(streamTypes, event.type)) return false;
  for (const key in event) {
    const field = event[key];
    if (field === undefined) continue;
    switch (key) {
      case "type": break;
      case "role": case "delta": case "intent": case "toolCallId": case "toolName": case "message":
        if (typeof field !== "string") return false;
        break;
      case "deltaKind":
        if (field !== "text" && field !== "thinking" && field !== "thinking_end" && field !== "tool_call") return false;
        break;
      case "thinkingId":
        if (typeof field !== "number" || !Number.isInteger(field) || field < 0) return false;
        break;
      case "thinkingSummary": case "isError":
        if (typeof field !== "boolean") return false;
        break;
      case "payload":
        break;
      default:
        return false;
    }
  }
  return true;
}

/** 同一事件在主时间线、动态、代理树和冷历史中共用身份。 */
export interface SubagentEvent {
  /** 可见事实的唯一标识。 */ id: string;
  /** 主请求标识，延迟投递仍属于原轮。 */ turnId: string;
  /** 实例标识，重派不复用。 */ agentId: string;
  /** 一次派发的分组标识。 */ batchId: string;
  /** 事件时间，毫秒。 */ at: number;
  /** 状态补全不产生新的消息行；stream 承载与主会话对齐的内部对话流事件。 */
  kind: "start" | "message" | "tool" | "stream" | "retry" | "retry-recovered" | "retry-failed" | "handoff" | "stopping" | "finish" | "update";
  /** 上一级实例；顶层省略。 */ parentId?: string;
  /** 所属的根工具调用。 */ toolCallId?: string;
  /** 实例显示名。 */ name?: string;
  /** 定义标识。 */ role?: string;
  /** 像素头像编号，0–9。 */ avatar?: number;
  /** 实际模型标识。 */ model?: string;
  /** 实际思考档位。 */ effort?: string;
  /** 首次委派、消息正文或已脱敏的活动说明。 */ text?: string;
  /** 消息的方向。 */ from?: "parent" | "child" | "user";
  /** 活动工具名称。 */ toolName?: string;
  /** 本次重试序号。 */ attempt?: number;
  /** 重试上限。 */ limit?: number;
  /** 退避时间，毫秒。 */ delayMs?: number;
  /** SDK 确认的终态，不以用户操作推断。 */ status?: "done" | "failed" | "stopped";
  /** 还未创建子会话就已失败。 */ beforeStart?: true;
  /** 只用于当前实时界面，不作为授权。 */ canControl?: boolean;
  /** 与主会话对齐的子会话流式事件（kind === "stream" 时携带）。 */ stream?: SubagentStreamEvent;
}
