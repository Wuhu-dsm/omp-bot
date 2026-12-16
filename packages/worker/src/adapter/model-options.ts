/** 用与交互终端相同的注册表、启动选择和速度规则；模型对象不得跨进程。 */
import { join } from 'node:path';
import type { Model } from '@oh-my-pi/pi-ai';
import type { ResolvedThinkingLevel } from '@oh-my-pi/pi-agent-core/thinking';
import { serviceTierFamily, shouldSendServiceTier } from '@oh-my-pi/pi-ai/types';
import { getSupportedEfforts } from '@oh-my-pi/pi-catalog/model-thinking';
import { applyThinkingCapability, readThinkingCapability } from '@oh-my-pi/pi-catalog/thinking-capability';
import { ModelRegistry, Settings, discoverAuthStorage, type AgentSession } from '@oh-my-pi/pi-coding-agent';
import { setCommandConfigValuesEnabled } from '@oh-my-pi/pi-coding-agent/config/resolve-config-value';
import { MODEL_SPEED_TIERS, supportedModelSpeeds } from '@oh-my-pi/pi-coding-agent/config/service-tier';
import { cfgDefaultThinkingLevel, cfgTiers } from '@oh-my-pi/pi-coding-agent/session/settings';
import { newSessionThinkingLevel, parseConfiguredThinkingLevel, resolveThinkingLevelForModel } from '@oh-my-pi/pi-coding-agent/thinking/levels';
import { setAgentDir } from '@oh-my-pi/pi-utils/dirs';
import type { EventBody, ModelOptions, ModelSummary } from '@omp-bot/protocol';

function isCodex(model: Model): model is Model<'openai-codex-responses'> {
  return model.api === 'openai-codex-responses';
}

function initialLevel(model: Model, settings: Settings) {
  const configured = parseConfiguredThinkingLevel(cfgDefaultThinkingLevel.get(settings));
  const selector = newSessionThinkingLevel(model, undefined, configured);
  return selector === 'auto' ? selector : resolveThinkingLevelForModel(model, selector);
}

/** 仅校准显示，不覆盖 SDK 的原始模型；部分探测过期后仍由原生请求重新发现。 */
export function modelSummary(source: Model, settings: Settings, dbPath?: string): ModelSummary {
  const learned = source.thinking?.unverified || source.thinking?.dialectUnverified
    ? readThinkingCapability(source, dbPath) : undefined;
  const model = learned ? applyThinkingCapability(source, learned) : source;
  const speeds = supportedModelSpeeds(model);
  const family = serviceTierFamily(model);
  const tier = family && cfgTiers.get(settings)[family];
  return {
    provider: model.provider, id: model.id, name: model.name ?? model.id, contextWindow: model.contextWindow ?? 0,
    reasoning: Boolean(model.reasoning), efforts: getSupportedEfforts(model),
    defaultLevel: model.reasoning ? initialLevel(model, settings) : undefined,
    inferredEfforts: model.thinking?.unverified || undefined,
    partialEfforts: learned?.enable?.partial || undefined,
    offUsesMinimum: isCodex(model) && !!model.thinking?.efforts.length &&
      model.compat.reasoningDisableMode !== 'none-effort' || undefined,
    speeds, defaultSpeed: speeds.find(speed => MODEL_SPEED_TIERS[speed] === (tier ?? 'none')),
    ultrafastFallback: speeds.includes('ultrafast') && !shouldSendServiceTier('ultrafast', model) || undefined,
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

/** 独立的离线查询入口：不创建会话、工具、管道或后台刷新，不运行配置中的命令。 */
export async function offlineModelCatalog(agentDir: string) {
  setAgentDir(agentDir);
  setCommandConfigValuesEnabled(false);
  const settings = await Settings.loadReadOnly({ agentDir, cwd: process.cwd() });
  const auth = await discoverAuthStorage(agentDir, { settings, retryUnreachableBroker: false });
  const registry = new ModelRegistry(auth, join(agentDir, 'models.yml'), { settings });
  await registry.refresh('offline');
  return registry.getAvailable().map(model => modelSummary(model, settings, registry.modelsDbPath));
}

interface NativeOptions {
  /** 经目标模型确认的原生枚举或自动模式。 */
  level?: ResolvedThinkingLevel | 'auto';
  /** 已通过原生速度能力检查的后缀。 */
  modelSpeed?: ModelOptions['modelSpeed'];
}

/** 在切换模型前校验完整选择，防止 SDK 静默钳制到别的档位或留下部分修改。 */
export function resolveOptions(model: Model, options: ModelOptions): NativeOptions {
  const { thinkingLevel, modelSpeed } = options;
  const level = thinkingLevel === 'off' || thinkingLevel === 'auto' ? thinkingLevel
    : getSupportedEfforts(model).find(value => value === thinkingLevel);
  if (thinkingLevel !== undefined && (!model.reasoning || !level)) throw new Error('当前模型不支持所选思考等级');
  if (modelSpeed !== undefined && !supportedModelSpeeds(model).includes(modelSpeed)) {
    throw new Error('当前模型不支持所选响应速度');
  }
  return { level, modelSpeed };
}

/** 速度在上游按模型族生效；切换同族模型时恢复配置，避免把上一个模型的提速带过去。 */
export function applyOptions(session: AgentSession, next: NativeOptions, previous: ModelOptions, switched: boolean) {
  const model = session.model!;
  if (next.level !== undefined) {
    if (session.configuredThinkingLevel() !== next.level) session.setThinkingLevel(next.level);
  } else if (switched || previous.thinkingLevel !== undefined) {
    session.setThinkingLevel(initialLevel(model, session.settings));
  }
  if (next.modelSpeed !== undefined) {
    if ((switched || previous.modelSpeed !== next.modelSpeed) && !session.setModelSpeed(next.modelSpeed)) {
      throw new Error('无法启用所选响应速度');
    }
  } else if (switched || previous.modelSpeed !== undefined) {
    const family = serviceTierFamily(model);
    if (family) session.setServiceTierFamily(family, cfgTiers.get(session.settings)[family]);
  }
}
