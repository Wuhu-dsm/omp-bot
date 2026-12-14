import { validateWireFrameBudget } from "./artifacts.js";
import { validateProjectedSessionEvent } from "./events.js";
import {
  validateExtensionUICancel,
  validateExtensionUIRequest,
  validateExtensionUIResponse,
  validateExtensionUIResponsePayload,
  validateExtensionUISignal,
  validateMirroredUiState,
} from "./extension-ui.js";
import { requiresActiveUiRequest } from "./extension-ui-validators.js";
import { matchesSessionLease } from "./lease-header.js";
import type { OperationLedgerRecord } from "./outcomes.js";
import {
  reconcileLateOutcome,
  validateOperationLedgerRecord,
  validateOperationOutcome,
} from "./outcomes.js";
import { validateSessionCommand } from "./session-commands.js";
import type {
  UiCommand,
  UiCommandEnvelope,
  UiCommandIngressContext,
  UiErrorEnvelope,
  UiEventEnvelope,
  UiProjectedEvent,
  UiReconcileOutcomeCommand,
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
  isValidIsoTimestamp,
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
      return hasOnlyKeys(value, "type", "editorText", "toolsExpanded", "revision") &&
        validateMirroredUiState(value).ok
        ? ok(value as unknown as UiCommand)
        : fail("invalid_payload", "界面镜像命令无效");
    case "reconcile_outcome":
      return isReconcileOutcome(value)
        ? ok(value as unknown as UiReconcileOutcomeCommand)
        : fail("invalid_payload", "人工对账命令无效");
    default: {
      const command = validateSessionCommand(value);
      if (!command.ok) return command;
      return command.value.type === "deliver_scheduled_prompt"
        ? fail("invalid_payload", "界面不能发起定时提示投递")
        : ok(command.value);
    }
  }
}

function isReconcileOutcome(value: Record<string, unknown>): boolean {
  return (
    isNonEmptyString(value.operationId) &&
    (value.decision === "accept_receipt"
      ? hasOnlyKeys(value, "type", "operationId", "decision", "receiptSummary") &&
        isNonEmptyString(value.receiptSummary)
      : value.decision === "keep_unknown" && hasOnlyKeys(value, "type", "operationId", "decision"))
  );
}

/** 确认人工对账的目标存在且仍是未知结果。 */
export function validateReconcileOutcomeAgainstLedger(
  command: UiReconcileOutcomeCommand,
  ledgerRecord: OperationLedgerRecord,
): ValidationResult<UiReconcileOutcomeCommand> {
  if (ledgerRecord.operationId !== command.operationId) {
    return fail("lease_conflict", "对账命令与账本操作标识不匹配");
  }
  return ledgerRecord.status === "outcome_unknown"
    ? ok(command)
    : fail("invalid_payload", "只有未知结果可以人工对账");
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

/** 核验 Loopback 入口认证、来源、幂等性、整帧预算及审批和对账依据。 */
export function validateUiCommandIngress(
  value: unknown,
  context?: UiCommandIngressContext,
): ValidationResult<UiCommandEnvelope> {
  if (!isNonEmptyString(context?.token) || context.token !== context.expectedToken) {
    return fail("unauthorized_token", "缺少有效的认证令牌");
  }
  if (!isNonEmptyString(context.origin) || !context.allowedOrigins.has(context.origin)) {
    return fail("invalid_origin", "请求来源不允许访问");
  }
  const result = validateUiCommandEnvelope(value);
  if (!result.ok) return result;
  const { command, clientRequestId, sessionId } = result.value;
  if (context.seenClientRequestIds.has(clientRequestId)) {
    return fail("duplicate_client_request", "客户端请求已受理");
  }
  const budget = validateWireFrameBudget(value);
  if (!budget.ok) return budget;
  if (command.type === "reconcile_outcome") {
    const reconciliation = context.reconciliationContext;
    if (
      !reconciliation ||
      reconciliation.ledgerRecord.sessionId !== sessionId ||
      !validateReconcileOutcomeAgainstLedger(command, reconciliation.ledgerRecord).ok
    ) {
      return fail("outcome_unknown_blocked", "人工对账需要同会话的未知操作记录");
    }
    if (command.decision === "accept_receipt") {
      const { lateReceipt } = reconciliation;
      if (
        !lateReceipt ||
        !validateOperationOutcome(lateReceipt).ok ||
        !reconcileLateOutcome(reconciliation.ledgerRecord, lateReceipt).ok
      ) {
        return fail("outcome_unknown_blocked", "采纳回执需要匹配操作的迟到终态回执");
      }
    }
    return result;
  }
  if (
    command.type !== "respond_ui" ||
    (!context.activeUiRequest &&
      !requiresActiveUiRequest(command.response) &&
      !context.consumedRequestIds?.has(command.response.requestId))
  ) {
    return result;
  }
  const response = validateExtensionUIResponse(
    context.activeUiRequest,
    command.response,
    context.consumedRequestIds,
  );
  if (!response.ok) return response;
  if (response.value === command.response) return result;
  const normalized = { ...result.value, command: { ...command, response: response.value } };
  const normalizedBudget = validateWireFrameBudget(normalized);
  return normalizedBudget.ok ? ok(normalized) : normalizedBudget;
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

/** 校验事件游标、时间、会话归属及判别载荷。 */
export function validateUiEventEnvelope(value: unknown): ValidationResult<UiEventEnvelope> {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, "eventCursor", "sessionId", "emittedAt", "payload") ||
    !isNonNegativeInt(value.eventCursor) ||
    !isNonEmptyString(value.sessionId) ||
    !isValidIsoTimestamp(value.emittedAt)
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
  if (sessionId !== value.sessionId) {
    return fail("lease_conflict", "投影事件与信封会话不匹配");
  }
  const budget = validateWireFrameBudget(value);
  return budget.ok ? ok(value as unknown as UiEventEnvelope) : budget;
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
  "incompatible_session_readonly",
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
