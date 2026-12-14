/** 真实受管 SDK 进程探针：按进程阶段执行 Issue #2 和 Issue #3 的冷恢复与主子路由验收。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import { AuthStorage, createAssistantMessageEventStream } from "@oh-my-pi/pi-ai";
import { getUpstreamPin } from "@oh-my-pi/pi-catalog/models";
import { createNoOpUIContext } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/noop-ui-context";
import type { CreateAgentSessionResult } from "@oh-my-pi/pi-coding-agent/sdk";
import { SessionModelRestoreError } from "@oh-my-pi/pi-coding-agent/session/model-restore-error";
import type {
  FileIntent,
  ManagedModelIdentity,
  ManagedSession,
  ReportedOperationStatus,
} from "@omp-bot/contracts";
import type { ManagedWriteChannel } from "../channel.js";
import { openManagedSession } from "../managed-storage.js";
import { openSdkAgent } from "../sdk-adapter.js";
import { offlineAssistant, offlineReply } from "./offline-stream.js";

interface DispatchedCall {
  /** 供应商标识。 */
  provider: string;
  /** 目录原始模型 ID。 */
  id: string;
  /** 固定上游路由。 */
  upstream: string | null;
  /** 实际请求端点地址。 */
  baseUrl: string;
  /** 派发的思考等级。 */
  reasoning: string | undefined;
}

interface SavedState {
  /** 会话标识。 */
  sessionId: string;
  /** 会话 JSONL 绝对路径。 */
  sessionFile: string;
  /** 规范化模型标识。 */
  modelId: string | null;
  /** 结构化模型身份。 */
  modelIdentity: ManagedModelIdentity | null;
}

const cwd = join(process.cwd(), "project");
const agentDir = join(process.cwd(), ".omp", "agent");
assert.equal(agentDir, process.env.PI_CODING_AGENT_DIR);
const dataDir = join(process.cwd(), "data");
const guiRoot = join(dataDir, "gui");
const artifactDir = join(dataDir, "artifacts");
const configFile = join(agentDir, "config.yml");
const modelsFile = join(agentDir, "models.yml");
const stateFile = join(process.cwd(), "handoff.json");
mkdirSync(agentDir, { recursive: true });
mkdirSync(cwd, { recursive: true });
mkdirSync(artifactDir, { recursive: true });

globalThis.fetch = Object.assign(
  async () => {
    throw new Error("模型恢复探针禁止联网");
  },
  { preconnect: () => {} },
);

function listJournals(): string[] {
  if (!existsSync(guiRoot)) return [];
  return readdirSync(guiRoot, { recursive: true, encoding: "utf8" })
    .filter((entry) => entry.endsWith(".jsonl"))
    .sort();
}

function baseSession(overrides?: Partial<ManagedSession>): ManagedSession {
  return {
    agentDir,
    cwd,
    guiRoot,
    artifactDir,
    sessionId: randomUUID(),
    sessionFile: null,
    modelId: null,
    modelIdentity: null,
    ...overrides,
  };
}

async function openProbe(
  config: ManagedSession,
  options?: {
    /** 覆盖离线流函数以验证主子任务工具调用。 */
    streamFn?: StreamFn;
    /** 写入许可通道。 */
    channel?: ManagedWriteChannel;
    /** 收集原生会话事件以便定位失败。 */
    onEvent?: (event: unknown) => void;
  },
) {
  const authStorage = await AuthStorage.create(":memory:");
  authStorage.keys.setRuntime("openai", "offline-fixture-no-network");
  authStorage.keys.setRuntime("openrouter", "offline-fixture-no-network");
  authStorage.keys.setRuntime("google-vertex", "offline-fixture-no-network");
  let native: CreateAgentSessionResult | undefined;
  const dispatched: DispatchedCall[] = [];
  const streamFn: StreamFn = (model, context, streamOptions) => {
    dispatched.push({
      provider: model.provider,
      id: model.id,
      upstream: getUpstreamPin(model) ?? null,
      baseUrl: model.baseUrl,
      reasoning: streamOptions?.reasoning,
    });
    return options?.streamFn
      ? options.streamFn(model, context, streamOptions)
      : offlineReply(model, context, streamOptions);
  };
  const agent = await openSdkAgent(
    config,
    () => {},
    (event) => options?.onEvent?.(event),
    () => {},
    {
      authStorage,
      inspect: (result) => {
        native = result;
      },
      streamFn,
    },
    options?.channel,
  );
  assert(native);
  return { agent, session: native.session, dispatched };
}

async function expectRestoreRejected(config: ManagedSession, sessionFile: string): Promise<void> {
  const beforeJournal = readFileSync(sessionFile);
  const beforeFiles = listJournals();
  const beforeConfig = existsSync(configFile) ? readFileSync(configFile) : null;
  const beforeModels = existsSync(modelsFile) ? readFileSync(modelsFile) : null;
  const dispatched: DispatchedCall[] = [];
  const authStorage = await AuthStorage.create(":memory:");
  authStorage.keys.setRuntime("openai", "offline-fixture-no-network");
  authStorage.keys.setRuntime("openrouter", "offline-fixture-no-network");
  authStorage.keys.setRuntime("google-vertex", "offline-fixture-no-network");
  await assert.rejects(
    openSdkAgent(
      config,
      () => {},
      () => {},
      () => {},
      {
        authStorage,
        streamFn: (model, context, options) => {
          dispatched.push({
            provider: model.provider,
            id: model.id,
            upstream: getUpstreamPin(model) ?? null,
            baseUrl: model.baseUrl,
            reasoning: options?.reasoning,
          });
          return offlineReply(model, context, options);
        },
      },
    ),
    SessionModelRestoreError,
  );
  assert.equal(dispatched.length, 0, "错误路径不得派发任何模型请求");
  assert.deepEqual(readFileSync(sessionFile), beforeJournal, "错误路径不得改写旧日志");
  assert.deepEqual(listJournals(), beforeFiles, "错误路径不得新建替代会话");
  if (beforeConfig) assert.deepEqual(readFileSync(configFile), beforeConfig);
  if (beforeModels) assert.deepEqual(readFileSync(modelsFile), beforeModels);
}

async function writeModelOnly(selector: string): Promise<ManagedSession & { sessionFile: string }> {
  const config = baseSession();
  const manager = await openManagedSession(config, () => {});
  try {
    const sessionFile = manager.getSessionFile();
    assert(sessionFile);
    manager.appendModelChange(selector);
    await manager.flush();
    return { ...config, sessionFile };
  } finally {
    await manager.close();
  }
}

async function createAndSave(modelId: string, expected: DispatchedCall): Promise<void> {
  const config = baseSession({ modelId });
  const opened = await openProbe(config);
  try {
    assert.equal(opened.agent.modelId, modelId);
    assert.equal(
      await opened.agent.execute({ type: "send_prompt", text: "首进程建立受管会话" }),
      "completed",
    );
    assert.deepEqual(opened.dispatched, [expected]);
    const saved: SavedState = {
      sessionId: config.sessionId,
      sessionFile: opened.agent.sessionFile,
      modelId: opened.agent.modelId,
      modelIdentity: opened.agent.modelIdentity,
    };
    writeFileSync(stateFile, JSON.stringify(saved));
  } finally {
    await opened.agent.dispose();
  }
}

function readSaved(): SavedState {
  return JSON.parse(readFileSync(stateFile, "utf8")) as SavedState;
}

async function resumeExpectReject(): Promise<void> {
  const saved = readSaved();
  await expectRestoreRejected(
    baseSession({
      sessionId: saved.sessionId,
      sessionFile: saved.sessionFile,
      modelId: saved.modelId,
      modelIdentity: saved.modelIdentity,
    }),
    saved.sessionFile,
  );
  await expectRestoreRejected(
    baseSession({
      sessionId: saved.sessionId,
      sessionFile: saved.sessionFile,
      modelId: saved.modelId,
      modelIdentity: null,
    }),
    saved.sessionFile,
  );
  await expectRestoreRejected(
    baseSession({
      sessionId: saved.sessionId,
      sessionFile: saved.sessionFile,
      modelId: null,
      modelIdentity: null,
    }),
    saved.sessionFile,
  );
}

async function resumeRoutedWithChildTask(): Promise<void> {
  const saved = readSaved();
  const target = join(cwd, "路由子任务.txt");
  const content = "路由与审批均已核验\n";
  const intents: FileIntent[] = [];
  const outcomes: ReportedOperationStatus[] = [];
  let approvals = 0;
  let step = 0;
  const channel: ManagedWriteChannel = {
    leaseEpoch: 2,
    async requestPermit(intent) {
      assert.equal(approvals, 1);
      assert(!existsSync(target));
      intents.push(intent);
    },
    report(_id, status) {
      outcomes.push(status);
    },
    disconnect() {
      assert.fail("确定的路由写入不应断联");
    },
  };
  const events: unknown[] = [];
  const opened = await openProbe(
    baseSession({
      sessionId: saved.sessionId,
      sessionFile: saved.sessionFile,
      modelId: saved.modelId,
      modelIdentity: saved.modelIdentity,
    }),
    {
      channel,
      onEvent: (event) => events.push(event),
      streamFn: (model, context, options) => {
        const last = context.messages.at(-1);
        if (last?.role === "toolResult") {
          assert(!last.isError, JSON.stringify(last.content));
          return offlineReply(model, context, options);
        }
        const stream = createAssistantMessageEventStream();
        const message = offlineAssistant(model, "toolUse");
        stream.push({ type: "start", partial: message });
        const call =
          step++ === 0
            ? {
                type: "toolCall" as const,
                id: "route-parent-call",
                name: "workspace_task",
                arguments: { prompt: "写入路由验证文件" },
              }
            : {
                type: "toolCall" as const,
                id: "route-child-write",
                name: "workspace_write",
                arguments: { path: "路由子任务.txt", content },
              };
        message.content.push(call);
        stream.push({ type: "toolcall_start", contentIndex: 0, partial: message });
        stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: call, partial: message });
        stream.push({ type: "done", reason: "toolUse", message });
        return stream;
      },
    },
  );
  try {
    await opened.agent.setToolUIContext(
      {
        ...createNoOpUIContext(() => false),
        approve: async () => {
          approvals++;
          return "once";
        },
      },
      true,
    );
    assert.equal(
      await opened.agent.execute({ type: "send_prompt", text: "复核主子任务固定路由" }),
      "completed",
      JSON.stringify(events),
    );
    assert.equal(approvals, 1);
    assert.equal(intents.length, 1);
    assert.match(intents[0]?.actor ?? "", /^task:.+/);
    assert.deepEqual(outcomes, ["completed"]);
    assert.equal(readFileSync(target, "utf8"), content);
    assert.equal(opened.dispatched.length, 4);
    for (const call of opened.dispatched) {
      assert.deepEqual(call, {
        provider: "gateway",
        id: "plain",
        upstream: "direct",
        baseUrl: "https://openrouter.ai/api/v1",
        reasoning: "high",
      });
    }
  } finally {
    await opened.agent.dispose();
  }
}

async function resumeOrdinaryLiteral(): Promise<void> {
  const saved = readSaved();
  await expectRestoreRejected(
    baseSession({
      sessionId: saved.sessionId,
      sessionFile: saved.sessionFile,
      modelId: saved.modelId,
      modelIdentity: null,
    }),
    saved.sessionFile,
  );
  const resumed = await openProbe(
    baseSession({
      sessionId: saved.sessionId,
      sessionFile: saved.sessionFile,
      modelId: saved.modelId,
      modelIdentity: saved.modelIdentity,
    }),
  );
  try {
    assert.equal(resumed.agent.modelId, "fixture/plain@local");
    assert.deepEqual(resumed.agent.modelIdentity, {
      provider: "fixture",
      id: "plain@local",
      upstream: null,
    });
    assert.equal(
      await resumed.agent.execute({ type: "send_prompt", text: "恢复非聚合器字面 ID" }),
      "completed",
    );
    assert.deepEqual(resumed.dispatched, [
      {
        provider: "fixture",
        id: "plain@local",
        upstream: null,
        baseUrl: "https://fixture.invalid/v1",
        reasoning: "high",
      },
    ]);
  } finally {
    await resumed.agent.dispose();
  }
  const nonRoute = await writeModelOnly("fixture/plain@2025.01");
  const legacyNonRoute = await openProbe({ ...nonRoute, modelId: "fixture/plain@2025.01" });
  try {
    assert.equal(legacyNonRoute.agent.modelId, "fixture/plain@2025.01");
    assert.deepEqual(legacyNonRoute.agent.modelIdentity, {
      provider: "fixture",
      id: "plain@2025.01",
      upstream: null,
    });
  } finally {
    await legacyNonRoute.agent.dispose();
  }
  // 内置非聚合器目录自有 @ 模型（如 Vertex Claude）在旧账本或就绪前崩溃时仍应可恢复。
  process.env.GOOGLE_CLOUD_PROJECT = "offline-fixture-project";
  process.env.GOOGLE_CLOUD_LOCATION = "global";
  const vertex = await writeModelOnly("google-vertex/claude-sonnet-4-6@default");
  const legacyVertex = await openProbe({
    ...vertex,
    modelId: "google-vertex/claude-sonnet-4-6@default",
    modelIdentity: null,
  });
  try {
    assert.equal(legacyVertex.agent.modelId, "google-vertex/claude-sonnet-4-6@default");
    assert.deepEqual(legacyVertex.agent.modelIdentity, {
      provider: "google-vertex",
      id: "claude-sonnet-4-6@default",
      upstream: null,
    });
  } finally {
    await legacyVertex.agent.dispose();
  }
}

async function invalidCompatPinAndEmptyTemporary(): Promise<void> {
  const invalidExisting = await writeModelOnly("gateway/plain@direct:v1");
  await expectRestoreRejected(
    { ...invalidExisting, modelId: "gateway/plain@direct:v1", modelIdentity: null },
    invalidExisting.sessionFile,
  );
  await assert.rejects(
    openProbe(baseSession({ modelId: "gateway/plain@direct:v1" })),
    SessionModelRestoreError,
  );

  // 临时空字符串 model_change 不得绕过主分支模型恢复与账本核验。
  const config = baseSession();
  const manager = await openManagedSession(config, () => {});
  let sessionFile: string;
  try {
    const file = manager.getSessionFile();
    assert(file);
    sessionFile = file;
    manager.appendModelChange("fixture/plain");
    manager.appendModelChange("", "temporary");
    await manager.flush();
  } finally {
    await manager.close();
  }
  const resumed = await openProbe({
    ...config,
    sessionFile,
    modelId: "fixture/plain",
    modelIdentity: { provider: "fixture", id: "plain", upstream: null },
  });
  try {
    assert.equal(resumed.agent.modelId, "fixture/plain");
  } finally {
    await resumed.agent.dispose();
  }
}

async function nestedSuffixUnrouted(): Promise<void> {
  // 显式将默认思考等级设为 medium，确保字面模型不会意外采用后缀里的 high。
  writeFileSync(
    configFile,
    JSON.stringify({
      defaultThinkingLevel: "medium",
      modelRoles: { default: "fixture/x:low:high" },
    }),
  );
  // 首次刷盘后、ready 送达前退出：控制面无模型身份，不得因误判唯一解释而静默换模。
  const first = await openProbe(baseSession());
  const firstFile = first.agent.sessionFile;
  const firstId = first.agent.modelId;
  const firstIdentity = first.agent.modelIdentity;
  try {
    assert.equal(firstId, "fixture/x:low:high");
    assert.deepEqual(firstIdentity, { provider: "fixture", id: "x:low:high", upstream: null });
  } finally {
    await first.agent.dispose();
  }
  await expectRestoreRejected(
    baseSession({
      sessionId: first.session.sessionId,
      sessionFile: firstFile,
      modelId: null,
      modelIdentity: null,
    }),
    firstFile,
  );
  const restoredLiteral = await openProbe(
    baseSession({
      sessionId: first.session.sessionId,
      sessionFile: firstFile,
      modelId: firstId,
      modelIdentity: firstIdentity,
    }),
  );
  try {
    assert.equal(restoredLiteral.agent.modelId, "fixture/x:low:high");
    assert.equal(restoredLiteral.session.thinkingLevel, "medium");
    assert.equal(
      await restoredLiteral.agent.execute({ type: "send_prompt", text: "验证字面嵌套后缀" }),
      "completed",
    );
    assert.equal(restoredLiteral.dispatched[0]?.id, "x:low:high");
  } finally {
    await restoredLiteral.agent.dispose();
  }

  for (const level of ["high", "max", "auto"] as const) {
    const selector = `fixture/x:low:${level}`;
    const legacy = await writeModelOnly(selector);
    await expectRestoreRejected(
      { ...legacy, modelId: null, modelIdentity: null },
      legacy.sessionFile,
    );
    if (level === "high") {
      const asBase = await openProbe({
        ...legacy,
        modelId: "fixture/x:low",
        modelIdentity: { provider: "fixture", id: "x:low", upstream: null },
      });
      try {
        assert.equal(asBase.agent.modelId, "fixture/x:low");
        assert.equal(asBase.session.configuredThinkingLevel(), "high");
        assert.equal(
          await asBase.agent.execute({ type: "send_prompt", text: "验证剥离单层 high" }),
          "completed",
        );
        assert.equal(asBase.dispatched[0]?.id, "x:low");
      } finally {
        await asBase.agent.dispose();
      }
    } else {
      // 目录存在同名字面 :max/:auto 时，不得被降格解释成基础模型加思考等级。
      await expectRestoreRejected(
        {
          ...legacy,
          modelId: "fixture/x:low",
          modelIdentity: { provider: "fixture", id: "x:low", upstream: null },
        },
        legacy.sessionFile,
      );
    }
    const asLiteral = await openProbe({
      ...legacy,
      modelId: selector,
      modelIdentity: { provider: "fixture", id: `x:low:${level}`, upstream: null },
    });
    try {
      assert.equal(asLiteral.agent.modelId, selector);
      assert.equal(asLiteral.session.thinkingLevel, "medium");
    } finally {
      await asLiteral.agent.dispose();
    }
  }
}

async function nestedSuffixNoRecursive(): Promise<void> {
  const onlyX = await writeModelOnly("fixture/x:low:high");
  await expectRestoreRejected({ ...onlyX, modelId: null, modelIdentity: null }, onlyX.sessionFile);
}

async function nestedSuffixSingleLegacy(): Promise<void> {
  for (const level of ["high", "max", "auto"] as const) {
    const legacy = await writeModelOnly(`fixture/x:low:${level}`);
    let resume: ManagedSession = { ...legacy, modelId: null, modelIdentity: null };
    for (let round = 0; round < 2; round++) {
      const opened = await openProbe(resume);
      try {
        assert.equal(opened.agent.modelId, "fixture/x:low");
        assert.equal(opened.session.configuredThinkingLevel(), level);
        assert.equal(
          await opened.agent.execute({
            type: "send_prompt",
            text: `${level === "auto" ? "ultrathink " : ""}连续冷恢复 ${level} ${round}`,
          }),
          "completed",
        );
        assert.equal(opened.dispatched[0]?.id, "x:low");
        resume = {
          ...resume,
          sessionFile: opened.agent.sessionFile,
          modelId: opened.agent.modelId,
          modelIdentity: opened.agent.modelIdentity,
        };
      } finally {
        await opened.agent.dispose();
      }
    }
  }
}

async function nestedSuffixRouted(): Promise<void> {
  writeFileSync(configFile, JSON.stringify({ defaultThinkingLevel: "medium" }));
  for (const level of ["high", "max", "auto"] as const) {
    const beforeRoute = await writeModelOnly(`gateway/x:low:${level}@direct`);
    await expectRestoreRejected(
      { ...beforeRoute, modelId: null, modelIdentity: null },
      beforeRoute.sessionFile,
    );
    const asLiteral = await openProbe({
      ...beforeRoute,
      modelId: `gateway/x:low:${level}@direct`,
      modelIdentity: { provider: "gateway", id: `x:low:${level}`, upstream: "direct" },
    });
    try {
      assert.equal(asLiteral.agent.modelId, `gateway/x:low:${level}@direct`);
      assert.equal(asLiteral.session.thinkingLevel, "medium");
      assert.equal(
        await asLiteral.agent.execute({ type: "send_prompt", text: `路由字面 ${level}` }),
        "completed",
      );
      assert.deepEqual(asLiteral.dispatched[0], {
        provider: "gateway",
        id: `x:low:${level}`,
        upstream: "direct",
        baseUrl: "https://openrouter.ai/api/v1",
        reasoning: "medium",
      });
    } finally {
      await asLiteral.agent.dispose();
    }
    const baseCandidates =
      level === "high"
        ? [`gateway/x:low:${level}@direct`, `gateway/x:low@direct:${level}`]
        : [`gateway/x:low@direct:${level}`];
    for (const saved of baseCandidates) {
      const entry = await writeModelOnly(saved);
      const asBase = await openProbe({
        ...entry,
        modelId: "gateway/x:low@direct",
        modelIdentity: { provider: "gateway", id: "x:low", upstream: "direct" },
      });
      try {
        assert.equal(asBase.agent.modelId, "gateway/x:low@direct");
        assert.equal(asBase.session.configuredThinkingLevel(), level);
        assert.equal(
          await asBase.agent.execute({
            type: "send_prompt",
            text: `${level === "auto" ? "ultrathink " : ""}路由去层 ${saved}`,
          }),
          "completed",
        );
        assert.equal(asBase.dispatched[0]?.id, "x:low");
        assert.equal(asBase.dispatched[0]?.upstream, "direct");
      } finally {
        await asBase.agent.dispose();
      }
    }
  }
}

switch (process.argv[2]) {
  case "create-gateway-routed":
    await createAndSave("gateway/plain@direct", {
      provider: "gateway",
      id: "plain",
      upstream: "direct",
      baseUrl: "https://openrouter.ai/api/v1",
      reasoning: "high",
    });
    break;
  case "create-fixture-literal":
    await createAndSave("fixture/plain@local", {
      provider: "fixture",
      id: "plain@local",
      upstream: null,
      baseUrl: "https://fixture.invalid/v1",
      reasoning: "high",
    });
    break;
  case "resume-expect-reject":
    await resumeExpectReject();
    break;
  case "resume-routed-child":
    await resumeRoutedWithChildTask();
    break;
  case "resume-ordinary-literal":
    await resumeOrdinaryLiteral();
    break;
  case "nested-unrouted":
    await nestedSuffixUnrouted();
    break;
  case "nested-no-recursive":
    await nestedSuffixNoRecursive();
    break;
  case "nested-single-legacy":
    await nestedSuffixSingleLegacy();
    break;
  case "nested-routed":
    await nestedSuffixRouted();
    break;
  case "edge-guards":
    await invalidCompatPinAndEmptyTemporary();
    break;
  default:
    assert.fail(`未知恢复歧义场景: ${process.argv[2]}`);
}
