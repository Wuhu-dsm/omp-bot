/** 钉住受管会话实际恢复的模型与工具面。 */
import { join } from "node:path";
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import type { AuthStorage, Model } from "@oh-my-pi/pi-ai";
import { startupSessionModelPreset } from "@oh-my-pi/pi-coding-agent/config/model-presets";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import {
  type CreateAgentSessionOptions,
  type CreateAgentSessionResult,
  discoverAuthStorage,
} from "@oh-my-pi/pi-coding-agent/sdk";
import { SessionModelRestoreError } from "@oh-my-pi/pi-coding-agent/session/model-restore-error";
import type { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import {
  formatManagedModelId,
  type ManagedModelIdentity,
  type ManagedSession,
} from "@omp-bot/contracts";
import {
  resolveManagedModel,
  sameModelIdentity,
  validateManagedModel,
} from "./sdk-model-selection.js";
import { MANAGED_TOOL_NAMES } from "./sdk-tool-policy.js";

/** 受真实 SDK 支持的离线流注入；只由测试入口提供。 */
export interface SdkStreamInjection {
  /** 替代真实传输的 SDK 流函数。 */
  streamFn: StreamFn;
  /** 离线凭据服务，交由适配器关闭。 */
  authStorage: AuthStorage;
  /** 只对没有选过模型的新会话使用的测试模型。 */
  defaultModelId?: string;
  /** 压缩和排队验收走真实配置，其他离线探针保持关闭。 */
  enableCompaction?: boolean;
  /** 返回适配器前从测试探针读取原生 SDK 接点。 */
  inspect?: (result: CreateAgentSessionResult) => void;
}

/** 仅挂载本地受管工具，不发现或执行项目代码、MCP 与扩展。 */
const runtimeOptions = {
  toolNames: [...MANAGED_TOOL_NAMES],
  restrictToolNames: true,
  allowRestrictedCustomTools: true,
  disableExtensionDiscovery: true,
  enableMCP: false,
  enableLsp: false,
  enableIrc: false,
  bindProcessState: false,
  interactivePrompts: true,
  hasUI: true,
  autoApprove: false,
  deferInteractiveStartupWork: true,
  deferHintCompression: true,
  cacheWarming: "off",
  suppressAutoPrewalk: true,
  disableModelFallback: true,
  disableServerSideFallback: true,
  allowSessionModelFallback: false,
  skipPythonPreflight: true,
  spawns: "",
  skills: [],
  rules: [],
  promptTemplates: [],
  slashCommands: [],
} satisfies CreateAgentSessionOptions;

function createSettingsOverrides(injection: SdkStreamInjection | undefined) {
  return {
    "retry.modelFallback": false,
    "retry.usageAwareFallback": false,
    "autolearn.enabled": false,
    "fetch.enabled": false,
    "ask.notify": "off",
    "speech.enabled": false,
    ...(injection && {
      "security.enabled": false,
      "models.offline": true,
      "retry.enabled": false,
      ...(!injection.enableCompaction && { "compaction.enabled": false }),
    }),
  };
}

/** 先解出唯一可继续的模型，再让原生会话构造器接触会话状态。 */
export async function prepareSdkSession(
  config: ManagedSession,
  manager: SessionManager,
  assertLive: () => void,
  injection?: SdkStreamInjection,
): Promise<{
  /** 传给真实 SDK 的配置。 */
  options: CreateAgentSessionOptions;
  /** 在就绪前核对真实模型、固定派发身份并补记本分支首次采用的预设。 */
  acceptModel: (model: Model | undefined) => {
    /** 规范化模型标识字符串。 */
    modelId: string | null;
    /** 区分原始 ID 与固定上游的结构化身份。 */
    modelIdentity: ManagedModelIdentity | null;
  };
  /** 释放显式构造的凭据服务。 */
  closeAuth: () => void;
}> {
  const { cwd, agentDir, modelId, modelIdentity = null } = config;
  // 只绑定本会话的内存层，项目预设仍由上游按来源区分路由和授权。
  const settings = (await Settings.init({ cwd, agentDir })).overlay(
    createSettingsOverrides(injection),
  );
  assertLive();
  const recorded = manager.getModelPreset();
  const preset = startupSessionModelPreset(settings, recorded, undefined);
  if (preset) settings.setSessionModelPreset(preset);
  const auth = injection?.authStorage ?? (await discoverAuthStorage(agentDir, { settings, cwd }));
  try {
    assertLive();
    const modelRegistry = new ModelRegistry(auth, join(agentDir, "models.yml"), { settings });
    const selection = await resolveManagedModel(
      manager,
      modelRegistry,
      settings,
      modelId,
      modelIdentity,
      injection?.defaultModelId,
    );
    assertLive();
    let expected: string | null | undefined = selection.expected;
    let expectedIdentity: ManagedModelIdentity | null | undefined = selection.expectedIdentity;
    const checkModel = (model: Model | undefined) => {
      assertLive();
      const actual = model
        ? validateManagedModel(model, modelRegistry, {
            restoring: false,
            ledgerIdentity: expectedIdentity ?? null,
          })
        : null;
      if (expectedIdentity !== undefined) {
        const matched =
          actual === null || expectedIdentity === null
            ? actual === expectedIdentity
            : sameModelIdentity(actual, expectedIdentity);
        if (!matched) throw new SessionModelRestoreError(expected ?? "未配置模型");
      } else if (
        expected !== undefined &&
        (actual ? formatManagedModelId(actual) : null) !== expected
      ) {
        throw new SessionModelRestoreError(expected ?? "未配置模型");
      }
      return actual;
    };
    return {
      options: {
        ...runtimeOptions,
        cwd,
        agentDir,
        settings,
        sessionManager: manager,
        ...selection.options,
        assertDispatchModel: checkModel,
      },
      acceptModel(model) {
        const accepted = checkModel(model);
        expectedIdentity = accepted;
        expected = accepted ? formatManagedModelId(accepted) : null;
        if (recorded === undefined && preset) manager.appendModelPreset(preset);
        return { modelId: expected, modelIdentity: accepted };
      },
      closeAuth: () => auth.close(),
    };
  } catch (error) {
    if (!injection) auth.close();
    throw error;
  }
}
