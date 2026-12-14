/** 在隔离 Bun/SDK 会话内验证累计计费，模型流和凭据均为本地测试数据。 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { AuthStorage, createAssistantMessageEventStream } from "@oh-my-pi/pi-ai";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { createAgentSession } from "@oh-my-pi/pi-coding-agent/sdk";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import type { ProjectedSessionEvent } from "@omp-bot/contracts";
import { createProjection } from "../projection.js";
import { projectionContext } from "../projection-context.js";
import { offlineAssistant } from "./offline-stream.js";

const cwd = process.cwd();
const agentDir = join(cwd, ".omp", "agent");
globalThis.fetch = Object.assign(
  async () => {
    throw new Error("投影用量探针不允许访问网络");
  },
  { preconnect: () => {} },
);
const settings = (await Settings.init({ cwd, agentDir })).overlay({
  "models.offline": true,
  "retry.enabled": false,
  "compaction.enabled": false,
  "security.enabled": false,
});
const authStorage = await AuthStorage.create(":memory:");
authStorage.keys.setRuntime("openai", "offline-fixture-no-network");
const result = await createAgentSession({
  cwd,
  agentDir,
  settings,
  authStorage,
  sessionManager: SessionManager.inMemory(cwd),
  toolNames: ["read"],
  restrictToolNames: true,
  disableExtensionDiscovery: true,
  enableLsp: false,
  enableIrc: false,
  enableMCP: false,
  skipPythonPreflight: true,
  cacheWarming: "off",
  noContextFiles: true,
  skills: [],
  rules: [],
  promptTemplates: [],
  slashCommands: [],
});
const { session } = result;
let requests = 0;
session.agent.streamFn = (model) => {
  const n = ++requests;
  const stream = createAssistantMessageEventStream();
  const message = offlineAssistant(model, "stop");
  message.usage = {
    input: 9 * n,
    output: 4 * n,
    cacheRead: 2 * n,
    cacheWrite: n,
    totalTokens: 16 * n,
    cost: { input: 0.0625 * n, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.0625 * n },
  };
  stream.push({ type: "start", partial: message });
  message.content.push({ type: "text", text: "已验证。" });
  stream.push({ type: "done", reason: "stop", message });
  return stream;
};
const project = createProjection(join(cwd, "artifacts"), () => projectionContext(result));
const settled: Extract<ProjectedSessionEvent, { type: "agent_end" }>[] = [];
const unsubscribe = session.subscribe((raw) => {
  if (raw.type !== "agent_end") return;
  const event = project(raw, {
    sessionId: "隔离会话",
    workerInstanceId: "隔离进程",
    leaseEpoch: 1,
    direction: "worker_to_daemon",
    seq: settled.length,
  });
  assert(event?.type === "agent_end");
  settled.push(event);
});
try {
  await session.prompt("第一次用量");
  const cleared = await session.resetSessionContext();
  assert(cleared && cleared.droppedCount > 0);
  const manager = session.sessionManager;
  const model = session.model;
  assert(model);
  // 按受管子任务的实际记账口附加一笔独立调用。它只能计入总额一次。
  assert(
    manager.appendModelUsage(
      {
        purpose: "omp-bot:workspace-task",
        api: model.api,
        provider: model.provider,
        model: model.id,
        stopReason: "error",
        usage: {
          input: 5,
          output: 2,
          cacheRead: 1,
          cacheWrite: 0,
          totalTokens: 8,
          cost: { input: 0.03125, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.03125 },
        },
      },
      { sessionId: manager.getSessionId(), parentId: manager.getLeafId() },
    ),
  );
  await session.prompt("重置窗口后的用量");
  assert.equal(requests, 2);
  assert.equal(settled.length, 2);
  assert.deepEqual(
    settled.map((event) => event.sessionUsage?.totalTokens),
    [16, 56],
  );
  assert.deepEqual(
    settled.map((event) => event.sessionUsage?.totalCostUsd),
    [0.0625, 0.21875],
  );
  assert((settled[1]?.sessionUsage?.contextTokens ?? 0) > 0);
  assert.equal(settled[1]?.sessionUsage?.contextLimit, session.model?.contextWindow);
  assert.deepEqual(settled[1]?.telemetry, {
    input: 32,
    output: 14,
    cacheRead: 7,
    cacheWrite: 3,
    subagentCostUsd: 0.03125,
    advisorCostUsd: 0,
  });
} finally {
  unsubscribe();
  await session.dispose();
  authStorage.close();
}
process.exit(0);
