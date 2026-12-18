/** 真实 OMP 19.7.1 createAgentSession 集成验证：目标/精准/计划互斥协同、Pause 闸门、定时调度与历史恢复。 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { agentPauseGate } from "@oh-my-pi/pi-agent-core";
import { createAgentSession, SessionManager, type AgentSession, type AgentSessionEvent } from "@oh-my-pi/pi-coding-agent";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import type { EventBody } from "@omp-bot/protocol";
import type { DesktopStream } from "./desktop-stream.ts";
import { attachSessionWorkflowHosts } from "./session-hosts.ts";
import { admittedBuiltinTools, validateToolCatalog } from "./tool-policy.ts";
import { readSessionWorkflowHistory } from "./workflow-history.ts";

async function withRealSession(
  run: (ctx: { session: AgentSession; modelRegistry: ModelRegistry; cwd: string }) => Promise<void>,
): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-wf-adapter-"));
  const cwd = path.join(root, "ws");
  const agentDir = path.join(root, "agent");
  await fs.mkdir(cwd, { recursive: true });
  await fs.mkdir(agentDir, { recursive: true });

  let session: AgentSession | undefined;
  let authStorage: AuthStorage | undefined;
  try {
    const settings = await Settings.init({ cwd, agentDir, inMemory: true });
    authStorage = await AuthStorage.create(path.join(agentDir, "auth.db"));
    const modelRegistry = new ModelRegistry(authStorage, path.join(agentDir, "models.json"));
    const toolNames = admittedBuiltinTools(true, true);
    const created = await createAgentSession({
      cwd,
      agentDir,
      settings,
      authStorage,
      modelRegistry,
      sessionManager: SessionManager.inMemory(cwd),
      toolNames,
      restrictToolNames: true,
      allowedSpecialTools: ["propose", "goal"],
      enableMCP: false,
      enableLsp: false,
      disableExtensionDiscovery: true,
      skills: [],
      contextFiles: [],
      promptTemplates: [],
      slashCommands: [],
    });
    session = created.session;
    await run({ session, modelRegistry, cwd });
  } finally {
    if (agentPauseGate.paused) agentPauseGate.resume();
    await session?.dispose();
    authStorage?.close();
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

describe("OMP 19.7.1 工作流宿主与目标模式适配器集成测试", () => {
  it("goal 工具精确准入、Plan/Goal/Precise 三向互斥协同、sleepBlocker 与 Pause 兜底释放", async () => {
    await withRealSession(async ({ session, modelRegistry }) => {
      const toolNames = admittedBuiltinTools(true, true);
      expect(session.getAllToolNames()).toContain("goal");
      expect(session.getActiveToolNames()).not.toContain("goal");
      expect(() => validateToolCatalog(session, toolNames, undefined, false, true, false, true)).not.toThrow();
      expect(() => validateToolCatalog(session, toolNames, undefined, false, true, false, false)).toThrow(/会话工具准入失败：(?:propose|goal)/);

      const events: EventBody[] = [];
      const dispatched: string[] = [];
      let rebindCount = 0;
      let rawObserver: ((ev: AgentSessionEvent) => void) | undefined;
      const fakeEvents = { setRawObserver: (fn?: (ev: AgentSessionEvent) => void) => { rawObserver = fn; } } as unknown as DesktopStream;

      const hosts = await attachSessionWorkflowHosts({
        session,
        modelRegistry,
        events: fakeEvents,
        rebindTools: async () => { rebindCount++; },
        emit: ev => events.push(ev),
        dispatchTurn: async message => { dispatched.push(message); },
        dispatchSchedule: async (item, receipt) => {
          dispatched.push(item.text);
          receipt.admitted(false);
          receipt.delivered();
          return undefined;
        },
        returnSchedule: async () => false,
      });

      try {
        expect(rawObserver).toBeDefined();
        expect(hosts.sleepBlocker()).toBeUndefined();

        // 1) 创建目标：激活原生 goal 工具、触发 rebind、阻止空闲休眠
        const g1 = await hosts.workflow.orchestrator.goalAction({ op: "create", objective: "核验目标上下文闭环", tokenBudget: 50_000 });
        expect(g1.status).toBe("active");
        expect(session.getActiveToolNames()).toContain("goal");
        expect(rebindCount).toBeGreaterThanOrEqual(1);
        expect(hosts.sleepBlocker()).toBe("goal_active");
        expect(hosts.stateSnapshot().goal?.objective).toBe("核验目标上下文闭环");

        // 2) preparePlanEnter 彻底退出 Goal（inactive + dropped）并隐藏 goal 工具，再进入 Plan
        await hosts.preparePlanEnter();
        expect(session.getActiveToolNames()).not.toContain("goal");
        expect(hosts.workflow.orchestrator.getGoalSnapshot().status).toBe("inactive");
        expect(hosts.workflow.orchestrator.getGoalSnapshot().history?.[0]?.status).toBe("dropped");
        const planSnap = await hosts.plan.orchestrator.enter();
        expect(planSnap.status).toBe("planning");
        expect(hosts.sleepBlocker()).toBe("plan_active");

        // 3) 开启 Precise 自动有序退出 Plan（且不会残留 paused goal）
        const preciseSnap = await hosts.workflow.orchestrator.togglePrecise({ enabled: true });
        expect(preciseSnap.enabled).toBe(true);
        expect(hosts.plan.orchestrator.getSnapshot().status).toBe("inactive");
        expect(hosts.workflow.orchestrator.getGoalSnapshot().status).toBe("inactive");
        expect(hosts.sleepBlocker()).toBeUndefined();

        // 4) Pause 闸门生效时阻止休眠与立即触发定时任务；解除后可正常派发
        const added = await hosts.workflow.orchestrator.addSchedule({ when: "30m", text: "定时巡检单测" });
        expect(hosts.stateSnapshot().schedule?.items).toHaveLength(1);
        await expect(hosts.workflow.orchestrator.addSchedule({ when: "not-a-time", text: "非法时间" }))
          .rejects.toThrow("定时时间格式无效");

        hosts.workflow.orchestrator.setPause({ paused: true });
        expect(agentPauseGate.paused).toBe(true);
        expect(hosts.sleepBlocker()).toBe("agent_paused");
        await expect(hosts.workflow.orchestrator.runScheduleNow({ id: added.item.id }))
          .rejects.toThrow("当前处于全局暂停态");

        hosts.workflow.orchestrator.setPause({ paused: false });
        const fired = await hosts.workflow.orchestrator.runScheduleNow({ id: added.item.id });
        expect(fired.fired).toBe(true);
        expect(dispatched).toEqual(["定时巡检单测"]);
        expect(events.some(e => e.type === "schedule_fired" && e.scheduleFired?.item.id === added.item.id)).toBe(true);

        const first = await hosts.workflow.orchestrator.addSchedule({ when: "30m", text: "只取消此项" });
        const second = await hosts.workflow.orchestrator.addSchedule({ when: "31m", text: "保留此项" });
        expect(hosts.workflow.orchestrator.cancelSchedule({ id: first.item.id })).toEqual({
          cancelled: 1, snapshot: { items: [second.item] },
        });
        expect(session.scheduledPrompts.prompts).toEqual([second.item]);
        expect(hosts.workflow.orchestrator.cancelSchedule({ all: true })).toEqual({
          cancelled: 1, snapshot: { items: [] },
        });
        expect(session.scheduledPrompts.prompts).toEqual([]);

        // 5) 再次暂停后直接 dispose，必须兜底释放全局 agentPauseGate
        hosts.workflow.orchestrator.setPause({ paused: true });
        expect(agentPauseGate.paused).toBe(true);
      } finally {
        hosts.dispose();
      }
      expect(agentPauseGate.paused).toBe(false);
    });
  }, 30_000);

  it("扁平、缺时间与非目标模式均不恢复旧目标；无编号的完成回执只认对应目标", () => {
    const manager = SessionManager.inMemory(process.cwd());
    const session = { sessionManager: manager } as AgentSession;
    const first = {
      id: "g1", objective: "第一项目标", status: "active",
      tokensUsed: 130, timeUsedSeconds: 12, createdAt: 1000, updatedAt: 2000,
    };
    manager.appendModeChange("goal", { goal: first });
    manager.appendModeChange("none");
    manager.appendCustomEntry("goal-completed", { objective: first.objective, tokensUsed: 155 });
    manager.appendModeChange("goal", { ...first, id: "g2", objective: "扁平旧记录" });
    manager.appendModeChange("none");
    manager.appendModeChange("goal", { goal: { ...first, id: "g3", objective: "缺少时间", createdAt: undefined } });
    const legacy = readSessionWorkflowHistory(session);
    expect(legacy.goal).toBeUndefined();
    expect(legacy.goalHistory?.map(g => [g.id, g.status, g.tokensUsed, g.createdAt])).toEqual([
      ["g1", "complete", 155, 1000],
      ["g2", "history", 130, 1000],
      ["g3", "history", 130, undefined],
    ]);
    // 非目标退出和无关的完成回执不应被归到最后一条旧记录。
    manager.appendModeChange("none", { approvedPlanFilePath: "local://PLAN.md" });
    manager.appendCustomEntry("goal-completed", { objective: "独立的完成记录", tokensUsed: 20 });
    const history = readSessionWorkflowHistory(session).goalHistory;
    expect(history?.at(-2)).toMatchObject({ id: "g3", status: "history", objective: "缺少时间" });
    expect(history?.at(-1)).toMatchObject({ status: "complete", objective: "独立的完成记录" });
  });

  it("readSessionWorkflowHistory 从真实会话分支精确还原目标历史、轮次计数与精准模式", () => {
    const manager = SessionManager.inMemory(process.cwd());
    const fakeSession = { sessionManager: manager } as unknown as AgentSession;
    const assistantMsg = (text: string) => ({
      role: "assistant" as const,
      content: [{ type: "text" as const, text }],
      api: "openai-responses" as const,
      provider: "openai",
      model: "fixture",
      stopReason: "stop" as const,
      timestamp: Date.now(),
      usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 30, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    });

    // 目标一：活跃 2 轮后完成
    manager.appendModeChange("goal", {
      goal: {
        id: "goal-1", objective: "补齐目标模式单测", status: "active",
        tokensUsed: 1200, tokenBudget: 50_000, timeUsedSeconds: 18, createdAt: 900, updatedAt: 1000,
      },
    });
    manager.appendMessage({ role: "user", content: "开始", timestamp: 1001 });
    manager.appendMessage(assistantMsg("第一轮进展"));
    manager.appendMessage(assistantMsg("第二轮完成"));
    manager.appendModeChange("none");
    manager.appendCustomEntry("goal-completed", {
      id: "goal-1", objective: "补齐目标模式单测", tokensUsed: 2400, tokenBudget: 50_000, timeUsedSeconds: 40, updatedAt: 2000,
    });

    // 目标二：活跃 1 轮后暂停
    manager.appendModeChange("goal", {
      goal: {
        id: "goal-2", objective: "排查上下文窗口", status: "active",
        tokensUsed: 500, timeUsedSeconds: 5, createdAt: 2900, updatedAt: 3000,
      },
    });
    manager.appendMessage(assistantMsg("目标二首轮"));
    manager.appendModeChange("goal_paused", {
      goal: {
        id: "goal-2", objective: "排查上下文窗口", status: "paused",
        tokensUsed: 650, timeUsedSeconds: 9, createdAt: 2900, updatedAt: 3500,
      },
    });

    const snap1 = readSessionWorkflowHistory(fakeSession);
    expect(snap1.precise).toBe(false);
    expect(snap1.goal?.enabled).toBe(false);
    expect(snap1.goal?.goal).toMatchObject({ id: "goal-2", status: "paused", tokensUsed: 650 });
    expect(snap1.goalTurns).toBe(1);
    expect(snap1.goalHistory?.map(item => [item.id, item.status, item.turns, item.tokensUsed])).toEqual([
      ["goal-1", "complete", 2, 2400],
      ["goal-2", "paused", 1, 650],
    ]);

    // 切入精准模式后，precise 为 true 且后续助手回复不再计入 goalTurns
    manager.appendModeChange("precise");
    manager.appendMessage(assistantMsg("精准模式回复"));
    const snap2 = readSessionWorkflowHistory(fakeSession);
    expect(snap2.precise).toBe(true);
    expect(snap2.goal).toBeUndefined();
    expect(snap2.goalTurns).toBe(0);
    expect(snap2.goalHistory?.at(-1)).toMatchObject({ id: "goal-2", status: "history", turns: 1, createdAt: 2900 });
  });
});
