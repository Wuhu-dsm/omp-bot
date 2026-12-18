/** 目标词元预算解析器与内联编辑器（复用于底栏模式胶囊浮层与右侧概览目标全貌弹窗）。 */
import { useState } from 'react';
import { cn } from '../lib/cn';
import { WF_POP_BTN_CLASS } from './styles';

/** 词元预算快捷档位定义。 */
interface BudgetPreset {
  /** 按钮文案。 */ label: string;
  /** 预算值（null 表示清除上限）。 */ value: number | null;
}

const BUDGET_PRESETS: readonly BudgetPreset[] = [
  { label: '50k', value: 50_000 },
  { label: '100k', value: 100_000 },
  { label: '200k', value: 200_000 },
  { label: '不限', value: null },
];

/** 解析用户输入的词元预算表达式（支持 50k / 0.2m / 正整数 / off / none / clear / 0 / 不限）。 */
export function parseGoalBudgetInput(raw: string):
  | { /** 是否解析成功。 */ ok: true; /** 目标词元预算；null 表示不设上限。 */ value: number | null }
  | { /** 是否解析成功。 */ ok: false; /** 中文错误提示。 */ error: string } {
  const text = raw.trim().toLowerCase();
  if (!text) return { ok: false, error: '请输入预算数值（如 50k、100000）或输入「不限」清除上限' };
  if (text === '0' || text === 'off' || text === 'none' || text === 'clear' || text === '不限' || text === '无') {
    return { ok: true, value: null };
  }
  const match = /^(\d+(?:\.\d+)?)([km])?$/u.exec(text);
  if (!match) return { ok: false, error: '预算格式无效，请输入正整数、50k、0.2m 或「不限」' };
  const base = Number(match[1]);
  const unit = match[2] === 'm' ? 1_000_000 : match[2] === 'k' ? 1_000 : 1;
  const value = Math.round(base * unit);
  if (!Number.isSafeInteger(value) || value <= 0) {
    return { ok: false, error: '预算须为正整数，或输入「不限」清除上限' };
  }
  return { ok: true, value };
}

const EDITOR_BOX_CLASS = 'wf-budget-editor flex flex-col gap-[7px] p-[8px] rounded-[9px] border border-hairline bg-[color-mix(in_srgb,var(--surface-canvas)_28%,transparent)]';
const EDITOR_INPUT_CLASS = cn(
  'wf-budget-input w-full h-[30px] px-[8px] rounded-[7px] border border-border-control bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)]',
  'text-[12.5px] text-ink tabular-nums outline-none focus:border-[var(--status-active,#22d3ee)]',
);
const EDITOR_PRESETS_CLASS = 'wf-budget-presets grid grid-cols-4 gap-[5px]';
const EDITOR_PRESET_BTN_CLASS = cn(
  'wf-budget-preset py-[4px] px-[6px] rounded-[6px] text-[11.5px] font-[540] tabular-nums',
  'border border-hairline bg-hover text-ink-secondary cursor-pointer hover:bg-selected hover:text-ink',
  'data-[active=true]:border-[var(--status-success,#34d399)] data-[active=true]:text-[var(--status-success,#34d399)]',
);
const EDITOR_ERR_CLASS = 'wf-budget-error text-[11px] text-[var(--status-danger,#f87171)]';
const EDITOR_ACTIONS_CLASS = 'wf-budget-actions flex items-center gap-[6px]';

interface GoalBudgetEditorProps {
  /** 当前目标已配置的词元预算（未设置时为空）。 */ currentBudget?: number;
  /** 提交新预算回调（null 表示清除预算上限）。 */ onSave(tokenBudget: number | null): Promise<void> | void;
  /** 取消编辑回调。 */ onCancel(): void;
}

/** 零额外弹窗的内联词元预算调整器。 */
export function GoalBudgetEditor({ currentBudget, onSave, onCancel }: GoalBudgetEditorProps) {
  const [text, setText] = useState(() => (currentBudget && currentBudget > 0 ? String(currentBudget) : ''));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  async function commit(value: number | null) {
    setSaving(true);
    setError(undefined);
    try {
      await onSave(value);
      onCancel();
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit() {
    const parsed = parseGoalBudgetInput(text || '不限');
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    void commit(parsed.value);
  }

  return (
    <div className={EDITOR_BOX_CLASS} data-goal-budget-editor>
      <input
        type="text"
        className={EDITOR_INPUT_CLASS}
        data-goal-budget-input
        value={text}
        disabled={saving}
        placeholder="输入词元上限（如 50k / 100000，留空表示不限）"
        aria-label="目标词元预算"
        onChange={e => { setText(e.target.value); if (error) setError(undefined); }}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); handleSubmit(); }
          else if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
        }}
      />
      <div className={EDITOR_PRESETS_CLASS}>
        {BUDGET_PRESETS.map(preset => {
          const active = preset.value === null ? !currentBudget : currentBudget === preset.value;
          return (
            <button
              key={preset.label}
              type="button"
              className={EDITOR_PRESET_BTN_CLASS}
              data-goal-budget-preset={preset.value === null ? 'unlimited' : String(preset.value)}
              data-active={active ? 'true' : undefined}
              disabled={saving}
              onClick={() => void commit(preset.value)}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
      {error && <div className={EDITOR_ERR_CLASS}>{error}</div>}
      <div className={EDITOR_ACTIONS_CLASS}>
        <button type="button" className={WF_POP_BTN_CLASS} data-goal-budget-save disabled={saving} onClick={handleSubmit}>确定</button>
        <button type="button" className={WF_POP_BTN_CLASS} data-goal-budget-cancel disabled={saving} onClick={onCancel}>取消</button>
      </div>
    </div>
  );
}
