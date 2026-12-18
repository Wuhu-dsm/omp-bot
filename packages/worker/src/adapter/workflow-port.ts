/** M3-S4 自主模式与全局控制 SDK 适配器：桥接 Precise / Goal / Pause / Schedule 至 AgentSession。 */
import { agentPauseGate } from "@oh-my-pi/pi-agent-core";
import type { AgentSession, AgentSessionEvent } from "@oh-my-pi/pi-coding-agent";
import { renderGuidedGoalInterview } from "@oh-my-pi/pi-coding-agent/goals/guided-interview";
import { goalContinuationActivity, goalFromModeData, type GoalModeState } from "@oh-my-pi/pi-coding-agent/goals/state";
import { resolveScheduleWhen, type ScheduledPrompt } from "@oh-my-pi/pi-coding-agent/session/scheduled-prompts";
import type {
  EventBody,
  GoalModeSnapshot,
  InputAttachment, InputImagePosition,
  PauseModeSnapshot,
  PreciseModeSnapshot,
  ScheduleSnapshot,
  ScheduledPromptItem,
} from "@omp-bot/protocol";
import type { WorkflowModeGuard } from "../orchestrator/mode-guard.ts";
import { WorkflowModeOrchestrator } from "../orchestrator/workflow-modes.ts";
import type { KernelGoalRecord, KernelGoalState, WorkflowSessionPort } from "../orchestrator/workflow-ports.ts";
import { readSessionWorkflowHistory } from "./workflow-history.ts";

const MAX_TIMER_MS = 2_147_483_647;

/** 桌面 Adapter 持有的自主模式与全局控制宿主句柄。 */
export interface AdapterWorkflowHost {
  /** 纯编排状态机实例。 */
  readonly orchestrator: WorkflowModeOrchestrator;
  /** 监听底层 SDK 原始事件（捕获 goal_updated）。 */
  observeRawEvent(raw: AgentSessionEvent): void;
  /** 轮次结束钩子（推进目标轮次计数与自动续跑，或补发到期定时项）。 */
  onTurnSettled(): Promise<void>;
  /** 触发会话初始化后的历史恢复与逾期定时项补发。 */
  reconcileAfterInit(): Promise<void>;
  /** 释放定时句柄、取消监听并兜底释放全局暂停闸门。 */
  dispose(): void;
}

function toKernelGoal(state: GoalModeState | undefined): KernelGoalState | undefined {
  if (!state) return undefined;
  return {
    enabled: state.enabled,
    mode: state.mode,
    reason: state.reason,
    goal: {
      id: state.goal.id,
      objective: state.goal.objective,
      status: state.goal.status,
      tokensUsed: state.goal.tokensUsed,
      tokenBudget: state.goal.tokenBudget,
      timeUsedSeconds: state.goal.timeUsedSeconds,
      updatedAt: state.goal.updatedAt,
    },
  };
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
  /** 经由 OmpSdkAdapter.prompt() 派发受管轮次（统一录制与审批上下文）。 */
  dispatchTurn: (message: string, options?: {
    /** 流式排队策略。 */ streamingBehavior?: "followUp";
    /** 是否按 synthetic 开发者内部提示投递。 */ synthetic?: boolean;
    /** 引导目标首轮随附的已核验附件。 */ attachments?: InputAttachment[];
    /** 原生模板内部的图片坐标。 */ imagePositions?: InputImagePosition[];
  }) => Promise<void>;
}): AdapterWorkflowHost {
  const { session, guard, rebindTools, emit, exitOtherActiveMode, dispatchTurn } = options;
  let engagedPauseByHost = false;
  let scheduleTimer: ReturnType<typeof setTimeout> | undefined;
  let firingSchedule = false;
  let disposed = false;
  let turnMessageStart = session.messages.length;
  let turnCalledNonGoalTool = false;

  const readHistoryWorkflow = () => readSessionWorkflowHistory(session);

  const clearScheduleTimer = (): void => {
    if (scheduleTimer) {
      clearTimeout(scheduleTimer);
      scheduleTimer = undefined;
    }
  };

  const fireOneScheduled = async (item: ScheduledPromptItem): Promise<boolean> => {
    if (disposed || agentPauseGate.paused) return false;
    const removed = session.scheduledPrompts.cancel(item.id);
    if (!removed) return false;
    const snapshot = toProtocolSchedule(session.scheduledPrompts.prompts);
    emit({ type: "schedule_state", schedule: snapshot });
    emit({ type: "schedule_fired", scheduleFired: { item } });
    await dispatchTurn(item.text, session.isStreaming ? { streamingBehavior: "followUp" } : undefined);
    return true;
  };

  const armScheduleTimer = (): void => {
    clearScheduleTimer();
    if (disposed || agentPauseGate.paused) return;
    const next = session.scheduledPrompts.prompts[0];
    if (!next) return;
    const delay = Math.max(0, next.dueAt - Date.now());
    const clamped = Math.min(delay, MAX_TIMER_MS);
    scheduleTimer = setTimeout(() => {
      scheduleTimer = undefined;
      void pumpDueSchedules();
    }, clamped);
    scheduleTimer.unref?.();
  };

  const pumpDueSchedules = async (): Promise<void> => {
    if (disposed || firingSchedule || agentPauseGate.paused) return;
    const next = session.scheduledPrompts.prompts[0];
    if (!next) return;
    if (next.dueAt > Date.now()) {
      armScheduleTimer();
      return;
    }
    if (session.isCompacting) {
      scheduleTimer = setTimeout(() => {
        scheduleTimer = undefined;
        void pumpDueSchedules();
      }, 2_000);
      scheduleTimer.unref?.();
      return;
    }
    firingSchedule = true;
    try {
      await fireOneScheduled({ id: next.id, text: next.text, dueAt: next.dueAt, createdAt: next.createdAt });
    } finally {
      firingSchedule = false;
      armScheduleTimer();
    }
  };

  const offSchedule = session.scheduledPrompts.subscribe(() => {
    if (disposed) return;
    emit({ type: "schedule_state", schedule: toProtocolSchedule(session.scheduledPrompts.prompts) });
    armScheduleTimer();
  });

  const offPause = agentPauseGate.onChange(paused => {
    if (disposed) return;
    emit({ type: "pause_state", pause: { paused, ...(paused && agentPauseGate.pausedAt ? { pausedAt: agentPauseGate.pausedAt } : {}) } });
    if (paused) clearScheduleTimer();
    else void pumpDueSchedules();
  });

  const port: WorkflowSessionPort = {
    isStreaming: () => session.isStreaming,
    isDisposed: () => session.isDisposed,
    getKernelPrecise: () => session.getPreciseModeState()?.enabled === true,
    setKernelPrecise: (enabled, persistModeChange) => {
      session.setPreciseModeState(enabled ? { enabled: true } : undefined);
      if (persistModeChange) session.sessionManager.appendModeChange(enabled ? "precise" : "none");
    },
    getKernelGoalState: () => toKernelGoal(session.getGoalModeState()),
    finalizeCompletedGoal: (goal: KernelGoalRecord) => {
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
    createOrReplaceGoal: async (objective, tokenBudget) => {
      const existing = session.getGoalModeState();
      const result = existing && existing.goal.status !== "complete" && existing.goal.status !== "dropped"
        ? await session.goalRuntime.replaceGoal({ objective, ...(tokenBudget !== undefined ? { tokenBudget } : {}) })
        : await session.goalRuntime.createGoal({ objective, ...(tokenBudget !== undefined ? { tokenBudget } : {}) });
      return toKernelGoal(result)!;
    },
    resumeGoal: async () => toKernelGoal(await session.goalRuntime.resumeGoal())!,
    pauseGoal: async () => toKernelGoal(await session.goalRuntime.pauseGoal()),
    dropGoal: async () => {
      const dropped = await session.goalRuntime.dropGoal();
      return dropped ? {
        id: dropped.id, objective: dropped.objective, status: dropped.status,
        tokensUsed: dropped.tokensUsed, tokenBudget: dropped.tokenBudget,
        timeUsedSeconds: dropped.timeUsedSeconds, updatedAt: dropped.updatedAt,
      } : undefined;
    },
    updateGoalBudget: async tokenBudget => toKernelGoal(await session.goalRuntime.onBudgetMutated(tokenBudget)),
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
      if (!session.getGoalModeState()) {
        const context = session.sessionManager.buildSessionContext();
        const raw = goalFromModeData(context.modeData);
        if (raw && (context.mode === "goal" || context.mode === "goal_paused")) {
          session.setGoalModeState({ enabled: context.mode === "goal", mode: "active", goal: raw });
        } else if (historyGoal) {
          session.setGoalModeState({
            enabled: historyGoal.enabled,
            mode: historyGoal.mode,
            reason: historyGoal.reason,
            goal: {
              id: historyGoal.goal.id,
              objective: historyGoal.goal.objective,
              status: historyGoal.goal.status,
              tokensUsed: historyGoal.goal.tokensUsed,
              tokenBudget: historyGoal.goal.tokenBudget,
              timeUsedSeconds: historyGoal.goal.timeUsedSeconds,
              createdAt: historyGoal.goal.updatedAt,
              updatedAt: historyGoal.goal.updatedAt,
            },
          });
        }
      }
      return toKernelGoal(await session.goalRuntime.onThreadResumed());
    },
    hasNonGoalToolCallInTurn: () => turnCalledNonGoalTool,
    renderGuidedGoalPrompt: initial => renderGuidedGoalInterview(initial),
    buildGoalContinuationPrompt: () => session.goalRuntime.buildContinuationPrompt(),
    computeContinuationActivity: () => {
      const start = Math.min(turnMessageStart, session.messages.length);
      return goalContinuationActivity(session.messages.slice(start));
    },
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
    readHistoryWorkflow,
    listSchedules: () => toProtocolSchedule(session.scheduledPrompts.prompts),
    addSchedule: async (when, text) => {
      const resolved = await resolveScheduleWhen(when, Date.now(), () => session.resolveRateLimitResetAt());
      if ("kind" in resolved) {
        throw new Error(resolved.kind === "unknown-reset"
          ? "当前供应商未上报限额重置时间，请改用相对时长（如 30m）或具体时间（如 14:30）"
          : `定时时间格式无效：${resolved.message}`);
      }
      const created = session.scheduledPrompts.add(text.trim(), resolved.dueAt);
      const snapshot = toProtocolSchedule(session.scheduledPrompts.prompts);
      return {
        item: { id: created.id, text: created.text, dueAt: created.dueAt, createdAt: created.createdAt },
        snapshot,
      };
    },
    cancelSchedule: (id, all) => {
      const cancelled = all ? session.scheduledPrompts.cancelAll()
        : (typeof id === "number" && session.scheduledPrompts.cancel(id) ? 1 : 0);
      return { cancelled, snapshot: toProtocolSchedule(session.scheduledPrompts.prompts) };
    },
    runScheduleNow: async id => {
      const hit = session.scheduledPrompts.prompts.find(item => item.id === id);
      if (!hit) return { fired: false, snapshot: toProtocolSchedule(session.scheduledPrompts.prompts) };
      if (agentPauseGate.paused) throw new Error("当前处于全局暂停态，请先继续运行后再派发定时任务");
      const fired = await fireOneScheduled({ id: hit.id, text: hit.text, dueAt: hit.dueAt, createdAt: hit.createdAt });
      return { fired, snapshot: toProtocolSchedule(session.scheduledPrompts.prompts) };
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
      if (raw.type === "agent_start") {
        turnMessageStart = session.messages.length;
        turnCalledNonGoalTool = false;
      } else if (raw.type === "tool_execution_start" && raw.toolName !== "goal") {
        turnCalledNonGoalTool = true;
      } else if (raw.type === "goal_updated") {
        void orchestrator.onKernelGoalUpdated(toKernelGoal(raw.state)).catch(() => {});
      }
    },
    async onTurnSettled() {
      await orchestrator.onTurnSettled();
      void pumpDueSchedules();
    },
    async reconcileAfterInit() {
      await orchestrator.reconcileFromHistory();
      armScheduleTimer();
      void pumpDueSchedules();
    },
    dispose() {
      disposed = true;
      clearScheduleTimer();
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
