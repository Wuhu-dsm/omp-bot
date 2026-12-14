import type { ValidationResult } from "./validators.js";
import {
  fail,
  hasOnlyKeys,
  isArrayOf,
  isNonEmptyString,
  isNonNegativeInt,
  isOptional,
  isPositiveInt,
  isRecord,
  ok,
} from "./validators.js";

/** 会话作用域内的传输方向。 */
export type FrameDirection = "daemon_to_worker" | "worker_to_daemon";

/** 在帧和阻塞请求之间共享的租约身份。 */
export interface SessionLeaseIdentity {
  /** GUI 会话标识。 */
  readonly sessionId: string;
  /** 控制面持久化分配的正整数纪元。 */
  readonly leaseEpoch: number;
  /** 单次 Worker 进程实例标识。 */
  readonly workerInstanceId: string;
}

/** 每个方向独立编号的会话租约帧头。 */
export interface SessionLeaseHeader extends SessionLeaseIdentity {
  /** 当前帧的发送方向。 */
  readonly direction: FrameDirection;
  /** 从零开始并按一递增的传输序号。 */
  readonly seq: number;
}

/** 校验租约身份。 */
export function isSessionLeaseIdentity(value: unknown): value is SessionLeaseIdentity {
  return (
    isRecord(value) &&
    isNonEmptyString(value.sessionId) &&
    isPositiveInt(value.leaseEpoch) &&
    isNonEmptyString(value.workerInstanceId)
  );
}

/** 判断两个租约身份是否完全一致。 */
export function matchesSessionLease(
  left: SessionLeaseIdentity,
  right: SessionLeaseIdentity,
): boolean {
  return (
    left.sessionId === right.sessionId &&
    left.leaseEpoch === right.leaseEpoch &&
    left.workerInstanceId === right.workerInstanceId
  );
}

/** 校验帧头字段；序号连续性由跟踪器核验。 */
export function validateLeaseHeader(value: unknown): ValidationResult<SessionLeaseHeader> {
  return isRecord(value) &&
    isSessionLeaseIdentity(value) &&
    (value.direction === "daemon_to_worker" || value.direction === "worker_to_daemon") &&
    isNonNegativeInt(value.seq)
    ? ok(value as unknown as SessionLeaseHeader)
    : fail("invalid_lease_header", "租约帧头无效");
}

interface LeaseWatermark extends SessionLeaseIdentity {
  /** 是否已断连，已断连租约只保留拒收所需信息。 */
  readonly disconnected: boolean;
  /** 各方向最后一个通过核验的序号。 */
  readonly lastSeq: Readonly<Partial<Record<FrameDirection, number>>>;
}

interface TrackedLease extends LeaseWatermark {
  /** 此会话已经分配过的实例标识，不允许回收复用。 */
  readonly usedWorkerInstances: ReadonlySet<string>;
}

interface PersistedLease extends LeaseWatermark {
  /** 已分配的实例标识，持久化时以普通数组存储。 */
  readonly usedWorkerInstances: readonly string[];
}

/** 供控制面持久化及重启恢复的序号跟踪快照。 */
export interface SequenceTrackerState {
  /** 各会话最后一份租约、已用实例和方向序号。 */
  readonly leases: readonly PersistedLease[];
}

/** 不可变的传输序号跟踪器；调用者接收成功返回的新状态。 */
export class SequenceTracker {
  readonly #leases: ReadonlyMap<string, TrackedLease>;

  private constructor(leases: ReadonlyMap<string, TrackedLease>) {
    this.#leases = leases;
  }

  /** 创建尚无已注册租约的跟踪器。 */
  static empty(): SequenceTracker {
    return new SequenceTracker(new Map());
  }

  /** 恢复快照并默认将旧租约标记为失联；无效快照会抛出类型错误。 */
  static fromState(
    snapshot: unknown,
    options?: {
      /** 是否使快照中的活跃租约失效；仅在连接保持时设为 false。 */
      readonly invalidateActiveLeases?: boolean;
    },
  ): SequenceTracker {
    if (!isRecord(snapshot) || !Array.isArray(snapshot.leases)) {
      throw new TypeError("序号跟踪快照无效");
    }
    const invalidateActiveLeases = options?.invalidateActiveLeases !== false;
    const leases = new Map<string, TrackedLease>();
    for (const entry of snapshot.leases) {
      if (
        !isRecord(entry) ||
        !isSessionLeaseIdentity(entry) ||
        typeof entry.disconnected !== "boolean" ||
        !isRecord(entry.lastSeq) ||
        !hasOnlyKeys(entry.lastSeq, "daemon_to_worker", "worker_to_daemon") ||
        !isOptional(entry.lastSeq.daemon_to_worker, isNonNegativeInt) ||
        !isOptional(entry.lastSeq.worker_to_daemon, isNonNegativeInt) ||
        !isArrayOf(entry.usedWorkerInstances, isNonEmptyString) ||
        leases.has(entry.sessionId)
      ) {
        throw new TypeError("序号跟踪快照中的租约无效");
      }
      const { sessionId, leaseEpoch, workerInstanceId, disconnected, lastSeq } = entry;
      const usedWorkerInstances = new Set(entry.usedWorkerInstances);
      if (
        !usedWorkerInstances.has(workerInstanceId) ||
        usedWorkerInstances.size !== entry.usedWorkerInstances.length
      ) {
        throw new TypeError("序号跟踪快照中的 Worker 实例历史无效");
      }
      leases.set(sessionId, {
        sessionId,
        leaseEpoch,
        workerInstanceId,
        disconnected: disconnected || invalidateActiveLeases,
        lastSeq: { ...lastSeq },
        usedWorkerInstances,
      });
    }
    return new SequenceTracker(leases);
  }

  /** 导出与当前跟踪器独立且可经 JSON 序列化的快照。 */
  exportState(): SequenceTrackerState {
    return {
      leases: Array.from(this.#leases.values(), (lease) => ({
        ...lease,
        lastSeq: { ...lease.lastSeq },
        usedWorkerInstances: [...lease.usedWorkerInstances],
      })),
    };
  }

  /** 注册由控制面分配的租约，禁止以旧实例或旧纪元续传。 */
  registerLease(lease: SessionLeaseIdentity): ValidationResult<SequenceTracker> {
    if (!isSessionLeaseIdentity(lease)) return fail("invalid_lease_header", "租约身份无效");
    const existing = this.#leases.get(lease.sessionId);
    if (
      existing &&
      (lease.leaseEpoch <= existing.leaseEpoch ||
        existing.usedWorkerInstances.has(lease.workerInstanceId))
    ) {
      return fail("stale_lease", "必须使用递增纪元与新的 Worker 实例");
    }
    const { sessionId, leaseEpoch, workerInstanceId } = lease;
    const usedWorkerInstances = new Set(existing?.usedWorkerInstances);
    usedWorkerInstances.add(workerInstanceId);
    return ok(
      this.#withLease({
        sessionId,
        leaseEpoch,
        workerInstanceId,
        disconnected: false,
        usedWorkerInstances,
        lastSeq: {},
      }),
    );
  }

  /** 标记指定租约断连；旧连接不得继续发送帧。 */
  disconnect(lease: SessionLeaseIdentity): ValidationResult<SequenceTracker> {
    const existing = this.#leases.get(lease.sessionId);
    if (!existing || !matchesSessionLease(existing, lease))
      return fail("stale_lease", "断连租约已失效");
    return ok(existing.disconnected ? this : this.#withLease({ ...existing, disconnected: true }));
  }

  /** 校验到达帧，只在序号符合预期时产生新的状态。 */
  accept(frame: unknown): ValidationResult<SequenceTracker> {
    const header = validateLeaseHeader(frame);
    if (!header.ok) return header;
    const { direction, seq, sessionId } = header.value;
    const existing = this.#leases.get(sessionId);
    if (!existing || existing.disconnected || !matchesSessionLease(existing, header.value)) {
      return fail("stale_lease", "帧不属于当前有效租约");
    }
    const next = (existing.lastSeq[direction] ?? -1) + 1;
    if (seq < next) return fail("duplicate_seq", "帧序号重复或倒退");
    if (seq > next) return fail("seq_gap", "帧序号出现缺口");
    return ok(this.#withLease({ ...existing, lastSeq: { ...existing.lastSeq, [direction]: seq } }));
  }

  #withLease(lease: TrackedLease): SequenceTracker {
    const leases = new Map(this.#leases);
    leases.set(lease.sessionId, lease);
    return new SequenceTracker(leases);
  }
}
