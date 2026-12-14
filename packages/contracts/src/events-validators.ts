import { isArtifactRef } from "./artifacts.js";
import type { ProjectedSessionEvent } from "./events.js";
import { isProjectedMessage, validateAssistantMessageDelta } from "./message-events.js";
import { isSessionExtraEvent } from "./session-events-validators.js";
import type { ValidationResult } from "./validators.js";
import {
  fail,
  hasOnlyKeys,
  isArrayOf,
  isJsonRecord,
  isJsonValue,
  isNonEmptyString,
  isNonNegativeInt,
  isOptional,
  isRecord,
  isStringArray,
  ok,
} from "./validators.js";

/** 校验完整的线上会话事件及该分支的精确增量载荷。 */
export function validateProjectedSessionEvent(
  value: unknown,
): ValidationResult<ProjectedSessionEvent> {
  return isRecord(value) && (isCoreEvent(value) || isSessionExtraEvent(value))
    ? ok(value as unknown as ProjectedSessionEvent)
    : fail("invalid_payload", "会话投影事件或载荷无效");
}

const isMessageRef = (value: unknown): boolean => isArtifactRef(value, "message_payload");
const isMessageList = (value: unknown): boolean => isArrayOf(value, isProjectedMessage);

function isToolResult(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, "content", "details") &&
    isOptional(value.content, isJsonValue) &&
    isOptional(value.details, isJsonValue)
  );
}

function isSessionUsage(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, "contextTokens", "contextLimit", "totalTokens", "totalCostUsd") &&
    isNonNegativeInt(value.contextTokens) &&
    isNonNegativeInt(value.contextLimit) &&
    isNonNegativeInt(value.totalTokens) &&
    typeof value.totalCostUsd === "number" &&
    Number.isFinite(value.totalCostUsd) &&
    value.totalCostUsd >= 0
  );
}

function isMessageProjection(value: Record<string, unknown>): boolean {
  return (
    (value.message !== undefined || value.payloadRef !== undefined) &&
    isOptional(value.message, isProjectedMessage) &&
    isOptional(value.payloadRef, isMessageRef)
  );
}

function isCoreEvent(value: Record<string, unknown>): boolean {
  switch (value.type) {
    case "agent_start":
      return (
        hasOnlyKeys(value, "type", "resumedToolCallIds") &&
        isOptional(value.resumedToolCallIds, isStringArray)
      );
    case "agent_end":
      return (
        hasOnlyKeys(
          value,
          "type",
          "messages",
          "messagesRef",
          "telemetry",
          "coverage",
          "sessionUsage",
        ) &&
        (value.messages !== undefined || value.messagesRef !== undefined) &&
        isOptional(value.messages, isMessageList) &&
        isOptional(value.messagesRef, isMessageRef) &&
        isOptional(value.telemetry, isJsonRecord) &&
        isOptional(value.coverage, isJsonRecord) &&
        isOptional(value.sessionUsage, isSessionUsage)
      );
    case "turn_start":
      return hasOnlyKeys(value, "type");
    case "turn_end":
      return (
        hasOnlyKeys(value, "type", "message", "toolResults", "payloadRef") &&
        isMessageProjection(value) &&
        (value.toolResults !== undefined || value.payloadRef !== undefined) &&
        isOptional(value.toolResults, isMessageList)
      );
    case "message_start":
    case "message_end":
      return hasOnlyKeys(value, "type", "message", "payloadRef") && isMessageProjection(value);
    case "message_update":
      return (
        hasOnlyKeys(value, "type", "messageId", "assistantMessageEvent") &&
        isNonEmptyString(value.messageId) &&
        validateAssistantMessageDelta(value.assistantMessageEvent).ok
      );
    case "tool_execution_start":
    case "tool_execution_update":
    case "tool_stream_update":
    case "tool_execution_end":
      return (
        isNonEmptyString(value.toolCallId) && isNonEmptyString(value.toolName) && isToolEvent(value)
      );
    default:
      return false;
  }
}

function hasToolArgs(value: Record<string, unknown>): boolean {
  return (
    (value.args !== undefined || value.argsRef !== undefined) &&
    isOptional(value.args, isJsonValue) &&
    isOptional(value.argsRef, isMessageRef)
  );
}

function isToolArtifactList(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > 2) return false;
  let content = false;
  let details = false;
  for (const artifact of value) {
    if (!isArtifactRef(artifact)) return false;
    if (artifact.channel === "content" && !content) content = true;
    else if (artifact.channel === "details" && !details) details = true;
    else return false;
  }
  return true;
}

function hasToolResult(value: Record<string, unknown>, field: "result" | "partialResult"): boolean {
  return (
    (value[field] !== undefined ||
      (Array.isArray(value.artifacts) && value.artifacts.length > 0)) &&
    isOptional(value[field], isToolResult) &&
    isOptional(value.artifacts, isToolArtifactList)
  );
}

function isToolEvent(value: Record<string, unknown>): boolean {
  switch (value.type) {
    case "tool_execution_start":
      return (
        hasOnlyKeys(value, "type", "toolCallId", "toolName", "args", "argsRef", "intent") &&
        hasToolArgs(value) &&
        (value.intent === undefined || typeof value.intent === "string")
      );
    case "tool_execution_update":
      return (
        hasOnlyKeys(
          value,
          "type",
          "toolCallId",
          "toolName",
          "args",
          "argsRef",
          "partialResult",
          "artifacts",
        ) &&
        hasToolArgs(value) &&
        hasToolResult(value, "partialResult")
      );
    case "tool_stream_update":
      return (
        hasOnlyKeys(value, "type", "toolCallId", "toolName", "update", "payloadRef") &&
        (value.update !== undefined || value.payloadRef !== undefined) &&
        isOptional(value.update, isJsonValue) &&
        isOptional(value.payloadRef, isMessageRef)
      );
    case "tool_execution_end":
      return (
        hasOnlyKeys(value, "type", "toolCallId", "toolName", "result", "isError", "artifacts") &&
        hasToolResult(value, "result") &&
        (value.isError === undefined || typeof value.isError === "boolean")
      );
    default:
      return false;
  }
}
