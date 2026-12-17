/** 上游 /models 响应元数据解析与 models.yml thinking 规范化工具。 */
import {
  PROVIDER_THINKING_EFFORTS,
  type DiscoveredProviderModel,
  type ProviderApiFormat,
  type ProviderModelThinking,
  type ProviderThinkingEffort,
  type ProviderThinkingMode,
} from '../shared/custom-providers';

const VALID_EFFORTS = new Set<ProviderThinkingEffort>(PROVIDER_THINKING_EFFORTS);
const VALID_THINKING_MODES = new Set<ProviderThinkingMode>([
  'effort',
  'budget',
  'google-level',
  'anthropic-adaptive',
  'anthropic-budget-effort',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 解析正安全整数的词元上限（兼容数值与纯数字字符串）。 */
export function normalizeTokenLimit(value: unknown): number | undefined {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.trim()) : NaN;
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

/** 将单个字符串归一为标准思考等级。 */
export function normalizeEffort(value: unknown): ProviderThinkingEffort | undefined {
  if (typeof value !== 'string') return undefined;
  const lower = value.trim().toLowerCase() as ProviderThinkingEffort;
  return VALID_EFFORTS.has(lower) ? lower : undefined;
}

/** 将候选等级数组（支持字符串或 `{ effort }` 对象）去重并按标准顺序排列。 */
export function normalizeEffortsList(value: unknown): ProviderThinkingEffort[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const found = new Set<ProviderThinkingEffort>();
  for (const entry of value) {
    const raw = isRecord(entry) ? entry.effort : entry;
    const effort = normalizeEffort(raw);
    if (effort) found.add(effort);
  }
  if (found.size === 0) return undefined;
  return PROVIDER_THINKING_EFFORTS.filter((level) => found.has(level));
}

function hasNoneEffort(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.some((entry) => {
    const raw = isRecord(entry) ? entry.effort : entry;
    return typeof raw === 'string' && raw.trim().toLowerCase() === 'none';
  });
}

function normalizeThinkingMode(value: unknown): ProviderThinkingMode | undefined {
  return typeof value === 'string' && VALID_THINKING_MODES.has(value as ProviderThinkingMode)
    ? (value as ProviderThinkingMode)
    : undefined;
}

/** 根据接口格式返回 OMP models.yml 要求的默认 thinking.mode。 */
export function defaultThinkingModeForApi(api: ProviderApiFormat): ProviderThinkingMode {
  return api === 'anthropic-messages' ? 'budget' : 'effort';
}

/** 从 models.yml 或配置对象读取并规范化 thinking 配置（兼容 legacy levels/minLevel+maxLevel）。 */
export function normalizeModelThinking(raw: unknown): ProviderModelThinking | undefined {
  if (!isRecord(raw)) return undefined;
  let efforts = normalizeEffortsList(raw.efforts) ?? normalizeEffortsList(raw.levels);
  if (!efforts) {
    const min = normalizeEffort(raw.minLevel);
    const max = normalizeEffort(raw.maxLevel);
    if (min && max) {
      const start = PROVIDER_THINKING_EFFORTS.indexOf(min);
      const end = PROVIDER_THINKING_EFFORTS.indexOf(max);
      if (start >= 0 && end >= start) efforts = [...PROVIDER_THINKING_EFFORTS.slice(start, end + 1)];
    }
  }
  if (!efforts || efforts.length === 0) return undefined;
  const mode = normalizeThinkingMode(raw.mode);
  const rawDefault = normalizeEffort(raw.defaultLevel);
  const defaultLevel = rawDefault && efforts.includes(rawDefault) ? rawDefault : undefined;
  const requiresEffort = typeof raw.requiresEffort === 'boolean' ? raw.requiresEffort : undefined;
  return {
    ...(mode ? { mode } : {}),
    efforts,
    ...(defaultLevel ? { defaultLevel } : {}),
    ...(requiresEffort !== undefined ? { requiresEffort } : {}),
  };
}

/** 构建符合 OMP models.yml 校验规则的 thinking 持久化对象，保留未在表单暴露的高级字段。 */
export function buildPersistedThinking(
  thinking: ProviderModelThinking | undefined,
  api: ProviderApiFormat,
  existing?: unknown,
): Record<string, unknown> | undefined {
  const normalized = normalizeModelThinking(thinking);
  if (!normalized) return undefined;
  const prev = isRecord(existing) ? existing : undefined;
  const prevMode = normalizeThinkingMode(prev?.mode);
  const isAnthropicMode = (mode?: ProviderThinkingMode) =>
    mode === 'budget' || mode === 'anthropic-adaptive' || mode === 'anthropic-budget-effort';
  const reusablePrevMode =
    prevMode && (api === 'anthropic-messages' ? isAnthropicMode(prevMode) : prevMode === 'effort') ? prevMode : undefined;
  const mode = normalized.mode ?? reusablePrevMode ?? defaultThinkingModeForApi(api);
  const out: Record<string, unknown> = prev ? { ...prev } : {};
  delete out.levels;
  delete out.minLevel;
  delete out.maxLevel;
  out.mode = mode;
  out.efforts = normalized.efforts;
  if (normalized.defaultLevel) out.defaultLevel = normalized.defaultLevel;
  else delete out.defaultLevel;
  if (normalized.requiresEffort !== undefined) out.requiresEffort = normalized.requiresEffort;
  else delete out.requiresEffort;
  return out;
}

/** 规范化输入模态数组，仅保留 OMP 聊天模型支持的 text / image。 */
export function normalizeModelInput(raw: unknown): ('text' | 'image')[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const set = new Set<'text' | 'image'>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const lower = item.trim().toLowerCase();
    if (lower === 'text' || lower === 'image') set.add(lower);
  }
  if (set.size === 0) return undefined;
  return set.has('image') ? ['text', 'image'] : ['text'];
}

function extractContextWindow(item: Record<string, unknown>): number | undefined {
  const metadata = isRecord(item.metadata) ? item.metadata : undefined;
  const limits = isRecord(item.limits) ? item.limits : undefined;
  const topProvider = isRecord(item.top_provider) ? item.top_provider : undefined;
  const limitsInput = normalizeTokenLimit(limits?.max_input_tokens);
  const limitsOutput = normalizeTokenLimit(limits?.max_output_tokens);
  const limitsSum =
    limitsInput && limitsOutput && Number.isSafeInteger(limitsInput + limitsOutput)
      ? limitsInput + limitsOutput
      : undefined;
  return (
    normalizeTokenLimit(item.max_model_len) ??
    normalizeTokenLimit(item.context_length) ??
    normalizeTokenLimit(item.context_window) ??
    normalizeTokenLimit(item.contextWindow) ??
    normalizeTokenLimit(item.max_context_length) ??
    normalizeTokenLimit(item.max_context_tokens) ??
    normalizeTokenLimit(item.input_token_limit) ??
    normalizeTokenLimit(metadata?.context_window) ??
    normalizeTokenLimit(metadata?.context_length) ??
    normalizeTokenLimit(limits?.context) ??
    normalizeTokenLimit(limits?.context_length) ??
    normalizeTokenLimit(limits?.context_window) ??
    normalizeTokenLimit(topProvider?.context_length) ??
    limitsSum ??
    normalizeTokenLimit(item.max_allowed_size)
  );
}

function extractMaxTokens(item: Record<string, unknown>, contextWindow?: number): number | undefined {
  const metadata = isRecord(item.metadata) ? item.metadata : undefined;
  const limits = isRecord(item.limits) ? item.limits : undefined;
  const topProvider = isRecord(item.top_provider) ? item.top_provider : undefined;
  const raw =
    normalizeTokenLimit(limits?.max_output_tokens) ??
    normalizeTokenLimit(limits?.output) ??
    normalizeTokenLimit(item.max_output_tokens) ??
    normalizeTokenLimit(item.max_completion_tokens) ??
    normalizeTokenLimit(topProvider?.max_completion_tokens) ??
    normalizeTokenLimit(item.output_token_limit) ??
    normalizeTokenLimit(metadata?.max_output_tokens) ??
    normalizeTokenLimit(metadata?.max_tokens) ??
    normalizeTokenLimit(item.max_tokens) ??
    normalizeTokenLimit(item.maxTokens);
  if (!raw) return undefined;
  return contextWindow ? Math.min(raw, contextWindow) : raw;
}

function extractInputModalities(item: Record<string, unknown>): ('text' | 'image')[] | undefined {
  const metadata = isRecord(item.metadata) ? item.metadata : undefined;
  const architecture = isRecord(item.architecture) ? item.architecture : undefined;
  const capabilities = isRecord(item.capabilities) ? item.capabilities : undefined;
  const explicit =
    normalizeModelInput(item.input) ??
    normalizeModelInput(item.input_modalities) ??
    normalizeModelInput(metadata?.input_modalities) ??
    normalizeModelInput(architecture?.input_modalities);
  if (explicit) return explicit;
  if (item.supports_images === true || capabilities?.vision === true || capabilities?.image === true) {
    return ['text', 'image'];
  }
  return undefined;
}

function extractReasoningInfo(
  item: Record<string, unknown>,
): Pick<DiscoveredProviderModel, 'reasoning' | 'reasoningDetected' | 'thinking'> {
  const metadata = isRecord(item.metadata) ? item.metadata : undefined;
  const capabilities = isRecord(item.capabilities) ? item.capabilities : undefined;
  const reasoningObj = isRecord(item.reasoning) ? item.reasoning : isRecord(metadata?.reasoning) ? metadata.reasoning : undefined;
  const thinkingObj = isRecord(item.thinking) ? item.thinking : undefined;

  if (
    metadata?.reasoning === false ||
    item.reasoning === false ||
    item.supports_reasoning === false ||
    capabilities?.reasoning === false ||
    item.thinking === false
  ) {
    return { reasoning: false, reasoningDetected: true };
  }

  const rawEffortsCandidates = [
    item.reasoning_supported_efforts,
    metadata?.supported_reasoning_levels,
    item.supported_reasoning_levels,
    item.supported_efforts,
    capabilities?.supported_efforts,
    capabilities?.efforts,
    reasoningObj?.supported_efforts,
    reasoningObj?.efforts,
    thinkingObj?.efforts,
    thinkingObj?.levels,
  ];
  let rawEffortsSource: unknown;
  let efforts: ProviderThinkingEffort[] | undefined;
  for (const candidate of rawEffortsCandidates) {
    const parsed = normalizeEffortsList(candidate);
    if (parsed) {
      rawEffortsSource = candidate;
      efforts = parsed;
      break;
    }
  }

  const singleEffort =
    normalizeEffort(item.reasoning_default_effort) ??
    normalizeEffort(metadata?.default_reasoning_level) ??
    normalizeEffort(item.default_reasoning_level) ??
    normalizeEffort(reasoningObj?.default_effort) ??
    normalizeEffort(thinkingObj?.defaultLevel) ??
    normalizeEffort(item.reasoning_effort);

  if (!efforts && singleEffort) efforts = [singleEffort];

  const defaultLevel = singleEffort && efforts?.includes(singleEffort) ? singleEffort : undefined;

  let requiresEffort: boolean | undefined;
  if (item.can_disable_thinking === true) {
    requiresEffort = false;
  } else if (
    item.only_reasoning === true ||
    item.reasoning_required === true ||
    metadata?.reasoning_required === true ||
    reasoningObj?.mandatory === true ||
    thinkingObj?.requiresEffort === true
  ) {
    requiresEffort = true;
  } else if (item.reasoning_required === false || metadata?.reasoning_required === false || hasNoneEffort(rawEffortsSource)) {
    requiresEffort = false;
  }

  if (efforts && efforts.length > 0) {
    return {
      reasoning: true,
      reasoningDetected: true,
      thinking: {
        efforts,
        ...(defaultLevel ? { defaultLevel } : {}),
        ...(requiresEffort !== undefined ? { requiresEffort } : {}),
      },
    };
  }

  const supportedParams = Array.isArray(item.supported_parameters) ? item.supported_parameters : [];
  const explicitlyEnabled =
    item.reasoning === true ||
    metadata?.reasoning === true ||
    item.supports_reasoning === true ||
    item.only_reasoning === true ||
    capabilities?.reasoning === true ||
    item.thinking === true ||
    supportedParams.includes('reasoning') ||
    supportedParams.includes('include_reasoning');

  return explicitlyEnabled ? { reasoning: true, reasoningDetected: true } : { reasoning: true };
}

function extractRows(payload: unknown): unknown[] | null {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return null;
  for (const key of ['data', 'models', 'result', 'items'] as const) {
    if (Array.isArray(payload[key])) return payload[key] as unknown[];
  }
  return null;
}

/** 解析上游 /models 接口返回并尽可能复用上下文、最大输出、思考等级与模态信息。 */
export function parseDiscoveredProviderModels(payload: unknown): DiscoveredProviderModel[] {
  const rows = extractRows(payload);
  if (!rows) throw new Error('上游返回的模型列表格式不受支持');
  const models: DiscoveredProviderModel[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const metadata = isRecord(row.metadata) ? row.metadata : undefined;
    const name =
      (typeof row.display_name === 'string' && row.display_name.trim()) ||
      (typeof row.name === 'string' && row.name.trim()) ||
      (typeof metadata?.display_name === 'string' && metadata.display_name.trim()) ||
      id;
    const contextWindow = extractContextWindow(row);
    const maxTokens = extractMaxTokens(row, contextWindow);
    const input = extractInputModalities(row);
    const reasoningInfo = extractReasoningInfo(row);
    models.push({
      id,
      name,
      ...(contextWindow ? { contextWindow } : {}),
      ...(maxTokens ? { maxTokens } : {}),
      ...reasoningInfo,
      ...(input ? { input } : {}),
    });
  }
  return models;
}
