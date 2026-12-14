import type { ArtifactRef } from "./artifacts.js";
import type { AssistantMessageDelta } from "./message-events.js";
import type { SessionExtraEventFields } from "./session-events.js";
import type { JsonRecord, JsonValue } from "./validators.js";

/** 核心代理事件名，顺序与上游快照一致。 */
export const AGENT_EVENT_TYPES = Object.freeze([
  "agent_start",
  "agent_end",
  "turn_start",
  "turn_end",
  "message_start",
  "message_update",
  "message_end",
  "tool_execution_start",
  "tool_execution_update",
  "tool_stream_update",
  "tool_execution_end",
] as const);

/** 会话的额外事件名，顺序与上游快照一致。 */
export const AGENT_SESSION_EXTRA_EVENT_TYPES = Object.freeze([
  "agent_pause",
  "auto_compaction_start",
  "auto_compaction_end",
  "manual_compaction_start",
  "manual_compaction_end",
  "auto_retry_start",
  "auto_retry_end",
  "cache_warming_start",
  "cache_warming_end",
  "retry_fallback_applied",
  "retry_fallback_succeeded",
  "model_changed",
  "config_warnings_changed",
  "advisor_cost_changed",
  "advisor_yielded",
  "advisor_catchup_start",
  "advisor_catchup_end",
  "ttsr_triggered",
  "todo_reminder",
  "todo_auto_clear",
  "irc_message",
  "notice",
  "thinking_level_changed",
  "goal_updated",
  "queue_update",
] as const);

/** 全部线上会话事件名。 */
export const ALL_SESSION_EVENT_TYPES = Object.freeze([
  ...AGENT_EVENT_TYPES,
  ...AGENT_SESSION_EXTRA_EVENT_TYPES,
] as const);

/** 消息的稳定标识和简要显示字段，不传递 SDK 原始消息。 */
export interface ProjectedMessage {
  /** 消息标识。 */
  readonly messageId: string;
  /** 发送者角色。 */
  readonly role: string;
  /** 可直接显示的简短正文。 */
  readonly text?: string;
  /** 外置消息正文引用。 */
  readonly payloadRef?: ArtifactRef;
}

interface MessageList {
  /** 已投影的短消息集合。 */
  readonly messages?: readonly ProjectedMessage[];
  /** 外置消息集合引用。 */
  readonly messagesRef?: ArtifactRef;
}

interface MessageProjection {
  /** 已投影的消息摘要。 */
  readonly message?: ProjectedMessage;
  /** 超预算的消息或整组载荷引用。 */
  readonly payloadRef?: ArtifactRef;
}

interface ToolIdentity {
  /** 工具调用标识。 */
  readonly toolCallId: string;
  /** 工具名称。 */
  readonly toolName: string;
}

interface ToolArgs {
  /** 未外置的工具参数。 */
  readonly args?: JsonValue;
  /** 超预算的工具参数引用。 */
  readonly argsRef?: ArtifactRef;
}

/** 工具执行结果只允许外置正文与详情。 */
export type ToolResultArtifactRef = ArtifactRef & {
  /** 被外置的工具结果通道。 */
  readonly channel: "content" | "details";
};

/** 会话累计令牌用量和成本。 */
export interface SessionUsage {
  /** 当前上下文的令牌数。 */
  readonly contextTokens: number;
  /** 当前模型的上下文令牌上限。 */
  readonly contextLimit: number;
  /** 会话累计令牌数。 */
  readonly totalTokens: number;
  /** 会话累计美元成本。 */
  readonly totalCostUsd: number;
}

/** 可独立外置正文与详情的工具结果摘要。 */
export interface ProjectedToolResult {
  /** 未外置的工具结果正文或短摘要。 */
  readonly content?: JsonValue;
  /** 未外置的工具详情或短摘要。 */
  readonly details?: JsonValue;
}

interface AgentEventFields {
  /** 代理开始执行。 */
  readonly agent_start: {
    /** 本次恢复时重新关联的工具调用。 */
    readonly resumedToolCallIds?: readonly string[];
  };
  /** 代理执行结束。 */
  readonly agent_end: MessageList & {
    /** 本次执行的遥测摘要。 */
    readonly telemetry?: JsonRecord;
    /** 本次执行的覆盖摘要。 */
    readonly coverage?: JsonRecord;
    /** 执行结束时的会话累计用量。 */
    readonly sessionUsage?: SessionUsage;
  };
  /** 轮次开始，不携带额外字段。 */
  readonly turn_start: object;
  /** 轮次结束时的消息和工具结果摘要。 */
  readonly turn_end: MessageProjection & {
    /** 该轮次的内联工具结果。 */
    readonly toolResults?: readonly ProjectedMessage[];
  };
  /** 消息开始时的头部摘要。 */
  readonly message_start: MessageProjection;
  /** 只传输增量和关联消息标识，杜绝传递完整消息。 */
  readonly message_update: {
    /** 增量所属的消息标识。 */
    readonly messageId: string;
    /** 增量内容，不包含上游的完整中间快照。 */
    readonly assistantMessageEvent: AssistantMessageDelta;
  };
  /** 消息结束时的终态摘要。 */
  readonly message_end: MessageProjection;
  /** 工具执行开始。 */
  readonly tool_execution_start: ToolIdentity &
    ToolArgs & {
      /** 可展示的工具调用意图。 */
      readonly intent?: string;
    };
  /** 工具执行中间结果。 */
  readonly tool_execution_update: ToolIdentity &
    ToolArgs & {
      /** 可内联的部分结果。 */
      readonly partialResult?: ProjectedToolResult;
      /** 不能内联的部分结果引用。 */
      readonly artifacts?: readonly ToolResultArtifactRef[];
    };
  /** 工具流式输出片段。 */
  readonly tool_stream_update: ToolIdentity & {
    /** 可内联的增量。 */
    readonly update?: JsonValue;
    /** 外置增量引用。 */
    readonly payloadRef?: ArtifactRef;
  };
  /** 工具执行结束，可以同时外置正文和详情。 */
  readonly tool_execution_end: ToolIdentity & {
    /** 可内联的结果或预览。 */
    readonly result?: ProjectedToolResult;
    /** 工具执行是否产生错误。 */
    readonly isError?: boolean;
    /** 外置的结果工件。 */
    readonly artifacts?: readonly ToolResultArtifactRef[];
  };
}

/** 顶层线上会话事件的判别字段。 */
export type SessionEventType = (typeof ALL_SESSION_EVENT_TYPES)[number];
type EventFields = AgentEventFields & SessionExtraEventFields;

/** 各会话事件经过 SDK 防腐层后的线上投影。 */
export type ProjectedSessionEvent = {
  [Type in SessionEventType]: EventFields[Type] & {
    /** 当前投影事件的类型。 */
    readonly type: Type;
  };
}[SessionEventType];

export { validateProjectedSessionEvent } from "./events-validators.js";
export type {
  AssistantMessageDelta,
  AssistantMessageSubEventType,
  ProjectedToolCall,
} from "./message-events.js";
export {
  ASSISTANT_MESSAGE_SUBEVENT_TYPES,
  validateAssistantMessageDelta,
} from "./message-events.js";
export type { CompactionResultSummary, WakeSources } from "./session-events.js";
