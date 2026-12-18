/** 自定义供应商配置页与模型元数据编辑器的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';

/** 自定义供应商外层容器。 */
export const CP_PANEL = 'custom-provider-panel flex flex-col gap-[16px]';

/** 已配置供应商标签栏。 */
export const CP_TABS = 'custom-provider-tabs flex flex-wrap gap-[8px]';

const CP_TAB_CORE = 'custom-provider-tab inline-flex items-center gap-[8px] py-[7px] px-[12px] rounded-md border text-[length:var(--text-sm)]';

/** 返回供应商标签按钮样式（含激活与新增标记类）。 */
export function cpTabClass(active: boolean, isNew = false): string {
  return cn(
    CP_TAB_CORE,
    isNew && 'is-new',
    active
      ? 'is-active border-[var(--settings-accent)] bg-[var(--surface-selected)] text-[var(--ink-primary)] font-medium'
      : 'border-[var(--border-hairline)] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]',
  );
}

/** 标签按钮中的接口格式副标题。 */
export const CP_TAB_META = 'custom-provider-tab-meta text-[length:var(--text-xs)] text-[var(--settings-note)]';

/** 配置表单卡片。 */
export const CP_FORM = cn(
  'custom-provider-form flex flex-col gap-[14px] p-[16px] rounded-lg border border-[var(--border-hairline)]',
  'bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)]',
);

/** 供应商基础信息两列网格。 */
export const CP_GRID = 'custom-provider-grid grid grid-cols-[repeat(2,minmax(0,1fr))] gap-[12px]';

/** 表单字段容器。 */
export const CP_FIELD = 'custom-provider-field flex flex-col gap-[6px] text-[length:var(--text-sm)] [&>span]:text-[var(--ink-secondary)] [&>span]:font-medium';

/** 表单主输入框（供应商标识 / Base URL / API Key）。 */
export const CP_FIELD_INPUT = cn(
  'h-[34px] py-0 px-[10px] rounded-[8px] border border-[var(--border-hairline)] bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)]',
  'text-[var(--ink-primary)] text-[length:var(--text-sm)] min-w-0',
  'disabled:opacity-70 disabled:cursor-not-allowed',
);

/** API Key 输入框（铺满行内剩余宽度）。 */
export const CP_KEY_INPUT = cn(CP_FIELD_INPUT, 'flex-1');

/** 接口格式单选组容器。 */
export const CP_FORMATS = 'custom-provider-formats flex flex-wrap gap-[8px]';

/** 返回接口格式选项标签样式。 */
export function cpFormatOptionClass(selected: boolean): string {
  return cn(
    'inline-flex items-center gap-[6px] py-[6px] px-[12px] rounded-[9px] border cursor-pointer text-[length:var(--text-sm)]',
    selected
      ? 'is-selected border-[var(--settings-accent)] bg-[var(--surface-selected)] font-medium'
      : 'border-[var(--border-hairline)] bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)]',
  );
}

/** 隐藏的原生单选控件。 */
export const CP_FORMAT_RADIO = 'absolute opacity-0 pointer-events-none';

/** API Key 输入与清除按钮行。 */
export const CP_KEY_ROW = 'custom-provider-key-row flex gap-[8px]';

/** 分区标题行。 */
export const CP_SECTION_HEAD = 'custom-provider-section-head flex items-center justify-between gap-[8px] mt-[4px] text-[length:var(--text-sm)] font-medium text-[var(--ink-secondary)]';

/** 分区右侧操作按钮组。 */
export const CP_SECTION_ACTIONS = 'custom-provider-section-actions flex flex-wrap gap-[8px]';

const CP_BTN_CORE = cn(
  'custom-provider-btn inline-flex items-center gap-[5px] h-[32px] py-0 px-[11px] rounded-[9px] border text-[length:var(--text-sm)]',
  'enabled:hover:bg-[var(--surface-hover)] disabled:opacity-50 disabled:cursor-not-allowed',
);

/** 标准按钮。 */
export const CP_BTN = cn(CP_BTN_CORE, 'border-[var(--border-hairline)] bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] text-[var(--ink-primary)]');

/** 主操作按钮（保存、导入）。 */
export const CP_BTN_PRIMARY = cn(CP_BTN_CORE, 'is-primary bg-[var(--settings-accent)] border-[var(--settings-accent)] text-[var(--surface-popover)] font-medium');

/** 危险操作按钮（删除供应商）。 */
export const CP_BTN_DANGER = cn(CP_BTN_CORE, 'is-danger bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] text-[var(--status-error)] border-[color-mix(in_srgb,var(--status-error)_45%,transparent)]');

/** 模型卡片纵向列表。 */
export const CP_MODELS = 'custom-provider-models flex flex-col gap-[10px]';

/** 单个静态或缓存模型配置卡片。 */
export const CP_MODEL_CARD = 'custom-provider-model-card flex flex-col gap-[8px] p-[10px] rounded-md border border-[var(--border-hairline)] bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)]';

/** 已发现模型的覆盖配置卡片。 */
export const CP_MODEL_CARD_CACHED = cn(CP_MODEL_CARD, 'is-cached');

/** 静态模型基础信息网格行。 */
export const CP_MODEL_ROW = 'custom-provider-model-row grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(130px,0.9fr)_auto] gap-[8px] items-center';

/** 缓存模型覆盖网格行。 */
export const CP_MODEL_ROW_CACHED = 'custom-provider-model-row is-cached grid grid-cols-[minmax(0,1.3fr)_minmax(120px,0.85fr)_minmax(110px,0.75fr)_minmax(110px,0.75fr)] gap-[8px] items-center';

/** 模型卡片内文本输入框与下拉框基础样式。 */
export const CP_CARD_CONTROL = 'h-[32px] py-0 px-[9px] rounded-[8px] border border-[var(--border-hairline)] bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] text-[var(--ink-primary)] text-[length:var(--text-sm)] min-w-0';

/** 返回词元上限输入框样式（支持默认、上下文窗口、最大输出与校验失败态）。 */
export function cpLimitInputClass(variant: 'default' | 'context' | 'output', invalid: boolean): string {
  return cn(
    'py-0 px-[9px] rounded-[8px] border bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] text-[var(--ink-primary)] min-w-0',
    variant === 'default' && 'h-[32px] text-[length:var(--text-sm)]',
    variant === 'context' && 'w-[150px] h-[28px] text-[length:var(--text-xs)]',
    variant === 'output' && 'w-[112px] h-[28px] text-[length:var(--text-xs)]',
    invalid ? 'is-invalid border-[var(--status-error)]' : 'border-[var(--border-hairline)]',
  );
}

/** 模型上下文与输出限制区。 */
export const CP_MODEL_LIMITS = 'custom-provider-model-limits flex flex-wrap items-center gap-y-[8px] gap-x-[14px]';

/** 上下文窗口配置组。 */
export const CP_LIMIT_GROUP = 'custom-provider-limit-group flex flex-wrap items-center gap-[6px]';

/** 最大输出配置组。 */
export const CP_LIMIT_GROUP_OUTPUT = cn(CP_LIMIT_GROUP, 'is-output');

/** 紧凑字段小标签。 */
export const CP_MINI_LABEL = 'custom-provider-mini-label text-[length:var(--text-xs)] text-[var(--ink-secondary)] whitespace-nowrap';

/** 格式化后的词元数值徽标。 */
export const CP_LIMIT_BADGE = 'custom-provider-limit-badge text-[length:var(--text-xs)] text-[var(--settings-note)] py-[2px] px-[6px] rounded-[6px] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)]';

/** 上下文快捷档位组。 */
export const CP_PRESETS = 'custom-provider-presets inline-flex flex-wrap gap-[4px]';

/** 思考等级档位组。 */
export const CP_EFFORTS = 'custom-provider-efforts inline-flex flex-wrap gap-[4px]';

/** 返回快捷档位/思考等级胶囊按钮样式。 */
export function cpPillClass(active: boolean): string {
  return cn(
    'custom-provider-pill h-[24px] py-0 px-[8px] rounded-[6px] border text-[length:var(--text-xs)] leading-none',
    active
      ? 'is-active border-[var(--settings-accent)] bg-[var(--surface-selected)] text-[var(--ink-primary)] font-medium'
      : 'border-[var(--border-hairline)] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]',
  );
}

/** 思考能力配置行。 */
export const CP_THINKING = 'custom-provider-thinking flex flex-wrap items-center gap-y-[8px] gap-x-[10px] pt-[6px] border-t border-dashed border-[var(--border-hairline)]';

/** 思考默认等级与开关元信息组。 */
export const CP_THINKING_META = 'custom-provider-thinking-meta inline-flex flex-wrap items-center gap-[8px]';

/** 行内默认思考等级下拉标签。 */
export const CP_INLINE_SELECT = 'custom-provider-inline-select inline-flex items-center gap-[5px] text-[length:var(--text-xs)] text-[var(--ink-secondary)]';

/** 行内默认思考等级下拉框。 */
export const CP_INLINE_SELECT_CONTROL = 'h-[26px] py-0 px-[6px] rounded-[8px] border border-[var(--border-hairline)] bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] text-[var(--ink-primary)] text-[length:var(--text-xs)] min-w-0';

/** 弱化文字链接按钮（恢复默认）。 */
export const CP_LINK_BTN = 'custom-provider-link-btn inline-flex items-center gap-[4px] text-[length:var(--text-xs)] text-[var(--settings-note)] py-[2px] px-[4px] rounded-[6px] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]';

/** 思考配置说明提示。 */
export const CP_HINT = 'custom-provider-hint text-[length:var(--text-xs)] text-[var(--settings-note)]';

/** 已发现缓存模型的单行省略名称。 */
export const CP_CACHED_NAME = 'custom-provider-cached-name text-[length:var(--text-sm)] overflow-hidden text-ellipsis whitespace-nowrap';

/** 复选开关标签。 */
export const CP_SWITCH = 'custom-provider-switch inline-flex items-center gap-[5px] text-[length:var(--text-xs)] text-[var(--ink-secondary)] whitespace-nowrap cursor-pointer';

/** 卡片内删除图标按钮。 */
export const CP_ICON_BTN = 'custom-provider-icon-btn grid place-items-center w-[30px] h-[30px] rounded-[8px] text-[var(--settings-note)] hover:bg-[var(--surface-hover)] hover:text-[var(--status-error)]';

/** 拉取到的上游模型选择面板。 */
export const CP_FETCHED = 'custom-provider-fetched py-[10px] px-[12px] rounded-md border border-[var(--settings-accent)] bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)] flex flex-col gap-[8px]';

/** 拉取面板头部栏。 */
export const CP_FETCHED_HEAD = 'custom-provider-fetched-head flex flex-wrap items-center justify-between gap-[8px] text-[length:var(--text-xs)]';

/** 拉取候选模型滚动列表。 */
export const CP_FETCHED_LIST = 'custom-provider-fetched-list flex flex-col gap-[6px] max-h-[200px] overflow-auto';

/** 拉取候选模型单行项。 */
export const CP_FETCHED_ITEM = 'custom-provider-fetched-item flex items-center gap-[8px] text-[length:var(--text-xs)] py-[4px] px-[6px] rounded-[9px] cursor-pointer hover:bg-[var(--surface-hover)]';

/** 拉取模型标识（单行省略）。 */
export const CP_FETCHED_ID = 'custom-provider-fetched-id flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap';

/** 拉取模型元数据标签组。 */
export const CP_FETCHED_TAGS = 'custom-provider-fetched-tags inline-flex flex-wrap gap-[4px] shrink-0';

/** 拉取模型元数据小标签。 */
export const CP_TAG = 'custom-provider-tag py-[1px] px-[6px] rounded-[6px] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] text-[var(--ink-secondary)] text-[11px]';

/** 已存在模型高亮标签。 */
export const CP_TAG_EXISTING = 'custom-provider-tag is-existing py-[1px] px-[6px] rounded-[6px] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] text-[var(--settings-accent)] text-[11px]';

/** 返回操作结果状态文案样式。 */
export function cpStatusClass(kind: 'error' | 'ok'): string {
  return cn(
    'custom-provider-status flex items-center gap-[6px] text-[length:var(--text-sm)]',
    kind === 'error' ? 'is-error text-[var(--status-error)]' : 'is-ok text-[var(--settings-accent)]',
  );
}

/** 表单底部操作区。 */
export const CP_FOOTER = 'custom-provider-footer flex items-center gap-[10px] mt-[4px]';

/** 弱化提示/加载态文本。 */
export const CP_MUTED = 'custom-provider-muted text-[var(--settings-note)] text-[length:var(--text-sm)]';

/** 拉取中图标旋转动画。 */
export const CP_SPIN = 'custom-provider-spin animate-[custom-provider-spin_1s_linear_infinite]';
