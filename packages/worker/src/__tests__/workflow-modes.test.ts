import { afterEach, describe, expect, it, vi } from "bun:test";
import type { EventBody, GoalModeSnapshot, PauseModeSnapshot, PreciseModeSnapshot, ScheduleSnapshot } from "@omp-bot/protocol";
import { WorkflowModeGuard } from "../orchestrator/mode-guard.ts";
import { WorkflowModeOrchestrator } from "../orchestrator/workflow-modes.ts";
import type { KernelGoalRecord, KernelGoalState, ManagedPromptOptions, WorkflowSessionPort } from "../orchestrator/workflow-ports.ts";

function createMockPort() {
  let precise = false;
  let goalState: KernelGoalState | undefined;
  let historyGoal: KernelGoalState | undefined;
  let pause: PauseModeSnapshot = { paused: false };
  let goalToolActive = false;
  let otherModeExited = 0;
  let sendGoalContextCalls = 0;
  let nonGoalToolInTurn = false;
  let canDispatch = true;
  let goalSeq = 0;
  const dispatched: Array<{ message: string; options?: ManagedPromptOptions }> = [];
  const completedLogs: KernelGoalRecord[] = [];
  const schedules: ScheduleSnapshot["items"] = [];

  const port: WorkflowSessionPort = {
    canDispatchGoalContinuation: () => canDispatch,
    getKernelPrecise: () => precise,
    setKernelPrecise: enabled => { precise = enabled; },
    getKernelGoalState: () => goalState,
    finalizeCompletedGoal: goal => {
      completedLogs.push(goal);
      goalState = undefined;
    },
    createOrReplaceGoal: async (objective, tokenBudget) => {
      const now = Date.now();
      goalState = {
        enabled: true,
        mode: "active",
        goal: {
          id: `g-${++goalSeq}`, objective, status: "active", tokensUsed: 1200,
          tokenBudget, timeUsedSeconds: 10, createdAt: now, updatedAt: now,
        },
      };
      return goalState;
    },
    resumeGoal: async () => {
      if (!goalState) throw new Error("没有可恢复的目标");
      goalState = { ...goalState, enabled: true, mode: "active", goal: { ...goalState.goal, status: "active" } };
      return goalState;
    },
    pauseGoal: async () => {
      if (!goalState) return undefined;
      goalState = { ...goalState, enabled: false, goal: { ...goalState.goal, status: "paused" } };
      return goalState;
    },
    dropGoal: async () => {
      const prev = goalState?.goal;
      goalState = undefined;
      return prev ? { ...prev, status: "dropped" } : undefined;
    },
    updateGoalBudget: async tokenBudget => {
      if (!goalState) return undefined;
      const exceeded = tokenBudget !== undefined && goalState.goal.tokensUsed >= tokenBudget;
      const nextStatus = exceeded ? "budget-limited" : goalState.goal.status === "budget-limited" ? "active" : goalState.goal.status;
      goalState = {
        ...goalState,
        enabled: nextStatus === "active" ? true : goalState.enabled,
        goal: { ...goalState.goal, tokenBudget, status: nextStatus },
      };
      return goalState;
    },
    setGoalToolActive: async active => { goalToolActive = active; },
    sendGoalContext: async () => { sendGoalContextCalls++; },
    resumeGoalFromHistory: async goal => {
      goalState = goal.goal.status === "active"
        ? { ...goal, enabled: false, goal: { ...goal.goal, status: "paused" } }
        : goal;
    },
    hasNonGoalToolCallInTurn: () => nonGoalToolInTurn,
    renderGuidedGoalPrompt: initial => `GUIDED:${initial ?? ""}`,
    buildGoalContinuationPrompt: () => goalState?.goal.status === "active" ? "CONTINUE_GOAL" : undefined,
    dispatchGoalContinuation: async message => { dispatched.push({ message, options: { synthetic: true } }); },
    getPauseState: () => pause,
    setPauseState: paused => {
      pause = paused ? { paused: true, pausedAt: Date.now() } : { paused: false };
      return pause;
    },
    readHistoryWorkflow: () => ({ precise: false, goal: historyGoal, goalTurns: historyGoal ? 2 : 0 }),
    listSchedules: () => ({ items: [...schedules] }),
    addSchedule: async (_when, text) => {
      const item = { id: schedules.length + 1, text, dueAt: Date.now() + 60_000, createdAt: Date.now() };
      schedules.push(item);
      return { item, snapshot: { items: [...schedules] } };
    },
    cancelSchedule: params => {
      const before = schedules.length;
      if (params.all) schedules.length = 0;
      else {
        const idx = schedules.findIndex(item => item.id === params.id);
        if (idx >= 0) schedules.splice(idx, 1);
      }
      return { cancelled: before - schedules.length, snapshot: { items: [...schedules] } };
    },
    runScheduleNow: async id => {
      const idx = schedules.findIndex(item => item.id === id);
      if (idx < 0) return { fired: false, snapshot: { items: [...schedules] } };
      const [item] = schedules.splice(idx, 1);
      dispatched.push({ message: item.text });
      return { fired: true, snapshot: { items: [...schedules] } };
    },
    exitOtherActiveMode: async () => { otherModeExited++; },
    dispatchManagedPrompt: async (msg, options) => { dispatched.push({ message: msg, options }); },
    readPreciseSnapshot: (): PreciseModeSnapshot => ({ enabled: precise }),
    readGoalSnapshot: (turns, guided): GoalModeSnapshot => {
      if (guided) return { status: "guided", turns, tokensUsed: 0 };
      if (!goalState) return { status: "inactive", turns: 0, tokensUsed: 0 };
      return {
        status: goalState.goal.status, id: goalState.goal.id, objective: goalState.goal.objective,
        turns, tokensUsed: goalState.goal.tokensUsed, tokenBudget: goalState.goal.tokenBudget,
      };
    },
  };

  return {
    port,
    get goalToolActive() { return goalToolActive; },
    get otherModeExited() { return otherModeExited; },
    get sendGoalContextCalls() { return sendGoalContextCalls; },
    dispatched,
    completedLogs,
    setCanDispatch(next: boolean) { canDispatch = next; },
    setNonGoalToolInTurn(called: boolean) { nonGoalToolInTurn = called; },
    setHistoryGoal(next: KernelGoalState | undefined) { historyGoal = next; },
    markGoalComplete() {
      if (goalState) goalState = { ...goalState, enabled: false, mode: "exiting", reason: "completed", goal: { ...goalState.goal, status: "complete" } };
    },
    markGoalBudgetLimited() {
      if (goalState) goalState = { ...goalState, enabled: false, goal: { ...goalState.goal, status: "budget-limited", tokensUsed: 5000, tokenBudget: 5000 } };
    },
  };
}

describe("WorkflowModeOrchestrator（M3-S4 零 SDK 编排器）", () => {
  afterEach(() => vi.useRealTimers());
  it("Precise 与 Goal 严格互斥且自动有序退出旧模式并维护 goal 工具激活态", async () => {
    const mock = createMockPort();
    const guard = new WorkflowModeGuard();
    const events: EventBody[] = [];
    const orch = new WorkflowModeOrchestrator(mock.port, guard, ev => events.push(ev));

    const p1 = await orch.togglePrecise({ enabled: true });
    expect(p1.enabled).toBe(true);
    expect(guard.active).toBe("precise");

    // 切入 Goal 时自动退出 Precise 并激活 goal 工具
    const g1 = await orch.goalAction({ op: "create", objective: "补齐全部单元测试", tokenBudget: 200_000 });
    expect(g1.status).toBe("active");
    expect(g1.tokenBudget).toBe(200_000);
    expect(orch.getPreciseSnapshot().enabled).toBe(false);
    expect(guard.active).toBe("goal");
    expect(mock.goalToolActive).toBe(true);
    expect(orch.isGoalActive).toBe(true);

    // 暂停 Goal 释放 goal 工具且不阻睡，但仍占据互斥模式槽位
    const g2 = await orch.goalAction({ op: "pause" });
    expect(g2.status).toBe("paused");
    expect(guard.active).toBe("goal");
    expect(mock.goalToolActive).toBe(false);
    expect(orch.isGoalActive).toBe(false);

    // 从暂停中 Goal 切入 Precise 时，彻底退出 Goal（inactive + dropped）再激活 Precise
    const pFromPaused = await orch.togglePrecise({ enabled: true });
    expect(pFromPaused.enabled).toBe(true);
    expect(guard.active).toBe("precise");
    expect(orch.getGoalSnapshot().status).toBe("inactive");
    expect(orch.getGoalSnapshot().history?.[0]?.status).toBe("dropped");
    expect(mock.goalToolActive).toBe(false);

    // 重新创建 Goal 并切回 Precise，同样彻底退出活跃 Goal（不再残留在 paused 态）
    await orch.goalAction({ op: "create", objective: "第二轮互斥目标" });
    expect(guard.active).toBe("goal");
    const p2 = await orch.togglePrecise({ enabled: true });
    expect(p2.enabled).toBe(true);
    expect(guard.active).toBe("precise");
    expect(orch.getGoalSnapshot().status).toBe("inactive");
    expect(orch.getGoalSnapshot().history?.[0]?.status).toBe("dropped");
    expect(mock.goalToolActive).toBe(false);
    orch.dispose();
  });

  it("普通空轮仍续一次，空续轮立即停，并响应宿主中止与完成收口", async () => {
    vi.useFakeTimers();
    const mock = createMockPort();
    const guard = new WorkflowModeGuard();
    const orch = new WorkflowModeOrchestrator(mock.port, guard, () => {});

    await orch.goalAction({ op: "create", objective: "通过集成验收" });
    expect(mock.sendGoalContextCalls).toBe(1);
    await orch.onTurnSettled();
    expect(orch.getGoalSnapshot().turns).toBe(1);
    vi.advanceTimersByTime(350);
    expect(mock.dispatched).toEqual([{ message: "CONTINUE_GOAL", options: { synthetic: true } }]);

    // 第一次真实续跑无工具活动，立即停止。
    await orch.onTurnSettled("");
    expect(orch.getGoalSnapshot().turns).toBe(2);
    vi.advanceTimersByTime(350);
    expect(mock.dispatched).toHaveLength(1);

    // 用户新消息解除抑制，但宿主 abort 后立即阻断续跑
    orch.onUserPromptSubmitted();
    orch.onHostAbort();
    await orch.onTurnSettled();
    vi.advanceTimersByTime(350);
    expect(mock.dispatched).toHaveLength(1);

    // 模型标记 goal complete 时自动收口并撤回 goal 工具，且保留会话目标历史供概览展示
    mock.markGoalComplete();
    await orch.onTurnSettled();
    expect(mock.completedLogs).toHaveLength(1);
    expect(mock.goalToolActive).toBe(false);
    expect(guard.active).toBe("none");
    const afterComplete = orch.getGoalSnapshot();
    expect(afterComplete.history).toHaveLength(1);
    expect(afterComplete.history?.[0]?.status).toBe("complete");
    expect(afterComplete.history?.[0]?.objective).toBe("通过集成验收");
    expect(afterComplete.history?.[0]?.turns).toBe(4);

    // 同一会话再设第二个目标并放弃后，历史按最新优先完整保留全部目标状态
    await orch.goalAction({ op: "create", objective: "第二个验证目标" });
    await orch.goalAction({ op: "drop" });
    const afterSecond = orch.getGoalSnapshot();
    expect(afterSecond.history?.map(h => [h.objective, h.status])).toEqual([
      ["第二个验证目标", "dropped"],
      ["通过集成验收", "complete"],
    ]);
    orch.dispose();
  });

  it.each(["重复", "空"] as const)("工具续轮有变化才推进，遇到%s时停止；普通介入重新开始", async last => {
    vi.useFakeTimers();
    const mock = createMockPort();
    const orch = new WorkflowModeOrchestrator(mock.port, new WorkflowModeGuard(), () => {});
    try {
      await orch.goalAction({ op: "create", objective: "续轮差分" });
      for (const [index, activity] of [undefined, "工具甲", "工具乙", last === "重复" ? "工具乙" : ""].entries()) {
        await orch.onTurnSettled(activity);
        vi.advanceTimersByTime(350);
        expect(mock.dispatched).toHaveLength(Math.min(3, index + 1));
      }
      // 用户在续轮中插话或原生自行交付的新轮不是续轮。
      await orch.onTurnSettled();
      vi.advanceTimersByTime(350);
      expect(mock.dispatched).toHaveLength(4);
    } finally {
      orch.dispose();
    }
  });

  it("实际派发前重新检查队列、暂停和预算，普通预算修改不能解除宿主停止", async () => {
    vi.useFakeTimers();
    const mock = createMockPort();
    const orch = new WorkflowModeOrchestrator(mock.port, new WorkflowModeGuard(), () => {});
    try {
      await orch.goalAction({ op: "create", objective: "执行边界" });
      await orch.onTurnSettled();
      mock.setCanDispatch(false);
      vi.advanceTimersByTime(350);
      mock.setCanDispatch(true);
      await orch.onTurnSettled();
      orch.setPause({ paused: true });
      vi.advanceTimersByTime(350);
      orch.setPause({ paused: false });
      await orch.onTurnSettled();
      mock.markGoalBudgetLimited();
      vi.advanceTimersByTime(350);
      expect(mock.dispatched).toEqual([]);
      await orch.goalAction({ op: "budget", tokenBudget: 100_000 });
      orch.onHostAbort();
      await orch.goalAction({ op: "budget", tokenBudget: 200_000 });
      await orch.onTurnSettled();
      vi.advanceTimersByTime(350);
      expect(mock.dispatched).toEqual([]);
    } finally {
      orch.dispose();
    }
  });

  it("支持 Guided Goal 访谈派发与 Pause 全局暂停状态事件", async () => {
    const mock = createMockPort();
    const guard = new WorkflowModeGuard();
    const events: EventBody[] = [];
    const orch = new WorkflowModeOrchestrator(mock.port, guard, ev => events.push(ev));

    const attachment = { kind: "image" as const, name: "spec.png", path: "/tmp/spec.png", mimeType: "image/png" };
    const guided = await orch.goalAction({ op: "guided", initialPrompt: "迁移鉴权模块", attachments: [attachment] });
    expect(guided.status).toBe("guided");
    expect(mock.goalToolActive).toBe(true);
    expect(mock.dispatched).toEqual([{ message: "GUIDED:迁移鉴权模块", options: { synthetic: true, attachments: [attachment] } }]);
    const image = { kind: "image" as const, path: "受控图片.png", name: "受控图片.png" };
    await orch.goalAction({ op: "guided", initialPrompt: " 甲🙂乙 ", attachments: [image], imagePositions: [{ index: 0, offset: 4 }] });
    expect(mock.dispatched.at(-1)).toEqual({
      message: "GUIDED:甲🙂乙",
      options: { synthetic: true, attachments: [image], imagePositions: [{ index: 0, offset: "GUIDED:甲🙂".length }] },
    });

    // 引导访谈阶段若助手越界调用非 goal 工具且未创建目标，自动兜底退出访谈态
    mock.setNonGoalToolInTurn(true);
    await orch.onTurnSettled();
    expect(orch.getGoalSnapshot().status).toBe("inactive");
    expect(mock.goalToolActive).toBe(false);
    expect(guard.active).toBe("none");

    const paused = orch.setPause({ paused: true });
    expect(paused.paused).toBe(true);
    expect(orch.isPaused).toBe(true);
    expect(events.some(e => e.type === "pause_state" && e.pause?.paused === true)).toBe(true);

    const resumed = orch.setPause({ paused: false });
    expect(resumed.paused).toBe(false);
    expect(orch.isPaused).toBe(false);
    orch.dispose();
  });

  it("重连恢复活跃目标经 onThreadResumed 自动暂停，且调高预算可从 budget-limited 恢复运行", async () => {
    const mock = createMockPort();
    mock.setHistoryGoal({
      enabled: true,
      mode: "active",
      goal: { id: "g-old", objective: "过夜批量迁移", status: "active", tokensUsed: 8000, timeUsedSeconds: 120, createdAt: 100, updatedAt: 200 },
    });
    const guard = new WorkflowModeGuard();
    const orch = new WorkflowModeOrchestrator(mock.port, guard, () => {});

    await orch.reconcileFromHistory();
    expect(orch.getGoalSnapshot()).toMatchObject({ status: "paused", id: "g-old", turns: 2 });
    expect(guard.active).toBe("goal");
    expect(orch.isGoalActive).toBe(false);
    expect(mock.goalToolActive).toBe(false);

    // 恢复目标并触发 sendGoalContext
    const resumed = await orch.goalAction({ op: "resume" });
    expect(resumed.status).toBe("active");
    expect(mock.sendGoalContextCalls).toBe(1);
    expect(guard.active).toBe("goal");

    // 触达预算后调高预算自动恢复 active 与 goal 工具
    mock.markGoalBudgetLimited();
    const raised = await orch.goalAction({ op: "budget", tokenBudget: 100_000 });
    expect(raised.status).toBe("active");
    expect(raised.tokenBudget).toBe(100_000);
    expect(guard.active).toBe("goal");
    expect(mock.goalToolActive).toBe(true);
    orch.dispose();
  });
});
