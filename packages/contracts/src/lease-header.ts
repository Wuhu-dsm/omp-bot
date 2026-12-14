import type { ValidationResult } from "./validators.js";
import {
  fail,
  isNonEmptyString,
  isNonNegativeInt,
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

interface TrackedLease extends SessionLeaseIdentity {
  /** 是否已断连，已断连租约只保留拒收所需信息。 */
  readonly disconnected: boolean;
  /** 此会话已经分配过的实例标识，不允许回收复用。 */
  readonly usedWorkerInstances: ReadonlySet<string>;
  /** 各方向最后一个通过核验的序号。 */
  readonly lastSeq: Readonly<Partial<Record<FrameDirection, number>>>;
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
