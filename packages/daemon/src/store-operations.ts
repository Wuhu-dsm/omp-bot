import {
  adjudicateDisconnectOutcomes,
  isOperationIdentity,
  type OperationIdentity,
  type OperationLedgerRecord,
  type OperationOutcomePayload,
  reconcileLateOutcome,
  type SessionLeaseIdentity,
  type UiReconcileOutcomeCommand,
  type UnknownOperationLedgerRecord,
  validateOperationOutcome,
} from "@omp-bot/contracts";
import { and, eq } from "drizzle-orm";
import { claimScheduleTarget } from "./store-schedules.js";
import {
  deliveryTable,
  leaseTable,
  operationTable,
  receiptTable,
  requestTable,
  type StoreDatabase,
  sessionTable,
} from "./store-schema.js";
import type { NativeScheduleCache } from "./store-snapshot-cache.js";
import { type DuePrompt, StoreError } from "./store-types.js";
import { operationRecord } from "./store-values.js";

/** 全局幂等占位；事务中的后续冲突会一并回滚。 */
function consumeRequest(db: StoreDatabase, clientRequestId: string): void {
  const inserted = db
    .insert(requestTable)
    .values({ clientRequestId })
    .onConflictDoNothing()
    .returning()
    .get();
  if (!inserted) throw new StoreError("duplicate_client_request", "客户端请求已处理");
}

/** 派发、裁决、证据和对账共享的同步操作账本。 */
export class OperationStore {
  constructor(
    private readonly db: StoreDatabase,
    private readonly snapshots: NativeScheduleCache,
  ) {}

  /** 查询该全局请求键是否已经消费。 */
  seen(clientRequestId: string): boolean {
    return (
      this.db
        .select()
        .from(requestTable)
        .where(eq(requestTable.clientRequestId, clientRequestId))
        .get() !== undefined
    );
  }

  /** 消费不产生 Worker 操作的请求。 */
  consume(clientRequestId: string): void {
    consumeRequest(this.db, clientRequestId);
  }

  /** 在同一事务内占位、核对操作/定时冲突并持久化派发意图。 */
  dispatch(op: OperationIdentity, delivery?: DuePrompt, scheduledPromptId?: string): void {
    if (!isOperationIdentity(op)) throw new StoreError("invalid_payload", "操作派发身份无效");
    this.db.transaction((tx) => {
      consumeRequest(tx, op.clientRequestId);
      const session = tx
        .select()
        .from(sessionTable)
        .where(eq(sessionTable.sessionId, op.sessionId))
        .get();
      const current = tx
        .select({ active: leaseTable.active, lost: leaseTable.lost })
        .from(leaseTable)
        .where(
          and(eq(leaseTable.sessionId, op.sessionId), eq(leaseTable.leaseEpoch, op.leaseEpoch)),
        )
        .get();
      if (
        !current?.active ||
        current.lost ||
        session?.leaseEpoch !== op.leaseEpoch ||
        session.writerPid === null
      ) {
        throw new StoreError("lease_conflict", "不能向失效租约登记操作");
      }
      const target = claimScheduleTarget(
        tx,
        this.snapshots,
        session,
        op,
        delivery,
        scheduledPromptId,
      );
      const inserted = tx
        .insert(operationTable)
        .values({
          operationId: op.operationId,
          clientRequestId: op.clientRequestId,
          sessionId: op.sessionId,
          leaseEpoch: op.leaseEpoch,
          kind: op.operationKind.type,
          targetSummary: op.targetSummary,
          hasSideEffect: op.operationKind.hasSideEffect,
          scheduledPromptId: target,
          status: "dispatched",
        })
        .onConflictDoNothing({ target: operationTable.operationId })
        .returning()
        .get();
      if (!inserted) throw new StoreError("lease_conflict", "操作标识已占用");
      if (delivery && target !== null) {
        tx.insert(deliveryTable)
          .values({
            sessionId: op.sessionId,
            nativeId: target,
            deliveryEpoch: delivery.deliveryEpoch,
            operationId: op.operationId,
          })
          .run();
      }
    });
  }

  /** 查询一条操作意图或其裁决结果。 */
  operation(operationId: string): OperationLedgerRecord | undefined {
    const row = this.db
      .select()
      .from(operationTable)
      .where(eq(operationTable.operationId, operationId))
      .get();
    return row && operationRecord(row);
  }

  /** 获取指定会话的全部未知操作，供重连恢复。 */
  pending(sessionId: string): UnknownOperationLedgerRecord[] {
    return this.db
      .select()
      .from(operationTable)
      .where(
        and(eq(operationTable.sessionId, sessionId), eq(operationTable.status, "outcome_unknown")),
      )
      .orderBy(operationTable.operationId)
      .all()
      .map(operationRecord)
      .filter(
        (record): record is UnknownOperationLedgerRecord => record.status === "outcome_unknown",
      );
  }

  /** 仅更新已持久化而尚未收到确定回执的操作。 */
  adjudicate(lease?: SessionLeaseIdentity): OperationLedgerRecord[] {
    return this.db.transaction((tx) => {
      if (lease) {
        const recorded = tx
          .select({ instance: leaseTable.workerInstanceId })
          .from(leaseTable)
          .where(
            and(
              eq(leaseTable.sessionId, lease.sessionId),
              eq(leaseTable.leaseEpoch, lease.leaseEpoch),
            ),
          )
          .get();
        if (recorded?.instance !== lease.workerInstanceId) {
          throw new StoreError("lease_conflict", "失联租约与记录不匹配");
        }
        tx.update(leaseTable)
          .set({ lost: true })
          .where(
            and(
              eq(leaseTable.sessionId, lease.sessionId),
              eq(leaseTable.leaseEpoch, lease.leaseEpoch),
            ),
          )
          .run();
        tx.update(sessionTable)
          .set({ scheduleIndexed: false })
          .where(
            and(
              eq(sessionTable.sessionId, lease.sessionId),
              eq(sessionTable.leaseEpoch, lease.leaseEpoch),
            ),
          )
          .run();
      } else {
        // 重启无旧管道可排空；保留 PID，直到外层证实实际写者已退出。
        tx.update(leaseTable).set({ active: false }).where(eq(leaseTable.active, true)).run();
        tx.update(sessionTable)
          .set({ scheduleIndexed: false })
          .where(eq(sessionTable.scheduleIndexed, true))
          .run();
      }
      const rows = tx
        .select()
        .from(operationTable)
        .where(
          and(
            eq(operationTable.status, "dispatched"),
            lease && eq(operationTable.sessionId, lease.sessionId),
            lease && eq(operationTable.leaseEpoch, lease.leaseEpoch),
          ),
        )
        .orderBy(operationTable.operationId)
        .all();
      const records = adjudicateDisconnectOutcomes(
        rows.map(operationRecord),
        "受管进程失联，操作未收到终态回执",
      );
      for (const record of records) {
        tx.update(operationTable)
          .set({ status: record.status, reason: record.reason ?? null, disconnected: true })
          .where(eq(operationTable.operationId, record.operationId))
          .run();
      }
      return [...records];
    });
  }

  /** 活跃结果直接入账；已失联结果只保存不可替换的迟到证据。 */
  receipt(outcome: OperationOutcomePayload): OperationLedgerRecord {
    if (!validateOperationOutcome(outcome).ok)
      throw new StoreError("invalid_payload", "操作回执无效");
    return this.db.transaction((tx) => {
      const condition = and(
        eq(operationTable.operationId, outcome.operationId),
        eq(operationTable.sessionId, outcome.sessionId),
        eq(operationTable.leaseEpoch, outcome.leaseEpoch),
      );
      const row = tx.select().from(operationTable).where(condition).get();
      const source = tx
        .select({ active: leaseTable.active })
        .from(leaseTable)
        .where(
          and(
            eq(leaseTable.sessionId, outcome.sessionId),
            eq(leaseTable.leaseEpoch, outcome.leaseEpoch),
          ),
        )
        .get();
      if (!row || !source?.active)
        throw new StoreError("lease_conflict", "回执与原派发或原管道不匹配");
      const { operationId, status } = outcome;
      const reason = outcome.reason ?? null;
      if (row.disconnected) {
        const evidence = tx
          .select()
          .from(receiptTable)
          .where(eq(receiptTable.operationId, operationId))
          .get();
        if (!evidence) tx.insert(receiptTable).values({ operationId, status, reason }).run();
        else if (evidence.status !== status || evidence.reason !== reason) {
          throw new StoreError("lease_conflict", "不能替换已有迟到回执");
        }
      } else if (row.status === "dispatched") {
        tx.update(operationTable)
          .set({ status, reason })
          .where(and(condition, eq(operationTable.status, "dispatched")))
          .run();
        return operationRecord({ ...row, status, reason });
      } else if (row.status !== status || row.reason !== reason) {
        throw new StoreError("lease_conflict", "回执与已确认的终态冲突");
      }
      return operationRecord(row);
    });
  }

  /** 读取与原操作身份关联的迟到证据。 */
  late(operationId: string): OperationOutcomePayload | undefined {
    return lateReceipt(this.db, operationId);
  }

  /** 仅采纳匹配当前未知操作的可信证据，用户摘要不是终态来源。 */
  reconcile(
    sessionId: string,
    requestId: string,
    command: UiReconcileOutcomeCommand,
  ): OperationLedgerRecord {
    return this.db.transaction((tx) => {
      consumeRequest(tx, requestId);
      const condition = and(
        eq(operationTable.operationId, command.operationId),
        eq(operationTable.sessionId, sessionId),
      );
      const row = tx.select().from(operationTable).where(condition).get();
      if (row?.status !== "outcome_unknown") {
        throw new StoreError("lease_conflict", "只能对账本会话仍未知的操作");
      }
      const current = operationRecord(row);
      if (command.decision === "keep_unknown") return current;
      const evidence = lateReceipt(tx, command.operationId);
      if (!evidence || !reconcileLateOutcome(current, evidence).ok) {
        throw new StoreError("lease_conflict", "缺少与原操作匹配的可信迟到回执");
      }
      const reason = evidence.reason ?? null;
      tx.update(operationTable)
        .set({ status: evidence.status, reason })
        .where(and(condition, eq(operationTable.status, "outcome_unknown")))
        .run();
      return operationRecord({ ...row, status: evidence.status, reason });
    });
  }
}

function lateReceipt(db: StoreDatabase, operationId: string): OperationOutcomePayload | undefined {
  const row = db
    .select({
      operationId: receiptTable.operationId,
      sessionId: operationTable.sessionId,
      leaseEpoch: operationTable.leaseEpoch,
      status: receiptTable.status,
      reason: receiptTable.reason,
    })
    .from(receiptTable)
    .innerJoin(operationTable, eq(receiptTable.operationId, operationTable.operationId))
    .where(eq(receiptTable.operationId, operationId))
    .get();
  if (!row) return undefined;
  const { reason, ...identityAndStatus } = row;
  return reason === null ? identityAndStatus : { ...identityAndStatus, reason };
}
