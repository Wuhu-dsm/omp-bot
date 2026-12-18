/** 用真实受限 OMP 会话生成目标日志；原生写入和冷热投影分别核验。 */
import { expect } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createAgentSession, SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { goalFromModeData } from "@oh-my-pi/pi-coding-agent/goals/state";
import { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import { readScheduledPrompts } from "@oh-my-pi/pi-coding-agent/session/scheduled-prompts";
import { parseSessionEntries } from "@oh-my-pi/pi-coding-agent/session/session-loader";
import { projectTranscript } from "../../../host-core/src/cold-transcript.ts";
import { createHostControlFacade } from "../../../host-core/src/host-facade.ts";
import { isolatedSession } from "../__tests__/isolated-session.ts";
import { WorkflowModeGuard } from "../orchestrator/mode-guard.ts";
import { admittedBuiltinTools } from "./tool-policy.ts";
import { readSessionWorkflowHistory } from "./workflow-history.ts";
import { attachAdapterWorkflowHost } from "./workflow-port.ts";

const scenario = isolatedSession(import.meta.path);

const fixtureProvider = "goal-fixture";
const fixtureModelId = "fixture";

/** 新建或从同一独立 JSONL 重开；本地占位模型只供 SDK 校验持久化标识。 */
async function openSession(root: string, file?: string) {
  const cwd = join(root, "workspace");
  const agentDir = join(root, "agent");
  const sessionDir = join(agentDir, "sessions", "workspace");
  await Promise.all([mkdir(cwd, { recursive: true }), mkdir(sessionDir, { recursive: true })]);
  const modelsPath = join(agentDir, "models.json");
  if (!file) {
    await writeFile(modelsPath, JSON.stringify({ providers: {
      [fixtureProvider]: {
        api: "openai-completions", baseUrl: "http://127.0.0.1:1/v1", apiKey: "local-fixture-only",
        models: [{ id: fixtureModelId, name: fixtureModelId, reasoning: false,
          contextWindow: 64_000, maxTokens: 2_048, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
      },
    } }));
  }
  const settings = await Settings.init({ cwd, agentDir, inMemory: true });
  const authStorage = await AuthStorage.create(join(agentDir, "auth.db"));
  try {
    const modelRegistry = new ModelRegistry(authStorage, modelsPath);
    const sessionManager = file
      ? await SessionManager.open(file, sessionDir, undefined, { throwIfMissing: true, suppressBreadcrumb: true })
      : SessionManager.create(cwd, sessionDir);
    const openedMessageId = sessionManager.getBranch().findLast(entry => entry.type === "message")?.id;
    try {
      const { session } = await createAgentSession({
        cwd, agentDir, settings, authStorage, modelRegistry, sessionManager,
        toolNames: admittedBuiltinTools(true, true), restrictToolNames: true, allowedSpecialTools: ["propose", "goal"],
        enableMCP: false, enableLsp: false, disableExtensionDiscovery: true,
        skills: [], contextFiles: [], promptTemplates: [], slashCommands: [],
      });
      return {
        session, sessionManager, openedMessageId, file: sessionManager.getSessionFile()!,
        async close() {
          try { await session.dispose(); } finally { authStorage.close(); }
        },
      };
    } catch (error) {
      await sessionManager.close();
      throw error;
    }
  } catch (error) {
    authStorage.close();
    throw error;
  }
}

function attachWorkflow(session: AgentSession) {
  const unexpectedDispatch = async (): Promise<never> => { throw new Error("纯日志探针不应派发模型请求"); };
  const host = attachAdapterWorkflowHost({
    session, guard: new WorkflowModeGuard(), rebindTools: async () => {}, emit: () => {},
    exitOtherActiveMode: async () => {}, dispatchTurn: unexpectedDispatch,
    dispatchSchedule: unexpectedDispatch, returnSchedule: unexpectedDispatch,
  });
  const off = session.subscribe(raw => host.observeRawEvent(raw));
  return { host, close() { off(); host.dispose(); } };
}

const user = (content: string) => ({ role: "user" as const, content, timestamp: Date.now() });
const sha256 = (raw: Buffer) => createHash("sha256").update(raw).digest("hex");
const hour = 60 * 60 * 1000;

/** 只提取落盘标记，避免将 goal_updated 事件中才有的终态误当成 JSONL。 */
function goalJournal(raw: string) {
  return parseSessionEntries(raw).flatMap((entry): unknown[] => {
    if (entry.type === "mode_change") return [{ mode: entry.mode, data: entry.data }];
    if (entry.type === "custom" && entry.customType === "goal-completed") return [{ custom: entry.customType, data: entry.data }];
    return [];
  });
}

async function createJournal(root: string) {
  const fx = await openSession(root);
  const { session, sessionManager, file } = fx;
  const workflow = attachWorkflow(session);
  const goal = session.goalRuntime;
  try {
    await workflow.host.reconcileAfterInit();
    const older = session.scheduledPrompts.add("分叉前的旧快照", Date.now() + hour);
    const fork = sessionManager.appendMessage(user("共同分叉点"));
    await sessionManager.ensureOnDisk();
    const dropped = (await goal.createGoal({ objective: "原生放弃", tokenBudget: 5_000 })).goal;
    expect(await goal.dropGoal()).toMatchObject({ id: dropped.id, status: "dropped" });
    expect(session.getGoalModeState()).toBeUndefined();
    const replaced = (await goal.createGoal({ objective: "原生替换前" })).goal;
    const replacement = (await goal.replaceGoal({ objective: "原生替换后并完成", tokenBudget: 9_000 })).goal;
    expect(replacement.id).not.toBe(replaced.id);
    sessionManager.appendMessage(user("记录一轮目标进展"));
    // 会话经理落盘一轮回复，运行时转换和结算仍用真入口，不向模型发请求。
    const activeLeaf = sessionManager.appendMessage({
      role: "assistant", content: [{ type: "text", text: "目标进展已记录" }], timestamp: Date.now(),
      provider: fixtureProvider, model: fixtureModelId, api: "openai-completions", stopReason: "stop",
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    });
    const completed = await goal.completeGoalFromTool();
    expect(completed).toMatchObject({ id: replacement.id, status: "complete" });
    const completionLeaf = sessionManager.getBranch().at(-1)!.id;
    await workflow.host.onTurnSettled();
    expect(session.getGoalModeState()).toBeUndefined();
    const mainLeaf = sessionManager.appendMessage(user("完成分支"));

    sessionManager.branch(fork);
    const switched = await workflow.host.orchestrator.goalAction({ op: "create", objective: "切换时放弃" });
    await workflow.host.orchestrator.togglePrecise({ enabled: true });
    expect(session.getGoalModeState()).toBeUndefined();
    expect(session.scheduledPrompts.cancel(older.id)).toBe(true);
    const later = session.scheduledPrompts.add("全文件较晚到期", Date.now() + 3 * hour);
    const sooner = session.scheduledPrompts.add("全文件先到期", Date.now() + 2 * hour);
    const preciseLeaf = sessionManager.appendMessage(user("精准分支"));
    await sessionManager.flush();
    return {
      file, mainLeaf, completionLeaf, activeLeaf, preciseLeaf,
      dropped, replaced, replacement, completed, switched, globalSchedules: [sooner, later],
    };
  } finally {
    workflow.close();
    await fx.close();
  }
}

scenario("F5a-native", "原生放弃、替换、工具完成和真实桌面结算的落盘形状", async root => {
  const facts = await createJournal(root);
  const { file, dropped, replaced, replacement, completed, switched } = facts;
  expect(goalJournal(await readFile(file, "utf8"))).toEqual([
    { mode: "goal", data: { goal: dropped } },
    { mode: "none", data: undefined },
    { mode: "goal", data: { goal: replaced } },
    { mode: "goal", data: { goal: replacement } },
    { mode: "goal", data: { goal: completed } },
    { mode: "none", data: undefined },
    { custom: "goal-completed", data: {
      id: completed.id, objective: completed.objective, tokensUsed: completed.tokensUsed,
      tokenBudget: completed.tokenBudget, timeUsedSeconds: completed.timeUsedSeconds, updatedAt: completed.updatedAt,
    } },
    { mode: "goal", data: { goal: expect.objectContaining({ id: switched.id, status: "active" }) } },
    { mode: "none", data: undefined },
    { mode: "precise", data: undefined },
  ]);
});

scenario("F5-branch", "同一 JSONL 切叶、冷热历史、跨分支定时及活跃目标重开", async root => {
  const facts = await createJournal(root);
  const { file, preciseLeaf, completionLeaf, mainLeaf, activeLeaf, globalSchedules } = facts;
  const agentDir = join(root, "agent");
  // 经真实 Host 门面冷读；不存在的 Worker 路径使误启动不能被正常重开掩盖。
  const host = createHostControlFacade({ workerExecutable: join(root, "unexpected-worker"), agentDir, idleSleepMs: 0 });
  const tab = host.registerTab({ cwd: join(root, "workspace"), sessionPath: file });
  const lifecycle: string[] = [];
  const stop = host.subscribe(event => {
    if (event.kind === "tab_status") lifecycle.push(event.tab.status);
  });

  const inspect = async (session: AgentSession, leaf: string, mode: string, branchHasLatestSchedule = false) => {
    const manager = session.sessionManager;
    // 创建 AgentSession 可能在已重开的叶下登记额外的启动元数据。
    await manager.flush();
    const branch = manager.getBranch();
    const context = manager.buildSessionContext();
    expect(branch.some(entry => entry.id === leaf)).toBe(true);
    expect(context.mode).toBe(mode);
    const nativeGoal = goalFromModeData(context.modeData);
    const prompts = readScheduledPrompts(manager.getEntries()).prompts;
    expect(prompts).toEqual(globalSchedules);
    expect(session.scheduledPrompts.prompts).toEqual(prompts);
    if (!branchHasLatestSchedule) {
      expect(readScheduledPrompts(branch).prompts.map(item => item.text)).toEqual(["分叉前的旧快照"]);
    }

    const raw = await readFile(file);
    const hash = sha256(raw);
    const cold = await host.readColdTranscript(file);
    const warm = readSessionWorkflowHistory(session);
    expect(cold).toEqual(projectTranscript(raw.toString("utf8")));
    expect(sha256(await readFile(file))).toBe(hash);
    expect(cold.map(entry => [entry.entryId, entry.role])).toEqual(branch.flatMap(entry =>
      entry.type === "message" ? [[entry.id, entry.message.role]] : []));
    expect(cold.map(entry => entry.role)).toEqual(context.messages
      .filter(message => message.role === "user" || message.role === "assistant").map(message => message.role));
    const tail = cold.at(-1)!;
    expect(tail.schedule?.items).toEqual(globalSchedules);
    if (mode === "plan") expect(tail.plan?.status).toBe("planning");
    expect(host.getActiveWorkerCount()).toBe(0);
    expect(host.listTabs()[0]).toMatchObject({ tabId: tab.tabId, status: "asleep", runtimeEpoch: 0, pid: null });
    const historyStatuses = (history: typeof warm.goalHistory) => history?.map(({ id, status, turns }) => [id, status, turns]);
    return {
      mode,
      native: nativeGoal && [nativeGoal.id, nativeGoal.status],
      warm: warm.goal && [warm.goal.goal.id, warm.goal.goal.status],
      cold: [tail.goal?.id, tail.goal?.status],
      precise: [warm.precise, tail.precise?.enabled ?? false],
      warmHistory: historyStatuses(warm.goalHistory),
      coldHistory: historyStatuses(tail.goal?.history),
      // 保留 SDK 的完整原值（正文、统计、预算和时间），两端顺序按各自合同。
      matchingHistory: { warm: warm.goalHistory, cold: tail.goal?.history?.slice().reverse() },
    };
  };
  const observations: Awaited<ReturnType<typeof inspect>>[] = [];

  // 原生旁支追加携带 activeLeafId；重开不能误选物理文件最后一条消息。
  const selectLeaf = async (manager: SessionManager, leaf: string) => {
    manager.branch(leaf);
    const offBranch = manager.appendMessageToBranch(user("不在当前父链的迟到消息"), preciseLeaf);
    await manager.flush();
    expect(manager.getEntries().at(-1)).toMatchObject({ id: offBranch, parentId: preciseLeaf, activeLeafId: leaf });
    expect(manager.getBranch().at(-1)?.id).toBe(leaf);
  };

  try {
    const opened = await openSession(root, file);
    try {
      expect(opened.openedMessageId).toBe(preciseLeaf);
      observations.push(await inspect(opened.session, preciseLeaf, "precise", true));
      await selectLeaf(opened.sessionManager, completionLeaf);
      observations.push(await inspect(opened.session, completionLeaf, "goal"));
      await selectLeaf(opened.sessionManager, mainLeaf);
      observations.push(await inspect(opened.session, mainLeaf, "none"));
      // 直接追加原生 Plan 模式记录，不伪造 dropped/none：旧目标只剩历史，不能猜测终因。
      opened.sessionManager.branch(activeLeaf);
      const planLeaf = opened.sessionManager.appendModeChange("plan", { planFilePath: join(root, "plan.md") });
      observations.push(await inspect(opened.session, planLeaf, "plan"));
      await selectLeaf(opened.sessionManager, activeLeaf);
    } finally {
      await opened.close();
    }

    const reopened = await openSession(root, file);
    try {
      expect(reopened.openedMessageId).toBe(activeLeaf);
      observations.push(await inspect(reopened.session, activeLeaf, "goal"));
      const workflow = attachWorkflow(reopened.session);
      try {
        // 真恢复会写入一条原生暂停记录；上面的纯冷热读取没有写盘。
        await workflow.host.reconcileAfterInit();
        const paused = reopened.session.getGoalModeState();
        expect(paused).toMatchObject({ enabled: false, goal: { id: facts.replacement.id, status: "paused" } });
        expect(reopened.session.getActiveToolNames()).not.toContain("goal");
        const resumed = reopened.sessionManager.buildSessionContext();
        expect(resumed.mode).toBe("goal_paused");
        expect(goalFromModeData(resumed.modeData)).toMatchObject({ id: facts.replacement.id, status: "paused" });
      } finally {
        workflow.close();
      }
    } finally {
      await reopened.close();
    }
    expect(lifecycle).toEqual([]);
  } finally {
    stop();
    await host.dispose();
  }

  const { dropped, replaced, replacement, completed, switched } = facts;
  const first = [dropped.id, "dropped", 0];
  const second = [replaced.id, "dropped", 0];
  const done = [completed.id, "complete", 1];
  const active = [replacement.id, "active", 1];
  const historyOnly = [replacement.id, "history", 1];
  if (!switched.id) throw new Error("切换模式前应已创建具名目标");
  const switchedOut = [switched.id, "dropped", 0];
  const expected = [
    { mode: "precise", native: undefined, warm: undefined, cold: [undefined, "inactive"],
      precise: [true, true], warmHistory: [switchedOut], coldHistory: [switchedOut] },
    { mode: "goal", native: [completed.id, "complete"], warm: undefined, cold: [undefined, "inactive"],
      precise: [false, false], warmHistory: [first, second, done], coldHistory: [done, second, first] },
    { mode: "none", native: undefined, warm: undefined, cold: [undefined, "inactive"],
      precise: [false, false], warmHistory: [first, second, done], coldHistory: [done, second, first] },
    { mode: "plan", native: undefined, warm: undefined, cold: [undefined, "inactive"],
      precise: [false, false], warmHistory: [first, second, historyOnly], coldHistory: [historyOnly, second, first] },
    { mode: "goal", native: [replacement.id, "active"], warm: [replacement.id, "active"],
      cold: [replacement.id, "active"], precise: [false, false], warmHistory: [first, second, active],
      coldHistory: [active, second, first] },
  ];
  expect(observations.map(({ matchingHistory, ...observation }) => observation)).toEqual(expected);
  for (const { matchingHistory } of observations) {
    expect(matchingHistory.cold).toEqual(matchingHistory.warm);
  }
  const activeRecord = observations.at(-1)!.matchingHistory.warm?.at(-1);
  expect(activeRecord).toMatchObject({
    objective: replacement.objective, tokenBudget: replacement.tokenBudget, tokensUsed: replacement.tokensUsed,
    timeUsedSeconds: replacement.timeUsedSeconds, createdAt: replacement.createdAt, updatedAt: replacement.updatedAt,
  });
});
