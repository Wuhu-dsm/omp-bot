/** 两棵独立发行树的升级入口；只比较包根导出，不从包根构造会话。 */
import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { join } from "node:path";
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { inspectUpgradeResolution } from "./upgrade-resolution.js";

const [phase, tree, cwd, guiRoot, sessionFile, sessionId, modelId] = Bun.argv.slice(2);
const agentDir = process.env.PI_CODING_AGENT_DIR;
const previous = phase === "create" || phase === "create-cache";
assert(previous || phase === "append" || phase === "read" || phase === "reject-cache");
assert(tree && cwd && guiRoot && agentDir);
globalThis.fetch = Object.assign(
  async () => {
    throw new Error("升级探针不允许访问网络");
  },
  { preconnect: () => {} },
);

// 先核验来源并禁用真实传输，再求值 SDK；冷读阶段不加载会话写者。
const { entry, version, subpaths } = await inspectUpgradeResolution(tree);
assert.equal(version, previous ? "19.6.0" : "19.6.1");
const { cacheOnlyModelId, oldPrompt, newPrompt, replyText, upgradeModelId, verifyUpgradeLog } =
  await import("./upgrade-log.js");
const cacheCase = phase === "create-cache" || phase === "reject-cache";
const expectedModelId = cacheCase ? cacheOnlyModelId : upgradeModelId;

if (phase === "read") {
  assert(sessionFile && sessionId && modelId);
  await verifyUpgradeLog(sessionFile, sessionId, cwd, modelId);
  console.log(JSON.stringify({ entry, version }));
  process.exit(0);
}

const root = await import("@oh-my-pi/pi-coding-agent");
const { AgentSession } = await import("@oh-my-pi/pi-coding-agent/session/agent-session");
const { SessionManager } = await import("@oh-my-pi/pi-coding-agent/session/session-manager");
const { offlineReply } = await import("./offline-stream.js");

let replies = 0;
let text = "";
const stream: StreamFn = (model, context, options) => {
  assert.equal(`${model.provider}/${model.id}`, expectedModelId);
  replies++;
  return offlineReply(model, context, options);
};
const observe = (event: AgentSessionEvent) => {
  if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta")
    text += event.assistantMessageEvent.delta;
};

async function createOldJournal(cwd: string, guiRoot: string, agentDir: string) {
  const { AuthStorage } = await import("@oh-my-pi/pi-ai");
  const { ModelRegistry } = await import("@oh-my-pi/pi-coding-agent/config/model-registry");
  const { resolveSessionModelSelector } = await import(
    "@oh-my-pi/pi-coding-agent/config/model-resolver"
  );
  const { Settings } = await import("@oh-my-pi/pi-coding-agent/config/settings");
  const { createAgentSession } = await import("@oh-my-pi/pi-coding-agent/sdk");
  const { sessionDirForCwd } = await import("@oh-my-pi/pi-coding-agent/session/session-paths");

  const settings = (await Settings.init({ cwd, agentDir })).overlay({
    "models.offline": true,
    "retry.enabled": false,
    "compaction.enabled": false,
    "security.enabled": false,
  });
  const manager = SessionManager.create(cwd, sessionDirForCwd(cwd, guiRoot));
  const authStorage = await AuthStorage.create(":memory:");
  let session: InstanceType<typeof AgentSession> | undefined;
  try {
    authStorage.keys.setRuntime("openai", "offline-fixture-no-network");
    const modelRegistry = cacheCase
      ? (await import("./upgrade-cache.js")).seedUpgradeModelCache(agentDir, settings, authStorage)
      : new ModelRegistry(authStorage, join(agentDir, "models.yml"), { settings });
    const hydrateStartupModelCaches = modelRegistry.createStartupModelCacheHydrator();
    await hydrateStartupModelCaches(new Set(["openai"]));
    await modelRegistry.refreshRuntimeProviders("offline");
    const model = resolveSessionModelSelector(modelRegistry, expectedModelId)?.model;
    assert(model, `旧版无法离线解析探针模型 ${expectedModelId}`);
    ({ session } = await createAgentSession({
      cwd,
      agentDir,
      settings,
      modelRegistry,
      hydrateStartupModelCaches,
      model,
      sessionManager: manager,
      toolNames: ["read"],
      restrictToolNames: true,
      bindProcessState: false,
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
      spawns: "",
    }));
    assert(session instanceof AgentSession);
    session.disableStopTimeTodoReminders();
    session.agent.streamFn = stream;
    const unsubscribe = session.subscribe(observe);
    try {
      await session.prompt(oldPrompt, { userInitiated: true, expandPromptTemplates: false });
      await session.waitForIdle();
      await session.waitForRunEnd();
      await manager.ensureOnDisk();
      await manager.flush();
    } finally {
      unsubscribe();
    }
    const file = manager.getSessionFile();
    assert(file && manager.getHeader()?.version === 3);
    assert.equal(manager.buildSessionContext().models.default, expectedModelId);
    return { sessionFile: file, sessionId: manager.getSessionId(), modelId: expectedModelId };
  } finally {
    try {
      if (session) await session.dispose();
      else await manager.close();
    } finally {
      authStorage.close();
    }
  }
}

async function appendManagedJournal(cwd: string, guiRoot: string, agentDir: string) {
  assert(sessionFile && sessionId && modelId);
  assert.equal(modelId, expectedModelId);
  // 旧进程不求值生产适配器，新进程必须走真实受管写者。
  const { openOfflineAgent } = await import("./offline-agent.js");
  const config = {
    cwd,
    agentDir,
    guiRoot,
    sessionFile,
    sessionId,
    modelId,
    artifactDir: join(guiRoot, "artifacts"),
  };
  const open = () =>
    openOfflineAgent(
      config,
      () => {},
      observe,
      () => {},
      stream,
    );
  if (phase === "reject-cache") {
    const cache = new Database(join(agentDir, "models.db"), { readonly: true });
    try {
      assert(
        cache
          .query("SELECT 1 FROM model_cache WHERE provider_id = ? AND models LIKE ?")
          .get("openai", `%${cacheOnlyModelId.slice("openai/".length)}%`),
        "恢复前必须能读到旧版独有的模型缓存行",
      );
    } finally {
      cache.close();
    }
    const { SessionModelRestoreError } = await import(
      "@oh-my-pi/pi-coding-agent/session/model-restore-error"
    );
    await assert.rejects(
      async () => {
        const unexpected = await open();
        await unexpected.dispose();
      },
      (error) => error instanceof SessionModelRestoreError && error.message.includes(modelId),
      "新版离线目录缺失历史缓存模型时必须拒绝恢复",
    );
    return;
  }
  const agent = await open();
  try {
    assert.equal(agent.modelId, modelId);
    assert.equal(agent.sessionFile, sessionFile);
    assert.equal(await agent.execute({ type: "send_prompt", text: newPrompt }), "completed");
  } finally {
    await agent.dispose();
  }
}

const created = previous
  ? await createOldJournal(cwd, guiRoot, agentDir)
  : await appendManagedJournal(cwd, guiRoot, agentDir);
if (phase === "reject-cache") {
  assert.equal(replies, 0, "拒绝恢复时不能派发模型请求");
} else {
  assert.equal(replies, 1, "每次成功回合必须实际执行一次离线模型请求");
  assert.equal(text, replyText);
}
console.log(
  JSON.stringify({
    entry,
    version,
    session: created,
    surface: {
      root: Object.keys(root),
      subpaths,
      session: Object.getOwnPropertyNames(AgentSession.prototype),
      manager: Object.getOwnPropertyNames(SessionManager.prototype),
    },
  }),
);
process.exit(0);
