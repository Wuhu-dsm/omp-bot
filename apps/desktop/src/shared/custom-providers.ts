/** 自定义模型供应商配置与上游模型探测的跨进程共享类型（绝不携带明文密钥）。 */
import type { ModelSummary } from '@omp-bot/protocol';

/** 支持的供应商接口格式。 */
export type ProviderApiFormat = 'openai-responses' | 'openai-completions' | 'anthropic-messages';

/** 可在自定义模型中配置的思考等级（按从低到高排序，不含 persistent）。 */
export type ProviderThinkingEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** 所有可配置思考等级的标准展示顺序。 */
export const PROVIDER_THINKING_EFFORTS: readonly ProviderThinkingEffort[] = [
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

/** OMP models.yml 支持的思考控制模式。 */
export type ProviderThinkingMode =
  | 'effort'
  | 'budget'
  | 'google-level'
  | 'anthropic-adaptive'
  | 'anthropic-budget-effort';

/** 自定义模型的思考能力与档位配置（对齐 OMP models.yml 的 thinking 结构）。 */
export interface ProviderModelThinking {
  /** 思考控制模式；保存时按接口格式自动补齐默认值并保留已有配置。 */
  mode?: ProviderThinkingMode;
  /** 支持的思考等级列表（按从低到高排序，至少一项）。 */
  efforts: ProviderThinkingEffort[];
  /** 默认思考等级（位于 efforts 列表内）。 */
  defaultLevel?: ProviderThinkingEffort;
  /** 是否强制开启思考（true 表示不可关闭思考）。 */
  requiresEffort?: boolean;
}

/** 供应商下单个模型的静态配置。 */
export interface ProviderModelConfig {
  /** 模型唯一标识。 */
  id: string;
  /** 可选显示名称。 */
  name?: string;
  /** 是否支持思考推理能力。 */
  reasoning: boolean;
  /** 可选思考等级与模式配置；未配置时沿用 OMP 默认推导。 */
  thinking?: ProviderModelThinking;
  /** 可选覆盖接口格式。 */
  api?: ProviderApiFormat;
  /** 可选上下文窗口大小（词元数）。 */
  contextWindow?: number;
  /** 可选最大输出词元数。 */
  maxTokens?: number;
  /** 可选输入模态列表（如 text、image）。 */
  input?: ('text' | 'image')[];
}

/** 已有或动态发现模型的覆盖配置。 */
export interface ProviderModelOverride {
  /** 覆盖显示名称。 */
  name?: string;
  /** 覆盖接口格式。 */
  api?: ProviderApiFormat;
  /** 覆盖思考推理能力开关。 */
  reasoning?: boolean;
  /** 覆盖思考等级与模式配置。 */
  thinking?: ProviderModelThinking;
  /** 覆盖上下文窗口大小（词元数）。 */
  contextWindow?: number;
  /** 覆盖最大输出词元数。 */
  maxTokens?: number;
}

/** 投影到前端的供应商脱敏摘要（绝不含明文密钥）。 */
export interface ProviderSummary {
  /** 供应商唯一标识。 */
  id: string;
  /** 默认接口格式。 */
  api?: string;
  /** 接口基础地址。 */
  baseUrl?: string;
  /** 是否已配置 API Key。 */
  hasApiKey: boolean;
  /** 脱敏后的密钥提示。 */
  apiKeyHint?: string;
  /** 是否启用了动态发现。 */
  hasDiscovery: boolean;
  /** 静态配置的模型列表。 */
  models: ProviderModelConfig[];
  /** 对缓存或内置模型的覆盖项。 */
  modelOverrides: Record<string, ProviderModelOverride>;
  /** 缓存中已知的模型摘要。 */
  cachedModels: ModelSummary[];
}

/** 保存供应商配置的请求参数。 */
export interface SaveProviderInput {
  /** 供应商唯一标识。 */
  id: string;
  /** 编辑前的原供应商标识（为空表示新建）。 */
  originalId?: string;
  /** 供应商默认接口格式。 */
  api: ProviderApiFormat;
  /** 接口基础地址。 */
  baseUrl: string;
  /** 新输入的 API Key；未传时保留既有密钥。 */
  apiKey?: string;
  /** 是否显式清除既有 API Key。 */
  clearApiKey?: boolean;
  /** 静态模型列表。 */
  models: ProviderModelConfig[];
  /** 对缓存或内置模型的覆盖项。 */
  modelOverrides?: Record<string, ProviderModelOverride>;
}

/** 拉取上游模型列表的请求参数。 */
export interface FetchProviderModelsInput {
  /** 若为已有供应商，未输入新密钥时可复用已保存密钥。 */
  providerId?: string;
  /** 接口格式。 */
  api: ProviderApiFormat;
  /** 接口基础地址。 */
  baseUrl: string;
  /** 临时输入的 API Key。 */
  apiKey?: string;
}

/** 从上游拉取到的候选模型及自动探测到的元数据。 */
export interface DiscoveredProviderModel {
  /** 模型唯一标识。 */
  id: string;
  /** 展示名称。 */
  name: string;
  /** 上游声明的上下文窗口大小（词元数）；未返回时省略。 */
  contextWindow?: number;
  /** 上游声明的最大输出词元数；未返回时省略。 */
  maxTokens?: number;
  /** 探测或推断的思考支持标记。 */
  reasoning: boolean;
  /** 仅当上游显式声明了思考能力时为 true；未声明时省略。 */
  reasoningDetected?: true;
  /** 上游声明的思考等级与默认档位；未返回时省略。 */
  thinking?: ProviderModelThinking;
  /** 上游声明的输入模态列表；未返回时省略。 */
  input?: ('text' | 'image')[];
}
