import { isValidIsoTimestamp, type OperationIdentity } from "@omp-bot/contracts";
import { and, eq, gt, inArray, isNotNull, isNull, lte, notExists, or } from "drizzle-orm";
import {
  incompatibleSession,
  type NativeSchedules,
  nativeScheduleId,
} from "./store-native-types.js";
import {
  deliveryTable,
  leaseTable,
  operationTable,
  type StoreDatabase,
  sessionTable,
  wakeTable,
} from "./store-schema.js";
import type { NativeScheduleCache } from "./store-snapshot-cache.js";
import { type DuePrompt, StoreError } from "./store-types.js";
import { matchesDefinition, textDigest } from "./store-values.js";

const deliveryEpoch = 1;
type StoredSession = typeof sessionTable.$inferSelect;

function conflict(): StoreError {
  return new StoreError("lease_conflict", "原生定时提示已变更或存在冲突操作", true);
}

/** 原生取消提交后立即围栏，不等 Worker 的异步落盘通知。 */
function committedCancellation(db: StoreDatabase) {
  return db
    .select({ operationId: operationTable.operationId })
    .from(operationTable)
    .where(
      and(
        eq(operationTable.sessionId, wakeTable.sessionId),
        eq(operationTable.scheduledPromptId, wakeTable.nativeId),
        eq(operationTable.kind, "cancel_schedule"),
        inArray(operationTable.status, ["dispatched", "completed", "outcome_unknown"]),
      ),
    );
}

/** 核对具体目标与最新原生定义；调用方必须在操作意图事务内调用。 */
export function claimScheduleTarget(
  db: StoreDatabase,
  snapshots: NativeScheduleCache,
  session: StoredSession,
  op: OperationIdentity,
  delivery?: DuePrompt,
  target?: string,
): number | null {
  const kind = op.operationKind.type;
  const deliveryKind = kind === "deliver_scheduled_prompt";
  const mutationKind = kind === "cancel_schedule" || kind === "clear_delivered";
  if (
    deliveryKind !== (delivery !== undefined) ||
    mutationKind !== (target !== undefined) ||
    ((deliveryKind || mutationKind || kind === "add_schedule") && !op.operationKind.hasSideEffect)
  ) {
    throw new StoreError("invalid_payload", "定时操作缺少匹配的类型或目标");
  }
  const id = delivery?.scheduledPromptId ?? target;
  if (id === undefined) return null;
  if (!session.sessionFile) throw conflict();
  const nativeId = nativeScheduleId(id);
  const where = and(eq(wakeTable.sessionId, session.sessionId), eq(wakeTable.nativeId, nativeId));
  const wake = db
    .select()
    .from(wakeTable)
    .where(and(where, notExists(committedCancellation(db))))
    .get();
  const current = snapshots.read(session.sessionFile, session).prompts.get(nativeId);
  if (!current || !wake || !matchesDefinition(wake, current)) throw conflict();

  const prior = db
    .select({ status: operationTable.status })
    .from(deliveryTable)
    .innerJoin(operationTable, eq(deliveryTable.operationId, operationTable.operationId))
    .where(
      and(eq(deliveryTable.sessionId, session.sessionId), eq(deliveryTable.nativeId, nativeId)),
    )
    .get()?.status;
  if (delivery) {
    if (
      prior ||
      !session.scheduleIndexed ||
      (nativeId <= session.inheritedThrough && session.schedulesReconfirmedAt === null) ||
      delivery.sessionId !== session.sessionId ||
      delivery.deliveryEpoch !== deliveryEpoch ||
      delivery.dueAt !== current.dueAt ||
      delivery.dueAt > Date.now() ||
      delivery.text !== current.text
    )
      throw conflict();
  } else if (kind === "clear_delivered") {
    const clearing = db
      .select({ operationId: operationTable.operationId })
      .from(operationTable)
      .where(
        and(
          eq(operationTable.sessionId, session.sessionId),
          eq(operationTable.scheduledPromptId, nativeId),
          eq(operationTable.kind, kind),
          inArray(operationTable.status, ["dispatched", "completed"]),
        ),
      )
      .get();
    if (prior !== "completed" || clearing) throw conflict();
  } else if (prior && prior !== "failed" && prior !== "cancelled") {
    throw conflict();
  }
  return nativeId;
}

/** 同一原生定时源的只读唤醒索引及重扫。 */
export class ScheduleStore {
  constructor(
    private readonly db: StoreDatabase,
    private readonly snapshots: NativeScheduleCache,
  ) {}

  /** 完整替换唤醒索引，但永不重用已经分配后消失的原生 ID。 */
  reindex(id: string): void {
    const session = this.db.select().from(sessionTable).where(eq(sessionTable.sessionId, id)).get();
    if (!session) throw new StoreError("invalid_payload", "会话尚未登记");
    const lease = this.db
      .select({ active: leaseTable.active, lost: leaseTable.lost })
      .from(leaseTable)
      .where(and(eq(leaseTable.sessionId, id), eq(leaseTable.leaseEpoch, session.leaseEpoch)))
      .get();
    if (session.writerPid !== null && (!lease?.active || lease.lost)) {
      throw new StoreError("session_readonly_quarantined", "旧写者尚未确认退出");
    }
    if (!session.sessionFile) return;
    try {
      const native = this.snapshots.read(session.sessionFile, session);
      this.db.transaction((tx) => this.#saveIndex(tx, session, native));
    } catch (error) {
      this.#invalidate(id);
      throw error;
    }
  }

  #saveIndex(db: StoreDatabase, session: StoredSession, native: NativeSchedules): void {
    const { sessionId, nextScheduleId, inheritedThrough } = session;
    const previous = db.select().from(wakeTable).where(eq(wakeTable.sessionId, sessionId)).all();
    const priorById = new Map(previous.map((row) => [row.nativeId, row]));
    if (nextScheduleId !== null && native.nextId < nextScheduleId) throw incompatibleSession();
    let inherited = inheritedThrough;
    for (const item of native.prompts.values()) {
      if (
        nextScheduleId === null &&
        session.sourceKind !== "gui_native" &&
        inheritedThrough === 0
      ) {
        // 没有可信继承水位时，首个完整快照中的定义一律按继承处理。
        inherited = Math.max(inherited, item.id);
      }
      const old = priorById.get(item.id);
      if (old) {
        if (!matchesDefinition(old, item)) throw incompatibleSession();
        priorById.delete(item.id);
      } else {
        if (nextScheduleId !== null && item.id < nextScheduleId) throw incompatibleSession();
        db.insert(wakeTable)
          .values({
            sessionId,
            nativeId: item.id,
            dueAt: item.dueAt,
            createdAt: item.createdAt,
            textDigest: textDigest(item.text),
          })
          .run();
      }
    }
    for (const nativeId of priorById.keys()) {
      db.delete(wakeTable)
        .where(and(eq(wakeTable.sessionId, sessionId), eq(wakeTable.nativeId, nativeId)))
        .run();
    }
    if (
      !session.scheduleIndexed ||
      native.nextId !== nextScheduleId ||
      inherited !== inheritedThrough
    ) {
      db.update(sessionTable)
        .set({ scheduleIndexed: true, nextScheduleId: native.nextId, inheritedThrough: inherited })
        .where(eq(sessionTable.sessionId, sessionId))
        .run();
    }
  }

  #invalidate(id: string): void {
    this.db
      .update(sessionTable)
      .set({ scheduleIndexed: false })
      .where(and(eq(sessionTable.sessionId, id), eq(sessionTable.scheduleIndexed, true)))
      .run();
  }

  /** 持久化显式确认，不以任何历史活动代替用户确认。 */
  reconfirm(id: string, at: string): void {
    if (!isValidIsoTimestamp(at)) throw new StoreError("invalid_payload", "定时任务确认时间无效");
    const updated = this.db
      .update(sessionTable)
      .set({ schedulesReconfirmedAt: at })
      .where(and(eq(sessionTable.sessionId, id), isNull(sessionTable.schedulesReconfirmedAt)))
      .returning({ sessionId: sessionTable.sessionId })
      .get();
    if (
      !updated &&
      !this.db
        .select({ id: sessionTable.sessionId })
        .from(sessionTable)
        .where(eq(sessionTable.sessionId, id))
        .get()
    ) {
      throw new StoreError("invalid_payload", "会话尚未登记");
    }
  }

  /** 按到期时刻及数值 ID 逐条取出尚未投递、已授权激活的定义。 */
  due(now: number): DuePrompt[] {
    const previouslyDispatched = this.db
      .select({ operationId: deliveryTable.operationId })
      .from(deliveryTable)
      .where(
        and(
          eq(deliveryTable.sessionId, wakeTable.sessionId),
          eq(deliveryTable.nativeId, wakeTable.nativeId),
        ),
      );
    const candidates = this.db
      .select({ wake: wakeTable, file: sessionTable.sessionFile, cwd: sessionTable.cwd })
      .from(wakeTable)
      .innerJoin(sessionTable, eq(wakeTable.sessionId, sessionTable.sessionId))
      .leftJoin(
        leaseTable,
        and(
          eq(leaseTable.sessionId, sessionTable.sessionId),
          eq(leaseTable.leaseEpoch, sessionTable.leaseEpoch),
        ),
      )
      .where(
        and(
          lte(wakeTable.dueAt, now),
          eq(sessionTable.scheduleIndexed, true),
          or(
            isNull(sessionTable.writerPid),
            and(eq(leaseTable.active, true), eq(leaseTable.lost, false)),
          ),
          or(
            isNotNull(sessionTable.schedulesReconfirmedAt),
            gt(wakeTable.nativeId, sessionTable.inheritedThrough),
          ),
          notExists(previouslyDispatched),
          notExists(committedCancellation(this.db)),
        ),
      )
      .orderBy(wakeTable.dueAt, wakeTable.nativeId, wakeTable.sessionId)
      .all();
    const definitions = new Map<string, NativeSchedules | undefined>();
    const due: DuePrompt[] = [];
    for (const { wake, file, cwd } of candidates) {
      const { sessionId, nativeId, dueAt } = wake;
      if (!definitions.has(sessionId) && file !== null) {
        let latest: NativeSchedules | undefined;
        try {
          latest = this.snapshots.read(file, { sessionId, cwd });
        } catch {
          // 热写者可能仍在追加本条记录。此次不派发，下次允许重读；正式重扫失败才撤销索引。
        }
        definitions.set(sessionId, latest);
      }
      const current = definitions.get(sessionId)?.prompts.get(nativeId);
      if (current && matchesDefinition(wake, current)) {
        due.push({
          sessionId,
          scheduledPromptId: String(nativeId),
          dueAt,
          text: current.text,
          deliveryEpoch,
        });
      }
    }
    return due;
  }

  /** 成功投递、原生定义仍在且尚未确认清理的任务 ID。 */
  toClear(id: string): string[] {
    const cleanup = this.db
      .select({ operationId: operationTable.operationId })
      .from(operationTable)
      .where(
        and(
          eq(operationTable.sessionId, wakeTable.sessionId),
          eq(operationTable.scheduledPromptId, wakeTable.nativeId),
          eq(operationTable.kind, "clear_delivered"),
          inArray(operationTable.status, ["dispatched", "completed"]),
        ),
      );
    return this.db
      .select({ nativeId: wakeTable.nativeId })
      .from(wakeTable)
      .innerJoin(sessionTable, eq(wakeTable.sessionId, sessionTable.sessionId))
      .innerJoin(
        deliveryTable,
        and(
          eq(wakeTable.nativeId, deliveryTable.nativeId),
          eq(wakeTable.sessionId, deliveryTable.sessionId),
        ),
      )
      .innerJoin(operationTable, eq(deliveryTable.operationId, operationTable.operationId))
      .where(
        and(
          eq(wakeTable.sessionId, id),
          eq(sessionTable.scheduleIndexed, true),
          eq(operationTable.status, "completed"),
          notExists(cleanup),
        ),
      )
      .orderBy(wakeTable.nativeId)
      .all()
      .map(({ nativeId }) => String(nativeId));
  }
}
