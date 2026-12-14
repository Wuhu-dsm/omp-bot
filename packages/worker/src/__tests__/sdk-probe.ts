/** 由受管 Bun 在空沙箱内运行，直接断言生产适配器的可观察行为。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import { createAssistantMessageEventStream } from "@oh-my-pi/pi-ai";
import { createNoOpUIContext } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/noop-ui-context";
import { MCPManager } from "@oh-my-pi/pi-coding-agent/mcp/manager";
import { type CreateAgentSessionResult, createAgentSession } from "@oh-my-pi/pi-coding-agent/sdk";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import type { ManagedSession } from "@omp-bot/contracts";
import { writeArtifact } from "../projection.js";
import type { ManagedAgent } from "../sdk-adapter.js";
import { createTestAgent, OFFLINE_MODEL_ID, openOfflineAgent } from "./offline-agent.js";
import { offlineAssistant, offlineReply, readTool } from "./offline-stream.js";
import { probeWorkspaceBreak, probeWorkspaceChild, probeWorkspaceLive } from "./workspace-probe.js";

const cwd = process.cwd();
const agentDir = process.env.PI_CODING_AGENT_DIR;
assert(agentDir);
assert.equal(agentDir, join(cwd, ".omp", "agent"));
const config: ManagedSession = {
  agentDir,
  cwd,
  guiRoot: join(cwd, "managed-private", "gui"),
  artifactDir: join(cwd, "managed-private", "artifacts"),
  sessionId: randomUUID(),
  sessionFile: null,
  modelId: null,
};
for (const dir of [agentDir, config.guiRoot, config.artifactDir])
  mkdirSync(dir, { recursive: true });
globalThis.fetch = Object.assign(
  async () => {
    throw new Error("SDK 探针不允许访问网络");
  },
  { preconnect: () => {} },
);

const live = () => {};
const noSchedules = () => {};
const noEvents = (_event: AgentSessionEvent) => {};

async function probeTools(): Promise<void> {
  writeFileSync(join(cwd, "sample.txt"), "本地只读测试标记。\n");
  writeFileSync(join(config.agentDir, "config.yml"), "tools:\n  approval:\n    read: prompt\n");
  const events: AgentSessionEvent[] = [];
  let native: CreateAgentSessionResult | undefined;
  const agent = await openOfflineAgent(
    config,
    live,
    (event) => events.push(event),
    noSchedules,
    readTool,
    (created) => {
      native = created;
    },
  );
  try {
    assert(native);
    assert.equal(native.mcpManager, undefined, "生产受限工具不能借用 MCP");
    const secrets = await native.session.userSecretStore;
    assert.deepEqual(secrets.listMeta(), []);
    const secret = secrets.set("sdk-probe", "仅测试的密钥值");
    assert.equal(secrets.get(secret.id), "仅测试的密钥值");
    assert.equal(secrets.delete(secret.id), true);

    const called = Promise.withResolvers<void>();
    const decided = Promise.withResolvers<"once">();
    await agent.setToolUIContext(
      {
        ...createNoOpUIContext(() => false),
        approve: async (prompt) => {
          assert.match(prompt.full, /sample\.txt/);
          called.resolve();
          return decided.promise;
        },
      },
      true,
    );
    const prompt = agent.execute({ type: "send_prompt", text: "读取隔离样本" });
    await Promise.race([
      called.promise,
      prompt.then((status) => {
        const summary = events.map((event) => {
          if (event.type === "tool_execution_end") return event.result.content;
          if (event.type === "message_end" && event.message.role === "assistant") {
            return event.message.errorMessage ?? event.message.stopReason;
          }
          return event.type;
        });
        assert.fail(`未走 SDK 实际审批：${status} ${JSON.stringify(summary)}`);
      }),
    ]);
    assert(agent.pins().includes("awaiting_human_ui"));
    decided.resolve("once");
    assert.equal(await prompt, "completed");
    assert(!agent.pins().includes("awaiting_human_ui"));
    assert(
      events.some(
        (event) =>
          event.type === "message_update" && event.assistantMessageEvent.type === "text_delta",
      ),
    );
    assert(
      events.some((event) => event.type === "tool_execution_start" && event.toolName === "read"),
    );
    const done = events.find(
      (event) => event.type === "tool_execution_end" && event.toolName === "read",
    );
    assert(done?.type === "tool_execution_end" && !done.isError);
    assert.match(JSON.stringify(done.result.content), /本地只读测试标记/);
    assert(events.some((event) => event.type === "agent_end"));
    assert.match(readFileSync(agent.sessionFile, "utf8"), /本地只读测试标记/);
    assert.equal(await agent.execute({ type: "send_prompt", text: "尝试远程读取" }), "completed");
    const blocked = events.find(
      (event) => event.type === "tool_execution_end" && event.toolCallId === "read-remote-fixture",
    );
    assert(blocked?.type === "tool_execution_end" && blocked.isError);
    assert.match(JSON.stringify(blocked.result.content), /不访问远程路径/);
  } finally {
    await agent.dispose();
  }

  // MCP 原生接点的独立探针：空 manager 由调用方提供，绝不执行配置发现或连接。
  const manager = new MCPManager(cwd);
  const mcp = await createAgentSession({
    cwd,
    agentDir: config.agentDir,
    sessionManager: SessionManager.inMemory(cwd),
    mcpManager: manager,
    enableMCP: true,
    enableIrc: false,
    enableLsp: false,
    bindProcessState: false,
    hasUI: true,
    deferInteractiveStartupWork: true,
    disableExtensionDiscovery: true,
    skipPythonPreflight: true,
    toolNames: [],
  });
  try {
    assert.equal(mcp.mcpManager, manager);
    assert.deepEqual(mcp.mcpManager?.getTools(), []);
  } finally {
    await mcp.session.dispose();
    await manager.disconnectAll();
  }
}

function holdStream() {
  const entered = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  let calls = 0;
  const streamFn: StreamFn = (model, context, options) => {
    if (calls++ > 0) return offlineReply(model, context, options);
    const stream = createAssistantMessageEventStream();
    const message = offlineAssistant(model, "stop");
    const signal = options?.signal;
    assert(signal);
    const stop = () => {
      message.stopReason = "aborted";
      stream.push({ type: "error", reason: "aborted", error: message });
    };
    signal.addEventListener("abort", stop, { once: true });
    stream.push({ type: "start", partial: message });
    entered.resolve();
    void released.promise.then(() => {
      signal.removeEventListener("abort", stop);
      if (signal.aborted) return;
      message.content.push({ type: "text", text: "受控回复" });
      stream.push({ type: "done", reason: "stop", message });
    });
    return stream;
  };
  return { entered: entered.promise, release: released.resolve, streamFn };
}

async function probeQueue(): Promise<void> {
  const hold = holdStream();
  const events: AgentSessionEvent[] = [];
  const agent = await openOfflineAgent(
    config,
    live,
    (event) => events.push(event),
    noSchedules,
    hold.streamFn,
  );
  try {
    const prompt = agent.execute({ type: "send_prompt", text: "等待受控首轮" });
    await Promise.race([hold.entered, prompt.then(() => assert.fail("首轮未发起原生流"))]);
    assert(agent.pins().includes("streaming"));
    assert.equal(await agent.execute({ type: "steer", text: "当前轮次插话" }), "completed");
    assert.equal(await agent.execute({ type: "follow_up", text: "稍后追问" }), "completed");
    assert(agent.pins().includes("queued_input"));
    assert(
      events.some((event) => event.type === "queue_update" && event.followUp.includes("稍后追问")),
    );
    hold.release();
    assert.equal(await prompt, "completed");
    const journal = readFileSync(agent.sessionFile, "utf8");
    assert.match(journal, /当前轮次插话/);
    assert.match(journal, /稍后追问/);
    for (const type of ["steer", "follow_up"] as const) {
      assert.equal(await agent.execute({ type, text: "空闲时不得执行" }), "failed");
    }
    assert.doesNotMatch(readFileSync(agent.sessionFile, "utf8"), /空闲时不得执行/);
  } finally {
    hold.release();
    await agent.dispose();
  }
}

function deliver(text: string, id = "1") {
  return {
    type: "deliver_scheduled_prompt" as const,
    text,
    scheduledPromptId: id,
    deliveryEpoch: 1,
  };
}

async function probeSchedules(): Promise<void> {
  const hold = holdStream();
  let agent: ManagedAgent | undefined;
  let snapshots: string[] = [];
  const text = "到期后发送此正文";
  const onSchedules = () => {
    assert(agent);
    const jsonl = readFileSync(agent.sessionFile, "utf8");
    const latest = jsonl
      .trimEnd()
      .split("\n")
      .findLast((line) => line.includes('"customType":"scheduled_prompts"'));
    assert(latest, "SDK 原生定时通知必须晚于 JSONL 写入");
    snapshots.push(latest);
  };
  agent = await openOfflineAgent(config, live, noEvents, onSchedules, hold.streamFn);
  const file = agent.sessionFile;
  try {
    assert.equal(
      await agent.execute({ type: "add_schedule", text, dueAt: Date.now() - 100 }),
      "completed",
    );
    assert.match(snapshots[0] ?? "", /到期后发送此正文/);
    assert.equal(await agent.execute(deliver("错的正文")), "failed");
    assert.equal(await agent.execute(deliver(text, "01")), "failed");
    const pending = agent.execute(deliver(text));
    await Promise.race([hold.entered, pending.then(() => assert.fail("定时提醒未开始原生流"))]);
    assert.equal(await agent.execute(deliver(text)), "failed", "忙时不得只入队便回执成功");
    assert.equal(await agent.execute({ type: "abort" }), "completed");
    assert.equal(await pending, "cancelled");
    assert.equal(snapshots.length, 1, "中止不能清理原生定义");
  } finally {
    hold.release();
    await agent.dispose();
  }

  snapshots = [];
  const resume = { ...config, sessionFile: file, modelId: OFFLINE_MODEL_ID };
  agent = await createTestAgent(resume, live, noEvents, onSchedules);
  try {
    assert.equal(agent.modelId, OFFLINE_MODEL_ID);
    const payloadRef = writeArtifact(
      config.artifactDir,
      "message_payload",
      new TextEncoder().encode(text),
    );
    assert.equal(
      await agent.execute({
        ...deliver("不可用的预览"),
        payloadRef: { ...payloadRef, sha256: "0".repeat(64) },
      }),
      "failed",
    );
    assert.equal(await agent.execute({ ...deliver("不可用的预览"), payloadRef }), "completed");
    const journal = readFileSync(file, "utf8");
    assert.match(journal, /离线处理完成/);
    assert.equal(snapshots.length, 0, "成功标记前不能清理定时定义");
    assert.equal(
      await agent.execute({ type: "clear_delivered", scheduledPromptId: "1" }),
      "completed",
    );
    assert.match(snapshots[0] ?? "", /"prompts":\[\]/);
    assert.equal(
      await agent.execute({ type: "clear_delivered", scheduledPromptId: "1" }),
      "completed",
    );
    assert.equal(
      await agent.execute({
        type: "add_schedule",
        text: "用户主动撤销",
        dueAt: Date.now() + 60_000,
      }),
      "completed",
    );
    assert.equal(
      await agent.execute({ type: "cancel_schedule", scheduledPromptId: "2" }),
      "completed",
    );
    assert.match(snapshots[2] ?? "", /"prompts":\[\]/);
  } finally {
    await agent.dispose();
  }
  await assert.rejects(
    createTestAgent(
      { ...resume, modelId: "openai/not-the-persisted-model" },
      live,
      noEvents,
      noSchedules,
    ),
  );
}

async function probeRefusal(): Promise<void> {
  await assert.rejects(
    createTestAgent(
      { ...config, modelId: "openai/not-in-model-catalog" },
      live,
      noEvents,
      noSchedules,
    ),
    /not-in-model-catalog/,
  );
  const text = "预检拒绝的定时正文";
  const events: AgentSessionEvent[] = [];
  const agent = await openOfflineAgent(
    config,
    live,
    (event) => events.push(event),
    noSchedules,
    () => {
      assert.fail("预检拒绝后不能访问模型运输");
    },
    ({ session }) => {
      session.modelRegistry.authStorage.keys.removeRuntime("openai");
    },
  );
  try {
    assert.equal(
      await agent.execute({ type: "add_schedule", text, dueAt: Date.now() - 100 }),
      "completed",
    );
    assert.equal(await agent.execute(deliver(text)), "failed");
    assert(!events.some((event) => event.type === "agent_start"));
    const journal = readFileSync(agent.sessionFile, "utf8");
    assert.match(journal, /预检拒绝的定时正文/);
    assert.doesNotMatch(journal, /"role":"user"/);
  } finally {
    await agent.dispose();
  }

  const resumed = await openOfflineAgent(
    { ...config, sessionFile: agent.sessionFile, modelId: OFFLINE_MODEL_ID },
    live,
    noEvents,
    noSchedules,
    (model) => {
      const stream = createAssistantMessageEventStream();
      const message = offlineAssistant(model, "error");
      message.errorMessage = "确定性的模型流失败";
      stream.push({ type: "error", reason: "error", error: message });
      return stream;
    },
  );
  try {
    assert.equal(await resumed.execute(deliver(text)), "failed");
    assert.equal(
      await resumed.execute({ type: "cancel_schedule", scheduledPromptId: "1" }),
      "completed",
      "模型失败保留原生定义，仍可明确取消",
    );
  } finally {
    await resumed.dispose();
  }
}

async function probeFence(): Promise<void> {
  let live = true;
  const assertLive = () => {
    assert(live, "仅在租约有效时允许落盘和回执");
  };
  const agent = await createTestAgent(
    config,
    assertLive,
    (event) => {
      if (event.type === "agent_end") live = false;
    },
    noSchedules,
  );
  try {
    const text = "终态后、回执前撤销租约";
    assert.equal(
      await agent.execute({ type: "add_schedule", text, dueAt: Date.now() - 100 }),
      "completed",
    );
    await assert.rejects(agent.execute(deliver(text)), /仅在租约有效/);
  } finally {
    live = true;
    await agent.dispose();
  }
}

async function probeRoute(): Promise<void> {
  const modelId = "openrouter/openai/gpt-4o-mini@openai";
  const agent = await createTestAgent({ ...config, modelId }, live, noEvents, noSchedules);
  try {
    assert.equal(agent.modelId, modelId);
    assert.equal(
      await agent.execute({ type: "send_prompt", text: "路由必须原样恢复" }),
      "completed",
    );
  } finally {
    await agent.dispose();
  }
  const sessionFile = agent.sessionFile;
  assert.ok(readFileSync(sessionFile, "utf8").includes(modelId));
  const resumed = await createTestAgent(
    { ...config, modelId, sessionFile },
    live,
    noEvents,
    noSchedules,
  );
  try {
    assert.equal(resumed.modelId, modelId);
    assert.equal(
      await resumed.execute({ type: "send_prompt", text: "核验恢复后的路由" }),
      "completed",
    );
  } finally {
    await resumed.dispose();
  }
  await assert.rejects(
    createTestAgent(
      { ...config, modelId: modelId.split("@")[0] ?? null, sessionFile },
      live,
      noEvents,
      noSchedules,
    ),
  );
}
switch (process.argv[2]) {
  case "workspace-live":
    await probeWorkspaceLive(config);
    break;
  case "workspace-break":
    await probeWorkspaceBreak(config);
    break;
  case "workspace-child":
  case "workspace-auto":
  case "workspace-inherit":
    await probeWorkspaceChild(config, process.argv[2]);
    break;
  case "tools":
    await probeTools();
    break;
  case "queue":
    await probeQueue();
    break;
  case "schedules":
    await probeSchedules();
    break;
  case "refusal":
    await probeRefusal();
    break;
  case "route":
    await probeRoute();
    break;
  case "fence":
    await probeFence();
    break;
  default:
    assert.fail("未知 SDK 探针");
}
