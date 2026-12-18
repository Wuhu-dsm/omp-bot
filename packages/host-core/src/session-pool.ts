import * as crypto from "node:crypto";
import * as path from "node:path";
import { isSubagentCommand, PROMPT_EDIT_CAPABILITY, type SubagentCommand } from "@omp-bot/protocol";
import type {
  AdvisorReloadRequest, ComputerPreferences, ContextPreviewPage, ContextPreviewQuery, GoalModeSnapshot, HostJobRef, ModelSummary,
  PauseModeSnapshot, PlanModeSnapshot, PreciseModeSnapshot, ScheduleSnapshot, SessionCancelJobResult,
  SessionCapabilitiesSnapshot, SessionCloneBranchParams, SessionCloneBranchResult, SessionGoalActionParams,
  ServiceDirectory, ServiceItem, ServiceStopResult, SessionInitParams, SessionJobInspectionResult,
  SessionJobsListResult, SessionListJobsParams, SessionPauseSetParams, SessionPlanEnterParams,
  SessionPlanReviewResolveParams, SessionPlanReviewResolveResult, SessionPlanSaveParams, SessionPlanSaveResult,
  SessionPlanUpdateDraftParams, SessionPlanUpdateDraftResult, SessionPreciseToggleParams, SessionPromptParams,
  SessionReadServiceLogsParams, SessionReadServiceLogsResult, SessionScheduleAddParams, SessionScheduleAddResult,
  SessionScheduleCancelParams, SessionScheduleCancelResult, SessionScheduleRunNowParams, SessionScheduleRunNowResult,
  SessionStateSnapshot, TerminalKillParams, TerminalResizeParams, TerminalWriteParams, UiResponseBody,
} from "@omp-bot/protocol";
import { readLiveContextPreview } from "./context-preview.ts";
import { applyLiveAdvisors } from "./pool-advisors.ts";
import {
  PoolCoordinationState, createInitialTabSlot, isSlotSafeToAutoSleep, lruIdleCandidates,
  toTabDescriptor, type TabSlot,
} from "./pool-guards.ts";
import { bindSessionFile, callSessionState, PoolLifecycle, waitForSleepDecision } from "./pool-lifecycle.ts";
import { executePlanEnter, executePlanExit, executePlanReviewResolve, executePlanSave, executePlanUpdateDraft } from "./pool-plan.ts";
import { PoolScheduleManager } from "./pool-schedule.ts";
import { executeTerminalKill, executeTerminalResize, executeTerminalWrite, queryProjectServiceLogs } from "./pool-terminal.ts";
import {
  executeGoalAction, executePauseSet, executePreciseToggle, executeScheduleAdd,
  executeScheduleCancel, executeScheduleList, executeScheduleRunNow,
} from "./pool-workflow.ts";
import {
  executeCancelSessionJob, executeCloneBranch, executeStopService, queryInspectSessionJob, queryProjectServices,
  querySessionCapabilities, querySessionJobs,
} from "./pool-queries.ts";
import { normalizeLockPath, type RunningWorker } from "./process-tree.ts";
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
  /** 本次启动按工作区确认的插件路径。 */
  private readonly trustedWorkspaces = new Map<string, string[]>();
  /** 写者独占锁与跨 Tab UI 路由状态。 */
  private readonly guards = new PoolCoordinationState();
  /** Worker 生命周期与跨纪元回源。 */
  private readonly lifecycle: PoolLifecycle;
  /** 控制面事件监听集合。 */
  private readonly listeners = new Set<(event: HostControlEvent) => void>();
  /** 空闲自动休眠定时器。 */
  private readonly idleTimer?: ReturnType<typeof setInterval>;
  /** 跨休眠定时提示唤醒闹钟管理器。 */
  private readonly schedules: PoolScheduleManager;

  public constructor(config: WorkerLaunchConfig) {
    this.config = { ...config, requireS15: config.requireS2 || config.requireS15 !== false };
    this.schedules = new PoolScheduleManager(async (tabId) => {
      const slot = this.tabs.get(tabId);
      if (!slot || slot.closing || slot.agentPaused || slot.status !== "asleep") return;
      await this.runTabOperation(tabId, async (s) => {
        if (s.status === "asleep" && !s.agentPaused) await this.getModelWorker(s, true);
      }, true, true);
    });
    this.lifecycle = new PoolLifecycle(this.config, this.guards, (slot) => {
      const limit = config.maxActiveWorkers ?? DEFAULT_MAX_ACTIVE_WORKERS;
      if (limit > 0 && this.getActiveWorkerCount() > limit) return this.makeRoom(slot);
    }, (event) => this.emit(event));
    const idleSleepMs = config.idleSleepMs ?? DEFAULT_IDLE_SLEEP_MS;
    const checkMs = config.idleCheckIntervalMs ?? DEFAULT_IDLE_CHECK_INTERVAL_MS;
    if (idleSleepMs > 0) {
      this.idleTimer = setInterval(() => void this.sweepIdleTabs(idleSleepMs), checkMs);
      this.idleTimer.unref?.();
    }
  }

  /** 注册一个新 Tab 槽位（默认 deferStart=true，不立即拉起 Worker）。 */
  public registerTab(input: RegisterTabInput): TabDescriptor {
    const tabId = input.tabId?.trim() || `tab-${crypto.randomUUID().slice(0, 8)}`;
    if (this.tabs.has(tabId)) throw new HostError("COMMAND_FAILED", `Tab 已存在：${tabId}`, { tabId });
    const cwd = path.resolve(input.cwd);
    const sessionPath = input.sessionPath ? path.resolve(input.sessionPath) : null;
    if (sessionPath) this.guards.claimSessionOwner(tabId, sessionPath);
    const slot = createInitialTabSlot(tabId, cwd, sessionPath);
    slot.trustedProviders = this.trustedWorkspaces.get(normalizeLockPath(cwd));
    this.tabs.set(tabId, slot);
    const snapshot = toTabDescriptor(slot);
    this.emit({ kind: "tab_status", tabId, tab: snapshot });
    if (input.deferStart === false) void this.activateTab(tabId).catch(() => {});
    return snapshot;
  }

  public async activateTab(tabId: string): Promise<TabDescriptor> {
    return this.runTabOperation(tabId, async (slot) => { await this.lifecycle.getWorker(slot, true); return toTabDescriptor(slot); });
  }
  public async sleepTab(tabId: string): Promise<void> { await this.lifecycle.sleep(this.requireTab(tabId)); }
  public async closeTab(tabId: string): Promise<void> {
    const slot = this.tabs.get(tabId);
    if (!slot) return;
    this.schedules.clearTab(tabId);
    await this.lifecycle.close(slot);
    if (this.tabs.get(tabId) === slot) this.tabs.delete(tabId);
  }
  public listTabs(): TabDescriptor[] { return Array.from(this.tabs.values(), toTabDescriptor); }
  public getActiveWorkerCount(): number {
    let count = 0;
    for (const slot of this.tabs.values()) if (slot.worker || slot.startingPromise) count += 1;
    return count;
  }

  /** 初始化或恢复指定 Tab 的 AgentSession（首个 await 前同步抢占 F-OWN 锁）。 */
  public async initSession(tabId: string, params: SessionInitParams): Promise<SessionStateSnapshot> {
    return this.runTabOperation(tabId, async (slot) => {
      if (slot.initializing) throw new HostError("TAB_BUSY", "会话正在初始化", { tabId });
      const requestedPath = params.sessionPath ? path.resolve(params.sessionPath) : null;
      if (requestedPath) this.guards.claimSessionOwner(tabId, requestedPath);
      slot.initializing = true;
      try {
        const worker = await this.getModelWorker(slot, false);
        const init = slot.trustedProviders ? { ...params, trustedProviders: slot.trustedProviders } : params;
        const state = await this.lifecycle.initialize(slot, worker, init);
        this.assertOpen(slot);
        if (slot.worker !== worker || slot.status !== "ready") {
          throw new HostError("WORKER_DISCONNECTED", "Worker 初始化后已断开连接", { tabId });
        }
        bindSessionFile(slot, this.guards, state.sessionFile);
        slot.previewAnchor = undefined;
        slot.ephemeral = !state.sessionFile && params.ephemeral !== false;
        slot.hasMemoryContent = false;
        slot.lastInitParams = { ...init };
        if (state.schedule) this.schedules.sync(tabId, state.schedule.items);
        this.emitTabStatus(slot);
        return state;
      } catch (err) {
        if (slot.status === "ready" && !slot.closing) {
          this.guards.releaseTabSessionOwner(tabId, slot.sessionPath);
        }
        throw err;
      } finally {
        slot.initializing = false;
      }
    }, true, true);
  }

  /** 向指定 Tab 发送对话提示词。 */
  public async sendPrompt(tabId: string, params: SessionPromptParams): Promise<{ /** 该轮对话是否执行完成。 */ completed: boolean }> {
    return this.runTabOperation(tabId, async (slot) => {
      const worker = await this.getModelWorker(slot, true);
      if (params.editTarget !== undefined) {
        if (!worker.client.helloAck?.capabilities.includes(PROMPT_EDIT_CAPABILITY)) {
          throw new HostError("VERSION_MISMATCH", "当前内核不支持编辑已发送的消息，请升级后重试", { tabId });
        }
        if (slot.initializing || slot.isStreaming || this.guards.hasPendingUi(tabId) ||
            !slot.jobs?.known || slot.jobs.running || slot.jobs.pendingDelivery) {
          throw new HostError("TAB_BUSY", "会话尚未空闲，不能编辑已发送的消息", { tabId });
        }
      }
      if (slot.ephemeral) slot.hasMemoryContent = true;
      return worker.client.call<{ completed: boolean }>("session.prompt", params as unknown as Record<string, unknown>);
    }, true, true);
  }

  /** 中断指定 Tab 当前流式输出。 */
  public async abortSession(tabId: string): Promise<{ /** 是否触发中断。 */ aborted: boolean }> {
    return this.runTabOperation(tabId, async (slot) => {
      if (!slot.worker) return { aborted: false };
      this.guards.clearTabUiOrigins(tabId);
      return slot.worker.client.call<{ aborted: boolean }>("session.abort");
    });
  }

  /** 在原轮存活期间旁路投递；不可重试到替换该会话的进程或实例。 */
  public async controlSubagent(tabId: string, epoch: number, command: SubagentCommand): Promise<boolean> {
    const slot = this.tabs.get(tabId);
    if (!this.config.requireS2 || !slot?.worker || !isSubagentCommand(command) || slot.runtimeEpoch !== epoch ||
        slot.status !== "ready" || !slot.isStreaming || slot.closing || slot.sleeping || slot.initializing ||
        !slot.sessionInstanceId) return false;
    const { worker, sessionInstanceId } = slot;
    const accepted = await worker.client.call<boolean>("session.control_subagent", command);
    return accepted === true && slot.worker === worker && !slot.closing && slot.sessionInstanceId === sessionInstanceId;
  }

  /** 获取指定 Tab 的实时会话状态快照。 */
  public async getSessionState(tabId: string): Promise<SessionStateSnapshot> {
    return this.runTabOperation(tabId, async (slot) => {
      const worker = await this.lifecycle.getWorker(slot, true);
      this.assertOpen(slot);
      return callSessionState(slot, worker, "session.get_state");
    }, false);
  }

  /** 查询指定 Tab 当前可用模型摘要列表。 */
  public async listModels(tabId: string): Promise<ModelSummary[]> {
    return this.runTabOperation(tabId, async (slot) => {
      const worker = await this.getModelWorker(slot, true);
      return worker.client.call<ModelSummary[]>("session.list_models");
    }, true, true);
  }

  /** 标记热会话的模型目录，插件变更则按原空闲条件回收单个工作区的进程。 */
  public async invalidateModels(cwd?: string, trustedProviders?: string[]): Promise<void> {
    const workspace = cwd === undefined ? undefined : normalizeLockPath(cwd);
    const approved = workspace !== undefined && trustedProviders !== undefined ? [...trustedProviders] : undefined;
    if (workspace !== undefined && approved) this.trustedWorkspaces.set(workspace, approved);
    const pending: Promise<void>[] = [];
    for (const slot of this.tabs.values()) {
      if (slot.closing || (workspace !== undefined && normalizeLockPath(slot.cwd) !== workspace)) continue;
      if (approved) {
        slot.trustedProviders = approved;
        const recycle = this.lifecycle.recycleProviders(slot);
        if (recycle) pending.push(recycle);
      } else {
        slot.modelRevision = (slot.modelRevision ?? 0) + 1;
        if (slot.worker && slot.status === "ready" && !slot.sleeping) {
          pending.push(this.notifyModels(slot, slot.worker));
        }
      }
    }
    await Promise.all(pending);
  }

  /** 只读查询、作业、服务、分支、计划模式与预览委托至对应子模块。 */
  public getSessionCapabilities(tabId: string): Promise<SessionCapabilitiesSnapshot> { return querySessionCapabilities(this.requireTab(tabId)); }
  /** 锁定热槽位后应用，已休眠的会话由下次启动读盘。 */
  public reloadAdvisors(params: AdvisorReloadRequest, tabId?: string) {
    return applyLiveAdvisors(this.tabs.values(), params, tabId, (id, run) => this.runTabOperation(id, run, false));
  }
  public listSessionJobs(tabId: string, params?: SessionListJobsParams): Promise<SessionJobsListResult> { return querySessionJobs(this.requireTab(tabId), params); }
  public inspectSessionJob(ref: HostJobRef): Promise<SessionJobInspectionResult> { return queryInspectSessionJob(this.requireTab(ref.tabId), ref); }
  public cancelSessionJob(ref: HostJobRef): Promise<SessionCancelJobResult> { return executeCancelSessionJob(this.requireTab(ref.tabId), ref); }
  public setComputer(value: ComputerPreferences): Promise<void> { return this.lifecycle.setComputer(value, this.tabs.values()); }
  public listProjectServices(tabId: string, epoch: number): Promise<ServiceDirectory> { return queryProjectServices(this.requireTab(tabId), epoch); }
  public stopProjectService(tabId: string, epoch: number, item: ServiceItem): Promise<ServiceStopResult> { return executeStopService(this.requireTab(tabId), epoch, item); }
  public readProjectServiceLogs(tabId: string, epoch: number, params: SessionReadServiceLogsParams): Promise<SessionReadServiceLogsResult> { return queryProjectServiceLogs(this.requireTab(tabId), epoch, params); }
  public terminalWrite(tabId: string, epoch: number, params: TerminalWriteParams): Promise<boolean> { return executeTerminalWrite(this.requireTab(tabId), epoch, params); }
  public terminalResize(tabId: string, epoch: number, params: TerminalResizeParams): Promise<boolean> { return executeTerminalResize(this.requireTab(tabId), epoch, params); }
  public terminalKill(tabId: string, epoch: number, params: TerminalKillParams): Promise<boolean> { return executeTerminalKill(this.requireTab(tabId), epoch, params); }
  public cloneBranch(tabId: string, epoch: number, params: SessionCloneBranchParams): Promise<SessionCloneBranchResult> { return executeCloneBranch(this.requireTab(tabId), epoch, params); }
  public planEnter(tabId: string, params?: SessionPlanEnterParams): Promise<PlanModeSnapshot> { return this.runTabOperation(tabId, (slot) => executePlanEnter(slot, () => this.getModelWorker(slot, true), params), true, true); }
  public planExit(tabId: string): Promise<PlanModeSnapshot> { return executePlanExit(this.requireTab(tabId)); }
  public planUpdateDraft(tabId: string, params: SessionPlanUpdateDraftParams): Promise<SessionPlanUpdateDraftResult> { return executePlanUpdateDraft(this.requireTab(tabId), params); }
  public planReviewResolve(tabId: string, params: SessionPlanReviewResolveParams): Promise<SessionPlanReviewResolveResult> { return executePlanReviewResolve(this.requireTab(tabId), params); }
  public planSave(tabId: string, params?: SessionPlanSaveParams): Promise<SessionPlanSaveResult> { return executePlanSave(this.requireTab(tabId), params); }
  public preciseToggle(tabId: string, params?: SessionPreciseToggleParams): Promise<PreciseModeSnapshot> { return this.runTabOperation(tabId, (slot) => executePreciseToggle(slot, () => this.getModelWorker(slot, true), params), true, true); }
  public goalAction(tabId: string, params: SessionGoalActionParams): Promise<GoalModeSnapshot> { return this.runTabOperation(tabId, (slot) => executeGoalAction(slot, () => this.getModelWorker(slot, true), params), true, true); }
  public pauseSet(tabId: string, params: SessionPauseSetParams): Promise<PauseModeSnapshot> { return executePauseSet(this.requireTab(tabId), params); }
  public async scheduleList(tabId: string): Promise<ScheduleSnapshot> { const s = await executeScheduleList(this.requireTab(tabId)); return s.items.length ? s : { items: this.schedules.list(tabId) }; }
  public async scheduleAdd(tabId: string, params: SessionScheduleAddParams): Promise<SessionScheduleAddResult> { const r = await this.runTabOperation(tabId, (slot) => executeScheduleAdd(slot, () => this.getModelWorker(slot, true), params), true, true); this.schedules.sync(tabId, r.snapshot.items); return r; }
  public async scheduleCancel(tabId: string, params?: SessionScheduleCancelParams): Promise<SessionScheduleCancelResult> { const r = await this.runTabOperation(tabId, (slot) => executeScheduleCancel(slot, () => this.getModelWorker(slot, true), params), true, true); this.schedules.sync(tabId, r.snapshot.items); return r; }
  public async scheduleRunNow(tabId: string, params: SessionScheduleRunNowParams): Promise<SessionScheduleRunNowResult> { const r = await this.runTabOperation(tabId, (slot) => executeScheduleRunNow(slot, () => this.getModelWorker(slot, true), params), true, true); this.schedules.sync(tabId, r.snapshot.items); return r; }
  public previewContext(tabId: string, query: ContextPreviewQuery): Promise<ContextPreviewPage | null> { return readLiveContextPreview(this.tabs.get(tabId), query); }

  /** F-UI-ORIGIN：将 UI 交互答复精准回发给原 Tab 及原纪元 Worker。 */
  public respondUi(requestId: string, response: UiResponseBody): boolean {
    const origin = this.guards.takeUiOrigin(requestId);
    if (!origin) return false;
    const slot = this.tabs.get(origin.tabId);
    if (!slot?.worker || slot.closing || slot.runtimeEpoch !== origin.runtimeEpoch ||
        (slot.status !== "ready" && slot.status !== "starting")) return false;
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
    this.schedules.dispose();
    await Promise.all(Array.from(this.tabs.keys(), (id) => this.closeTab(id)));
    this.guards.clearAll();
  }

  /** 当首选候选在 Worker 内判忙时尝试下一个；全忙则软放行。 */
  private async makeRoom(exclude: TabSlot): Promise<void> {
    const candidates = lruIdleCandidates(this.tabs.values(), exclude, this.guards, this.config.requireS15 === true);
    for (const candidate of candidates) {
      try {
        await this.lifecycle.sleep(candidate);
        return;
      } catch {
        // 回收失败不应让另一个 Tab 无法开机；不要向忙碌 Worker 降级发送 shutdown。
      }
    }
  }

  /** 定时扫描并休眠超时空闲的活跃 Tab，各槽位独立裁决。 */
  private sweepIdleTabs(idleSleepMs: number): void {
    const now = Date.now();
    for (const slot of this.tabs.values()) {
      if (isSlotSafeToAutoSleep(slot, this.guards, this.config.requireS15 === true) &&
          now - slot.lastActiveAt >= idleSleepMs) {
        void this.lifecycle.sleep(slot).catch(() => {});
      }
    }
  }

  private async getModelWorker(slot: TabSlot, restore: boolean): Promise<RunningWorker> {
    this.assertCurrentProviders(slot);
    const worker = await this.lifecycle.getWorker(slot, restore);
    await this.notifyModels(slot, worker);
    this.assertOpen(slot);
    this.assertCurrentProviders(slot);
    return worker;
  }

  private assertCurrentProviders(slot: TabSlot): void {
    if (slot.worker && slot.workerTrustedProviders !== slot.trustedProviders) {
      throw new HostError("TAB_BUSY", "供应商插件已变更，请等待会话及后台作业结束后重试", { tabId: slot.tabId });
    }
  }

  private async notifyModels(slot: TabSlot, worker: RunningWorker): Promise<void> {
    while (slot.workerModelRevision !== slot.modelRevision) {
      if (!slot.modelInvalidating) {
        const revision = slot.modelRevision;
        slot.modelInvalidating = worker.client.call("session.invalidate_models").then(() => {
          slot.workerModelRevision = revision;
        }).finally(() => { slot.modelInvalidating = undefined; });
      }
      await slot.modelInvalidating;
    }
  }

  /** 派发前同步占位；需要当前插件的命令不得越过进程回收屏障。 */
  private async runTabOperation<T>(
    tabId: string, run: (slot: TabSlot) => Promise<T>, touch = true, usesModels = false,
  ): Promise<T> {
    const slot = this.requireTab(tabId);
    this.assertOpen(slot);
    if (usesModels) void this.lifecycle.recycleProviders(slot)?.catch(() => {});
    slot.operations += 1;
    if (touch) slot.lastActiveAt = Date.now();
    try {
      if (slot.sleeping) await waitForSleepDecision(slot);
      if (slot.retiring) await slot.retiring;
      this.assertOpen(slot);
      return await run(slot);
    } finally {
      slot.operations -= 1;
      if (touch) slot.lastActiveAt = Date.now();
      void this.lifecycle.recycleProviders(slot)?.catch(() => {});
    }
  }

  private assertOpen(slot: TabSlot): void {
    if (slot.closing) throw new HostError("TAB_NOT_FOUND", `目标 Tab 正在关闭：${slot.tabId}`, { tabId: slot.tabId });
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
    if (event.kind === "session_event" && event.event.type === "schedule_state" && event.event.schedule) {
      this.schedules.sync(event.tabId, event.event.schedule.items);
    }
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // 隔离消费端回调异常
      }
    }
  }
}
