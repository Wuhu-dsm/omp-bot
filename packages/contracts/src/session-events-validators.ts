import { isArtifactRef } from "./artifacts.js";
import { isProjectedMessage } from "./message-events.js";
import type { CompactionAction } from "./session-events.js";
import {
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

/** 严格校验已知的会话扩展事件字段，接受未来版本新增的可选字段。 */
export function isSessionExtraEvent(value: Record<string, unknown>): boolean {
  switch (value.type) {
    case "agent_pause":
      return (
        (value.messages !== undefined || value.messagesRef !== undefined) &&
        isBoolean(value.yielded) &&
        isBoolean(value.awaiting) &&
        isOptional(value.messages, (entry) => isArrayOf(entry, isProjectedMessage)) &&
        isOptional(value.messagesRef, isMessageRef) &&
        isOptional(value.wakeSources, isWakeSources)
      );
    case "auto_compaction_start":
      return (
        isCompactionAction(value.action) &&
        (value.reason === "threshold" ||
          value.reason === "overflow" ||
          value.reason === "idle" ||
          value.reason === "incomplete")
      );
    case "auto_compaction_end":
      return (
        isCompactionAction(value.action) &&
        isBoolean(value.willRetry) &&
        isCompactionEnd(value) &&
        (value.result == null || isCompactionResult(value.result))
      );
    case "manual_compaction_start":
      return isOptional(value.mode, isString);
    case "manual_compaction_end":
      return isCompactionEnd(value) && isOptional(value.result, isCompactionResult);
    case "auto_retry_start":
      return (
        isAttempt(value) &&
        isNonNegativeInt(value.delayMs) &&
        isString(value.errorMessage) &&
        isOptional(value.errorId, isNonNegativeInt)
      );
    case "auto_retry_end":
      return (
        isBoolean(value.success) &&
        isNonNegativeInt(value.attempt) &&
        isOptional(value.finalError, isString) &&
        isOptional(value.retryErrors, (entry) => isArrayOf(entry, isJsonRecord))
      );
    case "cache_warming_start":
      return isCacheWarming(value);
    case "cache_warming_end":
      return (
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
        isNonEmptyString(value.from) &&
        isNonEmptyString(value.to) &&
        isNonEmptyString(value.role) &&
        isOptional(value.reason, isString)
      );
    case "retry_fallback_succeeded":
      return isNonEmptyString(value.model) && isNonEmptyString(value.role);
    case "model_changed":
    case "config_warnings_changed":
    case "advisor_cost_changed":
    case "advisor_yielded":
    case "advisor_catchup_end":
    case "todo_auto_clear":
      return true;
    case "advisor_catchup_start":
      return isStringArray(value.advisors);
    case "ttsr_triggered":
      return isArrayOf(value.rules, isJsonRecord);
    case "todo_reminder":
      return isAttempt(value) && isArrayOf(value.todos, isJsonRecord);
    case "irc_message":
      return (
        (value.message !== undefined || value.payloadRef !== undefined) &&
        isOptional(value.message, isProjectedMessage) &&
        isOptional(value.payloadRef, isMessageRef)
      );
    case "notice":
      return (
        (value.level === "info" || value.level === "warning" || value.level === "error") &&
        isString(value.message) &&
        isOptional(value.source, isString)
      );
    case "thinking_level_changed":
      return (
        (value.thinkingLevel == null || isString(value.thinkingLevel)) &&
        isOptional(value.configured, isString) &&
        isOptional(value.resolved, isString)
      );
    case "goal_updated":
      return (
        (value.goal === null || isJsonRecord(value.goal)) && isOptional(value.state, isJsonRecord)
      );
    case "queue_update":
      return (
        isStringArray(value.steering) &&
        isStringArray(value.followUp) &&
        isNonNegativeInt(value.liveSteered) &&
        isOptional(value.steeringTruncated, isBoolean) &&
        (value.payloadRef === undefined
          ? value.steeringTruncated !== true && value.liveSteered <= value.steering.length
          : isArtifactRef(value.payloadRef, "queue_payload"))
      );
    default:
      return false;
  }
}
