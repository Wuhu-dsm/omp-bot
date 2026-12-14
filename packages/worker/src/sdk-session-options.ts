/** 钉住受管会话实际恢复的模型与工具面。 */
import { join } from "node:path";
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import type { AuthStorage, Model } from "@oh-my-pi/pi-ai";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import {
  formatModelStringWithRouting,
  resolveSessionModelSelector,
} from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import {
  type CreateAgentSessionOptions,
  type CreateAgentSessionResult,
  discoverAuthStorage,
} from "@oh-my-pi/pi-coding-agent/sdk";
import { SessionModelRestoreError } from "@oh-my-pi/pi-coding-agent/session/model-restore-error";
import { getRestorableSessionModels } from "@oh-my-pi/pi-coding-agent/session/session-context";
import type { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import type { ManagedSession } from "@omp-bot/contracts";
import { MANAGED_TOOL_NAMES } from "./sdk-tool-policy.js";

/** 受真实 SDK 支持的离线流注入；只由测试入口提供。 */
export interface SdkStreamInjection {
  /** 替代真实传输的 SDK 流函数。 */
  streamFn: StreamFn;
  /** 离线凭据服务，交由适配器关闭。 */
  authStorage: AuthStorage;
  /** 只对没有选过模型的新会话使用的测试模型。 */
  defaultModelId: string;
  /** 返回适配器前从测试探针读取原生 SDK 接点。 */
  inspect?: (result: CreateAgentSessionResult) => void;
}

/** 与上游 model_change 使用同一规范身份，保留聚合模型的 @upstream 固定路由。 */
export function sdkModelId(model: Model | undefined): string | null {
  return model ? formatModelStringWithRouting(model) : null;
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
      "compaction.enabled": false,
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
  /** 落盘和上行必须使用的模型标识；undefined 表示允许 SDK 选择默认模型。 */
  expectedModelId: string | undefined;
  /** 释放显式构造的凭据服务。 */
  closeAuth: () => void;
}> {
  const { cwd, agentDir, modelId } = config;
  const context = manager.buildSessionContext();
  const saved =
    manager.getSessionLocalModelChange()?.model ??
    getRestorableSessionModels(context.models, manager.getLastModelChangeRole())[0];
  const selector = saved ?? modelId ?? injection?.defaultModelId;
  const settings = (await Settings.init({ cwd, agentDir })).overlay(
    createSettingsOverrides(injection),
  );
  assertLive();
  const options: CreateAgentSessionOptions = {
    ...runtimeOptions,
    cwd,
    agentDir,
    settings,
    sessionManager: manager,
    assertDispatchModel: assertLive,
  };
  if (!selector) return { options, expectedModelId: undefined, closeAuth: () => {} };

  const auth = injection?.authStorage ?? (await discoverAuthStorage(agentDir, { settings, cwd }));
  try {
    assertLive();
    const modelRegistry = new ModelRegistry(auth, join(agentDir, "models.yml"), { settings });
    const hydrateStartupModelCaches = modelRegistry.createStartupModelCacheHydrator();
    const provider = selector.split("/", 1)[0];
    await hydrateStartupModelCaches(provider ? new Set([provider]) : undefined);
    await modelRegistry.refreshRuntimeProviders("offline");
    const resolved = resolveSessionModelSelector(modelRegistry, selector);
    const actual = sdkModelId(resolved?.model);
    if (
      !resolved ||
      !actual ||
      (modelId && actual !== modelId) ||
      (!saved && actual !== selector)
    ) {
      throw new SessionModelRestoreError(selector);
    }
    assertLive();
    return {
      options: {
        ...options,
        modelRegistry,
        hydrateStartupModelCaches,
        model: resolved.model,
        ...(!context.configuredThinkingLevel &&
          !context.thinkingLevel &&
          resolved.thinkingLevel && {
            thinkingLevel: resolved.thinkingLevel,
          }),
        assertDispatchModel: (model) => {
          assertLive();
          if (sdkModelId(model) !== actual) throw new SessionModelRestoreError(actual);
        },
      },
      expectedModelId: actual,
      closeAuth: () => auth.close(),
    };
  } catch (error) {
    if (!injection) auth.close();
    throw error;
  }
}
