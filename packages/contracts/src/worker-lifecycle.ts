import type { ContractValidationError, ValidationResult } from "./validators.js";
import { fail, isArrayOf, isRecord, ok } from "./validators.js";

const states = Object.freeze(["cold", "starting", "hot", "draining"] as const);
/** Worker 的四种主状态。 */
export type WorkerLifecycleState = (typeof states)[number];
/** 独立于主状态的写权限状态。 */
export type WorkerIsolationState = "normal" | "readonly_quarantined";

/** 阻止空闲回收的全部原因。 */
export const WORKER_PIN_REASONS = Object.freeze([
  "streaming",
  "queued_input",
  "active_subagent",
  "parked_subagent",
  "active_async_job",
  "awaiting_human_ui",
  "paused_session",
  "active_loop_controller",
  "retry_backoff",
  "ephemeral_state",
] as const);

/** 阻止空闲回收的单项原因。 */
export type WorkerPinReason = (typeof WORKER_PIN_REASONS)[number];

/** 供控制面判定生命周期和写权限的状态快照。 */
export interface WorkerLifecycleSnapshot {
  /** Worker 当前的主状态。 */
  readonly state: WorkerLifecycleState;
  /** 操作系统是否已确认 Worker 退出。 */
  readonly exitConfirmed: boolean;
  /** 会话写锁是否已安全释放。 */
  readonly lockReleased: boolean;
  /** 会话当前是否允许写入。 */
  readonly isolationState: WorkerIsolationState;
  /** 当前阻止空闲回收的全部原因。 */
  readonly pinReasons: readonly WorkerPinReason[];
}

/** 导致迁移的触发条件。 */
export type WorkerTransitionCause = "idle" | "forced" | "crash" | "dispose_failed";

/** 拒绝迁移时仍需由控制面应用的保守状态。 */
export interface WorkerTransitionError extends ContractValidationError {
  /** 拒绝迁移后保留的快照，包含必要的只读隔离。 */
  readonly snapshot: WorkerLifecycleSnapshot;
}

/** 检查写权限状态。 */
export function isWorkerIsolationState(value: unknown): value is WorkerIsolationState {
  return value === "normal" || value === "readonly_quarantined";
}

/** 校验对外发布的 Worker 状态。 */
export function validateWorkerLifecycleSnapshot(
  value: unknown,
): ValidationResult<WorkerLifecycleSnapshot> {
  return isRecord(value) &&
    states.some((state) => state === value.state) &&
    typeof value.exitConfirmed === "boolean" &&
    typeof value.lockReleased === "boolean" &&
    isWorkerIsolationState(value.isolationState) &&
    isArrayOf(value.pinReasons, (reason) => WORKER_PIN_REASONS.some((entry) => entry === reason)) &&
    (value.state !== "cold" || (value.exitConfirmed && value.lockReleased))
    ? ok(value as unknown as WorkerLifecycleSnapshot)
    : fail("invalid_payload", "Worker 状态快照无效");
}

const allowedTransitions: Readonly<Record<WorkerLifecycleState, readonly WorkerLifecycleState[]>> =
  {
    cold: ["starting"],
    starting: ["hot", "draining"],
    hot: ["draining"],
    draining: ["cold"],
  };

/** 校验迁移；异常退出或清理失败时返回只读隔离状态，不重授写权。 */
export function validateWorkerTransition(
  current: WorkerLifecycleSnapshot,
  next: WorkerLifecycleSnapshot,
  cause: WorkerTransitionCause = "idle",
): ValidationResult<WorkerLifecycleSnapshot, WorkerTransitionError> {
  const released = next.exitConfirmed && next.lockReleased;
  const quarantine =
    cause === "dispose_failed" ||
    ((cause === "crash" ||
      cause === "forced" ||
      current.isolationState === "readonly_quarantined") &&
      !released) ||
    (current.state === "draining" && next.state === "cold" && !released);
  if (!allowedTransitions[current.state].includes(next.state)) {
    return reject("invalid_worker_transition", "Worker 状态迁移不允许", current, quarantine);
  }
  if (current.state === "hot" && cause === "idle" && current.pinReasons.length > 0) {
    return reject("worker_pinned", "Worker 仍有待处理工作，不能空闲回收", current, quarantine);
  }
  if ((next.state === "cold" && !released) || (quarantine && next.state !== "draining")) {
    return reject("worker_exit_unconfirmed", "退出与写锁释放尚未确认", current, true);
  }
  if (current.state === "cold" && current.isolationState === "readonly_quarantined") {
    return reject("session_readonly_quarantined", "会话处于只读隔离状态", current, true);
  }
  return ok(quarantine ? { ...next, isolationState: "readonly_quarantined" } : next);
}

function reject(
  code: ContractValidationError["code"],
  message: string,
  snapshot: WorkerLifecycleSnapshot,
  quarantine: boolean,
): ValidationResult<never, WorkerTransitionError> {
  return {
    ok: false,
    error: {
      code,
      message,
      snapshot: quarantine ? { ...snapshot, isolationState: "readonly_quarantined" } : snapshot,
    },
  };
}
