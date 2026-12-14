/** 工作台滚动区的聚合行；同一消息、内容块或工具调用只更新自己的视图。 */
import type {
  ArtifactRef,
  AssistantMessageSubEventType,
  JsonValue,
  ProjectedMessage,
  ProjectedSessionEvent,
} from "@omp-bot/contracts";

export type QueueEvent = Extract<ProjectedSessionEvent, { type: "queue_update" }>;

export interface Payload {
  /** 内联正文；若同时带引用，此值只是预览。 */
  readonly value?: JsonValue;
  /** 同一正文的只读工件。 */
  readonly ref?: ArtifactRef;
}

export interface TextBlock {
  /** 助手内容中的稳定位置。 */
  readonly index: number;
  /** 块对应的视图。 */
  readonly kind: "text" | "thinking" | "arguments" | "image";
  /** 当前累积文本；收到完整正文时由终态直接覆盖。 */
  text: string;
  /** 没有完整正文时仍可逐段读取的外置增量。 */
  fragments?: ArtifactRef[];
  /** 最终正文、图片或调用参数。 */
  final?: Payload;
  /** 工具调用的名称；参数组装完成后在对应工具卡查看最终参数。 */
  toolName?: string;
}

export interface MessageRow {
  /** 供虚拟列表和冷、热合并使用的稳定键。 */
  readonly key: string;
  /** 行类型。 */
  readonly kind: "message";
  /** 当前消息头部或权威摘要。 */
  summary: ProjectedMessage;
  /** 已见到消息开始事件。 */
  started?: boolean;
  /** 已见到消息结束事件。 */
  ended?: boolean;
  /** 已收到终态正文，即使其没有内联文本。 */
  settled?: boolean;
  /** 以内容索引排序的流式视图。 */
  blocks?: TextBlock[];
  /** 流内已看到的阶段，重复的增量不增加阶段条目。 */
  stages?: Set<AssistantMessageSubEventType>;
  /** 正常结束的原因。 */
  reason?: "stop" | "length" | "toolUse";
  /** 中止或失败的诊断文字。 */
  error?: { reason: "aborted" | "error"; message: string };
}

export interface ToolOutput {
  /** 工具结果正文。 */
  readonly content?: Payload;
  /** 与正文独立的结构化详情。 */
  readonly details?: Payload;
}

export interface ToolRow {
  /** 供虚拟列表使用的工具调用键。 */
  readonly key: string;
  /** 行类型。 */
  readonly kind: "tool";
  /** 可信投影的工具名称。 */
  name: string;
  /** 本次执行的意图摘要。 */
  intent?: string;
  /** 最新调用参数。 */
  args?: Payload;
  /** 按到达顺序保存独立参数流事件。 */
  stream?: { cursor: number; payload: Payload }[];
  /** 最新中间状态，快照不会以增量方式重复追加。 */
  partial?: ToolOutput;
  /** 最终正文与详情，不能被迟到的流更新覆盖。 */
  final?: ToolOutput;
  /** 已被更新替代但依旧可读取的外置内容。 */
  earlier?: Map<string, ArtifactRef>;
  /** 已收到正式的工具执行开始。 */
  started?: boolean;
  /** 工具执行结束时的状态，未知错误位不视为成功。 */
  settled?: "ended" | "failed" | "completed";
  /** 是否在代理恢复事件中重新关联。 */
  resumed?: boolean;
  /** 对应的原生工具回执，与执行结果合在同一张卡。 */
  receipt?: MessageRow;
}

export interface StatusRow {
  /** 使用事件游标的稳定键，不与任何消息键重叠。 */
  readonly key: string;
  /** 行类型。 */
  readonly kind: "status";
  /** 不属于消息或工具流的原始白名单事件。 */
  readonly event: StatusEvent;
}

export type ToolEvent = Extract<
  ProjectedSessionEvent,
  {
    type:
      | "tool_execution_start"
      | "tool_execution_update"
      | "tool_stream_update"
      | "tool_execution_end";
  }
>;

export type StatusEvent = Exclude<
  ProjectedSessionEvent,
  ToolEvent | QueueEvent | { type: "message_update" }
>;

export type TranscriptRow = MessageRow | ToolRow | StatusRow;
