/** M3-S4 自主模式与全局控制纯编排状态机（零 @oh-my-pi/* 依赖）。 */
import type {
  EventBody,
  GoalModeSnapshot,
  PauseModeSnapshot,
  PreciseModeSnapshot,
  ScheduleSnapshot,
  SessionGoalActionParams,
  SessionPauseSetParams,
  SessionPreciseToggleParams,
  SessionScheduleAddParams,
  SessionScheduleAddResult,
  SessionScheduleCancelParams,
  SessionScheduleCancelResult,
  SessionScheduleRunNowParams,
  SessionScheduleRunNowResult,
} from "@omp-bot/protocol";
import type { WorkflowModeGuard } from "./mode-guard.ts";
import { GoalHistoryLedger } from "./goal-history.ts";
import type { KernelGoalState, WorkflowSessionPort } from "./workflow-ports.ts";

/** 活跃、暂停中或达预算的目标均视为占据互斥槽位的存续目标。 */
function isLiveGoalStatus(status: string): boolean {
  return status === "active" || status === "paused" || status === "budget-limited";
}

/** 管理 Precise / Goal & Guided Goal / Pause / Schedule 的无 SDK 状态编排与互斥协调。 */
export class WorkflowModeOrchestrator {
  private readonly ledger = new GoalHistoryLedger();
  private guidedInterview = false;
  private goalTurns = 0;
  private goalId?: string;
  private hostStopped = false;
  private suppressContinuation = false;
  private lastContinuationActivity?: string;
  private continuationTimer?: ReturnType<typeof setTimeout>;
  private continuationGen = 0;
  private goalToolAdded = false;

  public constructor(
    private readonly port: WorkflowSessionPort,
    private readonly guard: WorkflowModeGuard,
    private readonly emit: (event: EventBody) => void,
  ) {}

  /** 目标自治或引导访谈是否处于需要阻止休眠的活跃态。 */
  public get isGoalActive(): boolean {
    if (this.guidedInterview) return true;
    const state = this.port.getKernelGoalState();
    return Boolean(state && (state.enabled || state.goal.status === "active"));
  }

  /** 是否处于全局暂停冻结态（阻止空闲休眠）。 */
  public get isPaused(): boolean {
    return this.port.getPauseState().paused;
  }

  /** 读取当前精准模式快照。 */
  public getPreciseSnapshot(): PreciseModeSnapshot {
    return this.port.readPreciseSnapshot();
  }

  /** 读取当前目标自治快照（附带当前会话全部目标历史列表）。 */
  public getGoalSnapshot(): GoalModeSnapshot {
    const base = this.port.readGoalSnapshot(this.goalTurns, this.guidedInterview);
    const history = this.ledger.list();
    return history ? { ...base, history } : base;
  }

  /** 读取当前全局暂停快照。 */
  public getPauseSnapshot(): PauseModeSnapshot {
    return this.port.getPauseState();
  }

  /** 读取当前定时任务列表快照。 */
  public getScheduleSnapshot(): ScheduleSnapshot {
    return this.port.listSchedules();
  }

  /** 从会话历史还原精准模式与目标状态（活跃目标经 onThreadResumed 自动暂停并重置计时）。 */
  public async reconcileFromHistory(): Promise<void> {
    const history = this.port.readHistoryWorkflow();
    this.goalTurns = history.goalTurns;
    if (history.goalHistory?.length) this.ledger.seed(history.goalHistory);
    if (history.precise && this.guard.active === "none") {
      this.guard.enter("precise");
      this.port.setKernelPrecise(true, false);
    }
    const rawGoal = history.goal ?? this.port.getKernelGoalState();
    if (!rawGoal || !isLiveGoalStatus(rawGoal.goal.status)) return;
    const restored = await this.port.resumeGoalFromHistory(rawGoal) ?? rawGoal;
    this.goalId = restored.goal.id;
    this.ledger.upsert(restored.goal, this.goalTurns);
    if (this.guard.active !== "none" || !isLiveGoalStatus(restored.goal.status)) return;
    // 暂停中或达预算的目标仍占据互斥槽位（不挂 goal 工具、不阻睡），切入其他模式时由 exitGoalIfActive 彻底结束。
    if (restored.enabled && restored.goal.status === "active") await this.activateGoalGuard();
    else this.guard.enter("goal");
  }

  /** 切换精准模式；启用前有序退出冲突模式（如 Plan 或 Goal）。 */
  public async togglePrecise(params?: SessionPreciseToggleParams): Promise<PreciseModeSnapshot> {
    const current = this.port.getKernelPrecise();
    const next = typeof params?.enabled === "boolean" ? params.enabled : !current;
    if (next && !current) {
      await this.prepareExclusiveEntry("precise");
      this.guard.enter("precise");
      this.port.setKernelPrecise(true, true);
    } else if (!next && current) {
      this.port.setKernelPrecise(false, true);
      this.guard.leave("precise");
    }
    const snap = this.getPreciseSnapshot();
    this.emit({ type: "precise_state", precise: snap });
    return snap;
  }

  /** 退出精准模式（供其他互斥模式切换前调用）。 */
  public exitPreciseIfActive(): void {
    if (!this.port.getKernelPrecise() && this.guard.active !== "precise") return;
    this.port.setKernelPrecise(false, true);
    this.guard.leave("precise");
    this.emit({ type: "precise_state", precise: this.getPreciseSnapshot() });
  }

  /** 彻底退出目标或引导目标模式（含暂停中/达预算目标，记为已放弃），供 Plan/Precise 切换前有序退出。 */
  public async exitGoalIfActive(): Promise<void> {
    this.cancelPendingContinuation();
    if (this.guidedInterview) {
      this.guidedInterview = false;
      this.ledger.clearGuided();
      await this.deactivateGoalTool();
      this.guard.leave("goal");
      this.emit({ type: "goal_state", goal: this.getGoalSnapshot() });
      return;
    }
    const state = this.port.getKernelGoalState();
    if (state && (state.enabled || isLiveGoalStatus(state.goal.status))) await this.dropGoalRun();
    else if (this.guard.active === "goal") {
      await this.deactivateGoalTool();
      this.guard.leave("goal");
    }
  }

  /** 执行目标自治模式动作（get / create / guided / resume / pause / drop / budget）。 */
  public async goalAction(params: SessionGoalActionParams): Promise<GoalModeSnapshot> {
    switch (params.op) {
      case "get":
        return this.getGoalSnapshot();
      case "create": {
        const objective = params.objective?.trim();
        if (!objective) throw new Error("创建目标需要填写目标描述");
        const budget = typeof params.tokenBudget === "number" && params.tokenBudget > 0 ? Math.floor(params.tokenBudget) : undefined;
        await this.prepareExclusiveEntry("goal");
        this.resetGoalRunFlags();
        const created = await this.port.createOrReplaceGoal(objective, budget);
        this.syncGoalIdentity(created);
        this.ledger.upsert(created.goal, this.goalTurns, { markOthersDropped: true });
        await this.activateGoalGuard();
        await this.port.sendGoalContext();
        return this.emitGoalSnapshot();
      }
      case "guided": {
        await this.prepareExclusiveEntry("goal");
        this.resetGoalRunFlags(true);
        this.goalTurns = 0;
        this.goalId = undefined;
        this.ledger.startGuided(params.initialPrompt);
        await this.activateGoalGuard();
        this.emitGoalSnapshot();
        const prompt = this.port.renderGuidedGoalPrompt(params.initialPrompt?.trim() || undefined);
        await this.port.dispatchManagedPrompt(prompt, { synthetic: true, attachments: params.attachments });
        return this.getGoalSnapshot();
      }
      case "resume": {
        await this.prepareExclusiveEntry("goal");
        this.resetGoalRunFlags();
        const resumed = await this.port.resumeGoal();
        this.syncGoalIdentity(resumed);
        this.ledger.upsert(resumed.goal, this.goalTurns);
        await this.activateGoalGuard();
        await this.port.sendGoalContext();
        return this.emitGoalSnapshot();
      }
      case "pause": {
        this.cancelPendingContinuation();
        this.guidedInterview = false;
        this.ledger.clearGuided();
        const paused = await this.port.pauseGoal();
        if (paused) this.ledger.upsert(paused.goal, this.goalTurns);
        // 暂停仅撤回 goal 工具，互斥槽位保留给暂停中的目标，避免与其他模式并存。
        await this.deactivateGoalTool();
        return this.emitGoalSnapshot();
      }
      case "drop": {
        this.cancelPendingContinuation();
        this.guidedInterview = false;
        this.ledger.clearGuided();
        await this.dropGoalRun();
        return this.getGoalSnapshot();
      }
      case "budget": {
        const nextBudget = params.tokenBudget === null || params.tokenBudget === 0
          ? undefined
          : typeof params.tokenBudget === "number" && params.tokenBudget > 0
            ? Math.floor(params.tokenBudget)
            : undefined;
        const updated = await this.port.updateGoalBudget(nextBudget);
        if (updated) {
          this.ledger.upsert(updated.goal, this.goalTurns);
          if (updated.enabled && updated.goal.status === "active") {
            this.resetGoalRunFlags();
            if (this.guard.active !== "goal") await this.prepareExclusiveEntry("goal");
            await this.activateGoalGuard();
          }
        }
        return this.emitGoalSnapshot();
      }
    }
  }

  /** 设置全局暂停闸门状态并广播 pause_state 事件。 */
  public setPause(params: SessionPauseSetParams): PauseModeSnapshot {
    const snap = this.port.setPauseState(params.paused);
    this.emit({ type: "pause_state", pause: snap });
    return snap;
  }

  /** 定时提示管理委派。 */
  public listSchedules(): ScheduleSnapshot { return this.port.listSchedules(); }
  public addSchedule(params: SessionScheduleAddParams): Promise<SessionScheduleAddResult> {
    return this.port.addSchedule(params.when, params.text);
  }
  public cancelSchedule(params?: SessionScheduleCancelParams): SessionScheduleCancelResult {
    return this.port.cancelSchedule(params?.id, params?.all);
  }
  public runScheduleNow(params: SessionScheduleRunNowParams): Promise<SessionScheduleRunNowResult> {
    return this.port.runScheduleNow(params.id);
  }

  /** 用户主动提交新一轮消息时清除宿主中止拦截并允许继续推进。 */
  public onUserPromptSubmitted(): void {
    this.hostStopped = false;
    this.suppressContinuation = false;
    this.cancelPendingContinuation();
  }

  /** 宿主中止当前轮次：立即取消目标自动续跑，防止中止后立刻重跑。 */
  public onHostAbort(): void {
    this.hostStopped = true;
    this.suppressContinuation = true;
    this.cancelPendingContinuation();
  }

  /** 内核 goal_updated 事件回调（例如模型在引导访谈中调 goal create / complete / drop）。 */
  public async onKernelGoalUpdated(state?: KernelGoalState): Promise<void> {
    if (state) {
      this.guidedInterview = false;
      this.syncGoalIdentity(state);
      this.ledger.upsert(state.goal, this.goalTurns, { markOthersDropped: state.enabled && state.mode === "active" });
      if (state.goal.status === "dropped" || state.goal.status === "paused") {
        await this.deactivateGoalTool();
        if (state.goal.status === "dropped") this.guard.leave("goal");
      } else if (state.enabled && state.mode === "active") {
        if (this.guard.active !== "goal") {
          await this.prepareExclusiveEntry("goal");
          this.guard.enter("goal");
        }
        if (!this.goalToolAdded) {
          this.goalToolAdded = true;
          await this.port.setGoalToolActive(true);
        }
      }
    }
    this.emit({ type: "goal_state", goal: this.getGoalSnapshot() });
  }

  /** 每轮结算钩子：累加目标轮次、处理引导访谈越界兜底、目标完成收口或防空转自动续跑。 */
  public async onTurnSettled(): Promise<void> {
    const state = this.port.getKernelGoalState();
    if (!state) {
      if (this.guidedInterview && this.port.hasNonGoalToolCallInTurn()) {
        this.guidedInterview = false;
        this.ledger.clearGuided();
        await this.deactivateGoalTool();
        this.guard.leave("goal");
        this.emitGoalSnapshot();
      }
      return;
    }
    if (state.mode === "exiting" || state.goal.status === "complete") {
      this.cancelPendingContinuation();
      this.goalTurns += 1;
      this.ledger.upsert(state.goal, this.goalTurns, { status: "complete" });
      this.port.finalizeCompletedGoal(state.goal);
      await this.deactivateGoalTool();
      this.guard.leave("goal");
      this.emit({ type: "goal_state", goal: this.getGoalSnapshot() });
      return;
    }
    if (state.enabled && state.goal.status === "active") {
      this.syncGoalIdentity(state);
      this.goalTurns += 1;
      this.ledger.upsert(state.goal, this.goalTurns);
      this.emit({ type: "goal_state", goal: this.getGoalSnapshot() });
      if (this.hostStopped || this.suppressContinuation || this.isPaused) return;
      const activity = this.port.computeContinuationActivity();
      if (this.lastContinuationActivity !== undefined && activity === this.lastContinuationActivity) {
        this.suppressContinuation = true;
        return;
      }
      this.lastContinuationActivity = activity;
      const prompt = this.port.buildGoalContinuationPrompt();
      if (!prompt) return;
      this.scheduleContinuation(prompt);
    }
  }

  /** 清理在途计时器并释放模式占位。 */
  public dispose(): void {
    this.cancelPendingContinuation();
    this.guidedInterview = false;
    this.goalToolAdded = false;
  }

  private async prepareExclusiveEntry(target: "precise" | "goal"): Promise<void> {
    if (this.guard.active === "none" || this.guard.active === target) return;
    if (this.guard.active === "precise") this.exitPreciseIfActive();
    else if (this.guard.active === "goal") await this.exitGoalIfActive();
    else await this.port.exitOtherActiveMode();
  }

  /** 放弃当前目标：账本记为 dropped、撤回 goal 工具、释放互斥槽位并广播 goal_state。 */
  private async dropGoalRun(): Promise<void> {
    const dropped = await this.port.dropGoal();
    if (dropped) this.ledger.upsert(dropped, this.goalTurns, { status: "dropped" });
    await this.deactivateGoalTool();
    this.guard.leave("goal");
    this.goalTurns = 0;
    this.goalId = undefined;
    this.emitGoalSnapshot();
  }

  private syncGoalIdentity(state: KernelGoalState): void {
    if (this.goalId !== state.goal.id) {
      this.goalId = state.goal.id;
      this.goalTurns = 0;
    }
  }

  private resetGoalRunFlags(guided = false): void {
    this.cancelPendingContinuation();
    this.guidedInterview = guided;
    this.hostStopped = false;
    this.suppressContinuation = false;
    this.lastContinuationActivity = undefined;
  }

  private async activateGoalGuard(): Promise<void> {
    if (this.guard.active !== "goal") this.guard.enter("goal");
    this.goalToolAdded = true;
    await this.port.setGoalToolActive(true);
  }

  private emitGoalSnapshot(): GoalModeSnapshot {
    const snap = this.getGoalSnapshot();
    this.emit({ type: "goal_state", goal: snap });
    return snap;
  }

  private async deactivateGoalTool(): Promise<void> {
    if (!this.goalToolAdded) return;
    this.goalToolAdded = false;
    await this.port.setGoalToolActive(false);
  }

  private cancelPendingContinuation(): void {
    this.continuationGen++;
    if (this.continuationTimer) {
      clearTimeout(this.continuationTimer);
      this.continuationTimer = undefined;
    }
  }

  private scheduleContinuation(prompt: string): void {
    this.cancelPendingContinuation();
    const gen = this.continuationGen;
    this.continuationTimer = setTimeout(() => {
      this.continuationTimer = undefined;
      if (gen !== this.continuationGen || this.hostStopped || this.suppressContinuation || this.isPaused) return;
      if (this.port.isDisposed() || this.port.isStreaming()) return;
      const state = this.port.getKernelGoalState();
      if (!state?.enabled || state.goal.status !== "active") return;
      void this.port.dispatchManagedPrompt(prompt, { synthetic: true }).catch(() => {});
    }, 350);
    this.continuationTimer.unref?.();
  }
}
