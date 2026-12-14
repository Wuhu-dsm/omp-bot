/** 会话预设是角色视图，不能取代已落盘的模型身份，也不改变工具或凭据权限。 */
import type { Model } from "@oh-my-pi/pi-ai";
import { modelMatchesHost } from "@oh-my-pi/pi-catalog/hosts";
import { sessionModelPresetThinkingLevel } from "@oh-my-pi/pi-coding-agent/config/model-presets";
import type { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import {
  formatModelStringWithRouting,
  getModelMatchPreferences,
  resolveAllowedModels,
  resolveExactModelIdentity,
  resolveModelRoleValue,
  resolveSessionModelSelector,
} from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import { splitUpstreamRouting } from "@oh-my-pi/pi-coding-agent/config/model-selector";
import type { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { SessionModelRestoreError } from "@oh-my-pi/pi-coding-agent/session/model-restore-error";
import type { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { managedModelSelector, selectorWithoutLevel } from "./managed-storage-journal.js";

function supportsRouting(model: Model): boolean {
  return modelMatchesHost(model, "openrouter") || modelMatchesHost(model, "vercelAIGateway");
}

/** 路由聚合器上的字面 id@host 与钉住来源的 id 共用一种日志表示，不能以同名冒充原路由。 */
export function sdkModelId(model: Model, registry: ModelRegistry): string {
  const id = formatModelStringWithRouting(model);
  const route = splitUpstreamRouting(model.id);
  if (route) {
    // 自定义目录允许每行覆盖端点。即使同名字面行改走直连，原基础行仍可能是聚合器。
    const base = registry.find(model.provider, route.base);
    if (supportsRouting(model) || (base && supportsRouting(base)))
      throw new SessionModelRestoreError(id);
  }
  return id;
}

/** 历史等级后缀可能也是目录里的完整 ID；两种解读都成立时，只接受账本能证明的身份。 */
function restoreIdentity(registry: ModelRegistry, selector: string, modelId: string | null) {
  const base = selectorWithoutLevel(selector);
  if (base && (!modelId || selector === modelId)) {
    // 不能跟随 SDK 对各个后缀的默认偏好：:max / :auto 偏向字面，:low 等偏向等级。
    const literal = resolveExactModelIdentity(selector, registry);
    if (literal) {
      if (!modelId && resolveSessionModelSelector(registry, base))
        throw new SessionModelRestoreError(selector);
      return { model: literal, thinkingLevel: undefined };
    }
  }
  return resolveSessionModelSelector(registry, selector);
}

/** 新建时必须能解析已指定的角色；恢复时只借用与原模型及路由完全匹配的显式等级。 */
async function configuredDefault(registry: ModelRegistry, settings: Settings, pinned?: string) {
  const selector = settings.getModelRole("default")?.trim();
  if (!selector || selector === "default") return;
  const matchPreferences = getModelMatchPreferences(settings);
  const allowed = await resolveAllowedModels(registry, settings, matchPreferences);
  const role = resolveModelRoleValue(selector, allowed, { settings, matchPreferences });
  if (!role.model) {
    if (pinned) return;
    throw new SessionModelRestoreError(selector);
  }
  const id = formatModelStringWithRouting(role.model);
  if (pinned && id !== pinned) return;
  return { id, thinkingLevel: role.explicitThinkingLevel ? role.thinkingLevel : undefined };
}

/** 先按活动分支精确恢复；新会话没有明确身份时不把配置模式当作固定模型 ID。 */
export async function resolveManagedModel(
  manager: SessionManager,
  registry: ModelRegistry,
  settings: Settings,
  modelId: string | null,
  testDefault: string | undefined,
) {
  const saved = manager.getSessionLocalModelChange()?.model ?? managedModelSelector(manager);
  const selector = saved ?? modelId ?? testDefault;
  const hydrateStartupModelCaches = registry.createStartupModelCacheHydrator();
  const provider = selector?.split("/", 1)[0];
  await hydrateStartupModelCaches(provider ? new Set([provider]) : undefined);
  await registry.refreshRuntimeProviders("offline");
  const restored = selector ? restoreIdentity(registry, selector, modelId) : undefined;
  const pinned = restored && sdkModelId(restored.model, registry);
  if (selector && (!pinned || (modelId && pinned !== modelId) || (!saved && pinned !== selector))) {
    throw new SessionModelRestoreError(selector);
  }
  const hasLevel = manager.getBranchView().some((entry) => entry.type === "thinking_level_change");
  const role =
    restored && (hasLevel || restored.thinkingLevel !== undefined)
      ? undefined
      : await configuredDefault(registry, settings, pinned);
  // 显式传入 model 时 SDK 跳过角色；无 model 时仍交由 SDK 处理角色等级。
  const thinkingLevel =
    hasLevel || (!restored && role?.thinkingLevel !== undefined)
      ? undefined
      : (restored?.thinkingLevel ??
        role?.thinkingLevel ??
        sessionModelPresetThinkingLevel(settings));
  return {
    expected: pinned ?? role?.id,
    options: {
      modelRegistry: registry,
      hydrateStartupModelCaches,
      ...(restored && { model: restored.model }),
      ...(thinkingLevel !== undefined && { thinkingLevel }),
    },
  };
}
