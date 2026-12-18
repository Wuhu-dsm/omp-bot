/** M3-S4 自主模式与全局控制 SDK 适配器：桥接 Precise / Goal / Pause / Schedule 至 AgentSession。 */
import { AsyncLocalStorage } from "node:async_hooks";
import { agentPauseGate } from "@oh-my-pi/pi-agent-core";
import type { AgentSession, AgentSessionEvent } from "@oh-my-pi/pi-coding-agent";
import { renderGuidedGoalInterview } from "@oh-my-pi/pi-coding-agent/goals/guided-interview";
import { goalContinuationActivity } from "@oh-my-pi/pi-coding-agent/goals/state";
import { resolveScheduleWhen, type ScheduledPrompt } from "@oh-my-pi/pi-coding-agent/session/scheduled-prompts";
import { isSessionSettled } from "@oh-my-pi/pi-coding-agent/session/session-settle";
import type {
  EventBody,
  GoalModeSnapshot,
  PauseModeSnapshot,
  PreciseModeSnapshot,
  ScheduleSnapshot,
} from "@omp-bot/protocol";
import type { WorkflowModeGuard } from "../orchestrator/mode-guard.ts";
import { WorkflowModeOrchestrator } from "../orchestrator/workflow-modes.ts";
import type { WorkflowSessionPort } from "../orchestrator/workflow-ports.ts";
import { readSessionWorkflowHistory } from "./workflow-history.ts";
import { bindScheduledPromptDrops, type DispatchManagedTurn, type DispatchSchedule, type ReturnSchedule } from "./schedule-prompt.ts";

const MAX_TIMER_MS = 2_147_483_647;
const BUSY_RETRY_MS = 2_000;

/** 桌面 Adapter 持有的自主模式与全局控制宿主句柄。 */
export interface AdapterWorkflowHost {
  /** 纯编排状态机实例。 */
  readonly orchestrator: WorkflowModeOrchestrator;
  /** 监听 SDK 目标更新、原生提示交付和轮次结束。 */
  observeRawEvent(raw: AgentSessionEvent): void;
  /** 桌面轮次结算后允许补发到期定时项。 */
  onTurnSettled(): Promise<void>;
  /** 触发会话初始化后的历史恢复与逾期定时项补发。 */
  reconcileAfterInit(): Promise<void>;
  /** 避免自动休眠重开后盲重投等待退回确认或结果未知的原项。 */
  hasUnsettledSchedule(): boolean;
  /** 释放定时句柄、取消监听并兜底释放全局暂停闸门。 */
  dispose(): void;
}

function toProtocolSchedule(items: readonly ScheduledPrompt[]): ScheduleSnapshot {
  return {
    items: items.map(item => ({
      id: item.id,
      text: item.text,
      dueAt: item.dueAt,
      createdAt: item.createdAt,
    })),
  };
}

/** 将活 AgentSession 接入 WorkflowModeOrchestrator 与热态定时调度器。 */
export function attachAdapterWorkflowHost(options: {
  /** 底层活跃 SDK 会话。 */ session: AgentSession;
  /** 会话级共享互斥模式守卫。 */ guard: WorkflowModeGuard;
  /** 工具变更后重新核验并绑定审批作用域。 */ rebindTools: () => Promise<void>;
  /** 协议事件推送函数。 */ emit: (event: EventBody) => void;
  /** 退出其他冲突模式（如 Plan 模式）。 */ exitOtherActiveMode: () => Promise<void>;
  /** Plan 与 Goal 的既有异步派发。 */ dispatchTurn: DispatchManagedTurn;
  /** 经原生接纳回执投递定时项。 */ dispatchSchedule: DispatchSchedule;
  /** 经原窗口确认后移交未送达的定时项。 */ returnSchedule: ReturnSchedule;
}): AdapterWorkflowHost {
  const { session, guard, rebindTools, emit, exitOtherActiveMode, dispatchTurn, dispatchSchedule, returnSchedule } = options;
  const scheduled = session.scheduledPrompts;
  const unsettled = new WeakSet<ScheduledPrompt>();
  const lifetime = new AbortController();
  let engagedPauseByHost = false;
  let scheduleTimer: ReturnType<typeof setTimeout> | undefined;
  let firingSchedule: ScheduledPrompt | undefined;
  let retryAt = 0;
  let recovered = false;
  let disposed = false;
  const continuationScope = new AsyncLocalStorage<{ pending: boolean }>();
  let continuationDelivered = false;
  let turnCalledNonGoalTool = false;

  const clearScheduleTimer = (): void => {
    if (scheduleTimer) {
      clearTimeout(scheduleTimer);
      scheduleTimer = undefined;
    }
  };

  const armScheduleTimer = (): void => {
    clearScheduleTimer();
    if (!recovered || disposed || firingSchedule || agentPauseGate.paused) return;
    const next = scheduled.prompts.find(item => !unsettled.has(item));
    if (!next) return;
    const delay = Math.max(0, Math.max(next.dueAt, retryAt) - Date.now());
    scheduleTimer = setTimeout(() => {
      scheduleTimer = undefined;
      if (next.dueAt <= Date.now()) void fireOneScheduled(next);
      else armScheduleTimer();
    }, Math.min(delay, MAX_TIMER_MS));
    scheduleTimer.unref?.();
  };

  const fireOneScheduled = (item: ScheduledPrompt): Promise<boolean> => {
    if (!recovered || disposed || firingSchedule || agentPauseGate.paused || unsettled.has(item)) return Promise.resolve(false);
    firingSchedule = item;
    unsettled.add(item);
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const current = () => !disposed && !session.isDisposed && scheduled.prompts.includes(item);
    const delivered = () => { if (current()) scheduled.cancel(item.id); };
    const release = () => {
      if (firingSchedule === item) firingSchedule = undefined;
      armScheduleTimer();
    };
    void dispatchSchedule(item, {
      current,
      admitted(queued) {
        if (!current()) return;
        emit({ type: "schedule_fired", scheduleFired: { item, ...(queued && { queued }) } });
        if (queued) delivered();
        retryAt = 0;
        resolve(true);
        release();
      },
      delivered,
    }).then(async result => {
      resolve(false);
      if (result === "busy") {
        unsettled.delete(item);
        retryAt = Date.now() + BUSY_RETRY_MS;
      }
      release();
      if (!result || result === "busy" || result === "cancelled" || !current()) return;
      if (result.rejected && await returnSchedule(item, result.message, lifetime.signal)) delivered();
      else if (current()) emit({ type: "notice", message: `${result.message}；原文保留在定时任务中，不会自动重发` });
    });
    return promise;
  };

  const offDrops = bindScheduledPromptDrops(session);
  const offSchedule = scheduled.subscribe(() => {
    if (disposed) return;
    emit({ type: "schedule_state", schedule: toProtocolSchedule(scheduled.prompts) });
    armScheduleTimer();
  });

  const offPause = agentPauseGate.onChange(paused => {
    if (disposed) return;
    emit({ type: "pause_state", pause: { paused, ...(paused && agentPauseGate.pausedAt ? { pausedAt: agentPauseGate.pausedAt } : {}) } });
    if (!paused) retryAt = 0;
    armScheduleTimer();
  });

  const port: WorkflowSessionPort = {
    canDispatchGoalContinuation: () => !session.isDisposed && !session.isSessionTransitioning && !session.isCompacting
      && !session.isAborting && isSessionSettled(session),
    getKernelPrecise: () => session.getPreciseModeState()?.enabled === true,
    setKernelPrecise: (enabled, persistModeChange) => {
      session.setPreciseModeState(enabled ? { enabled: true } : undefined);
      if (persistModeChange) session.sessionManager.appendModeChange(enabled ? "precise" : "none");
    },
    getKernelGoalState: () => session.getGoalModeState(),
    finalizeCompletedGoal: goal => {
      session.setGoalModeState(undefined);
      session.sessionManager.appendModeChange("none");
      session.sessionManager.appendCustomEntry("goal-completed", {
        id: goal.id,
        objective: goal.objective,
        tokensUsed: goal.tokensUsed,
        tokenBudget: goal.tokenBudget,
        timeUsedSeconds: goal.timeUsedSeconds,
        updatedAt: goal.updatedAt,
      });
    },
    createOrReplaceGoal: (objective, tokenBudget) => {
      const existing = session.getGoalModeState();
      const input = { objective, tokenBudget };
      return existing && existing.goal.status !== "complete" && existing.goal.status !== "dropped"
        ? session.goalRuntime.replaceGoal(input)
        : session.goalRuntime.createGoal(input);
    },
    resumeGoal: () => session.goalRuntime.resumeGoal(),
    pauseGoal: () => session.goalRuntime.pauseGoal(),
    dropGoal: () => session.goalRuntime.dropGoal(),
    updateGoalBudget: tokenBudget => session.goalRuntime.onBudgetMutated(tokenBudget),
    setGoalToolActive: async active => {
      const current = session.getActiveToolNames();
      const next = active
        ? (current.includes("goal") ? current : [...current, "goal"])
        : current.filter(name => name !== "goal");
      if (next.length !== current.length || next.some((name, idx) => name !== current[idx])) {
        await session.setActiveToolsByName(next);
        await rebindTools();
      }
    },
    sendGoalContext: async () => {
      if (session.isStreaming) await session.sendGoalModeContext({ deliverAs: "steer" });
    },
    resumeGoalFromHistory: async historyGoal => {
      if (!session.getGoalModeState()) session.setGoalModeState(historyGoal);
      await session.goalRuntime.onThreadResumed();
    },
    hasNonGoalToolCallInTurn: () => turnCalledNonGoalTool,
    renderGuidedGoalPrompt: initial => renderGuidedGoalInterview(initial),
    buildGoalContinuationPrompt: () => session.goalRuntime.buildContinuationPrompt(),
    dispatchGoalContinuation: message => continuationScope.run({ pending: true }, () => dispatchTurn(message, { synthetic: true })),
    getPauseState: (): PauseModeSnapshot => ({
      paused: agentPauseGate.paused,
      ...(agentPauseGate.paused && agentPauseGate.pausedAt ? { pausedAt: agentPauseGate.pausedAt } : {}),
    }),
    setPauseState: (paused: boolean): PauseModeSnapshot => {
      if (paused) {
        if (agentPauseGate.pause()) engagedPauseByHost = true;
      } else {
        agentPauseGate.resume();
        engagedPauseByHost = false;
      }
      return port.getPauseState();
    },
    readHistoryWorkflow: () => readSessionWorkflowHistory(session),
    listSchedules: () => toProtocolSchedule(scheduled.prompts),
    addSchedule: async (when, text) => {
      const resolved = await resolveScheduleWhen(when, Date.now(), () => session.resolveRateLimitResetAt());
      if ("kind" in resolved) {
        throw new Error(resolved.kind === "unknown-reset"
          ? "当前供应商未上报限额重置时间，请改用相对时长（如 30m）或具体时间（如 14:30）"
          : `定时时间格式无效：${resolved.message}`);
      }
      const created = scheduled.add(text.trim(), resolved.dueAt);
      const snapshot = toProtocolSchedule(scheduled.prompts);
      return {
        item: { id: created.id, text: created.text, dueAt: created.dueAt, createdAt: created.createdAt },
        snapshot,
      };
    },
    cancelSchedule: params => {
      const cancelled = params.all ? scheduled.cancelAll() : Number(scheduled.cancel(params.id));
      return { cancelled, snapshot: toProtocolSchedule(scheduled.prompts) };
    },
    runScheduleNow: async id => {
      const hit = scheduled.prompts.find(item => item.id === id);
      if (!hit) return { fired: false, snapshot: toProtocolSchedule(scheduled.prompts) };
      if (agentPauseGate.paused) throw new Error("当前处于全局暂停态，请先继续运行后再派发定时任务");
      const fired = await fireOneScheduled(hit);
      return { fired, snapshot: toProtocolSchedule(scheduled.prompts) };
    },
    exitOtherActiveMode,
    dispatchManagedPrompt: async (message, opts) => {
      await dispatchTurn(message, {
        ...(session.isStreaming ? { streamingBehavior: "followUp" as const } : {}),
        ...(opts?.synthetic ? { synthetic: true } : {}),
        ...(opts?.attachments?.length ? { attachments: opts.attachments } : {}), imagePositions: opts?.imagePositions,
      });
    },
    readPreciseSnapshot: (): PreciseModeSnapshot => ({ enabled: session.getPreciseModeState()?.enabled === true }),
    readGoalSnapshot: (turns, guided): GoalModeSnapshot => {
      if (guided) return { status: "guided", turns, tokensUsed: 0 };
      const state = session.getGoalModeState();
      if (!state) return { status: "inactive", turns: 0, tokensUsed: 0 };
      return {
        status: state.goal.status,
        id: state.goal.id,
        objective: state.goal.objective,
        turns,
        tokensUsed: state.goal.tokensUsed,
        ...(state.goal.tokenBudget !== undefined ? { tokenBudget: state.goal.tokenBudget } : {}),
        timeUsedSeconds: state.goal.timeUsedSeconds,
        updatedAt: state.goal.updatedAt,
      };
    },
  };

  const orchestrator = new WorkflowModeOrchestrator(port, guard, emit);

  return {
    orchestrator,
    observeRawEvent(raw) {
      if (raw.type === "message_start") {
        if (raw.message.role === "user") continuationDelivered = false;
        if (raw.message.role === "developer" && raw.message.synthetic) {
          // 受管派发回执并不代表真正开轮；只有本次异步调用交付的原生消息才认作续跑。
          const scope = continuationScope.getStore();
          if (scope?.pending) {
            scope.pending = false;
            continuationDelivered = true;
          }
        }
      } else if (raw.type === "agent_end") {
        const activity = continuationDelivered ? goalContinuationActivity(raw.messages) : undefined;
        continuationDelivered = false;
        void orchestrator.onTurnSettled(activity).catch(() => {});
        turnCalledNonGoalTool = false;
      } else if (raw.type === "tool_execution_start" && raw.toolName !== "goal") {
        turnCalledNonGoalTool = true;
      } else if (raw.type === "goal_updated") {
        void orchestrator.onKernelGoalUpdated(raw.state).catch(() => {});
      }
    },
    async onTurnSettled() {
      // 原生结束事件可能未路由；仅收口已完成目标，不凭宿主结算回调增加轮次。
      await orchestrator.onTurnSettled(undefined, true);
      // 下一次时钟回调才派发，不能反等尚在调用本钩子的主轮。
      retryAt = 0;
      armScheduleTimer();
    },
    async reconcileAfterInit() {
      await orchestrator.reconcileFromHistory();
      recovered = true;
      // 下个任务才触发，确保适配器已保存完整的宿主句柄。
      armScheduleTimer();
    },
    hasUnsettledSchedule() {
      return Boolean(firingSchedule) || scheduled.prompts.some(item => unsettled.has(item));
    },
    dispose() {
      disposed = true;
      lifetime.abort();
      clearScheduleTimer();
      offDrops();
      offSchedule();
      offPause();
      orchestrator.dispose();
      // 兜底释放由本 Worker 开启的全局暂停闸门，防止进程退出或会话销毁挂起。
      if (engagedPauseByHost || agentPauseGate.paused) {
        agentPauseGate.resume();
        engagedPauseByHost = false;
      }
    },
  };
}
