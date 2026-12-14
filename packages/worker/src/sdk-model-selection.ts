/** 会话预设是角色视图，不能取代已落盘的模型身份，也不改变工具或凭据权限。 */
import type { Model } from "@oh-my-pi/pi-ai";
import { modelMatchesHost } from "@oh-my-pi/pi-catalog/hosts";
import { getBundledModel, getUpstreamPin } from "@oh-my-pi/pi-catalog/models";
import { sessionModelPresetThinkingLevel } from "@oh-my-pi/pi-coding-agent/config/model-presets";
import type { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import {
  formatModelString,
  formatModelStringWithRouting,
  getModelMatchPreferences,
  resolveAllowedModels,
  resolveExactModelIdentity,
  resolveModelRoleValue,
} from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import { splitUpstreamRouting } from "@oh-my-pi/pi-coding-agent/config/model-selector";
import type { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { SessionModelRestoreError } from "@oh-my-pi/pi-coding-agent/session/model-restore-error";
import type { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { automaticThinkingLevel } from "@oh-my-pi/pi-coding-agent/thinking/levels";
import type { ConfiguredThinkingLevel } from "@oh-my-pi/pi-coding-agent/utils/render-utils";
import {
  formatManagedModelId,
  isManagedModelIdentity,
  type ManagedModelIdentity,
} from "@omp-bot/contracts";
import {
  activeManagedModelSelector,
  splitManagedThinkingLevel,
} from "./managed-storage-journal.js";

/** 从真实 SDK 模型对象提取区分原始 ID 与固定上游的结构化身份。 */
export function extractModelIdentity(model: Model): ManagedModelIdentity {
  return {
    provider: model.provider,
    id: model.id,
    upstream: getUpstreamPin(model) ?? null,
  };
}

/** 按供应商、原始模型 ID 和固定上游逐项比较结构化身份。 */
export function sameModelIdentity(a: ManagedModelIdentity, b: ManagedModelIdentity): boolean {
  return a.provider === b.provider && a.id === b.id && a.upstream === b.upstream;
}

function supportsRouting(model: { provider: string; baseUrl: string }): boolean {
  return modelMatchesHost(model, "openrouter") || modelMatchesHost(model, "vercelAIGateway");
}

function isBuiltInRoutingProvider(provider: string): boolean {
  return provider === "openrouter" || provider === "vercel-ai-gateway";
}

function providerSupportsRouting(provider: string, registry: ModelRegistry): boolean {
  const baseUrl = registry.getProviderBaseUrl(provider) ?? "";
  return (
    supportsRouting({ provider, baseUrl }) ||
    registry.getProviderModels(provider).some(supportsRouting)
  );
}

function hasShadowingLiteralRow(model: Model, registry: ModelRegistry): boolean {
  const formatted = formatModelStringWithRouting(model).toLowerCase();
  return registry
    .getProviderModels(model.provider)
    .some((row) => formatModelString(row).toLowerCase() === formatted);
}

/** 校验模型原始 ID、固定上游、聚合器遮蔽和账本证明，缺乏证据时直接拒绝。 */
export function validateManagedModel(
  model: Model,
  registry: ModelRegistry,
  options?: {
    /** 是否处于恢复既有会话日志阶段。 */
    restoring?: boolean;
    /** 控制面账本登记的结构化模型身份；缺省表示旧数据或尚未就绪。 */
    ledgerIdentity?: ManagedModelIdentity | null;
  },
): ManagedModelIdentity {
  const identity = extractModelIdentity(model);
  const formatted = formatManagedModelId(identity);
  if (!isManagedModelIdentity(identity) || formatted !== formatModelStringWithRouting(model)) {
    throw new SessionModelRestoreError(formatted);
  }
  const routeInId = splitUpstreamRouting(model.id);
  if (routeInId) {
    // 聚合器上的字面 id@host 与钉住来源的 id 共用日志表示，不能绕过端点或冒充原路由。
    const base = registry.find(model.provider, routeInId.base);
    if (
      identity.upstream !== null ||
      supportsRouting(model) ||
      providerSupportsRouting(model.provider, registry) ||
      (base && supportsRouting(base))
    ) {
      throw new SessionModelRestoreError(formatted);
    }
  }
  if (identity.upstream !== null) {
    if (!supportsRouting(model) || hasShadowingLiteralRow(model, registry)) {
      throw new SessionModelRestoreError(formatted);
    }
  }
  const ledgerIdentity = options?.ledgerIdentity ?? null;
  if (ledgerIdentity) {
    if (!sameModelIdentity(identity, ledgerIdentity)) {
      throw new SessionModelRestoreError(formatManagedModelId(ledgerIdentity));
    }
  } else if (options?.restoring) {
    // 缺乏结构化账本身份时，仅放行内置非聚合器目录自有行与内置聚合器固定路由。
    const bundledLiteral =
      !isBuiltInRoutingProvider(model.provider) &&
      getBundledModel(model.provider, model.id) !== undefined;
    if (
      (routeInId && !bundledLiteral) ||
      (identity.upstream !== null && !isBuiltInRoutingProvider(model.provider))
    ) {
      throw new SessionModelRestoreError(formatted);
    }
  }
  return identity;
}

function exactChatModels(registry: ModelRegistry, identity: string): Model[] {
  const slash = identity.indexOf("/");
  if (slash <= 0) return [];
  const providers = new Set([identity.slice(0, slash)]);
  return [
    ...registry.getAvailableForProviders(providers, "chat"),
    ...registry.getAvailableForProviders(providers, "tiny"),
  ];
}

/** 按完整规范身份精确查找可用聊天模型，不剥离也不递归解释任何思考等级后缀。 */
function exactLookup(registry: ModelRegistry, identity: string): Model | undefined {
  const models = exactChatModels(registry, identity);
  if (models.length === 0) return undefined;
  return resolveExactModelIdentity(identity, { getAvailable: () => models });
}

function matchesLedger(
  candidate: Model,
  modelId: string | null,
  modelIdentity: ManagedModelIdentity | null,
): boolean {
  if (modelIdentity) return sameModelIdentity(extractModelIdentity(candidate), modelIdentity);
  if (modelId) return formatModelStringWithRouting(candidate) === modelId;
  return true;
}

/** 同时枚举字面身份与仅去一层思考等级的精确身份；双解且无可靠账本证明时拒绝。 */
function restoreIdentity(
  registry: ModelRegistry,
  selector: string,
  modelId: string | null,
  modelIdentity: ManagedModelIdentity | null,
): { model: Model; thinkingLevel: ConfiguredThinkingLevel | undefined } | undefined {
  const literal = exactLookup(registry, selector);
  const split = splitManagedThinkingLevel(selector);
  let withLevel: { model: Model; thinkingLevel: ConfiguredThinkingLevel | undefined } | undefined;
  if (split) {
    const candidate = exactLookup(registry, split.base);
    if (candidate && (!split.beforeRoute || getUpstreamPin(candidate) !== undefined)) {
      withLevel = {
        model: candidate,
        thinkingLevel: automaticThinkingLevel(candidate, split.level),
      };
    }
  }
  if (!literal && !withLevel) return undefined;
  if (literal && !withLevel) return { model: literal, thinkingLevel: undefined };
  if (!literal && withLevel) return withLevel;
  // 两种精确解释均成立时，无可靠账本证明一律拒绝；:max/:auto 存在同名字面模型时不降格为等级。
  if (!modelId && !modelIdentity) throw new SessionModelRestoreError(selector);
  const guarded = split?.level === "max" || split?.level === "auto";
  const literalMatch = literal ? matchesLedger(literal, modelId, modelIdentity) : false;
  const strippedMatch =
    !guarded && withLevel ? matchesLedger(withLevel.model, modelId, modelIdentity) : false;
  if (literalMatch && !strippedMatch && literal) {
    return { model: literal, thinkingLevel: undefined };
  }
  if (strippedMatch && !literalMatch && withLevel) return withLevel;
  throw new SessionModelRestoreError(selector);
}

/** 新建时必须能解析已指定的角色；恢复时只借用与原模型及路由完全匹配的显式等级。 */
async function configuredDefault(
  registry: ModelRegistry,
  settings: Settings,
  pinned?: ManagedModelIdentity,
) {
  const selector = settings.getModelRole("default")?.trim();
  if (!selector || selector === "default") return;
  const matchPreferences = getModelMatchPreferences(settings);
  const allowed = await resolveAllowedModels(registry, settings, matchPreferences);
  const role = resolveModelRoleValue(selector, allowed, { settings, matchPreferences });
  if (!role.model) {
    if (pinned) return;
    throw new SessionModelRestoreError(selector);
  }
  const identity = extractModelIdentity(role.model);
  if (pinned) {
    if (!sameModelIdentity(identity, pinned)) return;
  } else {
    validateManagedModel(role.model, registry);
  }
  return {
    id: formatManagedModelId(identity),
    identity,
    thinkingLevel: role.explicitThinkingLevel ? role.thinkingLevel : undefined,
  };
}

/** 先按活动分支精确恢复；新会话没有明确身份时不把配置模式当作固定模型 ID。 */
export async function resolveManagedModel(
  manager: SessionManager,
  registry: ModelRegistry,
  settings: Settings,
  modelId: string | null,
  modelIdentity: ManagedModelIdentity | null,
  testDefault: string | undefined,
) {
  const saved = activeManagedModelSelector(manager);
  const selector = saved ?? modelId ?? testDefault;
  const hydrateStartupModelCaches = registry.createStartupModelCacheHydrator();
  const provider = selector?.split("/", 1)[0];
  await hydrateStartupModelCaches(provider ? new Set([provider]) : undefined);
  await registry.refreshRuntimeProviders("offline");
  const restored = selector
    ? restoreIdentity(registry, selector, modelId, modelIdentity)
    : undefined;
  const pinnedIdentity =
    restored &&
    validateManagedModel(restored.model, registry, {
      restoring: saved !== undefined,
      ledgerIdentity: modelIdentity,
    });
  const pinned = pinnedIdentity ? formatManagedModelId(pinnedIdentity) : undefined;
  if (selector && (!pinned || (modelId && pinned !== modelId) || (!saved && pinned !== selector))) {
    throw new SessionModelRestoreError(selector);
  }
  const hasLevel = manager.getBranchView().some((entry) => entry.type === "thinking_level_change");
  const role =
    restored && (hasLevel || restored.thinkingLevel !== undefined)
      ? undefined
      : await configuredDefault(registry, settings, pinnedIdentity);
  // 显式传入 model 时 SDK 跳过角色；无 model 时仍交由 SDK 处理角色等级。
  const thinkingLevel =
    hasLevel || (!restored && role?.thinkingLevel !== undefined)
      ? undefined
      : (restored?.thinkingLevel ??
        role?.thinkingLevel ??
        sessionModelPresetThinkingLevel(settings));
  return {
    expected: pinned ?? role?.id,
    expectedIdentity: pinnedIdentity ?? role?.identity,
    options: {
      modelRegistry: registry,
      hydrateStartupModelCaches,
      ...(restored && { model: restored.model }),
      ...(thinkingLevel !== undefined && { thinkingLevel }),
    },
  };
}
