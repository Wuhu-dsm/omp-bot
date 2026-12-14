import { validateProjectedSessionEvent } from "./events.js";
import {
  validateExtensionUICancel,
  validateExtensionUIRequest,
  validateExtensionUIResponsePayload,
  validateExtensionUISignal,
  validateMirroredUiState,
} from "./extension-ui.js";
import { matchesSessionLease } from "./lease-header.js";
import { validateOperationLedgerRecord } from "./outcomes.js";
import { validateSessionCommand } from "./session-commands.js";
import type {
  UiCommand,
  UiCommandEnvelope,
  UiCommandIngressContext,
  UiErrorEnvelope,
  UiEventEnvelope,
  UiProjectedEvent,
  UiReconnectSnapshot,
} from "./ui-protocol.js";
import type { ValidationResult } from "./validators.js";
import {
  fail,
  hasOnlyKeys,
  isNonEmptyString,
  isNonNegativeInt,
  isOptional,
  isRecord,
  ok,
} from "./validators.js";
import { isWorkerIsolationState, validateWorkerLifecycleSnapshot } from "./worker-lifecycle.js";

/** 校验界面命令的判别类型和对应载荷。 */
export function validateUiCommand(value: unknown): ValidationResult<UiCommand> {
  if (!isRecord(value)) return fail("invalid_payload", "界面命令无效");
  switch (value.type) {
    case "respond_ui": {
      const response = validateExtensionUIResponsePayload(value.response);
      if (
        !hasOnlyKeys(value, "type", "requestId", "response") ||
        !isNonEmptyString(value.requestId) ||
        !response.ok
      ) {
        return fail("invalid_payload", "交互响应命令无效");
      }
      if (response.value.requestId !== value.requestId)
        return fail("lease_conflict", "交互响应请求标识不匹配");
      return ok(value as unknown as UiCommand);
    }
    case "sync_ui_state":
      return hasOnlyKeys(value, "type", "editorText", "toolsExpanded") &&
        validateMirroredUiState(value).ok
        ? ok(value as unknown as UiCommand)
        : fail("invalid_payload", "界面镜像命令无效");
    case "reconcile_outcome":
      return hasOnlyKeys(value, "type", "operationId", "decision") &&
        isNonEmptyString(value.operationId) &&
        (value.decision === "accept_receipt" || value.decision === "keep_unknown")
        ? ok(value as unknown as UiCommand)
        : fail("invalid_payload", "人工对账命令无效");
    default:
      return validateSessionCommand(value);
  }
}

/** 校验界面命令信封，并核对嵌套交互响应的会话归属。 */
export function validateUiCommandEnvelope(value: unknown): ValidationResult<UiCommandEnvelope> {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, "clientRequestId", "sessionId", "command") ||
    !isNonEmptyString(value.clientRequestId) ||
    !isNonEmptyString(value.sessionId)
  ) {
    return fail("invalid_payload", "界面命令信封无效");
  }
  const command = validateUiCommand(value.command);
  if (!command.ok) return command;
  if (command.value.type === "respond_ui" && command.value.response.sessionId !== value.sessionId) {
    return fail("lease_conflict", "交互响应与命令会话不匹配");
  }
  return ok(value as unknown as UiCommandEnvelope);
}

/** 按认证、来源、载荷和幂等顺序核验 Loopback 入口请求。 */
export function validateUiCommandIngress(
  value: unknown,
  context: UiCommandIngressContext,
): ValidationResult<UiCommandEnvelope> {
  if (!isNonEmptyString(context.token) || context.token !== context.expectedToken) {
    return fail("unauthorized_token", "缺少有效的认证令牌");
  }
  if (!isNonEmptyString(context.origin) || !context.allowedOrigins.has(context.origin)) {
    return fail("invalid_origin", "请求来源不允许访问");
  }
  const result = validateUiCommandEnvelope(value);
  if (!result.ok) return result;
  return context.seenClientRequestIds.has(result.value.clientRequestId)
    ? fail("duplicate_client_request", "客户端请求已受理")
    : result;
}

/** 校验每类投影事件的具体载荷。 */
export function validateUiProjectedEvent(value: unknown): ValidationResult<UiProjectedEvent> {
  return isRecord(value) && isProjectedPayload(value)
    ? ok(value as unknown as UiProjectedEvent)
    : fail("invalid_payload", "界面投影事件或载荷无效");
}

function isProjectedPayload(value: Record<string, unknown>): boolean {
  switch (value.type) {
    case "session_event":
      return hasOnlyKeys(value, "type", "event") && validateProjectedSessionEvent(value.event).ok;
    case "ui_request":
      return hasOnlyKeys(value, "type", "request") && validateExtensionUIRequest(value.request).ok;
    case "ui_cancel":
      return hasOnlyKeys(value, "type", "cancel") && validateExtensionUICancel(value.cancel).ok;
    case "ui_signal":
      return hasOnlyKeys(value, "type", "signal") && validateExtensionUISignal(value.signal).ok;
    case "operation_ledger":
      return hasOnlyKeys(value, "type", "record") && validateOperationLedgerRecord(value.record).ok;
    case "worker_state":
      return (
        hasOnlyKeys(value, "type", "snapshot") && validateWorkerLifecycleSnapshot(value.snapshot).ok
      );
    default:
      return false;
  }
}

function isIsoDate(value: unknown): boolean {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

/** 校验事件游标、时间、会话归属及判别载荷。 */
export function validateUiEventEnvelope(value: unknown): ValidationResult<UiEventEnvelope> {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, "eventCursor", "sessionId", "emittedAt", "payload") ||
    !isNonNegativeInt(value.eventCursor) ||
    !isNonEmptyString(value.sessionId) ||
    !isIsoDate(value.emittedAt)
  ) {
    return fail("invalid_payload", "界面事件信封、游标或时间无效");
  }
  const payload = validateUiProjectedEvent(value.payload);
  if (!payload.ok) return payload;
  const event = payload.value;
  const sessionId =
    event.type === "ui_request"
      ? event.request.sessionId
      : event.type === "ui_cancel"
        ? event.cancel.sessionId
        : event.type === "operation_ledger"
          ? event.record.sessionId
          : value.sessionId;
  return sessionId === value.sessionId
    ? ok(value as unknown as UiEventEnvelope)
    : fail("lease_conflict", "投影事件与信封会话不匹配");
}

/** 界面错误码的完整清单。 */
export const UI_ERROR_CODES = Object.freeze([
  "unauthorized_token",
  "invalid_origin",
  "duplicate_client_request",
  "lease_conflict",
  "invalid_payload",
  "outcome_unknown_blocked",
  "session_readonly_quarantined",
] as const);

/** 界面协议使用的稳定错误码。 */
export type UiErrorCode = (typeof UI_ERROR_CODES)[number];

/** 校验标准错误信封。 */
export function validateUiErrorEnvelope(value: unknown): ValidationResult<UiErrorEnvelope> {
  return isRecord(value) &&
    hasOnlyKeys(value, "ok", "code", "message", "clientRequestId", "retryable") &&
    value.ok === false &&
    UI_ERROR_CODES.some((code) => code === value.code) &&
    isNonEmptyString(value.message) &&
    typeof value.retryable === "boolean" &&
    isOptional(value.clientRequestId, isNonEmptyString)
    ? ok(value as unknown as UiErrorEnvelope)
    : fail("invalid_payload", "界面错误信封无效");
}

/** 校验快照及全部待处理条目的状态、会话归属与唯一性。 */
export function validateUiReconnectSnapshot(value: unknown): ValidationResult<UiReconnectSnapshot> {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(
      value,
      "sessionId",
      "latestCursor",
      "isolationState",
      "pendingUiRequests",
      "pendingOutcomeUnknown",
    ) ||
    !isNonEmptyString(value.sessionId) ||
    !isNonNegativeInt(value.latestCursor) ||
    !isWorkerIsolationState(value.isolationState) ||
    !Array.isArray(value.pendingUiRequests) ||
    !Array.isArray(value.pendingOutcomeUnknown)
  ) {
    return fail("invalid_payload", "界面重连快照无效");
  }
  const requestIds = new Set<string>();
  let activeLease: UiReconnectSnapshot["pendingUiRequests"][number] | undefined;
  for (const entry of value.pendingUiRequests) {
    const checked = validateExtensionUIRequest(entry);
    if (!checked.ok) return checked;
    const request = checked.value;
    if (
      request.sessionId !== value.sessionId ||
      (activeLease && !matchesSessionLease(activeLease, request))
    ) {
      return fail("lease_conflict", "待处理交互与快照会话或租约不匹配");
    }
    if (requestIds.has(request.requestId))
      return fail("invalid_payload", "快照包含重复的待处理请求");
    requestIds.add(request.requestId);
    activeLease = request;
  }
  const operationIds = new Set<string>();
  for (const entry of value.pendingOutcomeUnknown) {
    const checked = validateOperationLedgerRecord(entry);
    if (!checked.ok) return checked;
    const operation = checked.value;
    if (operation.sessionId !== value.sessionId)
      return fail("lease_conflict", "待对账操作与快照会话不匹配");
    if (operation.status !== "outcome_unknown" || operationIds.has(operation.operationId)) {
      return fail("invalid_payload", "快照包含重复或非未知结果的操作");
    }
    operationIds.add(operation.operationId);
  }
  return ok(value as unknown as UiReconnectSnapshot);
}
