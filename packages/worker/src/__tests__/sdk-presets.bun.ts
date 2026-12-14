/** 用真实配置层和 v3 日志验收启动选择，不注入兜底模型。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AuthStorage } from "@oh-my-pi/pi-ai";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import type { CreateAgentSessionResult } from "@oh-my-pi/pi-coding-agent/sdk";
import { SessionModelRestoreError } from "@oh-my-pi/pi-coding-agent/session/model-restore-error";
import { parseEffort } from "@oh-my-pi/pi-coding-agent/thinking/levels";
import type { ManagedSession } from "@omp-bot/contracts";
import { ManagedStorageError, openManagedSession } from "../managed-storage.js";
import { openSdkAgent } from "../sdk-adapter.js";
import { offlineReply } from "./offline-stream.js";

// 上游不把用户主目录的 .omp 当作项目配置，必须与测试项目物理分离。
const cwd = join(process.cwd(), "project");
const agentDir = join(process.cwd(), ".omp", "agent");
assert.equal(agentDir, process.env.PI_CODING_AGENT_DIR);
const globalFile = join(agentDir, "config.yml");
const projectFile = join(cwd, ".omp", "config.yml");
const base = "openai/gpt-4o-mini";
const preferred = "openai/gpt-5";
const roleDefaults = { default: base, inherited: base, omitted: base };
const profile = {
  modelRoles: { default: preferred, omitted: null },
  defaultThinkingLevel: "high",
};
const defaults = { modelRoles: roleDefaults, modelPreset: "work", modelPresets: { work: profile } };
mkdirSync(agentDir, { recursive: true });
mkdirSync(join(cwd, ".omp"), { recursive: true });
writeFileSync(
  join(agentDir, "models.yml"),
  `providers:
  openai:
    modelOverrides:
      gpt-5:
        thinking:
          mode: effort
          efforts: [low, medium, high]
          defaultLevel: medium
  fixture:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://fixture.invalid/v1
    models:
      - id: plain
      - id: plain:max
      - id: plain:auto
      - id: plain:low
      - id: plain@local
  gateway:
    api: openai-completions
    apiKey: offline-fixture-no-network
    baseUrl: https://openrouter.ai/api/v1
    models:
      - id: plain
      - id: plain@local
      - id: plain@direct
        baseUrl: https://direct.invalid/v1
`,
);
globalThis.fetch = Object.assign(
  async () => {
    throw new Error("预设探针禁止联网");
  },
  { preconnect: () => {} },
);

function fresh(): ManagedSession {
  return {
    agentDir,
    cwd,
    guiRoot: join(cwd, "gui"),
    artifactDir: join(cwd, "artifacts"),
    sessionId: randomUUID(),
    sessionFile: null,
    modelId: null,
  };
}

async function open(config = fresh()) {
  const authStorage = await AuthStorage.create(":memory:");
  authStorage.keys.setRuntime("openai", "offline-fixture-no-network");
  authStorage.keys.setRuntime("openrouter", "offline-fixture-no-network");
  let native: CreateAgentSessionResult | undefined;
  const dispatched: string[] = [];
  const agent = await openSdkAgent(
    config,
    () => {},
    () => {},
    () => {},
    {
      authStorage,
      inspect: (result) => {
        native = result;
      },
      streamFn: (model, context, options) => {
        dispatched.push(`${model.provider}/${model.id}`);
        return offlineReply(model, context, options);
      },
    },
  );
  assert(native);
  const { session } = native;
  const resume = {
    ...config,
    sessionFile: agent.sessionFile,
    modelId: agent.modelId,
    modelIdentity: agent.modelIdentity,
  };
  return { agent, session, resume, settings: session.settings, dispatched };
}

async function configure(config: object) {
  const source = JSON.stringify(config);
  writeFileSync(globalFile, source);
  const root = await Settings.init({ cwd, agentDir });
  await root.reloadFromDisk();
  return source;
}

async function selection() {
  const source = await configure(defaults);
  const first = await open();
  try {
    assert.equal(first.agent.modelId, preferred);
    assert.equal(first.session.model?.thinking?.defaultLevel, "medium");
    assert.equal(first.session.thinkingLevel, "high");
    assert.equal(first.settings.getModelRole("inherited"), base);
    assert.equal(first.settings.getModelRole("omitted"), undefined);
    assert.equal(
      await first.agent.execute({ type: "send_prompt", text: "按预设发送" }),
      "completed",
    );
    assert.deepEqual(first.dispatched, [preferred]);
    assert.deepEqual(first.session.sessionManager.getModelPreset(), { preset: "work" });
    assert.equal(readFileSync(globalFile, "utf8"), source);
  } finally {
    await first.agent.dispose();
  }
  await configure({
    ...defaults,
    modelPresets: {
      work: {
        ...profile,
        modelRoles: { default: `${preferred}:low` },
      },
    },
  });
  const explicit = await open();
  try {
    assert.equal(explicit.session.thinkingLevel, "low");
  } finally {
    await explicit.agent.dispose();
  }
  await configure({ modelRoles: roleDefaults });
  const plain = await open();
  try {
    assert.equal(plain.agent.modelId, base);
    assert.equal(plain.session.sessionManager.getModelPreset(), undefined);
  } finally {
    await plain.agent.dispose();
  }
}

/** 写入仅有模型选择器、无预设和等级节点的原生旧分支。 */
async function modelOnly(selector: string) {
  const config = fresh();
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

/** 角色只是等级的候选来源，绝不能成为恢复身份或硬前提。 */
async function restoredRoles() {
  for (const [role, expected] of [
    [`${preferred}:low`, "low"],
    [`${base}:low`, "high"],
    ["missing-provider/no-model:low", "high"],
  ] as const) {
    await configure({
      ...defaults,
      modelPresets: { work: { ...profile, modelRoles: { default: role } } },
    });
    const config = await modelOnly(preferred);
    const resumed = await open({ ...config, modelId: preferred });
    try {
      assert.equal(resumed.agent.modelId, preferred);
      assert.equal(resumed.agent.sessionFile, config.sessionFile);
      assert.equal(resumed.session.thinkingLevel, expected, role);
    } finally {
      await resumed.agent.dispose();
    }
  }
}

/** 未记录过预设的旧分支保留模型选择器等级；恢复一次后不重复追加默认预设。 */
async function legacy() {
  await configure(defaults);
  let config: ManagedSession = await modelOnly(`${preferred}:low`);
  for (const active of [defaults, { modelRoles: roleDefaults }]) {
    await configure(active);
    const resumed = await open(config);
    try {
      assert.equal(resumed.agent.modelId, preferred);
      // 下次启动带上第一次 ready 回传的规范模型身份，而不是重复传空值。
      config = resumed.resume;
      assert.equal(resumed.session.thinkingLevel, "low");
      const branch = resumed.session.sessionManager.getBranchView();
      assert.equal(branch.filter((entry) => entry.type === "model_preset").length, 1);
      assert.equal(
        resumed.settings.getModelRole("default"),
        "modelPreset" in active ? preferred : base,
      );
    } finally {
      await resumed.agent.dispose();
    }
  }
}

/** 历史等级可写在固定路由两侧；目录中的 :max 字面模型不能被误当作等级。 */
async function routedLevels() {
  const model = "openrouter/openai/gpt-4o-mini";
  const modelId = `${model}@openai`;
  await configure({ modelRoles: roleDefaults });
  for (const saved of [`${modelId}:low`, `${model}:low@openai`]) {
    const config = await modelOnly(saved);
    await assert.rejects(open({ ...config, modelId: model }), ManagedStorageError);
    const resumed = await open({ ...config, modelId });
    try {
      assert.equal(resumed.agent.modelId, modelId);
    } finally {
      await resumed.agent.dispose();
    }
  }
  for (const id of [
    "gateway/plain@local",
    "gateway/plain@direct",
    "fixture/plain:max",
    "fixture/plain:auto",
  ]) {
    const shadow = await modelOnly(id);
    const original = readFileSync(shadow.sessionFile);
    const modelId = id.includes("@") ? id : null;
    await assert.rejects(open({ ...shadow, modelId }), SessionModelRestoreError);
    assert.deepEqual(readFileSync(shadow.sessionFile), original);
  }
  const ordinaryLegacy = await modelOnly("fixture/plain@local");
  const ordinaryLegacyBytes = readFileSync(ordinaryLegacy.sessionFile);
  await assert.rejects(
    open({ ...ordinaryLegacy, modelId: "fixture/plain@local" }),
    SessionModelRestoreError,
  );
  assert.deepEqual(readFileSync(ordinaryLegacy.sessionFile), ordinaryLegacyBytes);
  const ordinary = await open({
    ...ordinaryLegacy,
    modelId: "fixture/plain@local",
    modelIdentity: { provider: "fixture", id: "plain@local", upstream: null },
  });
  try {
    assert.equal(ordinary.agent.modelId, "fixture/plain@local");
    assert.deepEqual(ordinary.agent.modelIdentity, {
      provider: "fixture",
      id: "plain@local",
      upstream: null,
    });
  } finally {
    await ordinary.agent.dispose();
  }
  const literal = "fixture/plain:max";
  const config = await modelOnly(literal);
  await assert.rejects(open({ ...config, modelId: "fixture/plain" }), SessionModelRestoreError);
  const exact = await open({ ...config, modelId: literal });
  try {
    assert.equal(exact.agent.modelId, literal);
  } finally {
    await exact.agent.dispose();
  }
}

/** 真实角色选择留下的完整 ID 即使带等级同名后缀，也不能在冷启动时降成另一个模型。 */
async function literalPreset() {
  const id = "fixture/plain:low";
  await configure({ ...defaults, modelPresets: { work: { modelRoles: { default: id } } } });
  const first = await open();
  try {
    assert.equal(first.agent.modelId, id);
  } finally {
    await first.agent.dispose();
  }
  await configure({ modelRoles: { default: "fixture/plain" } });
  // 首次刷盘后、ready 到达前退出，控制面没有可靠的模型 ID，不能猜成基础模型。
  const bytes = readFileSync(first.resume.sessionFile);
  await assert.rejects(
    open({ ...first.resume, modelId: null, modelIdentity: null }),
    SessionModelRestoreError,
  );
  assert.deepEqual(readFileSync(first.resume.sessionFile), bytes);
  const resumed = await open(first.resume);
  try {
    assert.equal(resumed.agent.sessionFile, first.resume.sessionFile);
    assert.equal(resumed.agent.modelId, id);
    assert.equal(
      await resumed.agent.execute({ type: "send_prompt", text: "继续原模型" }),
      "completed",
    );
    assert.deepEqual(resumed.dispatched, [id]);
  } finally {
    await resumed.agent.dispose();
  }
}

async function branches() {
  const source = await configure(defaults);
  const one = await open();
  const two = await open();
  try {
    const low = parseEffort("low");
    const medium = parseEffort("medium");
    assert(low && medium);
    one.session.setModelPreset({
      preset: "work",
      roles: { inherited: preferred },
      defaultThinkingLevel: low,
    });
    one.session.setThinkingLevel(medium);
    assert.equal(one.settings.getModelRole("inherited"), preferred);
    assert.equal(two.settings.getModelRole("inherited"), base);
    two.session.setModelPreset(undefined);
    assert.equal(two.settings.getModelRole("default"), base);
    assert.equal(one.settings.getModelRole("default"), preferred);
    assert.equal((await Settings.init()).sessionModelPreset, undefined);
    assert.equal(readFileSync(globalFile, "utf8"), source);
  } finally {
    await one.agent.dispose();
    await two.agent.dispose();
  }
  await configure({
    ...defaults,
    modelPresets: { work: { modelRoles: { default: base, updated: preferred } } },
  });
  const edited = await open(one.resume);
  try {
    assert.equal(edited.agent.modelId, preferred);
    assert.equal(edited.settings.getModelRole("default"), base);
    assert.equal(edited.settings.getModelRole("updated"), preferred);
    assert.equal(edited.settings.getModelRole("inherited"), preferred);
    assert.equal(edited.session.thinkingLevel, "medium");
    assert.equal(
      edited.session.sessionManager.getBranchView().filter((e) => e.type === "model_preset").length,
      2,
    );
  } finally {
    await edited.agent.dispose();
  }
  const cleared = await open(two.resume);
  try {
    assert.equal(cleared.settings.sessionModelPreset, undefined);
    assert.equal(cleared.session.sessionManager.getModelPreset(), null);
    assert.equal(cleared.settings.getModelRole("updated"), undefined);
    assert.equal(cleared.agent.modelId, preferred);
  } finally {
    await cleared.agent.dispose();
  }
  await configure({ modelRoles: roleDefaults });
  const deleted = await open(one.resume);
  try {
    assert.equal(deleted.settings.getModelRole("inherited"), preferred);
    assert.equal(deleted.settings.getModelRole("updated"), undefined);
    assert.equal(deleted.agent.modelId, preferred);
  } finally {
    await deleted.agent.dispose();
  }
}

async function project() {
  const project = JSON.stringify({ modelPreset: "local", modelPresets: { local: profile } });
  writeFileSync(projectFile, project);
  const source = await configure({
    modelRoles: roleDefaults,
    modelPresets: { local: { modelRoles: { inherited: preferred } } },
  });
  const local = await open();
  try {
    assert.equal(local.agent.modelId, preferred);
    // 项目同名预设整体替换全局定义，缺省项只能从基础角色继承。
    assert.equal(local.settings.getModelRole("inherited"), base);
    assert.equal(local.settings.grantAuthority().getModelRole("default"), base);
    assert.equal(readFileSync(projectFile, "utf8"), project);
    assert.equal(readFileSync(globalFile, "utf8"), source);
  } finally {
    await local.agent.dispose();
  }
  await configure({ modelRoles: roleDefaults, enabledModels: [base] });
  await assert.rejects(open(), SessionModelRestoreError);
  writeFileSync(projectFile, "{}");
  await configure({
    ...defaults,
    modelPresets: { work: { modelRoles: { default: "missing-provider/no-model" } } },
  });
  await assert.rejects(open(), SessionModelRestoreError);
}

switch (process.argv[2]) {
  case "selection":
    await selection();
    break;
  case "literal-preset":
    await literalPreset();
    break;
  case "route-level":
    await routedLevels();
    break;
  case "restore-role":
    await restoredRoles();
    break;
  case "legacy":
    await legacy();
    break;
  case "branch":
    await branches();
    break;
  case "project":
    await project();
    break;
  default:
    assert.fail("未知预设验收场景");
}
