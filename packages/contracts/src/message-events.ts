import type { ArtifactRef } from "./artifacts.js";
import { isArtifactRef } from "./artifacts.js";
import type { ProjectedMessage } from "./events.js";
import type { JsonRecord, ValidationResult } from "./validators.js";
import {
  fail,
  hasOnlyKeys,
  isJsonRecord,
  isNonEmptyString,
  isNonNegativeInt,
  isOptional,
  isRecord,
  ok,
} from "./validators.js";

/** 助手消息增量子事件名。 */
export const ASSISTANT_MESSAGE_SUBEVENT_TYPES = Object.freeze([
  "start",
  "text_start",
  "text_delta",
  "text_end",
  "thinking_start",
  "thinking_delta",
  "thinking_end",
  "image_end",
  "toolcall_start",
  "toolcall_delta",
  "toolcall_end",
  "done",
  "error",
] as const);

/** 助手消息增量的判别字段。 */
export type AssistantMessageSubEventType = (typeof ASSISTANT_MESSAGE_SUBEVENT_TYPES)[number];

/** 助手消息中已完成的工具调用块。 */
export interface ProjectedToolCall {
  /** 工具调用标识。 */
  readonly id: string;
  /** 工具名称。 */
  readonly name: string;
  /** 内联调用参数。 */
  readonly arguments?: JsonRecord;
  /** 参数超过预算时使用的引用。 */
  readonly payloadRef?: ArtifactRef;
}

interface IndexedContent {
  /** 增量所属的消息内容块序号。 */
  readonly contentIndex: number;
}

interface TextPayload {
  /** 大段文本或增量超过整帧预算时的工件引用。 */
  readonly payloadRef?: ArtifactRef;
}

/** 用于消息流的纯增量数据，不包含完整的部分消息快照。 */
export type AssistantMessageDelta =
  | {
      /** 一条助手消息开始。 */
      readonly type: "start";
    }
  | (IndexedContent & {
      /** 文本、思考或工具调用块开始。 */
      readonly type: "text_start" | "thinking_start" | "toolcall_start";
    })
  | (IndexedContent &
      TextPayload & {
        /** 新增的文本、思考或工具参数片段。 */
        readonly type: "text_delta" | "thinking_delta" | "toolcall_delta";
        /** 内联增量；外置时是该片段的有界预览。 */
        readonly delta: string;
      })
  | (IndexedContent &
      TextPayload & {
        /** 文本或思考块结束。 */
        readonly type: "text_end" | "thinking_end";
        /** 本内容块的最终文本或外置预览。 */
        readonly content: string;
      })
  | (IndexedContent & {
      /** 图片块结束。 */
      readonly type: "image_end";
      /** 图片载荷的工件引用。 */
      readonly imageRef: ArtifactRef;
    })
  | (IndexedContent & {
      /** 工具调用块结束。 */
      readonly type: "toolcall_end";
      /** 工具调用摘要。 */
      readonly toolCall: ProjectedToolCall;
    })
  | {
      /** 助手消息已完成。 */
      readonly type: "done";
      /** 正常停止的原因。 */
      readonly reason: "stop" | "length" | "toolUse";
      /** 已经完成的消息摘要。 */
      readonly messageSummary: ProjectedMessage;
    }
  | {
      /** 助手消息因取消或错误而停止。 */
      readonly type: "error";
      /** 消息中止的原因。 */
      readonly reason: "aborted" | "error";
      /** 可显示的错误摘要。 */
      readonly errorMessage: string;
    };

/** 校验仅供显示的消息摘要。 */
export function isProjectedMessage(value: unknown): value is ProjectedMessage {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, "messageId", "role", "text", "payloadRef") &&
    isNonEmptyString(value.messageId) &&
    isNonEmptyString(value.role) &&
    (value.text === undefined || typeof value.text === "string") &&
    isOptional(value.payloadRef, (ref) => isArtifactRef(ref, "message_payload"))
  );
}

function isProjectedToolCall(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, "id", "name", "arguments", "payloadRef") &&
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.name) &&
    (value.arguments !== undefined || value.payloadRef !== undefined) &&
    isOptional(value.arguments, isJsonRecord) &&
    isOptional(value.payloadRef, (ref) => isArtifactRef(ref, "message_payload"))
  );
}

/** 校验增量子事件，拒绝整份上游消息快照和不相关字段。 */
export function validateAssistantMessageDelta(
  value: unknown,
): ValidationResult<AssistantMessageDelta> {
  return isRecord(value) && isDeltaFields(value)
    ? ok(value as unknown as AssistantMessageDelta)
    : fail("invalid_payload", "助手消息增量载荷无效");
}

function isDeltaFields(value: Record<string, unknown>): boolean {
  switch (value.type) {
    case "start":
      return hasOnlyKeys(value, "type");
    case "done":
      return (
        hasOnlyKeys(value, "type", "reason", "messageSummary") &&
        (value.reason === "stop" || value.reason === "length" || value.reason === "toolUse") &&
        isProjectedMessage(value.messageSummary)
      );
    case "error":
      return (
        hasOnlyKeys(value, "type", "reason", "errorMessage") &&
        (value.reason === "aborted" || value.reason === "error") &&
        typeof value.errorMessage === "string"
      );
    default:
      return isNonNegativeInt(value.contentIndex) && isIndexedDeltaFields(value);
  }
}

function isIndexedDeltaFields(value: Record<string, unknown>): boolean {
  switch (value.type) {
    case "text_start":
    case "thinking_start":
    case "toolcall_start":
      return hasOnlyKeys(value, "type", "contentIndex");
    case "text_delta":
    case "thinking_delta":
    case "toolcall_delta":
      return isTextDeltaFields(value, "delta");
    case "text_end":
    case "thinking_end":
      return isTextDeltaFields(value, "content");
    case "image_end":
      return (
        hasOnlyKeys(value, "type", "contentIndex", "imageRef") &&
        isArtifactRef(value.imageRef, "image_payload")
      );
    case "toolcall_end":
      return (
        hasOnlyKeys(value, "type", "contentIndex", "toolCall") &&
        isProjectedToolCall(value.toolCall)
      );
    default:
      return false;
  }
}

function isTextDeltaFields(value: Record<string, unknown>, field: "delta" | "content"): boolean {
  return (
    hasOnlyKeys(value, "type", "contentIndex", field, "payloadRef") &&
    typeof value[field] === "string" &&
    isOptional(value.payloadRef, (ref) => isArtifactRef(ref, "message_payload"))
  );
}
