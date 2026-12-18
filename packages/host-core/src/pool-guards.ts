import * as fs from "node:fs/promises";
import {
  M1_WORKER_CAPABILITIES, pendingAdvisorReview,
  type AdvisorSummary, type EventBody, type ScheduleSnapshot, type SessionInitParams, type SessionJobsSummary, type SessionServicesSummary,
  type SessionStateSnapshot, type SleepBusyReason,
} from "@omp-bot/protocol";
import { normalizeLockPath, type RunningWorker } from "./process-tree.ts";
import { HostError, type TabDescriptor, type TabStatus } from "./types.ts";

/** 内部 Tab 槽位完整状态。 */
export interface TabSlot {
  /** Tab 唯一标识。 */
  tabId: string;
  /** 绑定的目标工作区绝对路径。 */
  cwd: string;
  /** 当前生命周期状态。 */
  status: TabStatus;
  /** 单调递增运行时纪元。 */
  runtimeEpoch: number;
  /** 本内核最近一次已广播的结算锚点，不保留预览内容。 */
  previewAnchor?: string;
  /** 当前绑定的持久化会话路径（未落盘或内存态时可为 null）。 */
  sessionPath: string | null;
  /** 是否为显式内存会话。 */
  ephemeral: boolean;
  /** 是否已经发生过至少一轮对话（防止误休眠有内容的内存会话）。 */
  hasMemoryContent: boolean;
  /** 最近一次 initSession 的参数（供休眠唤醒后重建未落盘会话）。 */
  lastInitParams: SessionInitParams | null;
  /** 工作区最近核准的插件路径；未通知变更时采用初始化参数。 */
  trustedProviders?: string[];
  /** 本纪元采用的授权清单引用。 */
  workerTrustedProviders?: string[];
  /** 当前配置及活进程已收到的模型失效版本。 */
  modelRevision?: number;
  /** 本纪元已收到的模型失效版本。 */
  workerModelRevision?: number;
  /** 正在向当前 Worker 发送的失效通知。 */
  modelInvalidating?: Promise<void>;
  /** 是否正在流式输出。 */
  isStreaming: boolean;
  /** 最近一次交互时间戳（毫秒）。 */
  lastActiveAt: number;
  /** 底层活跃 Worker 实例。 */
  worker: RunningWorker | null;
  /** 进行中的启动 Promise（防重入并发 spawn）。 */
  startingPromise: Promise<RunningWorker> | null;
  /** 休眠裁决与进程退出屏障（命令不越过休眠请求）。 */
  sleeping: Promise<void> | null;
  /** 显式关闭屏障；设置后不再接收新命令。 */
  closing: Promise<void> | null;
  /** 异常断连后的进程清理屏障。 */
  retiring: Promise<void> | null;
  /** 休眠裁决期间收到的断连信息，待回执决定如何处理。 */
  deferredExit: {
    /** 子进程退出码（未知时为空）。 */
    exitCode: number | null;
    /** 管道关闭原因。 */
    reason: string;
  } | null;
  /** 已保留派发权但尚未完成的会话操作数量。 */
  operations: number;
  /** 是否已有显式初始化正在更换会话及写者锁。 */
  initializing: boolean;
  /** 当前实例标识；尚未收到权威状态时为空。 */
  sessionInstanceId: string | null;
  /** 当前纪元的后台作业全量摘要。 */
  jobs?: SessionJobsSummary;
  /** 当前纪元独立的命名服务全量摘要。 */
  services?: SessionServicesSummary;
  /** 当前纪元的顾问快照。 */ advisors?: AdvisorSummary;
  /** 是否处于计划模式或计划审阅未决态（阻止空闲休眠）。 */
  planActive?: boolean;
  /** 是否处于目标自治或引导访谈活跃态（阻止空闲休眠）。 */
  goalActive?: boolean;
  /** 是否处于全局暂停冻结态（阻止空闲休眠）。 */
  agentPaused?: boolean;
  /** 最近一次原生定时列表快照，仅作跨休眠唤醒与冷态展示。 */
  schedule?: ScheduleSnapshot;
  /** 当前活跃的 Agent 交互式 PTY 标识集合（非空时阻止空闲休眠）。 */
  activeTerminals?: Set<string>;
}

/** UI 请求归属记录（F-UI-ORIGIN）。 */
export interface UiOriginEntry {
  /** 来源 Tab ID。 */
  tabId: string;
  /** 发出请求时的运行时纪元号。 */
  runtimeEpoch: number;
  /** 顾问审批与定时退回不随主轮结束失效。 */
  independentOfTurn: boolean;
}

/** 将内部 TabSlot 转换为对外只读 TabDescriptor 快照。 */
export function toTabDescriptor(slot: TabSlot): TabDescriptor {
  return {
    tabId: slot.tabId,
    cwd: slot.cwd,
    status: slot.status,
    runtimeEpoch: slot.runtimeEpoch,
    pid: slot.worker?.pid ?? null,
    sessionPath: slot.sessionPath,
    isStreaming: slot.isStreaming,
    lastActiveAt: slot.lastActiveAt,
    ...(slot.advisors && { advisors: slot.advisors }),
  };
}

/**
 * 进程池内部协调器：统一封装 F-OWN 会话写者独占锁与 F-UI-ORIGIN 跨 Tab UI 回源表。
 */
export class PoolCoordinationState {
  /** F-OWN：归一化会话文件路径 -> 占有 Tab ID（同步抢占）。 */
  private readonly sessionOwners = new Map<string, string>();
  /** F-UI-ORIGIN：uiRequestId -> 来源 Tab 与纪元。 */
  private readonly uiOrigins = new Map<string, UiOriginEntry>();

  /** 同步抢占会话文件写者锁，若被其他 Tab 占有立即抛出 SESSION_LOCKED。 */
  public claimSessionOwner(tabId: string, sessionPath: string): void {
    const key = normalizeLockPath(sessionPath);
    const existing = this.sessionOwners.get(key);
    if (existing && existing !== tabId) {
      throw new HostError(
        "SESSION_LOCKED",
        `会话文件已被其他标签页（${existing}）占用：${sessionPath}`,
        { tabId },
      );
    }
    this.sessionOwners.set(key, tabId);
  }

  /** 释放指定 Tab 持有的会话文件锁，可保留当前写入路径。 */
  public releaseTabSessionOwner(tabId: string, keepPath?: string | null): void {
    const keepKey = keepPath ? normalizeLockPath(keepPath) : null;
    for (const [key, owner] of this.sessionOwners) {
      if (owner === tabId && key !== keepKey) {
        this.sessionOwners.delete(key);
      }
    }
  }

  /** 登记一条等待答复的跨 Tab UI 请求。 */
  public registerUiOrigin(
    requestId: string,
    tabId: string,
    runtimeEpoch: number,
    independentOfTurn = false,
  ): void {
    this.uiOrigins.set(requestId, { tabId, runtimeEpoch, independentOfTurn });
  }

  /** 消费并取出指定 UI 请求的归属信息。 */
  public takeUiOrigin(requestId: string): UiOriginEntry | null {
    const origin = this.uiOrigins.get(requestId) ?? null;
    if (origin) {
      this.uiOrigins.delete(requestId);
    }
    return origin;
  }

  /** 子任务停止时，只撤销同一来源的那一项请求。 */
  public withdrawUi(slot: TabSlot, requestId: string): void {
    const origin = this.uiOrigins.get(requestId);
    if (origin?.tabId === slot.tabId && origin.runtimeEpoch === slot.runtimeEpoch) this.uiOrigins.delete(requestId);
  }

  /** 判断指定 Tab 是否仍有未答复的挂起 UI 请求。 */
  public hasPendingUi(tabId: string): boolean {
    for (const origin of this.uiOrigins.values()) {
      if (origin.tabId === tabId) {
        return true;
      }
    }
    return false;
  }

  /** 主轮结束时保留独立交互；停止、断线及关闭清理全部。 */
  public clearTabUiOrigins(tabId: string, preserveIndependent = false): void {
    for (const [reqId, origin] of this.uiOrigins) {
      if (origin.tabId === tabId && (!preserveIndependent || !origin.independentOfTurn)) {
        this.uiOrigins.delete(reqId);
      }
    }
  }

  /** 清空全部锁与 UI 路由状态。 */
  public clearAll(): void {
    this.sessionOwners.clear();
    this.uiOrigins.clear();
  }
}

/** 宿主休眠预筛选；任何未知或未完全结束的状态都不当作空闲。 */
export function getSleepBlocker(
  slot: TabSlot, guards: PoolCoordinationState, requireS15: boolean,
): SleepBusyReason | "memory_content" | undefined {
  if (slot.closing || slot.retiring) return "shutting_down";
  if (slot.startingPromise || slot.operations || slot.worker?.client.pendingCount) return "pending_command";
  if (slot.isStreaming) return "streaming";
  if (slot.ephemeral && slot.hasMemoryContent) return "memory_content";
  if (slot.agentPaused) return "agent_paused";
  if (slot.planActive) return "plan_active";
  if (slot.goalActive) return "goal_active";
  if (slot.activeTerminals?.size) return "active_terminals";
  if (guards.hasPendingUi(slot.tabId)) return "pending_ui";
  if (pendingAdvisorReview(slot.advisors)) return "advisor_review";
  if (requireS15) return jobsBlocker(slot.jobs) ?? servicesBlocker(slot.services);
  // 只对纯 M1 握手启用旧休眠策略，不能向混配 Worker 无条件发送 shutdown。
  const caps = slot.worker?.client.helloAck?.capabilities;
  if (caps?.some((command) => !M1_WORKER_CAPABILITIES.some((m1) => m1 === command))) return "jobs_unknown";
  return (slot.jobs ? jobsBlocker(slot.jobs) : undefined) ??
    (slot.services ? servicesBlocker(slot.services) : undefined);
}

function jobsBlocker(jobs?: SessionJobsSummary): SleepBusyReason | undefined {
  if (!jobs?.known) return "jobs_unknown";
  if (jobs.running > 0) return "running_jobs";
  if (jobs.pendingDelivery > 0) return "pending_delivery";
}

function servicesBlocker(services?: SessionServicesSummary): SleepBusyReason | undefined {
  if (!services?.known) return "services_unknown";
  if (services.starting > 0) return "services_starting";
  if (services.heldLeases > 0) return "services_held";
}

/** 消费当前纪元的状态快照，最后一类阻塞解除后重新计时。 */
export function applySummaries(
  slot: TabSlot, summaries: Pick<SessionStateSnapshot, "jobs" | "services">,
): void {
  if ("jobs" in summaries) {
    if (jobsBlocker(slot.jobs) && !jobsBlocker(summaries.jobs)) slot.lastActiveAt = Date.now();
    slot.jobs = summaries.jobs;
  }
  if ("services" in summaries) {
    if (servicesBlocker(slot.services) && !servicesBlocker(summaries.services)) slot.lastActiveAt = Date.now();
    slot.services = summaries.services;
  }
}

/** 同步应用状态快照，缺失字段不继承旧实例状态。 */
export function applySessionState(slot: TabSlot, state: SessionStateSnapshot): void {
  slot.sessionInstanceId = state.sessionInstanceId ?? null;
  slot.isStreaming = state.isStreaming;
  slot.planActive = state.plan !== undefined && state.plan.status !== "inactive";
  slot.goalActive = state.goal !== undefined && (state.goal.status === "active" || state.goal.status === "guided");
  slot.agentPaused = state.pause?.paused === true;
  slot.schedule = state.schedule;
  slot.advisors = state.advisors;
  applySummaries(slot, { jobs: state.jobs, services: state.services });
}

/** 记录当前帧所反映的活动，异步拟题和未改变繁忙状态的摘要不续期。 */
export function recordWorkerEvent(slot: TabSlot, event: EventBody, guards: PoolCoordinationState): void {
  if (event.type === "jobs_changed") {
    applySummaries(slot, { jobs: event.jobs });
  } else if (event.type === "services_changed") {
    applySummaries(slot, { services: event.services });
  } else if (event.type === "advisor_state") {
    if (pendingAdvisorReview(slot.advisors) && !pendingAdvisorReview(event.advisors)) slot.lastActiveAt = Date.now();
    slot.advisors = event.advisors;
  } else if (event.type !== "session_title") {
    slot.lastActiveAt = Date.now();
  }
  if (event.type === "ui_cancelled" && event.requestId) {
    guards.withdrawUi(slot, event.requestId);
  } else if (event.type === "local_shell" && event.localShell) {
    slot.isStreaming = event.localShell.status === "running";
  } else if (event.type === "agent_start") {
    slot.isStreaming = true;
  } else if (event.type === "edit_committed") {
    // 切换活动路径后，原路径的预览即使迟到也不能再交付。
    slot.previewAnchor = undefined;
  } else if (event.type === "agent_end") {
    if (event.settlement) slot.previewAnchor = event.settlement.anchorId;
    slot.isStreaming = false;
    guards.clearTabUiOrigins(slot.tabId, true);
  } else if (event.type === "plan_state") {
    slot.planActive = event.plan !== undefined && event.plan.status !== "inactive";
  } else if (event.type === "plan_review_requested") {
    slot.planActive = true;
  } else if (event.type === "goal_state") {
    slot.goalActive = event.goal !== undefined && (event.goal.status === "active" || event.goal.status === "guided");
  } else if (event.type === "pause_state") {
    slot.agentPaused = event.pause?.paused === true;
  } else if (event.type === "schedule_state" && event.schedule) {
    slot.schedule = event.schedule;
  } else if (event.type === "terminal_opened" && event.terminalOpened) {
    (slot.activeTerminals ??= new Set()).add(event.terminalOpened.terminalId);
  } else if (event.type === "terminal_closed" && event.terminalClosed) {
    slot.activeTerminals?.delete(event.terminalClosed.terminalId);
  }
}

/** 判断活进程能否成为休眠候选。 */
export function isSlotSafeToAutoSleep(
  slot: TabSlot, guards: PoolCoordinationState, requireS15: boolean,
): boolean {
  return !!slot.worker && slot.status === "ready" && !slot.sleeping && !getSleepBlocker(slot, guards, requireS15);
}

/** 按最近使用时间从旧到新收集 LRU 候选，繁忙者保留原进程。 */
export function lruIdleCandidates(
  tabs: Iterable<TabSlot>, exclude: TabSlot, guards: PoolCoordinationState, requireS15: boolean,
): TabSlot[] {
  const candidates = [];
  for (const slot of tabs) {
    if (slot !== exclude && isSlotSafeToAutoSleep(slot, guards, requireS15)) candidates.push(slot);
  }
  return candidates.sort((a, b) => a.lastActiveAt - b.lastActiveAt);
}

/** 唤醒休眠 Tab 前按懒落盘校验构造会话恢复参数（防止对未落盘空会话误调用 open）。 */
export async function resolveWakeInitParams(
  slot: TabSlot,
  guards: PoolCoordinationState,
): Promise<SessionInitParams> {
  const base: SessionInitParams = slot.lastInitParams
    ? { ...slot.lastInitParams }
    : { ephemeral: false };
  if (slot.trustedProviders) base.trustedProviders = slot.trustedProviders;

  if (!slot.sessionPath) {
    return base;
  }
  const existsOnDisk = await fs
    .access(slot.sessionPath)
    .then(() => true)
    .catch(() => false);
  if (existsOnDisk) {
    guards.claimSessionOwner(slot.tabId, slot.sessionPath);
    // 已落盘的历史记录拥有最新模型和分支，不能重放首次初始化参数覆盖它们。
    delete base.provider;
    delete base.modelId;
    delete base.fork;
    return { ...base, sessionPath: slot.sessionPath, ephemeral: false };
  }
  delete base.sessionPath;
  return base;
}

/** 构造新注册 Tab 的初始内部槽位对象。 */
export function createInitialTabSlot(
  tabId: string,
  cwd: string,
  sessionPath: string | null,
): TabSlot {
  return {
    tabId,
    cwd,
    status: "asleep",
    runtimeEpoch: 0,
    sessionPath,
    ephemeral: sessionPath === null,
    hasMemoryContent: false,
    lastInitParams: sessionPath ? { sessionPath, ephemeral: false } : null,
    isStreaming: false,
    lastActiveAt: Date.now(),
    worker: null,
    startingPromise: null,
    sleeping: null,
    closing: null,
    retiring: null,
    deferredExit: null,
    operations: 0,
    initializing: false,
    sessionInstanceId: null,
  };
}
