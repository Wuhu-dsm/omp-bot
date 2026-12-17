/** 用与交互终端相同的注册表、启动选择和速度规则；模型对象不得跨进程。 */
import { join } from 'node:path';
import type { Model } from '@oh-my-pi/pi-ai';
import type { ResolvedThinkingLevel } from '@oh-my-pi/pi-agent-core/thinking';
import { resolveModelServiceTier, serviceTierFamily, shouldSendServiceTier } from '@oh-my-pi/pi-ai/types';
import { defaultSupportedEffort, getSupportedEfforts, withoutUnverifiedThinking } from '@oh-my-pi/pi-catalog/model-thinking';
import { applyThinkingCapability, readThinkingCapability } from '@oh-my-pi/pi-catalog/thinking-capability';
import { ModelRegistry, Settings, discoverAuthStorage, type AgentSession } from '@oh-my-pi/pi-coding-agent';
import { setCommandConfigValuesEnabled } from '@oh-my-pi/pi-coding-agent/config/resolve-config-value';
import { MODEL_SPEED_TIERS, supportedModelSpeeds } from '@oh-my-pi/pi-coding-agent/config/service-tier';
import { cfgDefaultThinkingLevel, cfgTiers } from '@oh-my-pi/pi-coding-agent/session/settings';
import { newSessionThinkingLevel, parseConfiguredThinkingLevel, resolveThinkingLevelForModel } from '@oh-my-pi/pi-coding-agent/thinking/levels';
import { enabledMagicKeywords } from '@oh-my-pi/pi-coding-agent/ui/composer/magic-keywords';
import { getAgentDir, setAgentDir } from '@oh-my-pi/pi-utils/dirs';
import type { EventBody, ModelOptions, ModelSummary, OfflineCatalog } from '@omp-bot/protocol';

// omp 的速度后缀允许回落；面板只接纳同一模型能直接执行的选项。
function availableSpeeds(model: Model) {
  const speeds = supportedModelSpeeds(model).filter(speed => {
    if (speed === 'std') return true;
    const tier = MODEL_SPEED_TIERS[speed];
    if (model.serviceTiers && !model.serviceTiers.includes(tier)) return false;
    // Codex 的 flex 总能序列化，但只有模型声明了才表示有慢速通道。
    if (model.api === 'openai-codex-responses' && speed === 'slow') return !!model.serviceTiers;
    return speed !== 'ultrafast' || shouldSendServiceTier('ultrafast', model);
  });
  return speeds.length > 1 ? speeds : [];
}

function configuredTier(model: Model, settings: Settings, speeds?: ModelSummary['speeds']) {
  const tier = resolveModelServiceTier(cfgTiers.get(settings), model);
  if (tier === 'ultrafast' || tier === 'priority' || tier === 'flex') {
    return (speeds ?? availableSpeeds(model)).some(speed => MODEL_SPEED_TIERS[speed] === tier) ? tier : undefined;
  }
  return tier;
}

function canDisable(model: Model) {
  const { thinking, compat } = model;
  if (!thinking || model.api === 'google-interactions') return false;
  if (thinking.requiresEffort && !thinking.suppressWhenOff) return false;
  if (thinking.effortRouting?.off || thinking.suppressWhenOff) return true;
  if (compat && 'reasoningDisableMode' in compat) {
    if (model.api === 'openai-codex-responses') return compat.reasoningDisableMode === 'none-effort';
    return compat.reasoningDisableMode !== 'lowest-effort';
  }
  return true;
}

/** 只用声明或探测确认的档位，保留 SDK 原始对象供首轮探测和缓存过期后重试。 */
function thinkingControls(source: Model, dbPath?: string) {
  const learned = source.thinking?.unverified || source.thinking?.dialectUnverified
    ? readThinkingCapability(source, dbPath) : undefined;
  const model = withoutUnverifiedThinking(learned ? applyThinkingCapability(source, learned) : source);
  const efforts = getSupportedEfforts(model);
  const supportsOff = efforts.length > 0 && canDisable(model) &&
    (!model.thinking?.dialectUnverified || !!learned?.disable && learned.disable.mode !== 'none');
  return { model, efforts, supportsOff, pendingProbe: source.thinking?.unverified && !learned?.enable };
}

function initialLevel(model: Model, settings: Settings) {
  const configured = parseConfiguredThinkingLevel(cfgDefaultThinkingLevel.get(settings));
  const selector = newSessionThinkingLevel(model, undefined, configured);
  return selector === 'auto' ? selector : resolveThinkingLevelForModel(model, selector);
}

/** 仅校准显示，不覆盖 SDK 的原始模型；部分探测过期后仍由原生请求重新发现。 */
export function modelSummary(source: Model, settings: Settings, dbPath?: string): ModelSummary {
  const { model, efforts, supportsOff } = thinkingControls(source, dbPath);
  const speeds = availableSpeeds(model);
  const tier = configuredTier(model, settings, speeds);
  const level = efforts.length ? initialLevel(model, settings) : undefined;
  return {
    provider: model.provider, id: model.id, name: model.name ?? model.id, contextWindow: model.contextWindow ?? 0,
    reasoning: Boolean(model.reasoning), efforts, supportsOff,
    defaultLevel: level === 'off' && !supportsOff ? defaultSupportedEffort(model) : level ?? efforts[0],
    speeds, defaultSpeed: speeds.length ? speeds.find(speed => MODEL_SPEED_TIERS[speed] === tier) ?? 'std' : undefined,
  };
}

/** 只在有原生探测的模型上修订选择器；档位回落不等于请求失败。 */
export function capabilityNotice(session: AgentSession, registry: ModelRegistry, level: ModelOptions['thinkingLevel']): EventBody | undefined {
  const model = session.model;
  if (!model?.thinking?.unverified && !model?.thinking?.dialectUnverified) return;
  const modelUpdate = modelSummary(model, session.settings, registry.modelsDbPath);
  const adjusted = level && level !== 'off' && level !== 'auto' && !modelUpdate.efforts.includes(level);
  return { type: 'notice', modelUpdate,
    message: adjusted ? '本轮所选档位未通过探测，omp 已按可用档位调整。' : undefined };
}

/** 会话与只读目录共用同一份原生认证和模型配置。离线 CLI 不重试连接认证代理。 */
export async function createDesktopModelRegistry(settings: Settings, agentDir?: string, retryUnreachableBroker?: boolean, Registry = ModelRegistry) {
  const auth = await discoverAuthStorage(agentDir, { settings, retryUnreachableBroker });
  return new Registry(auth, agentDir && join(agentDir, 'models.yml'), { settings });
}

/** 公开同一原生配置中的可选模型与词形色谱，不暴露隐藏提示或工具依赖。 */
export function modelCatalogSnapshot(registry: ModelRegistry, settings: Settings): OfflineCatalog {
  return {
    models: registry.getAvailable().map(model => modelSummary(model, settings, registry.modelsDbPath)),
    magicKeywords: enabledMagicKeywords(settings).map(({ word, hue, lightness }) =>
      lightness ? { word, hue, lightness } : { word, hue }),
  };
}

/** 独立的离线查询入口：不创建会话、工具、管道或后台刷新，不运行配置中的命令。 */
export async function offlineModelCatalog(agentDir: string): Promise<OfflineCatalog> {
  if (getAgentDir() !== agentDir) setAgentDir(agentDir);
  setCommandConfigValuesEnabled(false);
  const settings = await Settings.loadReadOnly({ agentDir, cwd: process.cwd() });
  const registry = await createDesktopModelRegistry(settings, agentDir, false);
  await registry.refresh('offline');
  return modelCatalogSnapshot(registry, settings);
}

/** 优先用面板实际提供的原生模型；离线注册表未命中时只补查目标供应商。 */
export async function resolveRequestedModel(registry: ModelRegistry, offered: readonly Model[], provider: string, id: string): Promise<Model> {
  const known = offered.find(model => model.provider === provider && model.id === id) ?? registry.find(provider, id);
  if (known) return known;
  await registry.refreshProvider(provider, 'online-if-uncached');
  const model = registry.find(provider, id);
  if (!model) throw new Error(`未在模型注册表中找到目标模型：${provider}/${id}`);
  return model;
}

interface NativeOptions {
  /** 经目标模型确认的原生枚举或自动模式。 */
  level?: ResolvedThinkingLevel | 'auto';
  /** 已通过原生速度能力检查的后缀。 */
  modelSpeed?: ModelOptions['modelSpeed'];
  /** 不兼容参数已温和回落时的中文提示。 */
  fallbackNotice?: string;
}

/** 校验目标模型的思考等级与速度；遇到目录过期或跨模不兼容参数时温和回落，不阻断切模。 */
export function resolveOptions(model: Model, options: ModelOptions, dbPath?: string): NativeOptions {
  const { thinkingLevel, modelSpeed } = options;
  let level: NativeOptions['level'];
  let resolvedSpeed = modelSpeed;
  const notices: string[] = [];
  if (thinkingLevel !== undefined) {
    const { efforts, supportsOff, pendingProbe } = thinkingControls(model, dbPath);
    if (thinkingLevel === 'off' && supportsOff) level = 'off';
    else if (thinkingLevel === 'auto' && efforts.length) level = 'auto';
    else level = efforts.find(value => value === thinkingLevel);
    // 临时证据可能在面板打开后到期或切模后目录尚未刷新；回落至模型默认档位，不阻断本轮。
    if (!level && !pendingProbe) notices.push('目标模型不支持所选思考等级，已按模型默认档位继续');
  }
  if (resolvedSpeed !== undefined && !availableSpeeds(model).includes(resolvedSpeed)) {
    resolvedSpeed = undefined;
    notices.push('目标模型不支持所选响应速度，已按标准速度继续');
  }
  return { level, modelSpeed: resolvedSpeed, ...(notices.length ? { fallbackNotice: notices.join('；') } : {}) };
}

/** 速度在上游按模型族生效；切换同族模型时恢复配置，无法启用所选速度时温和回落。 */
export function applyOptions(session: AgentSession, next: NativeOptions, previous: ModelOptions, switched: boolean): string | undefined {
  const model = session.model!;
  if (next.level !== undefined) {
    if (session.configuredThinkingLevel() !== next.level) session.setThinkingLevel(next.level);
  } else if (switched || previous.thinkingLevel !== undefined) {
    session.setThinkingLevel(initialLevel(model, session.settings));
  }
  if (next.modelSpeed !== undefined) {
    if ((switched || previous.modelSpeed !== next.modelSpeed) && !session.setModelSpeed(next.modelSpeed)) {
      return '当前模型暂不支持所选响应速度，已按标准速度继续';
    }
  } else {
    const family = serviceTierFamily(model);
    if (family) {
      const tier = configuredTier(model, session.settings);
      if (session.serviceTierByFamily[family] !== tier) session.setServiceTierFamily(family, tier);
    }
  }
  return undefined;
}
