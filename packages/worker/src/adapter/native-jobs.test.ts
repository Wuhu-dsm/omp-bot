import { expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetSettingsForTest } from "@oh-my-pi/pi-coding-agent/config/settings";
import { AsyncJobManager } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import { LineJournal, runJobOutputs } from "@oh-my-pi/pi-coding-agent/async/job-output";
import { shellJobController } from "@oh-my-pi/pi-coding-agent/exec/shell-job-controller";
import { AgentRegistry } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import { asyncJobTree, cancelOwnedAsyncJob, inspectAsyncJob } from "@oh-my-pi/pi-coding-agent/session/async-job-views";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { jobCalls } from "./job-history.ts";
import { openDesktopSession } from "./session-bootstrap.ts";
import { bindNativeJobs, terminateNativeJobTree } from "./native-jobs.ts";
import { cancelSessionJob, inspectSessionJob, listSessionJobs, readJobsSummary } from "./session-diagnostics.ts";

interface Outbound {
  /** 回环服务收到的模型标识。 */
  model: string;
  /** 原生发来的用户指令与系统模板。 */
  messages: {
    /** 厂商协议中的消息角色。 */
    role: string;
    /** 厂商协议的文本或内容块。 */
    content: unknown;
  }[];
  /** 组件生成才要求结构化应答。 */
  tools?: unknown[];
}

const fixedToken = "xoxb-" + "fixtureOnlyNotARealToken123456789";
const outputMarker = "test fixture stream marker";
const jobCommand = `echo ${fixedToken}; echo ${"q".repeat(4200)} command-limit-marker`;
const generatedTitle = "真实编译进度";
const generatedCaption = "编译索引并在完成后退出";

function respond(body: Outbound): Response {
  const spec = {
    title: generatedTitle, rules: [{ from: "out", match: "progress (?<done>\\d+) of 9" }],
    blocks: [{ kind: "meter", field: "done", agg: "last", total: 9, label: "编译" }],
  };
  const delta = body.tools?.length
    ? { tool_calls: [{ index: 0, id: "call_widget", type: "function", function: { name: "respond", arguments: JSON.stringify(spec) } }] }
    : { content: generatedCaption };
  const frame = (part: object, finish_reason: string | null) => `data: ${JSON.stringify({
    id: "chatcmpl-job-fixture", object: "chat.completion.chunk", created: 1, model: body.model,
    choices: [{ index: 0, delta: part, finish_reason }],
  })}\n\n`;
  return new Response(frame({ role: "assistant" }, null) + frame(delta, null) +
    frame({}, body.tools?.length ? "tool_calls" : "stop") + "data: [DONE]\n\n",
  { headers: { "Content-Type": "text/event-stream" } });
}

// 回环 HTTP 响应后注册表独立装配视图；跟真实桌面一样只用可见读取等结果。
async function waitForText(read: () => string | undefined, expected: string): Promise<void> {
  const deadline = Date.now() + 3500;
  for (let value = read(); ; value = read()) {
    if (value === expected || Date.now() >= deadline) {
      expect(value).toBe(expected);
      return;
    }
    await Bun.sleep(25);
  }
}

it("仅正式 S2 的实际可见概览默认给出原生视图，用户关闭与 S1.5 不生成", async () => {
  const isolated = process.env.OMP_NATIVE_JOB_CONFIG_TEST;
  if (!isolated) {
    const root = await mkdtemp(join(tmpdir(), "omp-native-jobs-"));
    try {
      const child = Bun.spawnSync([process.execPath, "--no-env-file", "test", import.meta.path, "--test-name-pattern", "实际可见概览"], {
        env: { ...process.env, OMP_NATIVE_JOB_CONFIG_TEST: root },
      });
      if (child.exitCode !== 0) throw new Error(child.stderr.toString() + child.stdout.toString());
    } finally { await rm(root, { recursive: true, force: true }); }
    return;
  }
  for (const [index, requireS2, configured, expected] of [
    [0, true, undefined, true], [1, true, false, false], [2, false, true, false],
  ] as const) {
    const root = join(isolated, String(index));
    const outbound: Outbound[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      async fetch(request) {
        if (request.method === "GET") return Response.json({ data: [{ id: "light" }] });
        const body = await request.json() as Outbound;
        outbound.push(body);
        return respond(body);
      },
    });
    const settings = {
      launch: { enabled: false }, retry: { enabled: false, fallbackChains: { widget: [] } },
      modelRoles: { smol: "widget-fixture/light" },
      ...(configured === undefined ? {} : { async: { widgets: configured } }),
    };
    const configFile = join(root, "config.yml");
    await Bun.write(configFile, JSON.stringify(settings));
    await Bun.write(join(root, "models.yml"), JSON.stringify({ providers: {
      "widget-fixture": {
        api: "openai-completions", baseUrl: `${server.url}v1`, apiKey: "local-fixture-only",
        models: [{ id: "light", name: "回环轻量模型", reasoning: false, contextWindow: 32000, maxTokens: 4096 }],
      },
    } }));
    // 每个 Worker 只承载一个设置根；隔离进程里依次模拟三个 Worker。
    resetSettingsForTest();
    let session: AgentSession | undefined;
    const done = Promise.withResolvers<string>();
    try {
      ({ session } = await openDesktopSession({ cwd: root, agentDir: root, requireS2, requireS15: true,
        onEvent: () => {}, onUiRequest: async () => ({ cancelled: true }),
      }, { provider: "widget-fixture", modelId: "light" }));
      const manager = session.asyncJobManager!;
      const text = `progress 1 of 9\nprogress 2 of 9\nprogress 3 of 9\n${outputMarker} ${fixedToken}\n${"x".repeat(500)} page-limit-marker\n`;
      const id = manager.register("bash", "编译作业", () => done.promise, {
        ownerId: session.getAgentId(), startTime: Date.now() - 20_000,
        widgetInputs: {
          brief: () => ({ kind: "bash", command: jobCommand, timeoutSec: 40, intent: "编译索引" }),
          sources: () => [{ id: "out", label: "stdout", read: from => ({ start: from, end: text.length, text: text.slice(from), open: true }) }],
        },
      });
      const plain = listSessionJobs(session, "runtime").running.find(item => item.ref.jobId === id)!;
      expect(plain.label).toBe("编译作业");
      expect(plain).not.toHaveProperty("widget");
      expect((await inspectSessionJob(session, "runtime", { ref: plain.ref })).status).toBe("ok");
      // 连本来会标记 shown 的 SDK 内部检查也不能替代桌面的可见通知。
      expect(session.inspectAsyncJob(id)?.widget).toBeUndefined();
      expect(outbound).toHaveLength(0);

      const full = () => listSessionJobs(session!, "runtime", { display: "full" }).running[0];
      const overview = () => listSessionJobs(session!, "runtime", { display: "overview" }).running[0];
      expect(full()).not.toHaveProperty("widget");
      if (expected) {
        await waitForText(() => full()?.caption, generatedCaption);
        expect(outbound).toHaveLength(1);
        const caption = JSON.stringify(outbound[0]?.messages.find(message => message.role === "user")?.content);
        expect(caption).toContain("编译索引");
        expect(caption).toContain("40");
        expect(caption).not.toContain(outputMarker);
        expect(caption).not.toContain(fixedToken);
        expect(caption).not.toContain("command-limit-marker");
        await waitForText(() => overview()?.widget?.title, generatedTitle);
        expect(overview()?.widget?.blocks[0]).toMatchObject({ kind: "meter", value: 1 / 3 });
        expect(outbound.map(call => call.model)).toEqual(["light", "light"]);
        const widget = JSON.stringify(outbound[1]?.messages.find(message => message.role === "user")?.content);
        expect(widget).toContain(outputMarker);
        expect(widget).not.toContain(fixedToken);
        expect(widget).not.toContain("page-limit-marker");
      } else {
        expect(overview()).not.toHaveProperty("widget");
        expect(full()).not.toHaveProperty("caption");
        expect(outbound).toHaveLength(0);
      }
      expect(JSON.parse(await Bun.file(configFile).text())).toEqual(settings);
    } finally {
      done.resolve("完成");
      await session?.dispose();
      await server.stop(true);
    }
  }
}, 15_000);

it("原生作业的提升、树归属、移交、选择性取消与有界输出沿用同一实例", async () => {
  const manager = new AsyncJobManager({ backgroundLifecycle: "externalHost" });
  const root = `jobs-${crypto.randomUUID()}`;
  const child = `${root}.child`;
  const grandchild = `${child}.nested`;
  const registry = AgentRegistry.global();
  const agents = [
    registry.register({ id: child, displayName: "构建代理", parentId: root, kind: "sub", session: null, sessionFile: null }),
    registry.register({ id: grandchild, displayName: "测试代理", parentId: child, kind: "sub", session: null, sessionFile: null }),
  ];
  const messages: AgentSession["messages"] = [{
    role: "assistant", timestamp: Date.now(), api: "openai-completions", provider: "fixture", model: "light", stopReason: "toolUse",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    content: [
      { type: "toolCall", id: "other-cell", name: "eval", arguments: { code: "这不是该作业的代码" } },
      { type: "toolCall", id: "real-cell", name: "eval", arguments: { code: `print("${fixedToken}")` } },
    ],
  }];
  const session = {
    sessionId: "会话", getAgentId: () => root, asyncJobManager: manager, messages,
    getAsyncJobTree: (options) => asyncJobTree(manager, root, options),
    inspectAsyncJob: id => inspectAsyncJob(manager, root, id),
    cancelAsyncJob: id => cancelOwnedAsyncJob(manager, root, id),
  } satisfies Pick<AgentSession, "sessionId" | "getAgentId" | "asyncJobManager" | "messages" |
    "getAsyncJobTree" | "inspectAsyncJob" | "cancelAsyncJob"> as unknown as AgentSession;
  bindNativeJobs(session);
  const done = Promise.withResolvers<string>();
  const journal = new LineJournal();
  const exit = Promise.withResolvers<void>();
  const list = () => listSessionJobs(session, "instance");
  const item = (id: string) => list().running.find(job => job.ref.jobId === id)!;
  try {
    const tracked = manager.register("bash", "编译日志", () => done.promise, {
      ownerId: grandchild, foreground: true, queued: true, holdsRun: false, origin: "command",
      outputs: runJobOutputs(journal, undefined), process: { command: "build password=hidden", cwd: "project", pids: () => [] },
    });
    manager.register("task", "已在独立分组显示的代理", () => done.promise, { ownerId: root, agentId: child });
    const sibling = manager.register("eval", "独立运行的单元", async ({ reportProgress }) => {
      await exit.promise;
      await reportProgress("单元失败", { cells: [{ code: "exit(37)", exitCode: 37 }] });
      throw new Error("单元失败");
    }, { ownerId: root });
    jobCalls.set(manager.getJob(sibling)!, "real-cell");
    expect(await inspectSessionJob(session, "instance", { ref: item(sibling).ref })).toMatchObject({
      commandSummary: 'print("[SlackToken redacted]")', item: { status: "running" },
    });
    const foreign = manager.register("bash", "另一个树的日志", () => done.promise, { ownerId: `${root}-other` });
    expect(list().running.map(row => row.ref.jobId)).toEqual([sibling]);
    expect((await inspectSessionJob(session, "instance", { ref: {
      sessionInstanceId: "instance", ownerId: `${root}-other`, jobId: foreign, generation: manager.getJob(foreign)!.generation,
    } })).status).toBe("not_found");

    expect(manager.backgroundJob(tracked)).toBe(true);
    expect(readJobsSummary(session).running).toBe(4);
    expect(list().running.map(row => row.ref.jobId).sort()).toEqual([sibling, tracked].sort());
    const before = item(tracked);
    expect(before).toMatchObject({
      queued: true, holdsRun: false, ownerName: "测试代理",
      ownerPath: [{ id: root, name: "主会话" }, { id: child, name: "构建代理" }, { id: grandchild, name: "测试代理" }],
    });
    expect(before).not.toHaveProperty("canCancel");

    for (let line = 1; line <= 180; line++) journal.push(`${String(line).padStart(3, "0")} ${"n".repeat(196)}\n`);
    journal.push(`现有的最后一行 ${fixedToken}\n`);
    const live = await inspectSessionJob(session, "instance", { ref: before.ref });
    expect(live).toMatchObject({ status: "ok", commandSummary: "build password=[REDACTED]", outputTruncated: true, outputFirstLine: 99 });
    expect(live.outputTail?.length).toBe(16_384);
    expect(live.outputTail?.endsWith("现有的最后一行 [SlackToken redacted]")).toBe(true);
    expect(live.outputTail).not.toContain(fixedToken);
    expect(live.exitCode).toBeUndefined();
    expect(cancelSessionJob(session, "instance", { ref: before.ref }).outcome).toBe("not_found");

    manager.transferJobs(grandchild, child);
    manager.transferJobs(child, root);
    expect(item(tracked)).toMatchObject({
      ref: { ownerId: root, generation: before.ref.generation },
      ownerName: "主会话", originOwnerId: grandchild, originOwnerName: "测试代理", canCancel: true,
    });
    expect((await inspectSessionJob(session, "instance", { ref: before.ref })).status).toBe("not_found");
    expect(cancelSessionJob(session, "instance", { ref: before.ref }).outcome).toBe("not_found");
    const transferredRef = item(tracked).ref;
    expect(cancelSessionJob(session, "instance", { ref: transferredRef })).toMatchObject({ outcome: "cancel_requested", status: "running" });
    expect(item(tracked).status).toBe("running");
    expect(item(tracked)).not.toHaveProperty("canCancel");
    expect(item(sibling).status).toBe("running");
    done.resolve("已退出");
    await manager.getJob(tracked)!.promise;
    expect(list().recent.find(row => row.ref.jobId === tracked)).toMatchObject({ status: "cancelled", endedAt: expect.any(Number) });

    const evalRef = item(sibling).ref;
    exit.resolve();
    await manager.getJob(sibling)!.promise;
    expect(await inspectSessionJob(session, "instance", { ref: evalRef })).toMatchObject({
      status: "ok", item: { status: "failed" }, commandSummary: "exit(37)", exitCode: 37,
    });
  } finally {
    done.resolve("完成");
    exit.resolve();
    journal.end();
    await manager.dispose();
    for (const ref of agents) registry.unregister(ref.id, ref);
  }
});

it("已取消 Shell 还在收尾时，原生 terminate 返回不代表桌面可以关闭", async () => {
  const manager = new AsyncJobManager({ backgroundLifecycle: "externalHost" });
  const ownerId = "draining-shell";
  const processExited = Promise.withResolvers<string>();
  const session = {
    getAgentId: () => ownerId,
    asyncJobManager: manager,
    getAsyncJobTree: options => asyncJobTree(manager, ownerId, options),
  } satisfies Pick<AgentSession, "getAgentId" | "asyncJobManager" | "getAsyncJobTree"> as unknown as AgentSession;
  const id = manager.register("bash", "尚未退出的子进程", () => processExited.promise, { ownerId, origin: "shellChild" });
  const job = manager.getJob(id)!;
  try {
    expect(manager.cancel(id, { ownerId })).toBe(true);
    let finished = false;
    const closing = terminateNativeJobTree(session).then(() => { finished = true; });
    await shellJobController(manager).terminate({ ownerId });
    expect(job.endTime).toBeUndefined();
    expect(finished).toBe(false);
    processExited.resolve("");
    await closing;
    expect(job.endTime).toBeNumber();
  } finally {
    processExited.resolve("");
    await manager.dispose();
  }
});

it("原生已消费的作业自行淘汰，重复只读查询不续期也不揭示其他归属", async () => {
  const ownerId = "expiry-owner";
  const instance = "expiry-instance";
  const manager = new AsyncJobManager({ backgroundLifecycle: "externalHost", retentionMs: 5000, consumedResultEvictionMs: 0 });
  const session = {
    sessionId: instance, getAgentId: () => ownerId, asyncJobManager: manager,
    getAsyncJobTree: options => asyncJobTree(manager, ownerId, options),
    inspectAsyncJob: id => inspectAsyncJob(manager, ownerId, id),
    cancelAsyncJob: id => cancelOwnedAsyncJob(manager, ownerId, id),
  } satisfies Pick<AgentSession, "sessionId" | "getAgentId" | "asyncJobManager" |
    "getAsyncJobTree" | "inspectAsyncJob" | "cancelAsyncJob"> as unknown as AgentSession;
  bindNativeJobs(session);
  const finish = Promise.withResolvers<string>();
  const id = manager.register("bash", "短保留样本", () => finish.promise, { ownerId });
  const evicted = Promise.withResolvers<void>();
  const detach = manager.onJobsChanged(() => {
    if (manager.getEvictedJob(id)?.reason === "expired") evicted.resolve();
  }, [id]);
  const list = () => listSessionJobs(session, instance);
  try {
    const ref = list().running[0]!.ref;
    manager.watchJobs([id]);
    finish.resolve("隔离输出");
    await manager.getJob(id)!.promise;
    expect(await inspectSessionJob(session, instance, { ref })).toMatchObject({
      status: "ok", item: { resultConsumed: false }, outputTail: "隔离输出",
    });
    expect(list().recent[0]?.resultConsumed).toBe(false);
    manager.consumeJobResults([id]);
    manager.unwatchJobs([id]);
    expect(await inspectSessionJob(session, instance, { ref })).toMatchObject({ status: "ok", item: { resultConsumed: true } });
    expect(list().recent[0]?.resultConsumed).toBe(true);
    await evicted.promise;
    expect(await inspectSessionJob(session, instance, { ref })).toEqual({ status: "expired" });
    expect(cancelSessionJob(session, instance, { ref })).toEqual({ outcome: "expired" });
    expect(list().recent).toEqual([]);
    expect(await inspectSessionJob(session, instance, { ref: { ...ref, ownerId: "other" } })).toEqual({ status: "not_found" });
    expect(await inspectSessionJob(session, instance, { ref: { ...ref, generation: ref.generation + 1 } })).toEqual({ status: "not_found" });
  } finally {
    finish.resolve("隔离输出");
    detach();
    await manager.dispose();
  }
}, 1000);
