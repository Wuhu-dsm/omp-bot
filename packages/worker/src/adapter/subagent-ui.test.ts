import { expect, it } from "bun:test";
import { SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { ExtensionRuntime, loadExtensionFromFactory } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/loader";
import { ExtensionRunner } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/runner";
import { EventBus } from "@oh-my-pi/pi-coding-agent/utils/event-bus";
import type { UiRequestBody, UiResponseBody } from "@omp-bot/protocol";
import { ApprovalScope } from "./approval-scope.ts";
import { bindRunnerUi, createProtocolUiContext, createSubagentUiContext } from "./ui-bridge.ts";

it("主、子扩展压缩只调用各自的会话，重绑不重发启动，取消沿原生 Promise 返回", async () => {
  const rootUi = createProtocolUiContext(async () => ({ cancelled: true }), text => text);
  const childUi = createSubagentUiContext(rootUi, () => ({ agentId: "child", turnId: "turn", name: "执行者" }),
    new AbortController().signal, text => text);
  const startIds: string[] = [];
  const failure = new Error("压缩取消");
  const makeSession = async (id: string) => {
    const manager = SessionManager.inMemory(process.cwd(), undefined, { sessionId: id });
    const runtime = new ExtensionRuntime();
    const extension = await loadExtensionFromFactory(pi => {
      pi.on("session_start", (_event, ctx) => { startIds.push(ctx.sessionManager.getSessionId()); });
    }, process.cwd(), new EventBus(), runtime);
    const runner = new ExtensionRunner([extension], runtime, process.cwd(), manager, {} as AgentSession["modelRegistry"]);
    const calls: Parameters<AgentSession["compact"]>[] = [];
    const session = {
      sessionManager: manager, extensionRunner: runner,
      async compact(instructions?: string, options?: Parameters<AgentSession["compact"]>[1]) {
        calls.push([instructions, options]);
        options?.signal?.throwIfAborted();
      },
    } as unknown as AgentSession;
    return { session, calls, runner, manager };
  };
  const root = await makeSession("root-compact");
  const child = await makeSession("child-compact");
  try {
    bindRunnerUi(root.session, rootUi);
    bindRunnerUi(child.session, childUi);
    await root.runner.emit({ type: "session_start" });
    await child.runner.emit({ type: "session_start" });
    bindRunnerUi(root.session, rootUi);
    bindRunnerUi(child.session, childUi);
    const options = { internalGuidance: "保留任务约束" };
    const cancelled = { signal: AbortSignal.abort(failure) };
    await root.runner.createContext().compact();
    await root.runner.createContext().compact("保留决策事件");
    await child.runner.createContext().compact(options);
    await expect(child.runner.createContext().compact(cancelled)).rejects.toBe(failure);
    expect(root.calls).toEqual([[undefined, undefined], ["保留决策事件", undefined]]);
    expect(child.calls).toEqual([[undefined, options], [undefined, cancelled]]);
    expect(startIds).toEqual(["root-compact", "child-compact"]);
  } finally {
    await Promise.all([root.manager.close(), child.manager.close()]);
  }
});

it("已开始的子请求带实例身份，单停只撤销该请求，迟到答复不能授权", async () => {
  const opened: { request: UiRequestBody; signal?: AbortSignal; reply: (result: UiResponseBody) => void }[] = [];
  const root = createProtocolUiContext((request, signal) => {
    const pending = Promise.withResolvers<UiResponseBody>();
    opened.push({ request, signal, reply: pending.resolve });
    return pending.promise;
  }, text => text);
  const a = new AbortController();
  const b = new AbortController();
  const origin = (agentId: string) => ({ agentId, turnId: "turn", name: "同名任务" });
  const childA = createSubagentUiContext(root, () => origin("a"), a.signal, text => text);
  const childB = createSubagentUiContext(root, () => origin("b"), b.signal, text => text);
  const first = childA.confirm("A", "目标 A");
  const second = childB.confirm("B", "目标 B");
  expect(opened.map(({ request }) => request.meta?.subagent)).toEqual([origin("a"), origin("b")]);
  a.abort();
  expect(opened.map(({ signal }) => signal?.aborted)).toEqual([true, false]);
  for (const pending of opened) pending.reply({ cancelled: false, value: true });
  expect(await first).toBe(false);
  expect(await second).toBe(true);
});

it("批量任务审批显示执行器的每一项，保持子级身份并脱敏，不使用首项摘要代替", async () => {
  const approvals: UiRequestBody[] = [];
  const root = createProtocolUiContext(async request => {
    approvals.push(request);
    return { cancelled: true };
  }, text => text);
  const child = createSubagentUiContext(root, () => ({ agentId: "a", turnId: "t", name: "父任务" }),
    new AbortController().signal, text => text.replaceAll("私密值", "[REDACTED]"));
  const tool = {
    name: "task",
    execute: async (_id: string, _args: Record<string, unknown>) =>
      child.approve?.({ full: "Allow tool: task\nBatch agents: scout ×2", compact: "派发" }),
  };
  const session = { sessionId: "a", sessionManager: { getCwd: () => "." }, getToolByName: () => tool, messages: [] };
  const scope = new ApprovalScope();
  scope.bind(session as unknown as Parameters<ApprovalScope["bind"]>[0], child,
    [tool as unknown as Parameters<ApprovalScope["bind"]>[2][number]], true);
  const tasks = [{ agent: "scout", name: "甲", task: "只读" },
    { agent: "scout", name: "乙", steps: ["核对私密值", "返回结论"] }];
  expect(await tool.execute("nested", { tasks, context: "同一项目" })).toBe("deny");
  expect(approvals[0]?.meta).toMatchObject({
    toolCallId: "nested", subagent: { agentId: "a" }, scopes: ["once", "deny"],
    delegation: { tasks: [tasks[0], { name: "乙", steps: ["核对[REDACTED]", "返回结论"] }], context: "同一项目" },
  });
  expect(JSON.stringify(approvals)).not.toContain("私密值");
  expect(tasks[1]?.steps?.[0]).toBe("核对私密值");
});

it("子工具只能逐次批准，不能借根会话的确认范围授权文件", async () => {
  const requests: UiRequestBody[] = [];
  let value = "始终允许";
  const root = createProtocolUiContext(async request => {
    requests.push(request);
    return { cancelled: false, value };
  }, text => text);
  const child = createSubagentUiContext(root, () => ({ agentId: "child", turnId: "turn", name: "执行者" }),
    new AbortController().signal, text => text);
  const tool = {
    name: "write",
    execute: async (_id: string, _args: Record<string, unknown>) => child.approve?.({
      full: "Allow tool: write\nPath: file.txt",
      compact: "写入",
      grants: [{ scope: "target", label: "Approve File", alwaysLabel: "Always Approve File" }],
    }),
  };
  const session = { sessionId: "child", sessionManager: { getCwd: () => "." }, getToolByName: () => tool, messages: [] };
  const scope = new ApprovalScope();
  scope.bind(session as unknown as Parameters<ApprovalScope["bind"]>[0], child,
    [tool as unknown as Parameters<ApprovalScope["bind"]>[2][number]], true);
  expect(await tool.execute("call-a", { path: "file.txt" })).toBe("deny");
  value = "仅允许这一次";
  expect(await tool.execute("call-b", { path: "file.txt" })).toBe("once");
  expect(requests.map(request => request.meta?.scopes)).toEqual([["once", "deny"], ["once", "deny"]]);
});
