/** 真实受限 AgentSession 重开：验证原生目标暂停回灌、轮次与模式互斥。 */
import { expect, it } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession, SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { goalFromModeData } from "@oh-my-pi/pi-coding-agent/goals/state";
import { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import { WorkflowModeGuard } from "../orchestrator/mode-guard.ts";
import { attachAdapterPlanHost } from "./plan-port.ts";
import { admittedBuiltinTools } from "./tool-policy.ts";
import { attachAdapterWorkflowHost } from "./workflow-port.ts";

async function probeReopen(mode: "goal" | "plan" | "precise", preinitialized = false) {
  const root = await mkdtemp(join(tmpdir(), "omp-goal-reopen-"));
  const agentDir = join(root, "agent");
  let session: AgentSession | undefined;
  let manager: SessionManager | undefined;
  let auth: AuthStorage | undefined;
  try {
    await mkdir(agentDir);
    auth = await AuthStorage.create(join(agentDir, "auth.db"));
    const modelRegistry = new ModelRegistry(auth, join(agentDir, "models.json"));
    const settings = await Settings.init({ cwd: root, agentDir, inMemory: true });
    const open = async (sessionManager: SessionManager) => (await createAgentSession({
      cwd: root, agentDir, authStorage: auth, modelRegistry, settings, sessionManager,
      toolNames: admittedBuiltinTools(true, true), restrictToolNames: true,
      allowedSpecialTools: ["propose", "goal"], enableMCP: false, enableLsp: false,
      disableExtensionDiscovery: true, skills: [], contextFiles: [], promptTemplates: [], slashCommands: [],
    })).session;

    manager = SessionManager.create(root, root);
    const file = manager.getSessionFile()!;
    session = await open(manager);
    const goal = (await session.goalRuntime.createGoal({ objective: "核对重开的目标", tokenBudget: 1_000 })).goal;
    // 用 SDK 写入两轮已完成消息，不请求模型。
    for (const turn of [1, 2]) {
      manager.appendMessage({ role: "user", content: `第 ${turn} 轮`, timestamp: Date.now() });
      manager.appendMessage({
        role: "assistant", api: "openai-completions", provider: "fixture", model: "fixture",
        content: [{ type: "text", text: `第 ${turn} 轮进展` }], timestamp: Date.now(), stopReason: "stop",
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      });
    }
    if (mode !== "goal") manager.appendModeChange(mode);
    await manager.flush();
    await session.dispose();
    session = undefined;
    await manager.close();
    manager = await SessionManager.open(file, undefined, undefined, { throwIfMissing: true });
    session = await open(manager);
    if (preinitialized) {
      const persistedGoal = goalFromModeData(manager.buildSessionContext().modeData)!;
      session.setGoalModeState({ enabled: true, mode: "active", goal: persistedGoal });
    }

    const guard = new WorkflowModeGuard();
    let dispatches = 0;
    const dispatchTurn = async () => {
      dispatches++;
      throw new Error("重开时不得派发模型轮次");
    };
    const snapshots: Array<{ status: string; sameId: boolean; turns: number; slot: string }> = [];
    const callbacks: Array<{ status?: string; sameId: boolean; sameCreatedAt: boolean; slot: string }> = [];
    const plan = attachAdapterPlanHost({ session, modelRegistry, guard, dispatchTurn, rebindTools: async () => {}, emit: () => {} });
    const workflow = attachAdapterWorkflowHost({
      session, guard, dispatchTurn, rebindTools: async () => {},
      emit(event) {
        if (event.type === "goal_state" && event.goal) {
          snapshots.push({ status: event.goal.status, sameId: event.goal.id === goal.id, turns: event.goal.turns, slot: guard.active });
        }
      },
      exitOtherActiveMode: async () => { await plan.orchestrator.exit(); },
      dispatchSchedule: dispatchTurn, returnSchedule: dispatchTurn,
    });
    const unsubscribe = session.subscribe(event => {
      if (event.type === "goal_updated") {
        callbacks.push({ status: event.goal?.status, sameId: event.goal?.id === goal.id,
          sameCreatedAt: event.goal?.createdAt === goal.createdAt, slot: guard.active });
      }
      workflow.observeRawEvent(event);
    });
    try {
      await plan.orchestrator.reconcileFromHistory();
      await workflow.reconcileAfterInit();
      const snapshot = workflow.orchestrator.getGoalSnapshot();
      const modeJournal = manager.getBranch().flatMap(entry => entry.type === "mode_change" ? [entry.mode] : []);
      return { callbacks, snapshots, modeJournal, dispatches, slot: guard.active,
        goal: { status: snapshot.status, sameId: snapshot.id === goal.id, turns: snapshot.turns },
        history: snapshot.history?.map(item => ({ sameId: item.id === goal.id, status: item.status, turns: item.turns })),
        goalBlocksSleep: workflow.orchestrator.isGoalActive,
        goalTool: session.getActiveToolNames().includes("goal"),
        planStatus: plan.orchestrator.getSnapshot().status, precise: workflow.orchestrator.getPreciseSnapshot().enabled };
    } finally {
      unsubscribe();
      workflow.dispose();
      plan.dispose();
    }
  } finally {
    await session?.dispose();
    await manager?.close();
    auth?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

it.each([false, true])("重开活跃目标默认原生暂停，回灌已绑定两轮和互斥槽（内核已置入：%s）", async preinitialized => {
  const result = await probeReopen("goal", preinitialized);
  expect(result).toMatchObject({
    callbacks: [{ status: "paused", sameId: true, sameCreatedAt: true, slot: "goal" }],
    snapshots: [{ status: "paused", sameId: true, turns: 2, slot: "goal" }],
    modeJournal: ["goal", "goal_paused"], dispatches: 0, slot: "goal", goal: { status: "paused", sameId: true, turns: 2 },
    history: [{ sameId: true, status: "paused", turns: 2 }], goalBlocksSleep: false, goalTool: false,
    planStatus: "inactive", precise: false,
  });
});

it.each(["plan", "precise"] as const)("末模式 %s 重开保留目标历史，不复活目标或追加暂停记录", async mode => {
  const result = await probeReopen(mode);
  expect(result).toMatchObject({
    callbacks: [], snapshots: [], modeJournal: ["goal", mode], dispatches: 0, slot: mode,
    goal: { status: "inactive", sameId: false, turns: 0 }, history: [{ sameId: true, status: "history", turns: 2 }],
    goalBlocksSleep: false, goalTool: false,
    planStatus: mode === "plan" ? "planning" : "inactive", precise: mode === "precise",
  });
});
