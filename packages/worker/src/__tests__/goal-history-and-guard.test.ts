/** 工作流互斥守卫、目标历史账本及 M3-S4 编排器边界流程单测（零上游 SDK 依赖）。 */
import { describe, expect, it } from "bun:test";
import type { EventBody, GoalModeSnapshot, PauseModeSnapshot, PreciseModeSnapshot, ScheduleSnapshot } from "@omp-bot/protocol";
import { GoalHistoryLedger } from "../orchestrator/goal-history.ts";
import { WorkflowModeGuard } from "../orchestrator/mode-guard.ts";
import { WorkflowModeOrchestrator } from "../orchestrator/workflow-modes.ts";
import type { KernelGoalRecord, KernelGoalState, WorkflowHistorySnapshot, WorkflowSessionPort } from "../orchestrator/workflow-ports.ts";

interface MockPortOptions {
  /** 历史恢复返回值。 */ history?: WorkflowHistorySnapshot;
  /** 初始内核目标态。 */ initialGoal?: KernelGoalState;
  /** 初始精准模式。 */ initialPrecise?: boolean;
  /** 初始流式状态。 */ streaming?: boolean;
}

function createHarness(opts: MockPortOptions = {}) {
  let precise = opts.initialPrecise ?? false;
  let goalState: KernelGoalState | undefined = opts.initialGoal;
  let pause: PauseModeSnapshot = { paused: false };
  let goalToolActive = false;
  let otherModeExited = 0;
  let streaming = opts.streaming ?? false;
  let disposed = false;
  let goalSeq = 0;
  const dispatched: string[] = [];
  const persistedPrecise: boolean[] = [];
  const completedLogs: KernelGoalRecord[] = [];
  const schedules: ScheduleSnapshot["items"] = [];
  const events: EventBody[] = [];

  const port: WorkflowSessionPort = {
    canDispatchGoalContinuation: () => !streaming && !disposed,
    getKernelPrecise: () => precise,
    setKernelPrecise: (enabled, persist) => {
      precise = enabled;
      if (persist) persistedPrecise.push(enabled);
    },
    getKernelGoalState: () => goalState,
    finalizeCompletedGoal: goal => {
      completedLogs.push(goal);
      goalState = undefined;
    },
    createOrReplaceGoal: async (objective, tokenBudget) => {
      goalState = {
        enabled: true,
        mode: "active",
        goal: {
          id: `g-${++goalSeq}`, objective, status: "active", tokensUsed: 500,
          tokenBudget, timeUsedSeconds: 12, createdAt: 1000 + goalSeq, updatedAt: 1000 + goalSeq,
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
      goalState = { ...goalState, goal: { ...goalState.goal, tokenBudget } };
      return goalState;
    },
    setGoalToolActive: async active => { goalToolActive = active; },
    sendGoalContext: async () => {},
    resumeGoalFromHistory: async goal => {
      goalState = goal.goal.status === "active"
        ? { ...goal, enabled: false, goal: { ...goal.goal, status: "paused" } }
        : goal;
      await orch.onKernelGoalUpdated(goalState);
    },
    hasNonGoalToolCallInTurn: () => false,
    renderGuidedGoalPrompt: initial => `GUIDED:${initial ?? ""}`,
    buildGoalContinuationPrompt: () => "CONTINUE",
    dispatchGoalContinuation: async msg => { dispatched.push(msg); },
    getPauseState: () => pause,
    setPauseState: next => {
      pause = next ? { paused: true, pausedAt: 2000 } : { paused: false };
      return pause;
    },
    readHistoryWorkflow: () => opts.history ?? { precise: false, goalTurns: 0 },
    listSchedules: () => ({ items: [...schedules] }),
    addSchedule: async (_when, text) => {
      const item = { id: schedules.length + 1, text, dueAt: 9999, createdAt: 1000 };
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
      dispatched.push(item.text);
      return { fired: true, snapshot: { items: [...schedules] } };
    },
    exitOtherActiveMode: async () => {
      otherModeExited++;
      if (guard.active !== "none") guard.leave(guard.active);
    },
    dispatchManagedPrompt: async msg => { dispatched.push(msg); },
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

  const guard = new WorkflowModeGuard();
  const orch = new WorkflowModeOrchestrator(port, guard, ev => events.push(ev));
  return {
    orch, guard, events, dispatched, persistedPrecise, completedLogs,
    get goalToolActive() { return goalToolActive; },
    get otherModeExited() { return otherModeExited; },
    setGoalState(next: KernelGoalState | undefined) { goalState = next; },
    setStreaming(next: boolean) { streaming = next; },
    setDisposed(next: boolean) { disposed = next; },
  };
}

describe("WorkflowModeGuard 互斥守卫", () => {
  it("同模式幂等重入，冲突模式抛中文提示，不匹配 leave 不误清，reset 清空", () => {
    const guard = new WorkflowModeGuard();
    expect(guard.active).toBe("none");

    guard.enter("plan");
    guard.enter("plan");
    expect(guard.active).toBe("plan");

    expect(() => guard.assertCanEnter("goal")).toThrow("当前正处于计划模式，请先退出后再进入目标模式");
    expect(() => guard.enter("precise")).toThrow("当前正处于计划模式，请先退出后再进入精确编辑模式");

    // 非匹配 leave 不能清掉 plan
    guard.leave("goal");
    expect(guard.active).toBe("plan");

    guard.leave("plan");
    expect(guard.active).toBe("none");

    guard.enter("vibe");
    expect(() => guard.enter("goal")).toThrow("当前正处于宽松编辑模式，请先退出后再进入目标模式");
    guard.reset();
    expect(guard.active).toBe("none");
  });
});

describe("GoalHistoryLedger 目标历史账本", () => {
  it("维护单调递增统计、替换未完成目标为 dropped、保留已完成目标并按最新优先输出拷贝", () => {
    const ledger = new GoalHistoryLedger();
    expect(ledger.list()).toBeUndefined();

    ledger.startGuided("澄清迁移需求");
    expect(ledger.list()).toHaveLength(1);
    expect(ledger.list()?.[0]?.status).toBe("guided");

    // 正式目标入账自动清除临时 guided 项
    ledger.upsert({ id: "g1", objective: "完成单测", status: "active", tokensUsed: 300, timeUsedSeconds: 10, createdAt: 100, updatedAt: 100 }, 2);
    expect(ledger.list()?.map(i => [i.id, i.status, i.turns, i.tokensUsed])).toEqual([["g1", "active", 2, 300]]);

    // 轮次与 tokensUsed 不因旧快照回退
    ledger.upsert({ id: "g1", objective: "完成单测", status: "complete", tokensUsed: 150, timeUsedSeconds: 15, createdAt: 100, updatedAt: 200 }, 1);
    expect(ledger.list()?.[0]).toMatchObject({ id: "g1", status: "complete", turns: 2, tokensUsed: 300, createdAt: 100, updatedAt: 200 });

    // 新目标 markOthersDropped 只终结未完成目标，不影响已完成目标
    ledger.upsert({ id: "g2", objective: "优化性能", status: "paused", tokensUsed: 100, timeUsedSeconds: 8, createdAt: 300, updatedAt: 300 }, 1);
    ledger.upsert({ id: "g3", objective: "修上下文", status: "active", tokensUsed: 50, timeUsedSeconds: 4, createdAt: 400, updatedAt: 400 }, 0, { markOthersDropped: true });
    ledger.updateTurns("g3", 3);
    ledger.updateTurns("g3", 1);

    const snapshot = ledger.list()!;
    expect(snapshot.map(i => [i.id, i.status, i.turns])).toEqual([
      ["g3", "active", 3],
      ["g2", "dropped", 1],
      ["g1", "complete", 2],
    ]);

    // 外部修改返回值不影响内部账本
    snapshot[0]!.objective = "被篡改";
    expect(ledger.list()?.[0]?.objective).toBe("修上下文");

    // seed 全量回填并清理临时 guided
    ledger.seed([{ id: "s1", objective: "历史目标", status: "complete", turns: 5, tokensUsed: 900 }]);
    ledger.startGuided();
    ledger.clearGuided();
    expect(ledger.list()?.map(i => i.id)).toEqual(["s1"]);
  });
});

describe("WorkflowModeOrchestrator 历史恢复、内核回调与异常边界", () => {
  it("还原精准模式不重记日志，原生暂停回灌保留目标与既有历史", async () => {
    const h1 = createHarness({
      history: { precise: true, goalTurns: 0 },
    });
    await h1.orch.reconcileFromHistory();
    expect(h1.guard.active).toBe("precise");
    expect(h1.orch.getPreciseSnapshot().enabled).toBe(true);
    expect(h1.persistedPrecise).toEqual([]);

    const activeGoal: KernelGoalState = {
      enabled: true,
      mode: "active",
      goal: { id: "gh-1", objective: "修复历史恢复", status: "active", tokensUsed: 800, timeUsedSeconds: 20, createdAt: 400, updatedAt: 500 },
    };
    const h2 = createHarness({
      initialGoal: activeGoal,
      history: {
        precise: false,
        goal: activeGoal,
        goalTurns: 3,
        goalHistory: [{ id: "gh-0", objective: "旧目标", status: "complete", turns: 2, tokensUsed: 400 }],
      },
    });
    await h2.orch.reconcileFromHistory();
    expect(h2.guard.active).toBe("goal");
    expect(h2.goalToolActive).toBe(false);
    const snap = h2.orch.getGoalSnapshot();
    expect(snap).toMatchObject({ id: "gh-1", status: "paused", turns: 3 });
    expect(snap.history?.map(i => [i.id, i.status, i.turns])).toEqual([
      ["gh-1", "paused", 3],
      ["gh-0", "complete", 2],
    ]);

    const pausedGoal: KernelGoalState = {
      enabled: false,
      mode: "active",
      goal: { id: "gh-p", objective: "暂停中的目标", status: "paused", tokensUsed: 200, timeUsedSeconds: 12, createdAt: 500, updatedAt: 600 },
    };
    const h3 = createHarness({
      initialGoal: pausedGoal,
      history: { precise: false, goal: pausedGoal, goalTurns: 1 },
    });
    await h3.orch.reconcileFromHistory();
    expect(h3.guard.active).toBe("goal");
    expect(h3.orch.isGoalActive).toBe(false);
    expect(h3.goalToolActive).toBe(false);
    expect(h3.orch.getGoalSnapshot().history?.[0]).toMatchObject({ id: "gh-p", status: "paused", turns: 1 });
    await h3.orch.exitGoalIfActive();
    expect(h3.guard.active).toBe("none");
    expect(h3.orch.getGoalSnapshot().status).toBe("inactive");
    expect(h3.orch.getGoalSnapshot().history?.[0]).toMatchObject({ id: "gh-p", status: "dropped" });
  });

  it("onKernelGoalUpdated 从引导态转正、处理外部切入与放弃/暂停，并同步互斥锁", async () => {
    const h = createHarness();
    await h.orch.goalAction({ op: "guided", initialPrompt: "梳理需求" });
    expect(h.orch.getGoalSnapshot().status).toBe("guided");

    const created: KernelGoalState = {
      enabled: true,
      mode: "active",
      goal: { id: "g-live", objective: "落地完整契约测试", status: "active", tokensUsed: 100, timeUsedSeconds: 5, createdAt: 900, updatedAt: 1000 },
    };
    h.setGoalState(created);
    await h.orch.onKernelGoalUpdated(created);
    expect(h.orch.getGoalSnapshot().status).toBe("active");
    expect(h.orch.getGoalSnapshot().history?.map(i => i.id)).toEqual(["g-live"]);

    // 模型主动 drop 目标释放锁与 goal 工具
    const dropped: KernelGoalState = { ...created, enabled: false, goal: { ...created.goal, status: "dropped" } };
    h.setGoalState(dropped);
    await h.orch.onKernelGoalUpdated(dropped);
    expect(h.guard.active).toBe("none");
    expect(h.goalToolActive).toBe(false);

    // 处于 plan 模式时若内核触发新活跃目标，先退出冲突模式再占位
    h.guard.enter("plan");
    const nextGoal: KernelGoalState = {
      enabled: true,
      mode: "active",
      goal: { id: "g-next", objective: "内核发起的新目标", status: "active", tokensUsed: 0, timeUsedSeconds: 0, createdAt: 2000, updatedAt: 2000 },
    };
    h.setGoalState(nextGoal);
    await h.orch.onKernelGoalUpdated(nextGoal);
    expect(h.otherModeExited).toBe(1);
    expect(h.guard.active).toBe("goal");
    expect(h.goalToolActive).toBe(true);
    h.orch.dispose();
  });

  it("覆盖 create 空描述拦截、budget 更新/清零、exitGoalIfActive 与 pause 阻断续跑", async () => {
    const h = createHarness();
    await expect(h.orch.goalAction({ op: "create", objective: "   " })).rejects.toThrow("创建目标需要填写目标描述");

    await h.orch.goalAction({ op: "create", objective: "目标一", tokenBudget: 12000.9 });
    expect(h.orch.getGoalSnapshot().tokenBudget).toBe(12000);

    // 更新与清零预算
    const b1 = await h.orch.goalAction({ op: "budget", tokenBudget: 50000 });
    expect(b1.tokenBudget).toBe(50000);
    const b2 = await h.orch.goalAction({ op: "budget", tokenBudget: null });
    expect(b2.tokenBudget).toBeUndefined();

    // 全局暂停阻止自动续跑
    h.orch.setPause({ paused: true });
    await h.orch.onTurnSettled();
    await new Promise(r => setTimeout(r, 400));
    expect(h.dispatched).toEqual([]);
    h.orch.setPause({ paused: false });

    // 用户新消息取消尚未触发的续跑计时器
    await h.orch.onTurnSettled("act-2");
    h.orch.onUserPromptSubmitted();
    await new Promise(r => setTimeout(r, 400));
    expect(h.dispatched).toEqual([]);

    // exitGoalIfActive 彻底退出活跃目标（inactive + dropped）并释放锁
    await h.orch.exitGoalIfActive();
    expect(h.guard.active).toBe("none");
    expect(h.goalToolActive).toBe(false);
    expect(h.orch.getGoalSnapshot().status).toBe("inactive");
    expect(h.orch.getGoalSnapshot().history?.[0]?.status).toBe("dropped");

    // exitGoalIfActive 退出引导态并清理临时访谈项
    await h.orch.goalAction({ op: "guided" });
    await h.orch.exitGoalIfActive();
    expect(h.guard.active).toBe("none");
    expect(h.orch.getGoalSnapshot().history?.some(i => i.id === "guided")).toBe(false);

    // 定时任务委派与精准模式幂等切换
    const added = await h.orch.addSchedule({ when: "5m", text: "巡检构建" });
    expect(h.orch.listSchedules().items).toHaveLength(1);
    const ran = await h.orch.runScheduleNow({ id: added.item.id });
    expect(ran.fired).toBe(true);
    expect(h.dispatched).toContain("巡检构建");
    await h.orch.addSchedule({ when: "10m", text: "定时二" });
    expect(h.orch.cancelSchedule({ all: true }).cancelled).toBe(1);
    const pSame = await h.orch.togglePrecise({ enabled: false });
    expect(pSame.enabled).toBe(false);
    h.orch.dispose();
  });
});
