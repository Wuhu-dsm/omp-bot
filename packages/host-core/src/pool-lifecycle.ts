/** 会话进程生命周期事务：开机、条件休眠、显式关闭与异常回收。 */
import * as path from "node:path";
import type { ComputerPreferences, EventBody, RuntimeSleepIfIdleResult, SessionInitParams, SessionStateSnapshot, UiRequestBody } from "@omp-bot/protocol";
import {
  applySessionState, applySummaries, getSleepBlocker, recordWorkerEvent,
  isSlotSafeToAutoSleep, resolveWakeInitParams, toTabDescriptor, type PoolCoordinationState, type TabSlot,
} from "./pool-guards.ts";
import { reapManagedWorker, spawnManagedWorker, stopManagedWorker, type RunningWorker } from "./process-tree.ts";
import { HostError, type HostControlEvent, type WorkerLaunchConfig } from "./types.ts";

/** 显式关闭可以取消尚未裁决的休眠，不等待冻结条件解除。 */
const CLOSE_DURING_SLEEP_MS = 3_000;

/** 等待正在进行的休眠；Worker 若判忙，继续使用原进程与路由。 */
export function waitForSleepDecision(slot: TabSlot): Promise<void> {
  return waitForSleepDecisionAfter(slot.sleeping);
}

async function waitForSleepDecisionAfter(sleeping: Promise<void> | null): Promise<void> {
  try {
    await sleeping;
  } catch (err) {
    if (!(err instanceof HostError) || err.code !== "TAB_BUSY") throw err;
  }
}

/** 同步应用 session.init/get_state 返回的权威快照，保持结果帧和事件帧顺序。 */
export function callSessionState(
  slot: TabSlot, worker: RunningWorker, command: "session.init" | "session.get_state", params?: SessionInitParams,
): Promise<SessionStateSnapshot> {
  return worker.client.call<SessionStateSnapshot>(command, params as unknown as Record<string, unknown> | undefined,
    undefined, (state) => { if (slot.worker === worker && !slot.closing) applySessionState(slot, state); });
}

/** 绑定最终会话文件，成功提交后才释放旧写者锁。 */
export function bindSessionFile(
  slot: TabSlot, guards: PoolCoordinationState, sessionFile: string | null, hasQueuedInit = false,
): void {
  const resolved = sessionFile ? path.resolve(sessionFile) : null;
  if (resolved) guards.claimSessionOwner(slot.tabId, resolved);
  // 恢复时可能已有显式 init 持有新路径的预约；交由该 init 提交或回滚。
  if (!hasQueuedInit) guards.releaseTabSessionOwner(slot.tabId, resolved);
  slot.sessionPath = resolved;
}

/** 单个 Tab 的 Worker 启动、休眠、退出屏障及跨纪元事件路由。 */
export class PoolLifecycle {
  /** Worker 启动和模式配置。 */
  private readonly config: WorkerLaunchConfig;
  /** 跨 Tab 写者与交互协调。 */
  private readonly guards: PoolCoordinationState;
  /** 启动前按软上限回收空闲候选。 */
  private readonly makeRoom: (slot: TabSlot) => Promise<void> | undefined;
  /** 发布生命周期和实时事件。 */
  private readonly emit: (event: HostControlEvent) => void;

  public constructor(
    config: WorkerLaunchConfig, guards: PoolCoordinationState,
    makeRoom: (slot: TabSlot) => Promise<void> | undefined, emit: (event: HostControlEvent) => void,
  ) {
    this.config = config;
    this.guards = guards;
    this.makeRoom = makeRoom;
    this.emit = emit;
  }

  private computer?: ComputerPreferences;

  /** 只从主进程偏好取值。初始化与更改并发时，以初始化完成时的最新选择为准。 */
  public async initialize(slot: TabSlot, worker: RunningWorker, params: SessionInitParams) {
    const computer = this.computer;
    const state = await callSessionState(slot, worker, "session.init", { ...params, computer });
    if (this.computer && this.computer !== computer) await worker.client.call("session.set_computer", { ...this.computer });
    return state;
  }

  /** 运行中的 Eval 也能收到撤权；休眠若被拒绝，须继续通知仍活跃的原进程。 */
  public async setComputer(value: ComputerPreferences, tabs: Iterable<TabSlot>): Promise<void> {
    if (!this.config.requireS2) return;
    this.computer = value;
    const pending: Promise<void>[] = [];
    for (const slot of tabs) {
      if (!slot.worker || slot.closing) continue;
      pending.push(this.updateComputer(slot, value));
    }
    await Promise.all(pending);
  }

  private async updateComputer(slot: TabSlot, value: ComputerPreferences) {
    if (slot.sleeping) await waitForSleepDecision(slot);
    if (this.computer !== value || !slot.worker || slot.closing || slot.status !== "ready") return;
    await slot.worker.client.call("session.set_computer", { ...value });
  }

  /** 确保 Worker 已开机且会话恢复已结束；每个槽位共用一个启动事务。 */
  public getWorker(slot: TabSlot, restore: boolean): Promise<RunningWorker> {
    if (slot.startingPromise) return slot.startingPromise;
    if (slot.worker && slot.status === "ready") return Promise.resolve(slot.worker);
    const start = Promise.resolve().then(() => this.launch(slot, restore));
    slot.startingPromise = start.finally(() => { slot.startingPromise = null; });
    return slot.startingPromise;
  }

  /** 休眠共用一个裁决；仅纯 M1 走旧停机策略。 */
  public async sleep(slot: TabSlot): Promise<void> {
    if (slot.sleeping) return slot.sleeping;
    const candidate = this.config.requireS15 === true;
    const blocker = getSleepBlocker(slot, this.guards, candidate);
    if (blocker) throw this.busy(slot, [blocker]);
    if (!slot.worker) {
      this.finish(slot, "asleep");
      return;
    }
    slot.sleeping = this.sleepWorker(slot, slot.worker, candidate).finally(() => {
      slot.sleeping = null;
      const exit = slot.deferredExit;
      if (exit && !slot.closing) this.retire(slot, exit.exitCode, exit.reason);
    });
    return slot.sleeping;
  }

  /** 仅在空闲时按原休眠协议回收旧插件进程；忙碌状态由后一轮活动再次裁决。 */
  public recycleProviders(slot: TabSlot): Promise<void> | undefined {
    if (slot.workerTrustedProviders === slot.trustedProviders ||
        !isSlotSafeToAutoSleep(slot, this.guards, this.config.requireS15 === true)) return;
    return waitForSleepDecisionAfter(this.sleep(slot));
  }

  /** 明确关闭阻止新派发，等待启动或休眠裁决后统一收尾。 */
  public close(slot: TabSlot): Promise<void> {
    slot.closing ??= Promise.resolve().then(async () => {
      // 初始化期间的交互不再接收答复；先关闭原管道，不反等初始化命令结束。
      const startingWorker = slot.startingPromise && slot.worker;
      if (startingWorker) await stopManagedWorker(startingWorker);
      await slot.startingPromise?.catch(() => {});
      if (slot.sleeping && slot.worker?.client.connected) {
        const client = slot.worker.client;
        await client.call("runtime.shutdown", undefined, CLOSE_DURING_SLEEP_MS).catch(() => {});
        client.close();
      }
      await slot.sleeping?.catch(() => {});
      await slot.retiring?.catch(() => {});
      if (slot.worker && slot.worker !== startingWorker) await stopManagedWorker(slot.worker);
      this.finish(slot, "disposed");
    });
    return slot.closing;
  }

  private async launch(slot: TabSlot, restore: boolean): Promise<RunningWorker> {
    const epoch = ++slot.runtimeEpoch;
    slot.workerTrustedProviders = slot.trustedProviders;
    slot.workerModelRevision = slot.modelRevision;
    slot.status = "starting";
    if (!slot.closing) this.emitStatus(slot);
    try {
      if (restore && slot.sessionPath) this.guards.claimSessionOwner(slot.tabId, slot.sessionPath);
      await this.makeRoom(slot);
      const worker = await spawnManagedWorker({
        config: this.config,
        tabId: slot.tabId,
        cwd: slot.cwd,
        runtimeEpoch: epoch,
        onEvent: (event) => this.onEvent(slot, epoch, event),
        onUiRequest: (id, request) => this.onUi(slot, epoch, id, request),
        onUnexpectedExit: (exitCode, reason) => this.onExit(slot, epoch, exitCode, reason),
      });
      slot.worker = worker;
      if (slot.closing) return worker;
      if (restore && (slot.sessionPath || slot.lastInitParams)) {
        const params = await resolveWakeInitParams(slot, this.guards);
        if (slot.closing) return worker;
        const state = await this.initialize(slot, worker, params);
        if (slot.closing) return worker;
        bindSessionFile(slot, this.guards, state.sessionFile, slot.initializing);
      } else if (this.config.requireS15) {
        await callSessionState(slot, worker, "session.get_state");
      }
      if (slot.closing) return worker;
      if (!worker.client.connected) {
        throw new HostError("WORKER_DISCONNECTED", "Worker 初始化时断开连接", { tabId: slot.tabId, runtimeEpoch: epoch });
      }
      slot.status = "ready";
      slot.lastActiveAt = Date.now();
      this.emitStatus(slot);
      return worker;
    } catch (err) {
      if (!slot.closing) {
        if (slot.worker) await stopManagedWorker(slot.worker);
        this.finish(slot, "crashed");
      }
      throw err;
    }
  }

  private async sleepWorker(slot: TabSlot, worker: RunningWorker, candidate: boolean): Promise<void> {
    if (candidate) {
      const decision = await worker.client.call<RuntimeSleepIfIdleResult>("runtime.sleep_if_idle", {
        expectedRuntimeEpoch: slot.runtimeEpoch,
      }, 0, (data) => applySummaries(slot, data));
      if (decision.outcome === "busy") throw this.busy(slot, decision.reasons);
      if (decision.outcome !== "sleeping") {
        throw new HostError("COMMAND_FAILED", "Worker 返回了无效的休眠裁决", { tabId: slot.tabId, runtimeEpoch: slot.runtimeEpoch });
      }
      await reapManagedWorker(worker);
    } else {
      await stopManagedWorker(worker);
    }
    this.finish(slot, "asleep");
  }

  private onEvent(slot: TabSlot, epoch: number, event: EventBody): void {
    if (slot.runtimeEpoch !== epoch || !slot.worker || slot.status === "crashed" || slot.closing) return;
    recordWorkerEvent(slot, event, this.guards);
    this.emit({ kind: "session_event", tabId: slot.tabId, runtimeEpoch: epoch, event });
    if (event.type === "agent_end" || event.type === "jobs_changed" || event.type === "services_changed") {
      void this.recycleProviders(slot)?.catch(() => {});
    }
  }

  private onUi(slot: TabSlot, epoch: number, requestId: string, request: UiRequestBody): void {
    if (slot.runtimeEpoch !== epoch || !slot.worker || slot.status === "crashed" || slot.closing) return;
    if (!request.fireAndForget) {
      const independentOfTurn = request.method === "schedule_return" || Boolean(request.meta?.advisor);
      this.guards.registerUiOrigin(requestId, slot.tabId, epoch, independentOfTurn);
    }
    this.emit({ kind: "ui_request", tabId: slot.tabId, runtimeEpoch: epoch, requestId, request });
  }

  private onExit(slot: TabSlot, epoch: number, exitCode: number | null, reason: string): void {
    if (slot.runtimeEpoch !== epoch || !slot.worker || slot.closing || slot.status !== "ready") return;
    if (slot.sleeping) {
      // 同一批读到休眠成功回执及 EOF 时，先保留回执的裁决权。
      slot.deferredExit = { exitCode, reason };
      return;
    }
    this.retire(slot, exitCode, reason);
  }

  private retire(slot: TabSlot, exitCode: number | null, reason: string): void {
    const worker = slot.worker!;
    slot.status = "crashed";
    slot.isStreaming = false;
    slot.sessionInstanceId = null;
    slot.advisors = undefined;
    this.guards.clearTabUiOrigins(slot.tabId);
    const epoch = slot.runtimeEpoch;
    slot.retiring = reapManagedWorker(worker).then(() => {
      slot.retiring = null;
      this.finish(slot, "crashed");
    });
    void slot.retiring.catch(() => {});
    this.emit({ kind: "tab_crashed", tabId: slot.tabId, runtimeEpoch: epoch, exitCode, reason });
    this.emitStatus(slot);
  }

  private finish(slot: TabSlot, status: "asleep" | "disposed" | "crashed"): void {
    slot.worker = null;
    slot.isStreaming = false;
    slot.hasMemoryContent = false;
    slot.previewAnchor = undefined;
    slot.sessionInstanceId = null;
    slot.jobs = undefined;
    slot.services = undefined;
    slot.advisors = undefined;
    slot.agentPaused = false;
    slot.activeTerminals?.clear();
    slot.deferredExit = null;
    this.guards.clearTabUiOrigins(slot.tabId);
    this.guards.releaseTabSessionOwner(slot.tabId);
    slot.status = status;
    if (status === "disposed") slot.schedule = undefined;
    if (!slot.closing || status === "disposed") this.emitStatus(slot);
  }

  private busy(slot: TabSlot, reasons?: readonly string[]): HostError {
    const detail = reasons?.length ? `（${reasons.join("、")}）` : "";
    return new HostError("TAB_BUSY", `会话尚不能休眠${detail}`, { tabId: slot.tabId, runtimeEpoch: slot.runtimeEpoch });
  }

  private emitStatus(slot: TabSlot): void {
    this.emit({ kind: "tab_status", tabId: slot.tabId, tab: toTabDescriptor(slot) });
  }
}
