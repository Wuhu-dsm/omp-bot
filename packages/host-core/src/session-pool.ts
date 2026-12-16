import * as crypto from "node:crypto";
import * as path from "node:path";
import type {
  EventBody, HostJobRef, ModelSummary, SessionCancelJobResult, SessionCapabilitiesSnapshot,
  SessionInitParams, SessionJobInspectionResult, SessionJobsListResult, SessionListJobsParams,
  SessionPromptParams, SessionStateSnapshot, UiRequestBody, UiResponseBody,
} from "@omp-bot/protocol";
import {
  PoolCoordinationState, createInitialTabSlot, isSlotSafeToAutoSleep,
  pickLruIdleCandidate, resolveWakeInitParams, toTabDescriptor, type TabSlot,
} from "./pool-guards.ts";
import {
  executeCancelSessionJob, queryInspectSessionJob, querySessionCapabilities, querySessionJobs,
} from "./pool-queries.ts";
import { spawnManagedWorker, stopManagedWorker, type RunningWorker } from "./process-tree.ts";
import {
  HostError, type HostControlEvent, type RegisterTabInput,
  type TabDescriptor, type WorkerLaunchConfig,
} from "./types.ts";

/** 默认最大活跃 Worker 软上限。 */
const DEFAULT_MAX_ACTIVE_WORKERS = 6;
/** 默认空闲自动休眠阈值（10 分钟）。 */
const DEFAULT_IDLE_SLEEP_MS = 10 * 60 * 1000;
/** 默认空闲巡检周期（60 秒）。 */
const DEFAULT_IDLE_CHECK_INTERVAL_MS = 60 * 1000;

/**
 * 多会话 1:1 进程池：负责 deferStart、idleSleepMs、软上限 LRU 与崩溃隔离。
 */
export class SessionProcessPool {
  /** Worker 启动与内存治理配置。 */
  private readonly config: WorkerLaunchConfig;
  /** 全部已注册 Tab 槽位映射。 */
  private readonly tabs = new Map<string, TabSlot>();
  /** 写者独占锁与跨 Tab UI 路由状态。 */
  private readonly guards = new PoolCoordinationState();
  /** 控制面事件监听集合。 */
  private readonly listeners = new Set<(event: HostControlEvent) => void>();
  /** 空闲自动休眠定时器。 */
  private readonly idleTimer: ReturnType<typeof setInterval> | null;

  public constructor(config: WorkerLaunchConfig) {
    this.config = config;
    const idleSleepMs = config.idleSleepMs ?? DEFAULT_IDLE_SLEEP_MS;
    const checkMs = config.idleCheckIntervalMs ?? DEFAULT_IDLE_CHECK_INTERVAL_MS;
    if (idleSleepMs > 0) {
      this.idleTimer = setInterval(() => void this.sweepIdleTabs(idleSleepMs), checkMs);
      this.idleTimer.unref?.();
    } else {
      this.idleTimer = null;
    }
  }

  /** 注册一个新 Tab 槽位（默认 deferStart=true，不立即拉起 Worker）。 */
  public registerTab(input: RegisterTabInput): TabDescriptor {
    const tabId = input.tabId?.trim() || `tab-${crypto.randomUUID().slice(0, 8)}`;
    if (this.tabs.has(tabId)) {
      throw new HostError("COMMAND_FAILED", `Tab 已存在：${tabId}`, { tabId });
    }
    const cwd = path.resolve(input.cwd);
    const sessionPath = input.sessionPath ? path.resolve(input.sessionPath) : null;
    if (sessionPath) this.guards.claimSessionOwner(tabId, sessionPath);

    const slot = createInitialTabSlot(tabId, cwd, sessionPath);
    this.tabs.set(tabId, slot);
    const snapshot = toTabDescriptor(slot);
    this.emit({ kind: "tab_status", tabId, tab: snapshot });
    if (input.deferStart === false) void this.activateTab(tabId).catch(() => {});
    return snapshot;
  }

  /** 显式激活 Tab（若已休眠则按需拉起独立 Worker 进程并恢复会话）。 */
  public async activateTab(tabId: string): Promise<TabDescriptor> {
    const slot = this.touchTab(tabId);
    await this.ensureWorkerRunning(slot, true);
    return toTabDescriptor(slot);
  }

  /** 优雅休眠指定 Tab，彻底释放其 OS 进程与内存。 */
  public async sleepTab(tabId: string): Promise<void> {
    await this.stopSlot(this.requireTab(tabId), "asleep");
  }

  /** 关闭并销毁 Tab，释放全部进程与写者锁。 */
  public async closeTab(tabId: string): Promise<void> {
    const slot = this.tabs.get(tabId);
    if (!slot) return;
    await this.stopSlot(slot, "disposed");
    this.tabs.delete(tabId);
  }

  /** 内部统一停机流程：释放 Worker 进程、UI 归属与 F-OWN 锁并迁移至目标态。 */
  private async stopSlot(slot: TabSlot, nextStatus: "asleep" | "disposed"): Promise<void> {
    slot.stoppingExplicitly = true;
    // 关窗也可能发生在握手期间；等在途启动交接进程后再统一回收。
    if (slot.startingPromise) await Promise.allSettled([slot.startingPromise]);
    const worker = slot.worker;
    slot.worker = null;
    slot.startingPromise = null;
    slot.isStreaming = false;
    this.guards.clearTabUiOrigins(slot.tabId);
    this.guards.releaseTabSessionOwner(slot.tabId);
    try {
      if (worker) await stopManagedWorker(worker);
    } finally {
      slot.stoppingExplicitly = false;
      slot.status = nextStatus;
      this.emitTabStatus(slot);
    }
  }

  /** 返回全部已注册 Tab 的快照。 */
  public listTabs(): TabDescriptor[] {
    return Array.from(this.tabs.values(), toTabDescriptor);
  }

  /** 返回当前活跃（starting 或 ready）的 Worker 进程总数。 */
  public getActiveWorkerCount(): number {
    let count = 0;
    for (const slot of this.tabs.values()) {
      if (slot.worker || slot.startingPromise) count += 1;
    }
    return count;
  }

  /** 初始化或恢复指定 Tab 的 AgentSession（首个 await 前同步抢占 F-OWN 锁）。 */
  public async initSession(tabId: string, params: SessionInitParams): Promise<SessionStateSnapshot> {
    const slot = this.touchTab(tabId);
    const requestedPath = params.sessionPath ? path.resolve(params.sessionPath) : null;
    const prevPath = slot.sessionPath;
    if (requestedPath) this.guards.claimSessionOwner(tabId, requestedPath);

    try {
      const worker = await this.ensureWorkerRunning(slot, false);
      const state = await worker.client.call<SessionStateSnapshot>(
        "session.init",
        params as unknown as Record<string, unknown>,
      );
      slot.ephemeral = !state.sessionFile && params.ephemeral !== false;
      slot.lastInitParams = { ...params };
      this.bindSessionFile(slot, state.sessionFile);
      this.emitTabStatus(slot);
      return state;
    } catch (err) {
      if (requestedPath && requestedPath !== prevPath) {
        this.guards.releaseTabSessionOwner(tabId);
        if (prevPath) this.guards.claimSessionOwner(tabId, prevPath);
      }
      throw err;
    }
  }

  /** 向指定 Tab 发送对话提示词。 */
  public async sendPrompt(tabId: string, params: SessionPromptParams): Promise<{ /** 该轮对话是否执行完成。 */ completed: boolean }> {
    const slot = this.touchTab(tabId);
    const worker = await this.ensureWorkerRunning(slot, true);
    if (slot.ephemeral) slot.hasMemoryContent = true;
    const res = await worker.client.call<{ completed: boolean }>(
      "session.prompt",
      params as unknown as Record<string, unknown>,
    );
    slot.lastActiveAt = Date.now();
    return res;
  }

  /** 中断指定 Tab 当前流式输出。 */
  public async abortSession(tabId: string): Promise<{ /** 是否触发中断。 */ aborted: boolean }> {
    const slot = this.touchTab(tabId);
    if (!slot.worker) return { aborted: false };
    this.guards.clearTabUiOrigins(tabId);
    return slot.worker.client.call<{ aborted: boolean }>("session.abort");
  }

  /** 获取指定 Tab 的实时会话状态快照。 */
  public async getSessionState(tabId: string): Promise<SessionStateSnapshot> {
    const worker = await this.ensureWorkerRunning(this.touchTab(tabId), true);
    return worker.client.call<SessionStateSnapshot>("session.get_state");
  }

  /** 查询指定 Tab 当前可用模型摘要列表。 */
  public async listModels(tabId: string): Promise<ModelSummary[]> {
    const worker = await this.ensureWorkerRunning(this.touchTab(tabId), false);
    return worker.client.call<ModelSummary[]>("session.list_models");
  }

  /** 只读查询指定 Tab 的能力诊断快照（冷态直返未激活，不拉起 Worker、不续空闲计时）。 */
  public getSessionCapabilities(tabId: string): Promise<SessionCapabilitiesSnapshot> {
    return querySessionCapabilities(this.requireTab(tabId));
  }

  /** 只读列出指定 Tab 的后台作业列表（冷态直返未激活，不拉起 Worker、不续空闲计时）。 */
  public listSessionJobs(tabId: string, params?: SessionListJobsParams): Promise<SessionJobsListResult> {
    return querySessionJobs(this.requireTab(tabId), params);
  }

  /** 按作业引用按需查询单条作业详情（冷态直返未激活，不拉起 Worker、不续空闲计时）。 */
  public inspectSessionJob(ref: HostJobRef): Promise<SessionJobInspectionResult> {
    return queryInspectSessionJob(this.requireTab(ref.tabId), ref);
  }

  /** 按作业引用取消单条后台作业（冷态直返未激活，不拉起 Worker）。 */
  public cancelSessionJob(ref: HostJobRef): Promise<SessionCancelJobResult> {
    return executeCancelSessionJob(this.requireTab(ref.tabId), ref);
  }

  /** F-UI-ORIGIN：将 UI 交互答复精准回发给原 Tab 及原纪元 Worker。 */
  public respondUi(requestId: string, response: UiResponseBody): boolean {
    const origin = this.guards.takeUiOrigin(requestId);
    if (!origin) return false;
    const slot = this.tabs.get(origin.tabId);
    if (!slot?.worker || slot.runtimeEpoch !== origin.runtimeEpoch || slot.status !== "ready") return false;
    slot.lastActiveAt = Date.now();
    return slot.worker.client.sendUiResponse(requestId, response);
  }

  /** 订阅控制面统一事件，返回退订函数。 */
  public subscribe(listener: (event: HostControlEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 停止巡检定时器并优雅关闭全部活跃 Worker。 */
  public async dispose(): Promise<void> {
    if (this.idleTimer) clearInterval(this.idleTimer);
    await Promise.all(Array.from(this.tabs.keys(), (id) => this.closeTab(id)));
    this.guards.clearAll();
  }

  /** 确保指定 Tab 的 Worker 进程已运行；必要时按懒落盘校验恢复会话。 */
  private async ensureWorkerRunning(
    slot: TabSlot,
    autoRestoreSession: boolean,
  ): Promise<RunningWorker> {
    if (slot.worker && slot.status === "ready") return slot.worker;
    if (slot.startingPromise) return slot.startingPromise;
    const limit = this.config.maxActiveWorkers ?? DEFAULT_MAX_ACTIVE_WORKERS;
    if (limit > 0 && this.getActiveWorkerCount() >= limit) {
      const victim = pickLruIdleCandidate(this.tabs.values(), slot.tabId, this.guards);
      if (victim) await this.sleepTab(victim.tabId);
    }

    slot.runtimeEpoch += 1;
    const epoch = slot.runtimeEpoch;
    slot.status = "starting";
    this.emitTabStatus(slot);

    const startPromise = this.launchAndRestore(slot, epoch, autoRestoreSession);
    slot.startingPromise = startPromise;
    try {
      return await startPromise;
    } catch (err) {
      slot.status = "crashed";
      slot.worker = null;
      this.emitTabStatus(slot);
      throw err;
    } finally {
      if (slot.startingPromise === startPromise) {
        slot.startingPromise = null;
      }
    }
  }

  /** 拉起 Worker 并按需执行休眠唤醒后的会话恢复。 */
  private async launchAndRestore(
    slot: TabSlot,
    epoch: number,
    autoRestoreSession: boolean,
  ): Promise<RunningWorker> {
    const worker = await spawnManagedWorker({
      config: this.config,
      tabId: slot.tabId,
      cwd: slot.cwd,
      runtimeEpoch: epoch,
      onEvent: (ev) => this.handleWorkerEvent(slot, epoch, ev),
      onUiRequest: (reqId, req) => this.handleWorkerUi(slot, epoch, reqId, req),
      onUnexpectedExit: (code, reason) =>
        this.handleUnexpectedExit(slot, epoch, code, reason),
    });
    slot.worker = worker;
    slot.status = "ready";
    slot.lastActiveAt = Date.now();
    this.emitTabStatus(slot);

    if (autoRestoreSession && (slot.sessionPath || slot.lastInitParams)) {
      const params = await resolveWakeInitParams(slot, this.guards);
      const state = await worker.client.call<SessionStateSnapshot>(
        "session.init",
        params as unknown as Record<string, unknown>,
      );
      this.bindSessionFile(slot, state.sessionFile);
    }
    return worker;
  }

  /** 同步更新 Tab 的会话路径与 F-OWN 占有状态。 */
  private bindSessionFile(slot: TabSlot, sessionFile: string | null): void {
    if (sessionFile) {
      const resolved = path.resolve(sessionFile);
      this.guards.claimSessionOwner(slot.tabId, resolved);
      slot.sessionPath = resolved;
    } else {
      this.guards.releaseTabSessionOwner(slot.tabId);
      slot.sessionPath = null;
    }
  }

  /** 定时扫描并休眠超时空闲的活跃 Tab。 */
  private async sweepIdleTabs(idleSleepMs: number): Promise<void> {
    const now = Date.now();
    for (const slot of this.tabs.values()) {
      if (isSlotSafeToAutoSleep(slot, this.guards) && now - slot.lastActiveAt >= idleSleepMs) {
        await this.sleepTab(slot.tabId).catch(() => {});
      }
    }
  }

  /** 转发 Worker 实时事件并维护流式状态标记。 */
  private handleWorkerEvent(slot: TabSlot, epoch: number, event: EventBody): void {
    if (slot.runtimeEpoch !== epoch) {
      return;
    }
    // 拟题可以晚于对话结束，不应延长空闲内核的生命周期。
    if (event.type !== "session_title") slot.lastActiveAt = Date.now();
    if (event.type === "agent_start") {
      slot.isStreaming = true;
    } else if (event.type === "agent_end") {
      slot.isStreaming = false;
      this.guards.clearTabUiOrigins(slot.tabId);
    }
    this.emit({ kind: "session_event", tabId: slot.tabId, runtimeEpoch: epoch, event });
  }

  /** 登记跨 Tab UI 请求归属并向外广播。 */
  private handleWorkerUi(slot: TabSlot, epoch: number, requestId: string, request: UiRequestBody): void {
    if (slot.runtimeEpoch !== epoch) {
      return;
    }
    if (!request.fireAndForget) {
      this.guards.registerUiOrigin(requestId, slot.tabId, epoch);
    }
    this.emit({ kind: "ui_request", tabId: slot.tabId, runtimeEpoch: epoch, requestId, request });
  }

  /** 处理 Worker 意外崩溃/断连：清锁、清 UI 归属、标记 crashed 并广播事件。 */
  private handleUnexpectedExit(slot: TabSlot, epoch: number, exitCode: number | null, reason: string): void {
    if (slot.stoppingExplicitly || slot.runtimeEpoch !== epoch) {
      return;
    }
    slot.worker = null;
    slot.isStreaming = false;
    slot.status = "crashed";
    this.guards.clearTabUiOrigins(slot.tabId);
    this.guards.releaseTabSessionOwner(slot.tabId);
    this.emit({ kind: "tab_crashed", tabId: slot.tabId, runtimeEpoch: epoch, exitCode, reason });
    this.emitTabStatus(slot);
  }

  /** 获取 Tab 并刷新最近活动时间戳。 */
  private touchTab(tabId: string): TabSlot {
    const slot = this.requireTab(tabId);
    slot.lastActiveAt = Date.now();
    return slot;
  }

  /** 获取已存在的 Tab 槽位，否则抛出 TAB_NOT_FOUND。 */
  private requireTab(tabId: string): TabSlot {
    const slot = this.tabs.get(tabId);
    if (!slot || slot.status === "disposed") {
      throw new HostError("TAB_NOT_FOUND", `未找到目标 Tab：${tabId}`, { tabId });
    }
    return slot;
  }

  /** 广播单个 Tab 的状态快照变更。 */
  private emitTabStatus(slot: TabSlot): void {
    this.emit({ kind: "tab_status", tabId: slot.tabId, tab: toTabDescriptor(slot) });
  }

  /** 广播控制面事件（单个监听器异常不中断其他监听器）。 */
  private emit(event: HostControlEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // 隔离消费端回调异常
      }
    }
  }
}
