/** 模型角色与子代理次级编辑对话框的 Tailwind CSS v4 样式常量。 */
import { cn } from '../../lib/cn';
import { GLASS_POPOVER_CLASS } from '../../lib/glass.styles';
import { AGENT_BTN_BASE, AGENT_BTN_COMMON, AGENT_ICON_BTN } from './styles';

/** 次级原生编辑对话框外壳：单层玻璃，避免实心底盖住背景。 */
export const AGENT_EDITOR_DIALOG = cn(
  'agent-settings-editor fixed w-[min(608px,calc(100vw-28px))] max-w-none max-h-[min(720px,calc(100dvh-30px))]',
  'm-auto p-0 border border-[var(--border-popover)] rounded-[16px]',
  'text-[var(--ink-primary)] overflow-hidden text-left',
  GLASS_POPOVER_CLASS,
  'backdrop:bg-[var(--scrim)] backdrop:backdrop-blur-[2px]',
  'open:motion-safe:animate-[agent-editor-in_0.16s_ease-out]',
);

/** 对话框内部表单网格（标题固定、主体滚动、底栏常驻）。 */
export const AGENT_EDITOR_FORM = 'grid grid-rows-[auto_minmax(0,1fr)] [max-height:inherit] min-h-0';

/** 对话框右上角关闭按钮。 */
export const AGENT_EDITOR_CLOSE = cn(AGENT_ICON_BTN, 'agent-editor-close absolute top-[13px] right-[13px]');

/** 对话框标题栏。 */
export const AGENT_EDITOR_HEADING = cn(
  'agent-editor-heading pt-[20px] pr-[52px] pb-[14px] pl-[23px] border-b border-[var(--border-hairline)]',
  '[@media(max-width:440px)]:pl-[14px]',
);

/** 对话框主标题。 */
export const AGENT_EDITOR_TITLE = 'text-[20px] font-[650] leading-[1.35]';

/** 对话框副标题说明。 */
export const AGENT_EDITOR_SUBTITLE = '[overflow-wrap:anywhere] text-[13px] mt-[5px] text-[var(--ink-secondary)]';

const AGENT_EDITOR_BODY_BASE = cn(
  'agent-editor-body grid content-start overflow-auto overscroll-contain py-[17px] px-[23px]',
  '[@media(max-width:440px)]:py-[13px] [@media(max-width:440px)]:px-[14px]',
);

/** 标准表单滚动主体。 */
export const AGENT_EDITOR_BODY = cn(AGENT_EDITOR_BODY_BASE, 'gap-[13px]');

/** 模型选择器滚动主体。 */
export const AGENT_MODEL_PICKER_BODY = cn(AGENT_EDITOR_BODY_BASE, 'agent-model-picker gap-[10px]');

/** 表单字段标签。 */
export const AGENT_EDITOR_FIELD_LABEL = 'grid gap-[5px] font-[550] min-w-0';

const AGENT_EDITOR_CONTROL_BASE = cn(
  'w-full min-w-0 py-[7px] px-[9px] border border-[var(--border-control)] rounded-[8px]',
  'text-[var(--ink-primary)] bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] [font:inherit] font-normal select-text',
  'placeholder:text-[var(--ink-muted)] focus-visible:outline-offset-0',
);

/** 表单单行文本输入框。 */
export const AGENT_EDITOR_INPUT = cn(AGENT_EDITOR_CONTROL_BASE, 'min-h-[36px] aria-invalid:border-[var(--status-error)]');

/** 表单多行文本域。 */
export const AGENT_EDITOR_TEXTAREA = cn(AGENT_EDITOR_CONTROL_BASE, 'resize-y min-h-[68px] leading-[1.6]');

/** 表单内单选框强调色。 */
export const AGENT_EDITOR_RADIO = 'accent-[var(--agent-accent)]';

/** 表单内无上边距辅助说明。 */
export const AGENT_EDITOR_NOTE = 'agent-setting-note m-0';

/** 表单底部操作栏。 */
export const AGENT_EDITOR_ACTIONS = cn(
  'agent-editor-actions flex flex-wrap justify-end gap-[7px] py-[12px] px-[16px] border-t border-[var(--border-hairline)]',
  '[&>:first-child:not([data-agent-cancel],[type=submit],.agent-editor-primary)]:mr-auto',
  '[@media(max-width:440px)]:px-[12px]',
);

/** 表单底部次级/取消按钮。 */
export const AGENT_EDITOR_BTN = cn(AGENT_BTN_BASE, 'min-h-[35px] py-[5px] px-[11px] border border-[var(--border-control)]');

/** 表单底部主提交按钮。 */
export const AGENT_EDITOR_BTN_PRIMARY = cn(
  'agent-editor-primary',
  AGENT_BTN_COMMON,
  'inline-flex min-h-[35px] py-[5px] px-[11px] rounded-[8px] border border-transparent',
  'bg-[var(--agent-accent)] text-[var(--surface-popover)]',
  'enabled:hover:bg-[color-mix(in_srgb,var(--agent-accent)_84%,var(--ink-primary))]',
);

/** 表单底部危险确认按钮。 */
export const AGENT_EDITOR_BTN_DANGER = cn(
  'agent-editor-danger',
  AGENT_BTN_COMMON,
  'inline-flex min-h-[35px] py-[5px] px-[11px] rounded-[8px] border border-transparent',
  'bg-[var(--status-error)] text-[var(--surface-popover)]',
  'enabled:hover:bg-[color-mix(in_srgb,var(--status-error)_83%,var(--ink-primary))]',
);

/** 表单错误提示条。 */
export const AGENT_EDITOR_ERROR = cn(
  'agent-editor-error py-[8px] px-[16px] max-h-[20dvh] overflow-auto',
  'text-[var(--status-error)] bg-[color-mix(in_srgb,var(--surface-chrome)_24%,transparent)] border-t border-[var(--border-hairline)]',
  '[overflow-wrap:anywhere] text-[13px]',
);

/** 保存范围单选组。 */
export const AGENT_EDITOR_SCOPE = 'agent-editor-scope flex flex-wrap gap-[8px] pt-[4px] px-0 pb-0 border-0 min-w-0';

/** 保存范围组标题。 */
export const AGENT_EDITOR_SCOPE_LEGEND = 'p-0 font-[550]';

/** 保存范围单选项卡片。 */
export const AGENT_EDITOR_SCOPE_OPTION = cn(
  'flex items-center gap-[7px] py-[6px] px-[9px] border border-[var(--border-control)] rounded-[8px] cursor-pointer min-w-0',
  'has-[:checked]:bg-[var(--agent-accent-wash)] has-[:checked]:border-[var(--agent-accent)] has-[:checked]:text-[var(--agent-accent)]',
);

/** 新建代理目标路径与校验说明区。 */
export const AGENT_CREATE_LOCATION = 'agent-create-location grid gap-[2px] mt-[-7px] [overflow-wrap:anywhere]';

/** 可选模型滚动列表容器。 */
export const AGENT_MODEL_OPTIONS = cn(
  'agent-model-options min-h-[90px] max-h-[min(42dvh,310px)] overflow-auto overscroll-contain',
  'p-[4px] border border-[var(--border-hairline)] rounded-[9px] [&>p]:m-[10px]',
);

/** 可选模型分组标题。 */
export const AGENT_MODEL_GROUP_TITLE = 'block pt-[6px] px-[8px] pb-[3px] [overflow-wrap:anywhere]';

/** 单个可选模型单选行。 */
export const AGENT_MODEL_OPTION = cn(
  'agent-model-option group/opt relative flex items-center gap-[8px] cursor-pointer py-[6px] px-[9px]',
  'min-h-[37px] rounded-[6px] [overflow-wrap:anywhere] min-w-0',
  'focus-within:outline-2 focus-within:outline-[var(--agent-focus)] focus-within:-outline-offset-2',
  '[&:not(:has(:checked))]:hover:bg-[var(--surface-hover)]',
  'has-[:checked]:bg-[var(--agent-accent-wash)] has-[:checked]:text-[var(--agent-accent)]',
  '[&>span]:flex-1 [&>span]:min-w-0',
  '[&_small]:max-w-[33%] [@media(max-width:440px)]:[&_small]:hidden',
);

/** 隐藏的模型选项单选框。 */
export const AGENT_MODEL_OPTION_RADIO = 'w-px h-px absolute opacity-0';

/** 模型选项勾选对勾图标。 */
export const AGENT_MODEL_TICK = 'agent-model-tick opacity-0 group-has-[:checked]/opt:opacity-100';

/** 自定义模型选择表达式区域。 */
export const AGENT_MODEL_EXPRESSION = 'agent-model-expression grid gap-[5px]';

/** 自定义选择表达式单选标签。 */
export const AGENT_MODEL_EXPRESSION_LABEL = 'flex items-center gap-[8px] min-w-0';
