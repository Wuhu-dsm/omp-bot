import { DatabaseSync } from "node:sqlite";
import {
  type ManagedModelIdentity,
  type OperationIdentity,
  type OperationLedgerRecord,
  type OperationOutcomePayload,
  type SessionLeaseHeader,
  type SessionLeaseIdentity,
  type UiReconcileOutcomeCommand,
  type UnknownOperationLedgerRecord,
  validateLeaseHeader,
} from "@omp-bot/contracts";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-sqlite";
import { readNativeHistory } from "./store-jsonl.js";
import {
  ensureModelIdentityColumns,
  resolveReadyModelColumns,
  toModelIdentityColumns,
  toSessionRow,
} from "./store-model-identity.js";
import { identityPath, type NativeHistoryPage } from "./store-native-types.js";
import { OperationStore } from "./store-operations.js";
import { ScheduleStore } from "./store-schedules.js";
import {
  leaseTable,
  publicSessionColumns,
  runtimeSchema,
  type StoreDatabase,
  sessionTable,
} from "./store-schema.js";
import { NativeScheduleCache } from "./store-snapshot-cache.js";
import { fileWriteTurnIds, listTurnDiffs, replaceTurnDiffs } from "./store-turn-diffs.js";
import {
  type DuePrompt,
  type RegisterSessionInput,
  type SessionRow,
  StoreError,
  type TurnDiffChange,
} from "./store-types.js";

export { readNativeSession } from "./store-jsonl.js";
export type { NativeHistoryPage } from "./store-native-types.js";
export type {
  DuePrompt,
  RegisterCopyInput,
  RegisterSessionInput,
  SessionRow,
  TurnDiffChange,
} from "./store-types.js";

/** 受管运行时的同步 WAL 账本；宿主必须先持有独占锁。 */
export class RuntimeStore {
  readonly #client: DatabaseSync;
  readonly #db: StoreDatabase;
  readonly #operations: OperationStore;
  readonly #schedules: ScheduleStore;

  constructor(file: string) {
    const client = new DatabaseSync(file);
    this.#client = client;
    try {
      const mode = client.prepare("PRAGMA journal_mode=WAL").get()?.journal_mode;
      if (mode !== "wal") throw new Error("运行时数据库无法启用 WAL");
      client.exec("PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;");
      client.exec(runtimeSchema);
      ensureModelIdentityColumns(client);
      this.#db = drizzle({ client });
      // 进程重开时旧管道一律不能续传，但仍保留其 PID 供宿主核验。
      this.#db.update(leaseTable).set({ active: false }).where(eq(leaseTable.active, true)).run();
    } catch (error) {
      client.close();
      throw error;
    }
    const snapshots = new NativeScheduleCache();
    this.#operations = new OperationStore(this.#db, snapshots);
    this.#schedules = new ScheduleStore(this.#db, snapshots);
  }

  /** 关闭业务库。主实例与会话进程锁由上层释放。 */
  close(): void {
    this.#client.close();
  }

  /** 首次登记受信会话；重复 ID 或文件路径不能覆盖来源与状态。 */
  register(row: RegisterSessionInput): void {
    if (
      !Number.isSafeInteger(row.inheritedThrough) ||
      (row.sourceKind === "gui_native" && row.inheritedThrough !== 0)
    ) {
      throw new StoreError("invalid_payload", "继承的定时标识水位无效");
    }
    const { modelIdentity, ...base } = row;
    const inserted = this.#db
      .insert(sessionTable)
      .values({ ...base, ...toModelIdentityColumns(row.modelId, modelIdentity) })
      .onConflictDoNothing()
      .returning({ sessionId: sessionTable.sessionId })
      .get();
    if (!inserted) throw new StoreError("lease_conflict", "会话标识或文件已登记");
  }

  /** 查询一条已登记会话。 */
  session(id: string): SessionRow | undefined {
    const row = this.#db
      .select(publicSessionColumns)
      .from(sessionTable)
      .where(eq(sessionTable.sessionId, id))
      .get();
    return row ? toSessionRow(row) : undefined;
  }

  /** 查询重启恢复所需的全部会话。 */
  sessions(): SessionRow[] {
    return this.#db
      .select(publicSessionColumns)
      .from(sessionTable)
      .orderBy(sessionTable.sessionId)
      .all()
      .map(toSessionRow);
  }

  /** 先持久化单调纪元及实例；若有旧 PID，调用方须已证实其退出。 */
  beginLease(lease: SessionLeaseIdentity, pid: number): void {
    if (!Number.isSafeInteger(pid) || pid <= 0)
      throw new StoreError("invalid_payload", "写者 PID 无效");
    this.#db.transaction((tx) => {
      const prior = tx
        .select({ leaseEpoch: sessionTable.leaseEpoch, writerPid: sessionTable.writerPid })
        .from(sessionTable)
        .where(eq(sessionTable.sessionId, lease.sessionId))
        .get();
      if (
        !prior ||
        !Number.isSafeInteger(lease.leaseEpoch) ||
        lease.leaseEpoch !== prior.leaseEpoch + 1 ||
        lease.workerInstanceId.trim().length === 0
      ) {
        throw new StoreError("lease_conflict", "只能授予下一纪元的新租约");
      }
      const inserted = tx
        .insert(leaseTable)
        .values({
          sessionId: lease.sessionId,
          leaseEpoch: lease.leaseEpoch,
          workerInstanceId: lease.workerInstanceId,
          pid,
        })
        .onConflictDoNothing()
        .returning({ leaseEpoch: leaseTable.leaseEpoch })
        .get();
      if (!inserted) throw new StoreError("lease_conflict", "租约纪元或实例已使用");
      if (prior.writerPid !== null) {
        tx.update(leaseTable)
          .set({ active: false })
          .where(
            and(
              eq(leaseTable.sessionId, lease.sessionId),
              eq(leaseTable.leaseEpoch, prior.leaseEpoch),
            ),
          )
          .run();
      }
      tx.update(sessionTable)
        .set({
          leaseEpoch: lease.leaseEpoch,
          writerPid: pid,
          ...(prior.writerPid === null ? {} : { scheduleIndexed: false }),
        })
        .where(eq(sessionTable.sessionId, lease.sessionId))
        .run();
    });
  }

  /** 原管道已物理关闭且进程退出后，退役当前租约及其 PID。 */
  endLease(lease: SessionLeaseIdentity): void {
    this.#db.transaction((tx) => {
      const ended = tx
        .update(leaseTable)
        .set({ active: false })
        .where(
          and(
            eq(leaseTable.sessionId, lease.sessionId),
            eq(leaseTable.leaseEpoch, lease.leaseEpoch),
            eq(leaseTable.workerInstanceId, lease.workerInstanceId),
            eq(leaseTable.active, true),
          ),
        )
        .returning({ pid: leaseTable.pid })
        .get();
      if (!ended) throw new StoreError("lease_conflict", "不能退役非当前租约");
      const cleared = tx
        .update(sessionTable)
        .set({ writerPid: null, scheduleIndexed: false })
        .where(
          and(
            eq(sessionTable.sessionId, lease.sessionId),
            eq(sessionTable.leaseEpoch, lease.leaseEpoch),
            eq(sessionTable.writerPid, ended.pid),
          ),
        )
        .returning({ sessionId: sessionTable.sessionId })
        .get();
      if (!cleared) throw new StoreError("lease_conflict", "租约不匹配当前写者");
    });
  }

  /** 宿主证实遗留 PID 已退出后，仅清理与该 PID 匹配的租约。 */
  retireOrphan(id: string, pid: number): void {
    this.#db.transaction((tx) => {
      const session = tx
        .update(sessionTable)
        .set({ writerPid: null, scheduleIndexed: false })
        .where(and(eq(sessionTable.sessionId, id), eq(sessionTable.writerPid, pid)))
        .returning({ epoch: sessionTable.leaseEpoch })
        .get();
      if (!session) throw new StoreError("lease_conflict", "遗留 PID 与当前写者不匹配");
      const retired = tx
        .update(leaseTable)
        .set({ active: false })
        .where(
          and(
            eq(leaseTable.sessionId, id),
            eq(leaseTable.leaseEpoch, session.epoch),
            eq(leaseTable.pid, pid),
            eq(leaseTable.active, false),
          ),
        )
        .returning({ pid: leaseTable.pid })
        .get();
      if (!retired) throw new StoreError("lease_conflict", "遗留 PID 与持久租约不匹配");
    });
  }

  /** 确认注册会话唯一的原生文件及实际模型。 */
  ready(
    id: string,
    sessionFile: string,
    modelId: string | null,
    modelIdentity: ManagedModelIdentity | null = null,
  ): void {
    const existing = this.session(id);
    if (
      !existing ||
      (existing.sessionFile !== null &&
        identityPath(existing.sessionFile) !== identityPath(sessionFile))
    ) {
      throw new StoreError("lease_conflict", "就绪文件不匹配登记会话");
    }
    const identity = resolveReadyModelColumns(existing, modelId, modelIdentity);
    this.#db
      .update(sessionTable)
      .set({ sessionFile: existing.sessionFile ?? sessionFile, modelId, ...identity })
      .where(eq(sessionTable.sessionId, id))
      .run();
  }

  /** 核验实例及连续序号，在业务处理前持久化相应方向水位。 */
  watermark(header: SessionLeaseHeader): void {
    if (!validateLeaseHeader(header).ok || !Number.isSafeInteger(header.seq)) {
      throw new StoreError("invalid_payload", "租约水位无效");
    }
    const incoming = header.direction === "worker_to_daemon";
    const previous = incoming ? leaseTable.upSeq : leaseTable.downSeq;
    const change = incoming ? { upSeq: header.seq } : { downSeq: header.seq };
    const updated = this.#db
      .update(leaseTable)
      .set(change)
      .where(
        and(
          eq(leaseTable.sessionId, header.sessionId),
          eq(leaseTable.leaseEpoch, header.leaseEpoch),
          eq(leaseTable.workerInstanceId, header.workerInstanceId),
          eq(leaseTable.active, true),
          incoming ? undefined : eq(leaseTable.lost, false),
          eq(previous, header.seq - 1),
        ),
      )
      .returning({ epoch: leaseTable.leaseEpoch })
      .get();
    if (!updated) throw new StoreError("lease_conflict", "租约或帧序号与历史水位冲突");
  }

  /** 进程重启清空重放窗口和待答上下文，为每个已有会话留下不可续接的边界。 */
  invalidateReplay(): void {
    this.#db
      .update(sessionTable)
      .set({ cursor: sql`${sessionTable.cursor} + 1` })
      .run();
  }
  /** 按会话持久化严格递增的重连游标。 */
  nextCursor(id: string): number {
    const row = this.#db
      .update(sessionTable)
      .set({ cursor: sql`${sessionTable.cursor} + 1` })
      .where(eq(sessionTable.sessionId, id))
      .returning({ cursor: sessionTable.cursor })
      .get();
    if (!row) throw new StoreError("invalid_payload", "会话尚未登记");
    return row.cursor;
  }

  /** 查询客户端请求是否已被任何会话消费。 */
  seen(clientRequestId: string): boolean {
    return this.#operations.seen(clientRequestId);
  }

  /** 给无操作意图的请求占用幂等键。 */
  consume(clientRequestId: string): void {
    this.#operations.consume(clientRequestId);
  }

  /** 事务保存去重、操作意图及可选的单条投递；增删命令的目标不能混用。 */
  dispatch(op: OperationIdentity, delivery?: DuePrompt, scheduledPromptId?: string): void {
    this.#operations.dispatch(op, delivery, scheduledPromptId);
  }

  /** 查询操作记录。 */
  operation(id: string): OperationLedgerRecord | undefined {
    return this.#operations.operation(id);
  }

  /** 查询会话尚未对账的未知记录。 */
  pending(id: string): UnknownOperationLedgerRecord[] {
    return this.#operations.pending(id);
  }

  /** 裁决指定租约，或在全局进程重启时裁决所有未决操作。 */
  adjudicate(lease?: SessionLeaseIdentity): OperationLedgerRecord[] {
    return this.#operations.adjudicate(lease);
  }

  /** 持久化可信 Worker 的确定回执。 */
  receipt(outcome: OperationOutcomePayload): OperationLedgerRecord {
    return this.#operations.receipt(outcome);
  }

  /** 获取迟到证据；对外查询的会话归属必须由入口核验。 */
  late(id: string): OperationOutcomePayload | undefined {
    return this.#operations.late(id);
  }

  /** 在同一事务内消费请求并处理人工对账结果。 */
  reconcile(
    sessionId: string,
    requestId: string,
    command: UiReconcileOutcomeCommand,
  ): OperationLedgerRecord {
    return this.#operations.reconcile(sessionId, requestId, command);
  }

  /** 只读重扫已登记的原生会话文件。 */
  reindex(id: string): void {
    this.#schedules.reindex(id);
  }

  /** 保存用户对继承定时定义的显式确认。 */
  reconfirm(id: string, at: string): void {
    this.#schedules.reconfirm(id, at);
  }

  /** 获取当前到期且尚无投递意图的定义。 */
  due(now: number): DuePrompt[] {
    return this.#schedules.due(now);
  }

  /** 获取可提交原生清理的成功投递 ID。 */
  toClear(id: string): string[] {
    return this.#schedules.toClear(id);
  }

  /** 冷态读取原生历史页，绝不启动 Worker。 */
  history(sessionId: string, afterEntryId?: string, limit = 100): NativeHistoryPage {
    const session = this.session(sessionId);
    if (!session || !Number.isSafeInteger(limit) || limit < 1) {
      throw new StoreError("invalid_payload", "历史会话或分页参数无效");
    }
    if (session.sessionFile)
      return readNativeHistory(session.sessionFile, session, afterEntryId, limit);
    if (afterEntryId !== undefined) throw new StoreError("invalid_payload", "历史游标不属于此会话");
    return { header: null, entries: [], nextEntryId: null };
  }

  /** 原子替换一轮已归属的净差异；重复路径不能部分覆盖旧索引。 */
  replaceTurnDiffs(sessionId: string, turnId: string, changes: readonly TurnDiffChange[]): void {
    replaceTurnDiffs(this.#db, sessionId, turnId, changes);
  }

  /** 按实际写入账本定位失证轮次，不清理旧版本的独立索引。 */
  fileWriteTurnIds(sessionId: string): string[] {
    return fileWriteTurnIds(this.#db, sessionId);
  }

  /** 查询同一会话/轮次已归属的净差异，不读取当前工作区。 */
  turnDiffs(sessionId: string, turnId: string): TurnDiffChange[] {
    return listTurnDiffs(this.#db, sessionId, turnId);
  }
}
