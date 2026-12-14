import type {
  ManagedUp,
  SessionLeaseHeader,
  SessionLeaseIdentity,
  WorkerLifecycleSnapshot,
  WorkerPinReason,
} from "@omp-bot/contracts";
import type { LeasePipe, WorkerChild } from "./worker-ipc.js";

/** 进程治理只依靠可信控制面和独立操作系统写锁。 */
export interface SupervisorOptions {
  /** 已验证的受管 Bun 可执行文件。 */
  bun: string;
  /** Worker 入口文件的绝对路径。 */
  entry: string;
  /** 当前控制面的私有独占锁目录。 */
  lockDir: string;
  /** 可同时存在的 Worker 进程上限，默认三。 */
  maxActiveWorkers?: number;
  /** 前任控制面留下、尚未取得进程退出证明的全部会话。 */
  orphans?: ReadonlyMap<string, number>;
  /** 位于可执行文件和入口之间的可信启动参数。 */
  args?: string[];
  /** 查询持久化的上一位写者。 */
  writer: (id: string) => {
    /** 已持久化的最新租约纪元。 */
    leaseEpoch: number;
    /** 尚未证明退出的写者 PID。 */
    writerPid: number | null;
  };
  /** 在 Worker 获得启动授权之前持久化租约和 PID。 */
  begin: (lease: SessionLeaseIdentity, pid: number) => void;
  /** 确认退出且管道关闭后的持久化收尾与补扫。 */
  end: (lease: SessionLeaseIdentity) => void;
  /** 接收业务帧或原连接的迟到回执证据。 */
  onFrame: (frame: ManagedUp) => void;
  /** 逻辑断连时同步裁决未决操作，先于任何迟到证据。 */
  onLost: (lease: SessionLeaseIdentity) => void;
  /** 发布由控制面判定的生命周期快照。 */
  onState: (id: string, snapshot: WorkerLifecycleSnapshot) => void;
  /** 持久化通过校验的双向传输序号。 */
  watermark: (header: SessionLeaseHeader) => void;
}

/** 单个租约的进程与管道在整个退出排空期间保持绑定。 */
export interface WorkerRun {
  /** 本次启动的唯一租约。 */
  lease: SessionLeaseIdentity;
  /** 仅用于操作本控制面直接启动的子进程。 */
  child: WorkerChild;
  /** 跟踪单条真实管道的水位及原操作。 */
  pipe: LeasePipe;
  /** 仅在实际退出后解锁。 */
  release: () => void;
  /** 就绪或启动被拒绝的结果。 */
  ready: PromiseWithResolvers<SessionLeaseIdentity>;
  /** 退出且完成收尾的结果。 */
  closed: PromiseWithResolvers<void>;
  /** 由子进程与上层钉住条件合并得到的当前状态。 */
  snapshot: WorkerLifecycleSnapshot;
  /** Worker 报告的钉住条件。 */
  pins: readonly WorkerPinReason[];
  /** 上层声明还有待处理工作。 */
  busy: boolean;
  /** 最近业务活动的单调时间。 */
  lastActive: number;
  /** 最近一次有效上行的单调时间；与空闲回收时间互不影响。 */
  lastSeen: number;
  /** 活跃阶段的就绪或退出时限。 */
  timeout: NodeJS.Timeout | undefined;
  /** begin 回调是否成功。 */
  begun: boolean;
  /** 是否已围栏，不再受理该连接的业务帧。 */
  lost: boolean;
  /** 失联裁决是否成功，失败时不得接纳迟到证据。 */
  adjudicated: boolean;
  /** 启动、显式写者错误或清理异常，禁止回到可写冷态。 */
  quarantined: boolean;
  /** 操作系统的子进程退出事件已到达。 */
  exited: boolean;
}

/** 没有未确认写者及未释放锁时的正常冷态。 */
export const COLD: WorkerLifecycleSnapshot = Object.freeze({
  state: "cold",
  isolationState: "normal",
  exitConfirmed: true,
  lockReleased: true,
  pinReasons: Object.freeze([]),
});

/** 状态仅变更时才生成快照，进程自己只能提供钉住条件。 */
export function workerSnapshot(
  run: WorkerRun,
  state: WorkerLifecycleSnapshot["state"],
  force: boolean,
): WorkerLifecycleSnapshot | undefined {
  const previous = run.snapshot;
  const isolated =
    run.quarantined ||
    (run.lost &&
      (previous.state !== "draining" || previous.isolationState === "readonly_quarantined"));
  const isolationState = isolated ? "readonly_quarantined" : "normal";
  const pins = run.pins;
  const pinExtra = (run.busy || run.pipe.pending) && !pins.includes("active_async_job");
  if (
    !force &&
    previous.state === state &&
    previous.isolationState === isolationState &&
    previous.exitConfirmed === run.exited &&
    pins.length + Number(pinExtra) === previous.pinReasons.length &&
    pins.every((pin, index) => pin === previous.pinReasons[index]) &&
    (!pinExtra || previous.pinReasons.at(-1) === "active_async_job")
  )
    return undefined;
  return {
    state,
    isolationState,
    exitConfirmed: run.exited,
    lockReleased: false,
    pinReasons: pinExtra ? [...pins, "active_async_job"] : pins,
  };
}

/** 只筛选安全闲置的热槽，按最早活动顺序供回收。 */
export function idleWorkers(runs: Iterable<WorkerRun>): WorkerRun[] {
  const idle: WorkerRun[] = [];
  for (const run of runs) {
    if (run.snapshot.state === "hot" && run.snapshot.pinReasons.length === 0) idle.push(run);
  }
  return idle.sort((a, b) => a.lastActive - b.lastActive);
}

/** 向调用方区分可重试繁忙和明确只读，不暴露私有路径。 */
export function leaseFailure(code = "lease_conflict"): Error {
  const retryable = code === "lease_conflict";
  return Object.assign(
    new Error(retryable ? "Worker 正在回收或资源不足，请稍后重试" : "会话写入已隔离，仍可只读检查"),
    { code, retryable },
  );
}
