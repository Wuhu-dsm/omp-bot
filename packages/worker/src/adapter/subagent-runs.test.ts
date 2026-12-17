import { expect, it } from "bun:test";
import { Agent } from "@oh-my-pi/pi-agent-core";
import { SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { AsyncJobManager } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { IrcBus } from "@oh-my-pi/pi-coding-agent/irc/bus";
import { IrcBridge } from "@oh-my-pi/pi-coding-agent/session/irc-bridge";
import { subagentHosts } from "@oh-my-pi/pi-coding-agent/task/host-policy";
import { renderStepsBrief, sendStepReport } from "@oh-my-pi/pi-coding-agent/task/steps";
import { runStructuredSubagent } from "@oh-my-pi/pi-coding-agent/task/structured-subagent";
import type { ToolSession } from "@oh-my-pi/pi-coding-agent/tools";
import { AgentRegistry, MAIN_AGENT_ID, type AgentRef, type AgentRegistryApi } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import { EventBus } from "@oh-my-pi/pi-coding-agent/utils/event-bus";
import { DESKTOP_TURN, type RecordedTurn, type SubagentEvent } from "@omp-bot/protocol";
import { DesktopSubagentPolicy } from "./subagent-dispatch.ts";
import { SubagentRuns, subagentOrigin } from "./subagent-runs.ts";
import { DesktopRecording } from "./desktop-history.ts";
import { JobHistory } from "./job-history.ts";

const LIFE = "task:subagent:lifecycle";
const RAW = "task:subagent:event";
const OUTCOME = "task:subagent:outcome";

function fixture(manager?: AsyncJobManager, sessionManager?: SessionManager) {
  const registry = AgentRegistry.global();
  const rootId = assertRootFree(registry);
  const session = { instanceKey: "worker-root", getAgentId: () => rootId, asyncJobManager: manager, sessionManager } as AgentSession;
  const root = registry.register({ id: rootId, displayName: rootId, kind: "main", session });
  const events: SubagentEvent[] = [];
  const bus = new EventBus();
  const runs = new SubagentRuns(session, event => { if (event.subagent) events.push(event.subagent); }, bus);
  const registered: AgentRef[] = [];
  const rootCalls = new Set<string>();
  let serial = 0;
  function child(parent = root, live = { instanceKey: `child-session-${serial}`, isDisposed: false } as AgentSession) {
    const ref = registry.register({ id: `${rootId}.child-${serial++}`, kind: "sub", displayName: "审阅员",
      parentId: parent.id, parentSessionKey: parent.session?.instanceKey, session: live });
    registered.push(ref);
    return ref;
  }
  function dispatch(toolCallId: string, args: object) {
    rootCalls.add(toolCallId);
    runs.observe({ type: "tool_execution_start", toolName: "task", toolCallId, args });
  }
  function start(id: string, parentToolCallId: string, assignment: string, index = 0, batchKey?: string) {
    if (registry.get(id)?.parentId === rootId && !rootCalls.has(parentToolCallId)) dispatch(parentToolCallId, {});
    const frame = { id, parentToolCallId, status: "started", index, agent: "reviewer", agentSource: "project", assignment,
      observation: { outcomeId: crypto.randomUUID(), batchKey } };
    bus.emit(LIFE, frame);
    return frame;
  }
  function dispose() {
    runs.dispose();
    for (const ref of registered) registry.unregister(ref.id);
    registry.unregister(root.id, root);
  }
  return { registry, session, root, events, bus, runs, child, dispatch, start, dispose };
}

// 原生 Main 使用固定 id；测试另用唯一根，确保不碰其他测试的 SDK 会话。
function assertRootFree(registry: AgentRegistryApi): string {
  const id = `${MAIN_AGENT_ID}-${crypto.randomUUID()}`;
  if (registry.get(id)) throw new Error("测试根身份冲突");
  return id;
}

it("同批 Task 首帧、审批和回看保留独立的中文任务名，即使 SDK 折叠为同一定义名", async () => {
  const sessionManager = SessionManager.inMemory();
  const f = fixture(undefined, sessionManager);
  const history = new JobHistory(f.session);
  try {
    const turnId = f.runs.begin();
    const capture = new DesktopRecording(f.session, 1, "always-ask-cached", undefined, turnId);
    sessionManager.appendMessage({ role: "user", content: "启动同批审核", timestamp: Date.now() });
    const a = f.child(), b = f.child(), c = f.child();
    for (const ref of [a, b, c]) ref.displayName = "reviewer";
    const longName = "跨层检查".repeat(33);
    f.dispatch("parallel", {
      tasks: [{ name: "并行甲", task: "查接口" }, { name: longName, task: "查实现" }, { name: "并行甲", task: "查测试" }],
    });
    f.start(b.id, "parallel", "查实现", 1);
    const aStart = f.start(a.id, "parallel", "查接口", 0);
    f.start(c.id, "parallel", "查测试", 2);
    const starts = f.events.filter(event => event.kind === "start");
    expect(starts.map(event => event.name)).toEqual([longName, "并行甲", "并行甲"]);
    expect(new Set(starts.map(event => event.batchId)).size).toBe(1);
    expect(new Set(starts.map(event => event.agentId)).size).toBe(3);
    const origin = subagentOrigin(f.session, a.id);
    expect(origin).toEqual({ agentId: starts[1].agentId, turnId, name: "并行甲" });
    f.bus.emit(OUTCOME, { ...aStart.observation, id: a.id, agent: "reviewer", parentId: f.root.id,
      parentToolCallId: "parallel", status: "completed", output: "接口正常" });
    expect(f.events.find(event => event.kind === "finish")).toMatchObject({ agentId: starts[1].agentId, name: "并行甲" });
    expect(a.displayName).toBe("reviewer");
    for (const fact of f.events) capture.observe({ type: "subagent", subagent: fact });
    capture.answered({ method: "confirm", meta: { subagent: origin } },
      { cancelled: false, receipt: [{ title: "读取", text: "仅允许此次" }] });
    capture.observe({ type: "agent_end" });
    await capture.finish(false, history);
    const entry = sessionManager.getEntriesView().find(entry => entry.type === "custom" && entry.customType === DESKTOP_TURN);
    const recorded = (entry?.type === "custom" ? entry.data : undefined) as RecordedTurn;
    expect(recorded.activities.flatMap(({ event }) => event?.subagent?.kind === "start" ? [event.subagent.name] : []))
      .toEqual([longName, "并行甲", "并行甲"]);
    expect(recorded.activities.at(-1)?.subagent).toEqual({ agentId: starts[1].agentId, turnId, name: "并行甲" });
  } finally { f.dispose(); await history.close(); await sessionManager.close(); }
});

it("SDK 的 task.steps 经 IRC 送达阶段结果，不展示模型专用说明、不提前终结", async () => {
  const f = fixture();
  const sessionManager = SessionManager.inMemory();
  const bridge = new IrcBridge({
    agent: new Agent(), sessionManager, isDisposed: () => false, isStreaming: () => true, planModeEnabled: () => false,
    emitSessionEvent: async event => f.runs.observe(event),
    wakeForIrc: () => { throw new Error("阶段回报不应唤醒忙碌的上级"); },
  });
  const off = IrcBus.global().attachReceiver(f.root.id, async message => { await bridge.deliver(message); });
  try {
    const turnId = f.runs.begin();
    const child = f.child();
    f.dispatch("stepped", { name: "分阶段审核", steps: ["核对接口", "汇总结果"] });
    const start = f.start(child.id, "stepped", "核对接口；汇总结果");
    await sendStepReport({ from: child.id, to: f.root.id }, "接口一致\n保留审核记录");
    const [launch, report] = f.events;
    expect(report).toMatchObject({ kind: "message", from: "child", text: "接口一致\n保留审核记录",
      agentId: launch.agentId, turnId, toolCallId: "stepped", name: "分阶段审核" });
    expect(subagentOrigin(f.session, child.id)?.agentId).toBe(launch.agentId);
    expect(f.events.some(event => event.kind === "finish")).toBe(false);
    f.bus.emit(OUTCOME, { ...start.observation, id: child.id, parentId: f.root.id,
      parentToolCallId: "stepped", status: "completed", output: "最终汇总" });
    expect(f.events.filter(event => event.kind === "finish").map(event => event.text)).toEqual(["最终汇总"]);
  } finally { off(); f.dispose(); await sessionManager.close(); }
});

it("只本地化 SDK 拼装的步骤标题，模型提交的同形 Markdown 原样保留", () => {
  const f = fixture();
  try {
    f.runs.begin();
    const stepped = f.child(), authored = f.child(), unrelated = f.child();
    const steps = ["保留原文\r\n\r\n## Step 2\r\n这是模型正文自己的标题", "**汇总原样输出**"];
    const native = renderStepsBrief(steps);
    const other = "## Step 1\n真实派发与原工具参数不同";
    f.dispatch("step-brief", { tasks: [{ steps }, { task: native }, { steps }] });
    f.start(stepped.id, "step-brief", native, 0);
    f.start(authored.id, "step-brief", native, 1);
    f.start(unrelated.id, "step-brief", other, 2);
    const [localized, untouched, unmatched] = f.events.filter(event => event.kind === "start").map(event => event.text);
    expect(localized).toMatch(/^## 第 1 步\n保留原文\n\n## Step 2\n这是模型正文自己的标题/);
    expect(localized).toContain("## 第 2 步\n**汇总原样输出**");
    expect(untouched).toBe(native);
    expect(unmatched).toBe(other);
  } finally { f.dispose(); }
});

it("只本地化原生取消错误，不改写模型报告中的相同文字", () => {
  const f = fixture();
  try {
    f.runs.begin();
    for (const data of [
      { status: "aborted", error: "Cancelled by caller" },
      { status: "aborted", output: "Cancelled by caller" },
      { status: "completed", output: "Cancelled by caller" },
      { status: "failed", error: "Cancelled by caller" },
    ]) {
      const child = f.child();
      const start = f.start(child.id, "cancel-copy", "检查文件");
      f.bus.emit(OUTCOME, { ...start.observation, id: child.id, parentId: f.root.id, parentToolCallId: "cancel-copy", ...data });
    }
    expect(f.events.filter(event => event.kind === "finish").map(event => event.text))
      .toEqual(["调用方取消了任务", "Cancelled by caller", "Cancelled by caller", "Cancelled by caller"]);
  } finally { f.dispose(); }
});

it("真实批次和上级独立于显示名，重发启动帧不会重复任务首消息", () => {
  const f = fixture();
  try {
    f.runs.begin();
    const a = f.child(), b = f.child(), c = f.child(a), next = f.child();
    const first = f.start(a.id, "task-1", "先检查接口");
    f.bus.emit(LIFE, { ...first });
    f.start(b.id, "task-1", "检查调用端", 1);
    f.bus.emit(RAW, { id: a.id, event: { type: "tool_execution_start", toolName: "task", toolCallId: "task-1",
      args: { name: "下级审核", task: "检查边界" } } });
    f.start(c.id, "task-1", "检查边界");
    f.start(next.id, "task-2", "下一次派发");
    const starts = f.events.filter(event => event.kind === "start");
    expect(starts.map(event => event.text)).toEqual(["先检查接口", "检查调用端", "检查边界", "下一次派发"]);
    const [left, sibling, nested, later] = starts;
    expect(sibling.batchId).toBe(left.batchId);
    expect(nested).toMatchObject({ parentId: left.agentId, toolCallId: "task-1" });
    expect(nested.batchId).not.toBe(left.batchId);
    expect(later.batchId).not.toBe(left.batchId);
    expect(new Set(starts.map(event => event.agentId)).size).toBe(4);
    expect(new Set(starts.map(event => event.avatar)).size).toBe(4);
    expect(subagentOrigin(f.session, c.id)).toEqual({ agentId: nested.agentId, turnId: nested.turnId, name: "下级审核" });
  } finally { f.dispose(); }
});

it("只保存真实的补充、阶段回报、子工具、重试与已提交结果，隐藏秘密和超长正文", () => {
  const f = fixture();
  try {
    f.runs.begin();
    const a = f.child();
    const first = f.start(a.id, "task-1", '检查配置 {"refresh_token":"首条密钥"}');
    const raw = (event: object) => f.bus.emit(RAW, { id: a.id, event });
    const message = (id: string, from: string, body: string) => ({ type: "irc_message" as const,
      message: { role: "custom" as const, customType: "irc:incoming", content: "不展示 SDK 封装",
        display: true, timestamp: Date.now(), details: { id, from, message: body } } });
    raw({ type: "message_end", message: { role: "user", attribution: "agent", content: "检查配置" } });
    const parent = message("parent-1", f.root.id, "再看接口");
    raw(parent);
    raw(parent);
    const report = message("child-1", a.id, "阶段回报");
    f.runs.observe(report);
    f.runs.observe(report);
    raw({ type: "tool_execution_start", toolCallId: "child-read", toolName: "read", args: { path: "README.md", password: "不应读取" } });
    raw({ type: "tool_execution_end", toolCallId: "child-read", toolName: "read", result: { content: [{ type: "text", text: "私密文件内容" }] } });
    raw({ type: "auto_retry_start", attempt: 1, maxAttempts: 2, delayMs: 1000, errorMessage: "Authorization: Bearer 隐私令牌" });
    raw({ type: "auto_retry_end", success: true, attempt: 1 });
    const exhausted = { type: "auto_retry_end", success: false, attempt: 2, finalError: "请求已达上限" };
    raw(exhausted);
    raw(exhausted);
    f.bus.emit(LIFE, { ...first, status: "completed" });
    f.bus.emit(LIFE, { ...first, status: "completed" });
    expect(f.events.some(event => event.kind === "finish")).toBe(false);
    expect(f.events.filter(event => event.kind === "update" && event.canControl === false)).toHaveLength(1);
    const result = { id: a.id, parentId: f.root.id, agent: "reviewer", index: 0, parentToolCallId: "task-1",
      ...first.observation, status: "completed", output: `提交结果 ${"长".repeat(12000)}`, handedOffJobs: [{ id: "b1", label: "后台检查" }] };
    f.bus.emit(OUTCOME, result);
    f.bus.emit(OUTCOME, { ...result });
    expect(f.events.filter(event => event.kind === "message").map(event => [event.from, event.text])).toEqual([
      ["parent", "再看接口"], ["child", "阶段回报"],
    ]);
    expect(f.events.find(event => event.kind === "tool")).toMatchObject({ toolName: "read", text: "README.md" });
    expect(f.events.find(event => event.kind === "retry")).toMatchObject({ attempt: 1, limit: 2, delayMs: 1000 });
    expect(f.events.find(event => event.kind === "retry-recovered")).toMatchObject({ attempt: 1 });
    expect(f.events.filter(event => event.kind === "retry-failed")).toHaveLength(1);
    const terminal = f.events.filter(event => event.kind === "finish");
    expect(terminal).toHaveLength(1);
    expect(terminal[0]).toMatchObject({ status: "done", canControl: false });
    expect(terminal[0].text).toStartWith("提交结果");
    expect(terminal[0].text!.length).toBeLessThanOrEqual(8192);
    expect(f.events.find(event => event.kind === "handoff")?.text).toContain("后台检查");
    expect(JSON.stringify(f.events)).not.toMatch(/首条密钥|不应读取|隐私令牌|不展示 SDK 封装/);
    expect(JSON.stringify(f.events.filter(event => event.kind !== "stream"))).not.toContain("私密文件内容");
  } finally { f.dispose(); }
});

it("子会话原生流事件按主会话规则投影并脱敏，落盘仅保留终态边界跳过高频增量", async () => {
  const sessionManager = SessionManager.inMemory();
  const f = fixture(undefined, sessionManager);
  const history = new JobHistory(f.session);
  try {
    const turnId = f.runs.begin();
    const capture = new DesktopRecording(f.session, 1, "always-ask-cached", undefined, turnId);
    sessionManager.appendMessage({ role: "user", content: "派发分析", timestamp: Date.now() });
    const a = f.child();
    f.start(a.id, "stream-task", "分析仓库");
    const raw = (event: object) => f.bus.emit(RAW, { id: a.id, event });
    raw({ type: "message_start", message: { role: "assistant", content: [] } });
    raw({
      type: "message_update",
      assistantMessageEvent: {
        type: "thinking_delta", contentIndex: 0, delta: "先查看代码",
        partial: { content: [{ type: "thinking", thinking: "先查看代码" }] },
      },
    });
    raw({
      type: "tool_execution_start", toolCallId: "bash-1", toolName: "bash", intent: "运行测试套件",
      args: { command: "echo ok", password: "绝密密码" },
    });
    raw({
      type: "tool_execution_update", toolCallId: "bash-1", toolName: "bash",
      partialResult: { content: [{ type: "text", text: "进度 50%" }] },
    });
    raw({
      type: "tool_execution_end", toolCallId: "bash-1", toolName: "bash", isError: false,
      result: { content: [{ type: "text", text: "token=secret123 全部通过" }], details: { exitCode: 0 } },
    });
    raw({
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", contentIndex: 1, delta: "已完成分析。", partial: { content: [] } },
    });
    raw({
      type: "message_end",
      message: { role: "assistant", content: [{ type: "text", text: "已完成分析。" }], stopReason: "stop" },
    });
    const streamEvents = f.events.filter(event => event.kind === "stream").map(event => event.stream!);
    expect(streamEvents.map(e => e.type)).toEqual([
      "message_start", "message_delta", "tool_start", "tool_update", "tool_end", "message_delta", "message_end",
    ]);
    expect(streamEvents[2]).toMatchObject({ type: "tool_start", toolCallId: "bash-1", toolName: "bash", intent: "运行测试套件" });
    expect(streamEvents[4]).toMatchObject({ type: "tool_end", toolCallId: "bash-1", toolName: "bash", isError: false });
    expect(JSON.stringify(streamEvents)).not.toMatch(/绝密密码|secret123/);
    for (const fact of f.events) capture.observe({ type: "subagent", subagent: fact });
    capture.observe({ type: "agent_end" });
    await capture.finish(false, history);
    const entry = sessionManager.getEntriesView().find(e => e.type === "custom" && e.customType === DESKTOP_TURN);
    const recorded = (entry?.type === "custom" ? entry.data : undefined) as RecordedTurn;
    const savedStreams = recorded.activities
      .flatMap(row => row.event?.subagent?.kind === "stream" ? [row.event.subagent.stream!.type] : []);
    expect(savedStreams).toEqual(["tool_start", "tool_end", "message_end"]);
  } finally { f.dispose(); await history.close(); await sessionManager.close(); }
});

it("向选中实例补充，停止只中断该实例；无权、陈旧及重复操作都不会投递", async () => {
  const manager = new AsyncJobManager({ backgroundLifecycle: "externalHost" });
  const f = fixture(manager);
  const prompted: string[] = [];
  const aborted: string[] = [];
  const running = Promise.withResolvers<void>();
  const job = (id: string, ownerId: string, agentId?: string) => manager.register(agentId ? "task" : "bash", id,
    async ({ signal }) => {
      const stopped = Promise.withResolvers<void>();
      signal.addEventListener("abort", () => stopped.resolve(), { once: true });
      await Promise.race([running.promise, stopped.promise]);
      return "真实作业结果";
    }, { id, ownerId, agentId });
  const target = (key: string) => ({
    instanceKey: key, isDisposed: false,
    joinActiveTurn: async (value: string) => { prompted.push(`${key}:${value}`); return true; },
    abort: async () => { aborted.push(key); },
    dispose: async () => {},
  }) as unknown as AgentSession;
  try {
    const turn = f.runs.begin();
    const a = f.child(f.root, target("A")), b = f.child(f.root, target("B")), c = f.child(a, target("C"));
    const selected = job(a.id, f.root.id, a.id);
    const sibling = job(b.id, f.root.id, b.id);
    const nested = job(c.id, a.id, c.id);
    const handedOff = job("transferred-shell", a.id);
    manager.transferJobs(a.id, f.root.id);
    f.start(a.id, "dispatch", "A");
    f.start(b.id, "dispatch", "B", 1);
    f.start(c.id, "child-dispatch", "C");
    const [left, right] = f.events.filter(event => event.kind === "start");
    const body = { turnId: turn, agentId: right.agentId, action: "send", text: "再检查一次" } as const;
    expect(await f.runs.control({ ...body, turnId: "过去的轮次" })).toBe(false);
    expect(await f.runs.control(body)).toBe(true);
    expect(prompted).toEqual(["B:再检查一次"]);
    const stop = { turnId: turn, agentId: left.agentId, action: "stop" } as const;
    const accepted = f.runs.control(stop);
    expect(await f.runs.control(stop)).toBe(false);
    expect(await accepted).toBe(true);
    expect(aborted).toEqual(["A"]);
    expect(manager.getJob(selected)?.status).toBe("cancelled");
    expect([sibling, nested, handedOff].map(id => manager.getJob(id)?.status)).toEqual(["running", "running", "running"]);
    expect(f.events.filter(event => event.kind === "finish")).toHaveLength(0);
    f.registry.register({ id: b.id, displayName: b.displayName, kind: "sub", parentId: f.root.id,
      parentSessionKey: f.root.session?.instanceKey, session: target("新 B") });
    expect(await f.runs.control(body)).toBe(false);
    expect(prompted).toEqual(["B:再检查一次"]);
    f.runs.settle();
    expect(await f.runs.control(stop)).toBe(false);
  } finally {
    f.dispose();
    running.resolve();
    await manager.dispose();
  }
});

it("同一工作池后续批次独立，迟到结果回填发起轮，启动前失败不生成假启动", () => {
  const f = fixture();
  try {
    const oldTurn = f.runs.begin();
    const worker = f.child();
    const start = f.start(worker.id, "pool-cell", "工作池首项", 0, "batch-1");
    f.runs.settle();
    f.runs.begin();
    const next = f.start(worker.id, "pool-cell", "同一池的下一批", 0, "batch-2");
    const outcome = { id: worker.id, parentId: f.root.id, agent: "reviewer", parentToolCallId: "pool-cell" };
    f.bus.emit(OUTCOME, { ...outcome, ...next.observation, status: "aborted", error: "已取消" });
    f.bus.emit(OUTCOME, { ...outcome, ...start.observation, status: "completed", output: "迟到的已提交成果" });
    const refused = { ...outcome, id: undefined, outcomeId: "preflight-refusal", batchKey: "batch-3",
      status: "failed", error: "深度不足 password=不能公开" };
    f.bus.emit(OUTCOME, refused);
    f.bus.emit(OUTCOME, { ...refused });
    const [first, second] = f.events.filter(event => event.kind === "start");
    expect(first.batchId).not.toBe(second.batchId);
    expect(first.agentId).not.toBe(second.agentId);
    expect(second).toMatchObject({ turnId: oldTurn, toolCallId: "pool-cell", canControl: false });
    const close = f.events.filter(event => event.kind === "finish");
    expect(close.map(event => [event.turnId, event.status])).toEqual([[oldTurn, "stopped"], [oldTurn, "done"], [oldTurn, "failed"]]);
    expect(close[0]).toMatchObject({ agentId: second.agentId, text: "已取消" });
    expect(close[1]).toMatchObject({ agentId: first.agentId, text: "迟到的已提交成果" });
    expect(close[2]).toMatchObject({ beforeStart: true, text: "深度不足 password=[REDACTED]" });
  } finally { f.dispose(); }
});

it("重派父级后仍用发起实例结算已经存在的下级", () => {
  const f = fixture();
  try {
    const oldTurn = f.runs.begin();
    const parent = f.child();
    const child = f.child(parent);
    f.start(parent.id, "parent-first", "父工作");
    const start = f.start(child.id, "nested", "子工作");
    f.runs.begin();
    f.registry.register({ id: parent.id, parentId: f.root.id, parentSessionKey: f.root.session?.instanceKey,
      displayName: parent.displayName, kind: "sub", session: { instanceKey: "new-session" } as AgentSession });
    f.start(parent.id, "parent-later", "同名新父工作");
    f.bus.emit(OUTCOME, { ...start.observation, id: child.id, parentId: parent.id, parentSessionKey: parent.session?.instanceKey,
      parentToolCallId: "nested", status: "completed", output: "旧下级完成" });
    expect(f.events.find(event => event.kind === "finish")).toMatchObject({
      text: "旧下级完成", toolCallId: "parent-first", turnId: oldTurn,
    });
  } finally { f.dispose(); }
});

it("未经根轮实际调用和注册的信封不能产生可持久化实例或审批来源", () => {
  const f = fixture();
  try {
    f.runs.begin();
    const sub = f.child();
    f.bus.emit(LIFE, { id: sub.id, status: "started", parentToolCallId: "not-dispatched", index: 0, agent: "reviewer",
      observation: { outcomeId: "unknown" }, assignment: "没有真实根调用归属" });
    f.bus.emit(OUTCOME, { id: sub.id, status: "failed", parentId: f.root.id, parentToolCallId: "not-dispatched",
      outcomeId: "unknown", agent: "reviewer", error: "没有真实根调用归属" });
    expect(f.events).toEqual([]);
    expect(subagentOrigin(f.session, sub.id)).toBeUndefined();
  } finally { f.dispose(); }
});

it("原生 Task 工具提交的先期拒绝属于真实调用，不能凭空开始或重复结算", () => {
  const f = fixture();
  try {
    f.runs.begin();
    f.runs.observe({ type: "tool_execution_start", toolCallId: "restricted", toolName: "task", args: { task: "核对接口" } });
    const rejected = { type: "tool_execution_end" as const, toolCallId: "restricted", toolName: "task", isError: true,
      result: { content: [{ type: "text", text: "此代理定义不允许派发" }],
        details: { projectAgentsDir: null, results: [], totalDurationMs: 0 } } };
    f.runs.observe(rejected);
    f.runs.observe(rejected);
    expect(f.events.map(event => [event.kind, event.toolCallId, event.status, event.beforeStart, event.text]))
      .toEqual([["finish", "restricted", "failed", true, "此代理定义不允许派发"]]);
  } finally { f.dispose(); }
});

it("真实 SDK 深度门禁以启动前的失败结算，不发起推理", async () => {
  const f = fixture();
  try {
    f.runs.begin();
    f.runs.observe({ type: "tool_execution_start", toolName: "eval", toolCallId: "real-eval", args: {} });
    const cannotLaunch = () => { throw new Error("深度门禁之后不应构建子会话"); };
    const observer = new DesktopSubagentPolicy(process.cwd(), []);
    subagentHosts.set(f.bus, {
      prepare: cannotLaunch, configure: cannotLaunch, bind: cannotLaunch,
      run: observer.run.bind(observer), outcome: observer.outcome.bind(observer),
    });
    const settings = Settings.isolated({ task: { maxRecursionDepth: 0 } });
    const session = { settings, getSessionSpawns: () => true, getAgentId: () => f.root.id,
      getAgentSession: () => f.session, subagentEventBus: f.bus } as unknown as ToolSession;
    await expect(runStructuredSubagent({
      session, invocationKind: "eval", assignment: "不存在的派发", parentToolCallId: "real-eval", agent: "scout",
    })).rejects.toThrow("maximum depth is 0");
    expect(f.events.map(event => [event.kind, event.status, event.beforeStart, event.toolCallId]))
      .toEqual([["finish", "failed", true, "real-eval"]]);
  } finally { subagentHosts.delete(f.bus); f.dispose(); }
});

it("停止等待原生中断时同名代次被替换，不释放新版会话", async () => {
  const f = fixture();
  const entering = Promise.withResolvers<void>();
  const allowOldAbort = Promise.withResolvers<void>();
  let replacedDisposed = false;
  try {
    const old = { instanceKey: "old", abort: async () => { entering.resolve(); await allowOldAbort.promise; },
      dispose: async () => {} } as unknown as AgentSession;
    const turnId = f.runs.begin();
    const child = f.child(f.root, old);
    f.start(child.id, "race", "选中旧实例");
    const stopped = f.runs.control({ turnId, agentId: f.events[0].agentId, action: "stop" });
    await entering.promise;
    const replacement = { instanceKey: "replacement", dispose: async () => { replacedDisposed = true; } } as unknown as AgentSession;
    const fresh = f.registry.register({
      id: child.id, kind: "sub", displayName: child.displayName, parentId: f.root.id,
      parentSessionKey: f.root.session?.instanceKey, session: replacement,
    });
    allowOldAbort.resolve();
    expect(await stopped).toBe(false);
    expect(f.registry.get(child.id)).toBe(fresh);
    expect(replacedDisposed).toBe(false);
  } finally { allowOldAbort.resolve(); f.dispose(); }
});

it("SDK 发起的工作池批次使用原生作业身份定向停止，其他批次继续", async () => {
  const manager = new AsyncJobManager({ backgroundLifecycle: "externalHost" });
  const f = fixture(manager);
  const barrier = Promise.withResolvers<void>();
  const run = async () => { await barrier.promise; return "完成"; };
  try {
    const turnId = f.runs.begin();
    const live = { instanceKey: "pool-live", abort: async () => {}, dispose: async () => {} } as unknown as AgentSession;
    const a = f.child(f.root, live), b = f.child();
    const first = manager.register("task", "pool-batch-A", run, { id: "pool-batch-A", ownerId: f.root.id, agentId: a.id });
    const second = manager.register("task", "pool-batch-B", run, { id: "pool-batch-B", ownerId: f.root.id, agentId: b.id });
    f.start(a.id, "eval", "一", 0, "pool-batch-A");
    f.start(b.id, "eval", "二", 0, "pool-batch-B");
    expect(await f.runs.control({ turnId, agentId: f.events[0].agentId, action: "stop" })).toBe(true);
    expect(manager.getJob(first)?.status).toBe("cancelled");
    expect(manager.getJob(second)?.status).toBe("running");
  } finally {
    barrier.resolve();
    f.dispose();
    await manager.dispose();
  }
});
