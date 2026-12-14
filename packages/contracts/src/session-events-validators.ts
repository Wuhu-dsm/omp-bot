import { isArtifactRef } from "./artifacts.js";
import { isProjectedMessage } from "./message-events.js";
import type { CompactionAction } from "./session-events.js";
import {
  hasOnlyKeys,
  isArrayOf,
  isJsonRecord,
  isNonEmptyString,
  isNonNegativeInt,
  isOptional,
  isPositiveInt,
  isRecord,
  isStringArray,
} from "./validators.js";

const isString = (value: unknown): value is string => typeof value === "string";
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
const isMessageRef = (value: unknown): boolean => isArtifactRef(value, "message_payload");

function isCompactionAction(value: unknown): value is CompactionAction {
  return (
    value === "context-full" ||
    value === "remote" ||
    value === "handoff" ||
    value === "shake" ||
    value === "spotlight" ||
    value === "smolscan" ||
    value === "snapcompact"
  );
}

function isCompactionResult(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.summary) &&
    isOptional(value.tokensBefore, isNonNegativeInt) &&
    isOptional(value.firstKeptEntryId, isNonEmptyString)
  );
}

function isCompactionEnd(value: Record<string, unknown>): boolean {
  return (
    isBoolean(value.aborted) &&
    isOptional(value.skipped, isBoolean) &&
    isOptional(value.errorMessage, isString)
  );
}

function isWakeSources(value: unknown): boolean {
  return (
    isRecord(value) &&
    isStringArray(value.jobs) &&
    isStringArray(value.agents) &&
    isBoolean(value.queued)
  );
}

function isAttempt(value: Record<string, unknown>): boolean {
  return (
    isNonNegativeInt(value.attempt) &&
    isPositiveInt(value.maxAttempts) &&
    value.attempt <= value.maxAttempts
  );
}

function isCacheWarming(value: Record<string, unknown>): boolean {
  return (
    (value.phase === "streaming" || value.phase === "idle") &&
    (value.method === "prewarm" || value.method === "replay") &&
    isNonEmptyString(value.provider) &&
    isNonEmptyString(value.model)
  );
}

/** 校验 SDK 会话扩展事件所对应的线上字段。 */
export function isSessionExtraEvent(value: Record<string, unknown>): boolean {
  switch (value.type) {
    case "agent_pause":
      return (
        hasOnlyKeys(
          value,
          "type",
          "messages",
          "messagesRef",
          "yielded",
          "awaiting",
          "wakeSources",
        ) &&
        isBoolean(value.yielded) &&
        isBoolean(value.awaiting) &&
        isOptional(value.messages, (entry) => isArrayOf(entry, isProjectedMessage)) &&
        isOptional(value.messagesRef, isMessageRef) &&
        isOptional(value.wakeSources, isWakeSources)
      );
    case "auto_compaction_start":
      return (
        hasOnlyKeys(value, "type", "reason", "action") &&
        isCompactionAction(value.action) &&
        (value.reason === "threshold" ||
          value.reason === "overflow" ||
          value.reason === "idle" ||
          value.reason === "incomplete")
      );
    case "auto_compaction_end":
      return (
        hasOnlyKeys(
          value,
          "type",
          "action",
          "aborted",
          "willRetry",
          "result",
          "errorMessage",
          "skipped",
        ) &&
        isCompactionAction(value.action) &&
        isBoolean(value.willRetry) &&
        isCompactionEnd(value) &&
        (value.result == null || isCompactionResult(value.result))
      );
    case "manual_compaction_start":
      return hasOnlyKeys(value, "type", "mode") && isOptional(value.mode, isString);
    case "manual_compaction_end":
      return (
        hasOnlyKeys(value, "type", "aborted", "result", "errorMessage", "skipped") &&
        isCompactionEnd(value) &&
        isOptional(value.result, isCompactionResult)
      );
    case "auto_retry_start":
      return (
        hasOnlyKeys(
          value,
          "type",
          "attempt",
          "maxAttempts",
          "delayMs",
          "errorMessage",
          "errorId",
        ) &&
        isAttempt(value) &&
        isNonNegativeInt(value.delayMs) &&
        isString(value.errorMessage) &&
        isOptional(value.errorId, isNonNegativeInt)
      );
    case "auto_retry_end":
      return (
        hasOnlyKeys(value, "type", "success", "attempt", "finalError", "retryErrors") &&
        isBoolean(value.success) &&
        isNonNegativeInt(value.attempt) &&
        isOptional(value.finalError, isString) &&
        isOptional(value.retryErrors, (entry) => isArrayOf(entry, isJsonRecord))
      );
    case "cache_warming_start":
      return (
        hasOnlyKeys(value, "type", "phase", "method", "provider", "model") && isCacheWarming(value)
      );
    case "cache_warming_end":
      return (
        hasOnlyKeys(
          value,
          "type",
          "phase",
          "method",
          "provider",
          "model",
          "outcome",
          "usage",
          "warmingStopReason",
        ) &&
        isCacheWarming(value) &&
        (value.outcome === "hit" ||
          value.outcome === "miss" ||
          value.outcome === "error" ||
          value.outcome === "aborted") &&
        isOptional(value.usage, isJsonRecord) &&
        isOptional(value.warmingStopReason, isString)
      );
    case "retry_fallback_applied":
      return (
        hasOnlyKeys(value, "type", "from", "to", "role", "reason") &&
        isNonEmptyString(value.from) &&
        isNonEmptyString(value.to) &&
        isNonEmptyString(value.role) &&
        isOptional(value.reason, isString)
      );
    case "retry_fallback_succeeded":
      return (
        hasOnlyKeys(value, "type", "model", "role") &&
        isNonEmptyString(value.model) &&
        isNonEmptyString(value.role)
      );
    default:
      return isOtherSessionEvent(value);
  }
}

function isOtherSessionEvent(value: Record<string, unknown>): boolean {
  switch (value.type) {
    case "model_changed":
    case "config_warnings_changed":
    case "advisor_cost_changed":
    case "advisor_yielded":
    case "advisor_catchup_end":
    case "todo_auto_clear":
      return hasOnlyKeys(value, "type");
    case "advisor_catchup_start":
      return hasOnlyKeys(value, "type", "advisors") && isStringArray(value.advisors);
    case "ttsr_triggered":
      return hasOnlyKeys(value, "type", "rules") && isArrayOf(value.rules, isJsonRecord);
    case "todo_reminder":
      return (
        hasOnlyKeys(value, "type", "todos", "attempt", "maxAttempts") &&
        isAttempt(value) &&
        isArrayOf(value.todos, isJsonRecord)
      );
    case "irc_message":
      return (
        hasOnlyKeys(value, "type", "message", "payloadRef") &&
        (value.message !== undefined || value.payloadRef !== undefined) &&
        isOptional(value.message, isProjectedMessage) &&
        isOptional(value.payloadRef, isMessageRef)
      );
    case "notice":
      return (
        hasOnlyKeys(value, "type", "level", "message", "source") &&
        (value.level === "info" || value.level === "warning" || value.level === "error") &&
        isString(value.message) &&
        isOptional(value.source, isString)
      );
    case "thinking_level_changed":
      return (
        hasOnlyKeys(value, "type", "thinkingLevel", "configured", "resolved") &&
        (value.thinkingLevel == null || isString(value.thinkingLevel)) &&
        isOptional(value.configured, isString) &&
        isOptional(value.resolved, isString)
      );
    case "goal_updated":
      return (
        hasOnlyKeys(value, "type", "goal", "state") &&
        (value.goal === null || isJsonRecord(value.goal)) &&
        isOptional(value.state, isJsonRecord)
      );
    case "queue_update":
      return (
        hasOnlyKeys(value, "type", "steering", "followUp", "liveSteered", "payloadRef") &&
        isStringArray(value.steering) &&
        isStringArray(value.followUp) &&
        isNonNegativeInt(value.liveSteered) &&
        value.liveSteered <= value.steering.length &&
        isOptional(value.payloadRef, (ref) => isArtifactRef(ref, "queue_payload"))
      );
    default:
      return false;
  }
}
