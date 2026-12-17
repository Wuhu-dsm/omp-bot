/** 自定义供应商模型元数据编辑组件：支持上下文窗口、最大输出与思考等级的可视化编辑与上游数据复用。 */
import type { ModelSummary } from '@omp-bot/protocol';
import { Download, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  PROVIDER_THINKING_EFFORTS,
  type DiscoveredProviderModel,
  type ProviderApiFormat,
  type ProviderModelConfig,
  type ProviderModelOverride,
  type ProviderModelThinking,
  type ProviderThinkingEffort,
} from '../../shared/desktop';

/** 可选供应商接口格式及中文展示标签。 */
export const API_FORMATS: readonly { /** 接口格式值。 */ value: ProviderApiFormat; /** 展示名称。 */ label: string }[] = [
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'openai-completions', label: 'OpenAI Completions' },
  { value: 'anthropic-messages', label: 'Claude' },
];

/** 常用上下文窗口快捷档位。 */
export const CONTEXT_WINDOW_PRESETS: readonly { /** 档位标签。 */ label: string; /** 词元数值。 */ value: number }[] = [
  { label: '128K', value: 128_000 },
  { label: '200K', value: 200_000 },
  { label: '256K', value: 256_000 },
  { label: '1M', value: 1_000_000 },
];

/** 思考等级的简体中文名称映射。 */
export const EFFORT_LABELS: Readonly<Record<ProviderThinkingEffort, string>> = {
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最大',
};

/** 将词元数量格式化为紧凑可读标签（如 1M、256K）。 */
export function formatTokenCount(tokens?: number): string {
  if (!tokens || tokens <= 0) return '';
  if (tokens >= 1_000_000 && tokens % 100_000 === 0) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(tokens);
}

/** 解析用户输入的词元上限，支持纯数字与 K/M 后缀（如 200K、1M、131072）。 */
export function parseTokenInput(raw: string): number | undefined {
  const cleaned = raw.trim().replace(/[,_\s]+/g, '').toLowerCase();
  if (!cleaned) return undefined;
  const match = /^(\d+(?:\.\d+)?)([km])?$/.exec(cleaned);
  if (!match) return undefined;
  const base = Number(match[1]);
  if (!Number.isFinite(base) || base <= 0) return undefined;
  const multiplier = match[2] === 'm' ? 1_000_000 : match[2] === 'k' ? 1_000 : 1;
  const result = Math.round(base * multiplier);
  return Number.isSafeInteger(result) && result > 0 ? result : undefined;
}

/** 切换某个思考等级的选中状态，并保持标准顺序与有效默认等级。 */
export function toggleThinkingEffort(
  thinking: ProviderModelThinking | undefined,
  effort: ProviderThinkingEffort,
): ProviderModelThinking | undefined {
  const current = new Set<ProviderThinkingEffort>(thinking?.efforts ?? []);
  if (current.has(effort)) current.delete(effort);
  else current.add(effort);
  const efforts = PROVIDER_THINKING_EFFORTS.filter(item => current.has(item));
  if (efforts.length === 0) return undefined;
  const defaultLevel = thinking?.defaultLevel && efforts.includes(thinking.defaultLevel) ? thinking.defaultLevel : undefined;
  return {
    ...(thinking?.mode ? { mode: thinking.mode } : {}),
    efforts,
    ...(defaultLevel ? { defaultLevel } : {}),
    ...(thinking?.requiresEffort !== undefined ? { requiresEffort: thinking.requiresEffort } : {}),
  };
}

/** 将上游拉取到的模型元数据合并入已有配置，保留既有的接口格式覆盖。 */
export function mergeFetchedModelIntoConfig(
  existing: ProviderModelConfig,
  fetched: DiscoveredProviderModel,
): ProviderModelConfig {
  const nextName = existing.name?.trim() || (fetched.name && fetched.name !== fetched.id ? fetched.name : undefined);
  const reasoning = fetched.reasoningDetected ? fetched.reasoning : existing.reasoning;
  const thinking = !reasoning
    ? undefined
    : fetched.thinking
      ? { ...(existing.thinking?.mode ? { mode: existing.thinking.mode } : {}), ...fetched.thinking }
      : existing.thinking;
  return {
    ...existing,
    ...(nextName ? { name: nextName } : {}),
    reasoning,
    thinking,
    contextWindow: fetched.contextWindow ?? existing.contextWindow,
    maxTokens: fetched.maxTokens ?? existing.maxTokens,
    input: fetched.input ?? existing.input,
  };
}

function summarizeFetchedThinking(model: DiscoveredProviderModel): string {
  if (!model.reasoning) return '不支持思考';
  if (model.thinking?.efforts.length) {
    return `思考：${model.thinking.efforts.map(level => EFFORT_LABELS[level]).join('/')}`;
  }
  return model.reasoningDetected ? '支持思考' : '未声明思考';
}

interface TokenLimitInputProps {
  /** 控件无障碍名称。 */ label: string;
  /** 当前已解析的词元数值。 */ value?: number;
  /** 输入框占位提示。 */ placeholder: string;
  /** 数值变更回调（空值表示恢复默认）。 */ onChange(value?: number): void;
}

function TokenLimitInput({ label, value, placeholder, onChange }: TokenLimitInputProps) {
  const [text, setText] = useState(value ? String(value) : '');
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    setText(value ? String(value) : '');
    setInvalid(false);
  }, [value]);

  function handleChange(next: string) {
    setText(next);
    if (!next.trim()) {
      setInvalid(false);
      onChange(undefined);
      return;
    }
    const parsed = parseTokenInput(next);
    if (parsed) {
      setInvalid(false);
      onChange(parsed);
    } else {
      setInvalid(true);
    }
  }

  function handleBlur() {
    if (!text.trim()) {
      setText('');
      setInvalid(false);
      return;
    }
    const parsed = parseTokenInput(text);
    if (parsed) {
      setText(String(parsed));
      setInvalid(false);
      onChange(parsed);
    }
  }

  return <input
    type="text"
    inputMode="numeric"
    aria-label={label}
    aria-invalid={invalid || undefined}
    className={invalid ? 'is-invalid' : undefined}
    placeholder={placeholder}
    value={text}
    onChange={e => handleChange(e.currentTarget.value)}
    onBlur={handleBlur}
  />;
}

interface ThinkingEditorProps {
  /** 模型标识（用于无障碍标签）。 */ modelLabel: string;
  /** 是否支持思考推理。 */ reasoning: boolean;
  /** 当前配置的思考等级；未配置时表示沿用默认。 */ thinking?: ProviderModelThinking;
  /** 缓存或默认展示的参考等级（仅用于提示）。 */ fallbackEfforts?: readonly string[];
  /** 更新思考开关。 */ onReasoningChange(next: boolean): void;
  /** 更新思考等级配置。 */ onThinkingChange(next?: ProviderModelThinking): void;
}

function ThinkingEditor({
  modelLabel,
  reasoning,
  thinking,
  fallbackEfforts,
  onReasoningChange,
  onThinkingChange,
}: ThinkingEditorProps) {
  const efforts = thinking?.efforts ?? [];
  return <div className="custom-provider-thinking">
    <label className="custom-provider-switch">
      <input type="checkbox" checked={reasoning} onChange={e => onReasoningChange(e.currentTarget.checked)} />
      <span>支持思考</span>
    </label>
    {reasoning && <>
      <div className="custom-provider-efforts" role="group" aria-label={`${modelLabel} 思考等级`}>
        {PROVIDER_THINKING_EFFORTS.map(level => {
          const active = efforts.includes(level);
          return <button key={level} type="button" className={`custom-provider-pill${active ? ' is-active' : ''}`}
            aria-pressed={active} data-effort={level}
            onClick={() => onThinkingChange(toggleThinkingEffort(thinking, level))}>
            {EFFORT_LABELS[level]}
          </button>;
        })}
      </div>
      {efforts.length > 0 ? <div className="custom-provider-thinking-meta">
        <label className="custom-provider-inline-select">
          <span>默认</span>
          <select aria-label={`${modelLabel} 默认思考等级`} value={thinking?.defaultLevel ?? ''}
            onChange={e => {
              const level = e.currentTarget.value ? (e.currentTarget.value as ProviderThinkingEffort) : undefined;
              onThinkingChange({ ...thinking, efforts, defaultLevel: level });
            }}>
            <option value="">跟随全局</option>
            {efforts.map(level => <option key={level} value={level}>{EFFORT_LABELS[level]}</option>)}
          </select>
        </label>
        <label className="custom-provider-switch" title="勾选后该模型将强制开启思考，不允许关闭">
          <input type="checkbox" checked={Boolean(thinking?.requiresEffort)}
            onChange={e => onThinkingChange({ ...thinking, efforts, requiresEffort: e.currentTarget.checked })} />
          <span>不可关闭</span>
        </label>
        <button type="button" className="custom-provider-link-btn" title="清除自定义思考等级，恢复默认推导"
          onClick={() => onThinkingChange(undefined)}>
          <RotateCcw size={12} />恢复默认
        </button>
      </div> : <span className="custom-provider-hint">
        {fallbackEfforts?.length
          ? `当前沿用发现档位（${fallbackEfforts.map(e => EFFORT_LABELS[e as ProviderThinkingEffort] ?? e).join('/')}），点击档位可覆盖`
          : '未限定等级（将使用默认档位，点击上方档位可自定义）'}
      </span>}
    </>}
  </div>;
}

interface FetchedModelsPanelProps {
  /** 上游拉取到的候选模型列表。 */ fetched: DiscoveredProviderModel[];
  /** 当前已勾选的模型 ID 集合。 */ selected: Set<string>;
  /** 静态模型列表中已存在的模型 ID 集合。 */ existingIds: Set<string>;
  /** 切换单个候选模型的勾选状态。 */ onToggle(id: string, checked: boolean): void;
  /** 导入所选模型（已有模型同步更新元数据）。 */ onImport(): void;
  /** 一键同步所有已有模型的上下文与思考等级元数据。 */ onSyncExisting(): void;
}

/** 展示上游拉取到的模型与探测出的上下文/思考等级摘要。 */
export function FetchedModelsPanel({
  fetched,
  selected,
  existingIds,
  onToggle,
  onImport,
  onSyncExisting,
}: FetchedModelsPanelProps) {
  const overlapCount = fetched.filter(m => existingIds.has(m.id)).length;
  return <div className="custom-provider-fetched">
    <div className="custom-provider-fetched-head">
      <span>拉取到 {fetched.length} 个模型</span>
      <div className="custom-provider-section-actions">
        {overlapCount > 0 && <button type="button" className="custom-provider-btn" onClick={onSyncExisting}>
          <RefreshCw size={12} />同步已有元数据（{overlapCount}）
        </button>}
        <button type="button" className="custom-provider-btn is-primary" disabled={selected.size === 0} onClick={onImport}>
          <Download size={13} />导入所选（{selected.size}）
        </button>
      </div>
    </div>
    <div className="custom-provider-fetched-list">
      {fetched.map(m => {
        const ctxLabel = m.contextWindow ? formatTokenCount(m.contextWindow) : '未返回上下文';
        const isExisting = existingIds.has(m.id);
        return <label key={m.id} className="custom-provider-fetched-item" title={m.id}>
          <input type="checkbox" checked={selected.has(m.id)} onChange={e => onToggle(m.id, e.currentTarget.checked)} />
          <span className="custom-provider-fetched-id">{m.id}</span>
          <span className="custom-provider-fetched-tags">
            <span className="custom-provider-tag">{ctxLabel}</span>
            <span className="custom-provider-tag">{summarizeFetchedThinking(m)}</span>
            {isExisting && <span className="custom-provider-tag is-existing">已有</span>}
          </span>
        </label>;
      })}
    </div>
  </div>;
}

interface CustomProviderModelCardProps {
  /** 当前模型配置。 */ model: ProviderModelConfig;
  /** 更新模型配置回调。 */ onChange(next: ProviderModelConfig): void;
  /** 删除该模型回调。 */ onRemove(): void;
}

/** 单个静态自定义模型的完整编辑卡片（标识、上下文窗口、最大输出、思考能力与等级）。 */
export function CustomProviderModelCard({ model, onChange, onRemove }: CustomProviderModelCardProps) {
  const label = model.name?.trim() || model.id.trim() || '新模型';
  return <div className="custom-provider-model-card" data-custom-model-card={model.id || undefined}>
    <div className="custom-provider-model-row">
      <input type="text" placeholder="模型 ID（必填）" value={model.id}
        onChange={e => onChange({ ...model, id: e.currentTarget.value })} />
      <input type="text" placeholder="显示名称（可选）" value={model.name ?? ''}
        onChange={e => onChange({ ...model, name: e.currentTarget.value })} />
      <select aria-label="模型接口格式" value={model.api ?? ''}
        onChange={e => onChange({ ...model, api: e.currentTarget.value ? (e.currentTarget.value as ProviderApiFormat) : undefined })}>
        <option value="">跟随供应商</option>
        {API_FORMATS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
      </select>
      <button type="button" className="custom-provider-icon-btn" aria-label="删除模型" title="删除模型" onClick={onRemove}>
        <Trash2 size={14} />
      </button>
    </div>

    <div className="custom-provider-model-limits">
      <div className="custom-provider-limit-group">
        <span className="custom-provider-mini-label">上下文窗口</span>
        <TokenLimitInput label={`${label} 上下文窗口`} value={model.contextWindow}
          placeholder="默认 128K（如 200K / 1M）"
          onChange={contextWindow => onChange({ ...model, contextWindow })} />
        <span className="custom-provider-limit-badge">
          {model.contextWindow ? formatTokenCount(model.contextWindow) : '默认 128K'}
        </span>
        <div className="custom-provider-presets" role="group" aria-label={`${label} 常用上下文窗口`}>
          {CONTEXT_WINDOW_PRESETS.map(preset => <button key={preset.label} type="button"
            className={`custom-provider-pill${model.contextWindow === preset.value ? ' is-active' : ''}`}
            onClick={() => onChange({ ...model, contextWindow: preset.value })}>
            {preset.label}
          </button>)}
        </div>
      </div>
      <div className="custom-provider-limit-group is-output">
        <span className="custom-provider-mini-label">最大输出</span>
        <TokenLimitInput label={`${label} 最大输出`} value={model.maxTokens}
          placeholder="默认自动"
          onChange={maxTokens => onChange({ ...model, maxTokens })} />
        {model.maxTokens && <span className="custom-provider-limit-badge">{formatTokenCount(model.maxTokens)}</span>}
      </div>
    </div>

    <ThinkingEditor
      modelLabel={label}
      reasoning={model.reasoning}
      thinking={model.thinking}
      onReasoningChange={reasoning => onChange({ ...model, reasoning, ...(reasoning ? {} : { thinking: undefined }) })}
      onThinkingChange={thinking => onChange({ ...model, thinking })}
    />
  </div>;
}

interface CachedModelOverrideCardProps {
  /** 缓存中已发现的模型摘要。 */ cached: ModelSummary;
  /** 当前覆盖项。 */ override: ProviderModelOverride;
  /** 更新覆盖项回调。 */ onChange(next: ProviderModelOverride): void;
}

/** 已发现模型的覆盖配置卡片，支持覆盖接口格式、上下文窗口、最大输出与思考等级。 */
export function CachedModelOverrideCard({ cached, override, onChange }: CachedModelOverrideCardProps) {
  const reasoning = override.reasoning ?? cached.reasoning;
  const label = cached.name || cached.id;
  return <div className="custom-provider-model-card is-cached">
    <div className="custom-provider-model-row is-cached">
      <span className="custom-provider-cached-name" title={cached.id}>{label}</span>
      <select aria-label={`${cached.id} 接口格式`} value={override.api ?? ''}
        onChange={e => onChange({ ...override, api: e.currentTarget.value ? (e.currentTarget.value as ProviderApiFormat) : undefined })}>
        <option value="">跟随供应商</option>
        {API_FORMATS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
      </select>
      <TokenLimitInput label={`${cached.id} 上下文窗口`} value={override.contextWindow}
        placeholder={cached.contextWindow ? `当前 ${formatTokenCount(cached.contextWindow)}` : '默认 128K'}
        onChange={contextWindow => onChange({ ...override, contextWindow })} />
      <TokenLimitInput label={`${cached.id} 最大输出`} value={override.maxTokens}
        placeholder="最大输出（默认）"
        onChange={maxTokens => onChange({ ...override, maxTokens })} />
    </div>
    <ThinkingEditor
      modelLabel={label}
      reasoning={reasoning}
      thinking={override.thinking}
      fallbackEfforts={cached.efforts}
      onReasoningChange={next => onChange({ ...override, reasoning: next, ...(next ? {} : { thinking: undefined }) })}
      onThinkingChange={thinking => onChange({ ...override, thinking })}
    />
  </div>;
}
