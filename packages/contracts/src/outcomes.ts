import type { SessionCommand } from "./session-commands.js";
import { isSideEffectSessionCommand } from "./session-commands.js";
import type { ValidationResult } from "./validators.js";
import { fail, isNonEmptyString, isOptional, isPositiveInt, isRecord, ok } from "./validators.js";

/** 操作种类及其失联风险。 */
export interface OperationKind {
  /** 操作类型标识。 */
  readonly type: string;
  /** 是否可能产生外部或磁盘副作用。 */
  readonly hasSideEffect: boolean;
}

/** 跨派发、终态回执和人工对账的稳定关联键。 */
export interface OperationIdentity {
  /** 全局唯一操作标识。 */
  readonly operationId: string;
  /** 发起命令的客户端幂等键。 */
  readonly clientRequestId: string;
  /** 操作所属的会话标识。 */
  readonly sessionId: string;
  /** 执行派发时使用的租约纪元。 */
  readonly leaseEpoch: number;
  /** 操作分类及副作用标记。 */
  readonly operationKind: OperationKind;
  /** 受影响目标的可读摘要。 */
  readonly targetSummary: string;
}

/** Worker 能够明确回报的终态。 */
export type ReportedOperationStatus = "completed" | "failed" | "cancelled";
/** 控制面记录的操作状态。 */
export type OperationStatus = "dispatched" | ReportedOperationStatus | "outcome_unknown";

/** 失联后待人工确认的账本记录。 */
export interface UnknownOperationLedgerRecord extends OperationIdentity {
  /** 未能确认是否发生副作用。 */
  readonly status: "outcome_unknown";
  /** 无法确认结果的原因。 */
  readonly reason: string;
  /** 无法确认结果时必须禁止自动重试。 */
  readonly autoRetryForbidden: true;
}

/** 持久化操作意图、确认结果或失联裁决。 */
export type OperationLedgerRecord =
  | UnknownOperationLedgerRecord
  | (OperationIdentity & {
      /** 待回执或已明确确认的状态。 */
      readonly status: Exclude<OperationStatus, "outcome_unknown">;
      /** 失败、取消等操作说明。 */
      readonly reason?: string;
      /** 控制面是否已禁止自动重试。 */
      readonly autoRetryForbidden?: boolean;
    });

/** Worker 投递的明确终态回执。 */
export interface OperationOutcomePayload {
  /** 回执关联的操作标识。 */
  readonly operationId: string;
  /** 回执所属会话。 */
  readonly sessionId: string;
  /** 原派发租约，允许迟到但不允许跨租约对账。 */
  readonly leaseEpoch: number;
  /** Worker 确认的执行终态。 */
  readonly status: ReportedOperationStatus;
  /** 终态的补充说明。 */
  readonly reason?: string;
}

/** 人工对账所需的原失联记录和迟到证据。 */
export interface ReconciliationCandidate {
  /** 保持原样的失联裁决记录。 */
  readonly existing: UnknownOperationLedgerRecord;
  /** 与原派发相符的迟到终态回执。 */
  readonly lateReceipt: OperationOutcomePayload;
  /** 必须由用户确认后方可处理。 */
  readonly requiresManualConfirmation: true;
}

/** 校验派发意图的关联标识和操作分类。 */
export function isOperationIdentity(value: unknown): value is OperationIdentity {
  return (
    isRecord(value) &&
    isNonEmptyString(value.operationId) &&
    isNonEmptyString(value.clientRequestId) &&
    isNonEmptyString(value.sessionId) &&
    isPositiveInt(value.leaseEpoch) &&
    isRecord(value.operationKind) &&
    isNonEmptyString(value.operationKind.type) &&
    typeof value.operationKind.hasSideEffect === "boolean" &&
    isNonEmptyString(value.targetSummary)
  );
}

function isReportedStatus(value: unknown): value is ReportedOperationStatus {
  return value === "completed" || value === "failed" || value === "cancelled";
}

/** 校验账本记录及未知结果的禁止自动重试约束。 */
export function validateOperationLedgerRecord(
  value: unknown,
): ValidationResult<OperationLedgerRecord> {
  if (!isRecord(value) || !isOperationIdentity(value)) {
    return fail("invalid_payload", "操作记录缺少有效关联信息");
  }
  if (value.status === "outcome_unknown") {
    return value.autoRetryForbidden === true && isNonEmptyString(value.reason)
      ? ok(value as unknown as OperationLedgerRecord)
      : fail("invalid_payload", "未知结果必须注明原因并禁止自动重试");
  }
  return (value.status === "dispatched" || isReportedStatus(value.status)) &&
    isOptional(value.reason, isNonEmptyString) &&
    (value.autoRetryForbidden === undefined || typeof value.autoRetryForbidden === "boolean")
    ? ok(value as unknown as OperationLedgerRecord)
    : fail("invalid_payload", "操作状态或说明无效");
}

/** 校验来自 Worker 的明确终态回执。 */
export function validateOperationOutcome(
  value: unknown,
): ValidationResult<OperationOutcomePayload> {
  return isRecord(value) &&
    isNonEmptyString(value.operationId) &&
    isNonEmptyString(value.sessionId) &&
    isPositiveInt(value.leaseEpoch) &&
    isReportedStatus(value.status) &&
    isOptional(value.reason, isNonEmptyString)
    ? ok(value as unknown as OperationOutcomePayload)
    : fail("invalid_payload", "操作回执无效");
}

/** 失联时将未决副作用操作裁定为未知结果，未决只读操作取消。 */
export function adjudicateDisconnectOutcomes(
  inFlight: readonly OperationLedgerRecord[],
  reason: string,
): readonly OperationLedgerRecord[] {
  if (!isNonEmptyString(reason)) throw new TypeError("失联原因不能为空");
  return inFlight.map((record) => {
    if (record.status !== "dispatched") return record;
    return record.operationKind.hasSideEffect
      ? { ...record, status: "outcome_unknown", autoRetryForbidden: true, reason }
      : { ...record, status: "cancelled", reason };
  });
}

/** 命令再次派发的判定结果。 */
export interface RedispatchDecision {
  /** 当前可以再次派发命令。 */
  readonly allowed: boolean;
  /** 阻止派发的未对账操作标识。 */
  readonly blockingOperationIds: readonly string[];
}

/** 检查同一会话中尚未对账的操作是否阻止命令派发。 */
export function canRedispatchCommand({
  sessionId,
  operationId,
  command,
  pendingUnknown,
  blockWholeSessionOnUnknown,
}: {
  /** 待派发命令所属的会话。 */
  readonly sessionId: string;
  /** 待派发命令对应的操作标识。 */
  readonly operationId: string;
  /** 即将派发的会话命令。 */
  readonly command: SessionCommand;
  /** 用于检查未对账操作的账本记录。 */
  readonly pendingUnknown: readonly OperationLedgerRecord[];
  /** 是否因本会话存在任意未知操作而阻止副作用命令派发。 */
  readonly blockWholeSessionOnUnknown?: boolean;
}): RedispatchDecision {
  if (!isSideEffectSessionCommand(command)) return { allowed: true, blockingOperationIds: [] };
  const blockingOperationIds: string[] = [];
  for (const record of pendingUnknown) {
    if (
      record.sessionId === sessionId &&
      record.status === "outcome_unknown" &&
      (blockWholeSessionOnUnknown === true || record.operationId === operationId)
    ) {
      blockingOperationIds.push(record.operationId);
    }
  }
  return { allowed: blockingOperationIds.length === 0, blockingOperationIds };
}

/** 仅为关联一致的未知结果生成待人工确认的对账候选。 */
export function reconcileLateOutcome(
  existing: OperationLedgerRecord,
  lateReceipt: OperationOutcomePayload,
): ValidationResult<ReconciliationCandidate> {
  if (existing.status !== "outcome_unknown") {
    return fail("invalid_payload", "仅未知结果可通过迟到回执对账");
  }
  if (
    lateReceipt.operationId !== existing.operationId ||
    lateReceipt.sessionId !== existing.sessionId ||
    lateReceipt.leaseEpoch !== existing.leaseEpoch
  ) {
    return fail("lease_conflict", "迟到回执与原派发记录不匹配");
  }
  return ok({ existing, lateReceipt, requiresManualConfirmation: true });
}
