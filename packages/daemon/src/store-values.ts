import { createHash } from "node:crypto";
import type { OperationLedgerRecord } from "@omp-bot/contracts";
import type { NativeSchedule } from "./store-native-types.js";
import type { operationTable, wakeTable } from "./store-schema.js";

/** 从关系行恢复 M0 操作记录，不暴露索引内部字段。 */
export function operationRecord(row: typeof operationTable.$inferSelect): OperationLedgerRecord {
  const {
    operationId,
    clientRequestId,
    sessionId,
    leaseEpoch,
    kind,
    targetSummary,
    hasSideEffect,
    status,
    reason,
  } = row;
  const op = {
    operationId,
    clientRequestId,
    sessionId,
    leaseEpoch,
    targetSummary,
    operationKind: { type: kind, hasSideEffect },
  };
  if (status === "outcome_unknown") {
    if (reason === null) throw new Error("未知操作记录缺少裁决原因");
    return { ...op, status, reason, autoRetryForbidden: true };
  }
  return reason === null ? { ...op, status } : { ...op, status, reason };
}

/** 原生正文留在 JSONL；指纹对 JavaScript 码元精确，不合并未配对的代理项。 */
export function textDigest(text: string): string {
  return createHash("sha256").update(text, "utf16le").digest("hex");
}

/** 原生一次性 ID 不能更换定义或重新使用。 */
export function matchesDefinition(
  wake: typeof wakeTable.$inferSelect,
  native: NativeSchedule,
): boolean {
  return (
    native.dueAt === wake.dueAt &&
    native.createdAt === wake.createdAt &&
    textDigest(native.text) === wake.textDigest
  );
}
