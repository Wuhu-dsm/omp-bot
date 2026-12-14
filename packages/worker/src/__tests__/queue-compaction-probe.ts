/** 在同一受管租约内区分 SDK 入队、首次投递、模型请求与真实日志。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CreateAgentSessionResult } from "@oh-my-pi/pi-coding-agent/sdk";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import type { SessionEntry } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import type { ManagedSession } from "@omp-bot/contracts";
import { type ManagedAgent, openSdkAgent } from "../sdk-adapter.js";
import { offlineAuth, openOfflineAgent } from "./offline-agent.js";
import {
  activePrompt,
  compactionUrl,
  historyPrompt,
  messageText,
  queuedPrompt,
  queueTransport,
} from "./queue-compaction-transport.js";

const cwd = process.cwd();
const agentDir = process.env.PI_CODING_AGENT_DIR;
assert.equal(agentDir, join(cwd, ".omp", "agent"));
const config: ManagedSession = {
  cwd,
  agentDir,
  guiRoot: join(cwd, "gui"),
  artifactDir: join(cwd, "artifacts"),
  sessionId: randomUUID(),
  sessionFile: null,
  modelId: null,
};
for (const dir of [agentDir, config.guiRoot, config.artifactDir])
  mkdirSync(dir, { recursive: true });
writeFileSync(
  join(agentDir, "config.yml"),
  `modelRoles:
  smol: queue-fixture/compactor
compaction:
  enabled: true
  idleEnabled: true
  idleThresholdTokens: 1
  idleTimeoutSeconds: 60
  idleMethodOrder: [smolscan]
`,
);
writeFileSync(
  join(agentDir, "models.yml"),
  `providers:
  queue-fixture:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: ${compactionUrl}
    models:
      - id: compactor
        contextWindow: 64000
        maxTokens: 4000
`,
);

function readEntries(file: string): SessionEntry[] {
  return readFileSync(file, "utf8")
    .trimEnd()
    .split("\n")
    .slice(1)
    .map((line): SessionEntry => JSON.parse(line));
}

function logUsers(entries: SessionEntry[]) {
  return entries.flatMap((entry) =>
    entry.type === "message" && entry.message.role === "user"
      ? [[messageText(entry.message.content), entry.message.timestamp]]
      : [],
  );
}

function assertInitialRequests(requests: string[][]): void {
  const [history, active] = requests;
  assert.equal(requests.length, 2, "未投递的队列不得提前启动主流");
  // 首轮模型上下文可能带原生提示前导；事件和日志仍比较完整正文。
  assert(history?.at(-1)?.endsWith(historyPrompt));
  assert(active?.at(-1)?.endsWith(activePrompt));
}

function eventUsers(events: AgentSessionEvent[], type: "message_start" | "message_end") {
  return events.flatMap((event) =>
    event.type === type && event.message.role === "user"
      ? [[messageText(event.message.content), event.message.timestamp]]
      : [],
  );
}

function assertUndelivered(agent: ManagedAgent, events: AgentSessionEvent[]): void {
  assert.deepEqual(
    eventUsers(events, "message_start").map(([text]) => text),
    [historyPrompt, activePrompt],
  );
  assert(!eventUsers(events, "message_end").some(([text]) => text === queuedPrompt));
  assert(!logUsers(readEntries(agent.sessionFile)).some(([text]) => text === queuedPrompt));
}

function assertFirstDelivery(events: AgentSessionEvent[]): void {
  const compactionEnd = events.findIndex(
    (event) =>
      event.type === "auto_compaction_end" &&
      event.action === "smolscan" &&
      event.aborted &&
      !event.result &&
      !event.willRetry,
  );
  assert.notEqual(compactionEnd, -1, "原生压缩必须报告中止且不能提交结果");
  const delivery = events.findIndex(
    (event) =>
      event.type === "message_start" &&
      event.message.role === "user" &&
      messageText(event.message.content) === queuedPrompt,
  );
  assert(delivery > compactionEnd, "未投递消息只能在压缩中止后首次成为用户消息");
}

async function exercise(kind: "steer" | "follow_up"): Promise<void> {
  const events: AgentSessionEvent[] = [];
  const transport = queueTransport();
  let stage = "打开受管会话";
  const timeout = setTimeout(() => {
    console.error(
      stage,
      JSON.stringify({
        events: events.map((event) => event.type),
        requests: transport.requests,
        unexpected: transport.unexpected,
      }),
    );
    process.exit(1);
  }, 10_000);
  const record = (event: AgentSessionEvent) => events.push(event);
  const history = await openOfflineAgent(
    config,
    () => {},
    record,
    () => {},
    transport.streamFn,
  );
  try {
    stage = "写入历史";
    assert.equal(await history.execute({ type: "send_prompt", text: historyPrompt }), "completed");
  } finally {
    await history.dispose();
  }
  stage = "冷恢复已关闭的会话并启用压缩";
  let native: CreateAgentSessionResult["session"] | undefined;
  const agent = await openSdkAgent(
    { ...config, sessionFile: history.sessionFile, modelId: history.modelId },
    () => {},
    record,
    () => {},
    {
      authStorage: await offlineAuth(config.agentDir),
      enableCompaction: true,
      streamFn: transport.streamFn,
      inspect: ({ session }) => {
        native = session;
      },
    },
  );
  let disposed = false;
  try {
    assert(native?.autoCompactionEnabled, "受管 SDK 必须开启压缩");
    assert.equal(agent.sessionFile, history.sessionFile);
    assert.equal(agent.modelId, history.modelId);
    stage = "发起当前轮";
    const active = agent.execute({ type: "send_prompt", text: activePrompt });
    const settledEarly = active.then((status) => {
      assert.fail(
        `当前轮在等待压缩时已结束：${status} ${JSON.stringify(events.map((event) => event.type))}`,
      );
    });
    await Promise.race([transport.mainEntered, settledEarly]);
    stage = "等待入队回执";
    assert.equal(await agent.execute({ type: kind, text: queuedPrompt }), "completed");
    assert(
      events.some(
        (event) =>
          event.type === "queue_update" &&
          (kind === "steer" ? event.steering : event.followUp).includes(queuedPrompt),
      ),
    );
    assert(agent.pins().includes("queued_input"));
    stage = "等待压缩请求";
    transport.releaseWithExpiredContext();
    await Promise.race([transport.compactionEntered, settledEarly]);
    assert(
      events.some(
        (event) =>
          event.type === "auto_compaction_start" &&
          event.reason === "idle" &&
          event.action === "smolscan",
      ),
    );
    assert(transport.compactions[0]?.includes(queuedPrompt));
    assertInitialRequests(transport.requests);
    assertUndelivered(agent, events);

    stage = "等待中止及原生空闲";
    assert.equal(await agent.execute({ type: "abort" }), "completed");
    assert.equal(await active, "cancelled");
    await native.waitForIdle();
    if (kind === "follow_up") {
      assert(agent.pins().includes("queued_input"));
      assertInitialRequests(transport.requests);
      assertUndelivered(agent, events);
      // 纯追问需显式恢复，直接使用原生入口，不重发追问正文。
      stage = "显式恢复追问";
      await native.resume();
      await native.waitForIdle();
    }
    assertFirstDelivery(events);
    // 插话直接拉起主流；显式恢复另外执行一次原生继续指令。
    transport.assertDelivery(kind === "steer" ? 3 : 4);
    assert(!agent.pins().includes("queued_input"));
    const users = eventUsers(events, "message_start");
    assert.deepEqual(
      users.map(([text]) => text),
      [historyPrompt, activePrompt, queuedPrompt],
    );
    assert.deepEqual(eventUsers(events, "message_end"), users);
    stage = "关闭并读取日志";
    await agent.dispose();
    disposed = true;
    const entries = readEntries(agent.sessionFile);
    assert.deepEqual(logUsers(entries), users);
    assert(!entries.some((entry) => entry.type === "compaction"));
  } finally {
    try {
      if (!disposed) {
        transport.releaseMain();
        await agent.execute({ type: "abort" });
        await agent.dispose();
      }
    } finally {
      clearTimeout(timeout);
      transport.restore();
    }
  }
}

const kind = process.argv[2];
assert(kind === "steer" || kind === "follow_up");
await exercise(kind);
