import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type {
  ExtensionUIResponseContext,
  ManagedSession,
  SessionLeaseIdentity,
  WorkerLifecycleSnapshot,
} from "@omp-bot/contracts";
import type { SupervisorOptions, WorkerRun } from "./supervisor-state.js";
import { COLD, idleWorkers, leaseFailure, workerSnapshot } from "./supervisor-state.js";
import { hasWorkerHeadroom, idleExpired, readWorkerHeadroom } from "./worker-admission.js";
import type { DownBody, WorkerChild } from "./worker-ipc.js";
import { LeasePipe, spawnWorker } from "./worker-ipc.js";
import { armWorkerStop, heartbeat, watchWorker } from "./worker-process.js";
import { acquireLock, isConfirmedDead } from "./writer-lock.js";

export type { SupervisorOptions } from "./supervisor-state.js";
export type { DownBody } from "./worker-ipc.js";
export { acquireLock, isConfirmedDead } from "./writer-lock.js";

const HEARTBEAT_MS = 2_000;

/** 按会话串行授予写权；退出、管道关闭、补扫与解锁均满足后才腾出写权。 */
export class Supervisor {
  readonly #runs = new Map<string, WorkerRun>();
  readonly #isolated = new Map<string, WorkerLifecycleSnapshot>();
  readonly #permanent = new Set<string>();
  readonly #timer: NodeJS.Timeout;
  readonly #limit: number;
  #closing = false;

  public constructor(private readonly options: SupervisorOptions) {
    this.#limit = options.maxActiveWorkers ?? 3;
    if (!Number.isSafeInteger(this.#limit) || this.#limit < 1) {
      throw new RangeError("Worker 并发上限必须是正整数");
    }
    mkdirSync(options.lockDir, { recursive: true });
    this.#timer = setInterval(() => this.#tick(), HEARTBEAT_MS).unref();
  }

  /** 复用就绪写者或请求独占启动；启动中、排空中同样占用进程槽。 */
  async acquire(session: ManagedSession): Promise<SessionLeaseIdentity> {
    const id = session.sessionId;
    if (this.#closing) throw leaseFailure();
    const existing = this.#runs.get(id);
    if (
      this.snapshot(id).isolationState === "readonly_quarantined" &&
      (existing || this.#permanent.has(id))
    ) {
      throw leaseFailure("session_readonly_quarantined");
    }
    if (existing) {
      if (existing.snapshot.state === "draining") throw leaseFailure();
      existing.lastActive = performance.now();
      return existing.ready.promise;
    }
    const persisted = this.options.writer(id);
    if (persisted.writerPid !== null && !isConfirmedDead(persisted.writerPid)) {
      this.#isolate(id, false);
      throw leaseFailure("session_readonly_quarantined");
    }
    let starting = 0;
    for (const run of this.#runs.values()) if (run.snapshot.state === "starting") starting++;
    if (
      this.size >= this.#limit ||
      !hasWorkerHeadroom(readWorkerHeadroom(), process.platform === "win32", starting)
    ) {
      const oldest = idleWorkers(this.#runs.values())[0];
      if (oldest) this.drain(oldest.lease.sessionId);
      throw leaseFailure();
    }
    return this.#start(session, {
      sessionId: id,
      leaseEpoch: persisted.leaseEpoch + 1,
      workerInstanceId: randomUUID(),
    });
  }

  /** 仅返回当前可派发命令的热租约。 */
  current(id: string): SessionLeaseIdentity | undefined {
    const run = this.#runs.get(id);
    return run?.snapshot.state === "hot" && !run.lost && !run.exited ? run.lease : undefined;
  }

  /** 不信任 Worker 声明的退出或写锁状态。 */
  snapshot(id: string): WorkerLifecycleSnapshot {
    return this.#runs.get(id)?.snapshot ?? this.#isolated.get(id) ?? COLD;
  }

  /** 派发到当前热租约，未知的写入结果须进入失联裁决。 */
  send(lease: SessionLeaseIdentity, body: DownBody, context?: ExtensionUIResponseContext): void {
    const run = this.#runs.get(lease.sessionId);
    if (
      !run ||
      !this.current(lease.sessionId) ||
      run.lease.leaseEpoch !== lease.leaseEpoch ||
      run.lease.workerInstanceId !== lease.workerInstanceId
    ) {
      throw leaseFailure();
    }
    if (body.type === "initialize" || body.type === "heartbeat" || body.type === "drain_request") {
      throw new Error("租约控制帧只能由进程治理发送");
    }
    try {
      run.pipe.send(run.child.stdin, body, context);
      run.lastActive = performance.now();
      this.#publish(run, "hot");
    } catch {
      this.#lose(run);
      throw leaseFailure();
    }
  }

  /** 上层待处理工作与 Worker 的钉住条件取并集。 */
  pin(id: string, busy: boolean): void {
    const run = this.#runs.get(id);
    if (!run || run.lost || run.busy === busy) return;
    run.busy = busy;
    run.lastActive = performance.now();
    this.#publish(run, run.snapshot.state);
    this.#trim();
  }

  /** 普通回收只能关闭已就绪且未被钉住的 Worker。 */
  drain(id: string): void {
    const run = this.#runs.get(id);
    if (run?.snapshot.state === "hot" && run.snapshot.pinReasons.length === 0)
      this.#stop(run, "idle");
  }

  /** 停止准入并等待所有自有子进程退出及管道关闭。 */
  async close(): Promise<void> {
    this.#closing = true;
    clearInterval(this.#timer);
    const running = [...this.#runs.values()];
    for (const run of running) {
      if (run.snapshot.state === "hot") this.#stop(run, "shutdown");
      else if (run.snapshot.state === "starting") this.#lose(run);
    }
    await Promise.all(running.map((run) => run.closed.promise));
  }

  /** 当前进程槽数，尚在排空的进程仍计入。 */
  get size(): number {
    return this.#runs.size + (this.options.orphans?.size ?? 0);
  }

  #start(session: ManagedSession, lease: SessionLeaseIdentity): Promise<SessionLeaseIdentity> {
    const id = lease.sessionId;
    const pipe = new LeasePipe(lease, this.options.watermark);
    let release: (() => void) | undefined;
    let child: WorkerChild;
    try {
      const key = createHash("sha256").update(id).digest("hex");
      release = acquireLock(join(this.options.lockDir, `${key}.sqlite`));
      child = spawnWorker(this.options.bun, this.options.args ?? [], this.options.entry, session);
    } catch {
      let lockReleased = false;
      try {
        release?.();
        lockReleased = release !== undefined;
      } catch {
        // 无法证明解锁时保持隔离，不重试这个锁。
      }
      this.#isolate(id, lockReleased, release !== undefined);
      throw leaseFailure("session_readonly_quarantined");
    }
    const run: WorkerRun = {
      lease,
      child,
      pipe,
      release,
      ready: Promise.withResolvers(),
      closed: Promise.withResolvers(),
      snapshot: { ...COLD, state: "starting", exitConfirmed: false, lockReleased: false },
      timeout: undefined,
      lastActive: performance.now(),
      lastSeen: performance.now(),
      pins: [],
      busy: false,
      begun: false,
      lost: false,
      adjudicated: false,
      quarantined: false,
      exited: false,
    };
    this.#isolated.delete(id);
    this.#runs.set(id, run);
    watchWorker(
      run,
      (value) => this.#receive(run, value),
      (failure) => this.#lose(run, failure),
      () => this.#finish(run),
    );
    this.#publish(run, "starting", true);
    try {
      if (!run.lost && child.pid !== undefined) {
        this.options.begin(lease, child.pid);
        run.begun = true;
        pipe.send(child.stdin, { type: "initialize", session });
      }
    } catch {
      this.#lose(run, leaseFailure("session_readonly_quarantined"));
    }
    return run.ready.promise;
  }

  #receive(run: WorkerRun, value: unknown): void {
    try {
      const frame = run.begun ? run.pipe.receive(value) : undefined;
      if (!frame) {
        this.#lose(run);
        return;
      }
      run.lastSeen = performance.now();
      if (frame.type === "operation_outcome") {
        const id = frame.outcome.operationId;
        if (!run.pipe.hasOperation(id)) {
          this.#lose(run);
          return;
        }
        if (!run.lost || run.adjudicated) {
          this.options.onFrame(frame);
          run.pipe.finishOperation(id);
          if (!run.lost) this.#active(run);
        }
        return;
      }
      if (run.lost) return;
      if (run.snapshot.state === "starting" && frame.type === "startup_failed") {
        run.quarantined = true;
        this.#publish(run, "starting");
        try {
          if (!run.lost) this.options.onFrame(frame);
        } finally {
          this.#lose(run, leaseFailure(frame.code));
        }
        return;
      }
      if (run.snapshot.state === "starting" && frame.type === "ready") {
        if (run.exited || run.child.stdin.destroyed) return;
        this.options.onFrame(frame);
        if (run.lost) return;
        clearTimeout(run.timeout);
        run.lastActive = performance.now();
        this.#publish(run, "hot");
        if (!run.lost) run.ready.resolve(run.lease);
        this.#trim();
        return;
      }
      if (
        run.snapshot.state === "starting" ||
        frame.type === "ready" ||
        frame.type === "startup_failed"
      ) {
        this.#lose(run);
        return;
      }
      if (frame.type === "worker_state") {
        if (frame.snapshot.isolationState === "readonly_quarantined") {
          this.#lose(run, leaseFailure("session_readonly_quarantined"));
          return;
        }
        const pins = frame.snapshot.pinReasons;
        if (pins.length !== run.pins.length || pins.some((pin, index) => pin !== run.pins[index])) {
          run.pins = pins;
          this.#active(run);
        }
      } else {
        run.lastActive = performance.now();
      }
      if (!run.lost) this.options.onFrame(frame);
    } catch {
      this.#lose(run);
    }
  }

  #active(run: WorkerRun): void {
    run.lastActive = performance.now();
    this.#publish(run, run.snapshot.state);
    this.#trim();
  }

  #lose(run: WorkerRun, failure?: Error): void {
    run.quarantined ||= failure !== undefined;
    if (!run.lost) {
      run.lost = true;
      this.#publish(run, "draining");
      try {
        this.options.onLost(run.lease);
        run.adjudicated = true;
      } catch {
        run.quarantined = true;
      }
      run.ready.reject(
        failure ??
          (run.quarantined ? leaseFailure("session_readonly_quarantined") : leaseFailure()),
      );
      run.child.stdin.destroy();
      armWorkerStop(run, () => this.#lose(run));
    }
    this.#publish(run, "draining");
  }

  #stop(run: WorkerRun, reason: "idle" | "shutdown"): void {
    this.#publish(run, "draining");
    if (run.lost) return;
    try {
      run.pipe.send(run.child.stdin, { type: "drain_request", reason });
      armWorkerStop(run, () => this.#lose(run));
    } catch {
      this.#lose(run);
    }
  }

  #finish(run: WorkerRun): void {
    clearTimeout(run.timeout);
    if (!run.exited && run.child.pid !== undefined && !isConfirmedDead(run.child.pid)) {
      this.#lose(run, leaseFailure("session_readonly_quarantined"));
      return;
    }
    run.exited = true;
    this.#lose(run);
    try {
      if (run.begun) this.options.end(run.lease);
    } catch {
      run.quarantined = true;
    }
    let lockReleased = false;
    try {
      run.release();
      lockReleased = true;
    } catch {
      run.quarantined = true;
    }
    const id = run.lease.sessionId;
    this.#runs.delete(id);
    try {
      if (run.quarantined) this.#isolate(id, lockReleased, true);
      else this.options.onState(id, COLD);
    } catch {
      this.#permanent.add(id);
      this.#isolated.set(id, {
        ...COLD,
        state: "draining",
        isolationState: "readonly_quarantined",
        lockReleased,
      });
    } finally {
      run.closed.resolve();
    }
  }

  #publish(run: WorkerRun, state: WorkerLifecycleSnapshot["state"], force = false): void {
    const snapshot = workerSnapshot(run, state, force);
    if (!snapshot) return;
    run.snapshot = snapshot;
    try {
      this.options.onState(run.lease.sessionId, run.snapshot);
    } catch {
      if (!run.quarantined) this.#lose(run, leaseFailure("session_readonly_quarantined"));
    }
  }

  #isolate(id: string, lockReleased: boolean, permanent = false): void {
    const snapshot: WorkerLifecycleSnapshot = {
      ...COLD,
      state: "draining",
      isolationState: "readonly_quarantined",
      exitConfirmed: permanent,
      lockReleased,
    };
    if (permanent) this.#permanent.add(id);
    this.#isolated.set(id, snapshot);
    this.options.onState(id, snapshot);
  }

  #trim(): void {
    const idle = idleWorkers(this.#runs.values());
    const latest = idle.pop();
    for (const run of idle) this.drain(run.lease.sessionId);
    if (latest && idleExpired(latest.lastActive, performance.now()))
      this.drain(latest.lease.sessionId);
  }

  #tick(): void {
    this.#trim();
    for (const run of this.#runs.values()) {
      if (!heartbeat(run)) this.#lose(run);
    }
  }
}
