/** 电脑操作权限开关与前台接管策略单选卡的 Tailwind CSS v4 样式常量。 */
import { cn } from '../../lib/cn';

/** 启用电脑操作主开关卡片。 */
export const COMPUTER_ACCESS_CLASS = cn(
  'computer-access group/access grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 p-[14px] rounded-[14px]',
  'border border-hairline bg-[color-mix(in_srgb,var(--settings-accent)_4%,var(--surface-popover))]',
  '[@container_(max-width:366px)]:grid-cols-[auto_minmax(0,1fr)] [@container_(max-width:366px)]:gap-y-1',
);

/** 启用电脑操作主图标徽章（开启时高亮为主题强调色）。 */
export const COMPUTER_ACCESS_ICON_CLASS = cn(
  'computer-icon grid place-items-center w-[38px] h-[38px] rounded-[11px] text-ink-secondary',
  'bg-[color-mix(in_srgb,var(--surface-control)_77%,var(--surface-popover))]',
  '[transition:background-color_140ms_ease,color_140ms_ease] motion-reduce:transition-none',
  'group-data-[enabled=true]/access:text-[var(--settings-accent)]',
  'group-data-[enabled=true]/access:bg-[color-mix(in_srgb,var(--settings-accent)_14%,var(--surface-popover))]',
);

/** 开关/策略标题文字。 */
export const COMPUTER_COPY_TITLE_CLASS = 'block text-ink font-semibold';

/** 电脑操作主开关说明段落。 */
export const COMPUTER_ACCESS_DESC_CLASS = 'text-ink-secondary text-[length:var(--text-sm)] leading-[1.55] mt-[3px]';

/** 原生角色开关标签容器。 */
export const COMPUTER_SWITCH_CLASS = cn(
  'computer-switch relative inline-flex items-center gap-[7px] min-h-[34px] text-ink-secondary whitespace-nowrap',
  'cursor-pointer text-[length:var(--text-sm)] group-data-[enabled=true]/access:text-[var(--settings-accent)]',
  '[@container_(max-width:366px)]:col-start-2 [@container_(max-width:366px)]:justify-self-start',
);

/** 占满点击区域的隐藏原生表单控件（通过 peer 驱动视觉状态）。 */
export const COMPUTER_HIDDEN_INPUT_CLASS = 'peer absolute z-[1] inset-0 w-full h-full m-0 p-0 border-0 bg-transparent opacity-0 cursor-pointer';

/** 拨动开关轨道与滑块。 */
export const COMPUTER_TRACK_CLASS = cn(
  'computer-track block relative w-[38px] h-[22px] rounded-[99px] border border-border-control bg-[var(--settings-track)]',
  '[transition:background-color_140ms_ease,border-color_140ms_ease] motion-reduce:transition-none',
  'after:content-[""] after:absolute after:top-[3px] after:left-[3px] after:w-[14px] after:h-[14px] after:rounded-full after:bg-ink-secondary',
  'after:[transition:transform_160ms_cubic-bezier(0.2,0.7,0.3,1),background-color_140ms_ease] motion-reduce:after:transition-none',
  'peer-checked:bg-[var(--settings-accent)] peer-checked:border-[var(--settings-accent)]',
  'peer-checked:after:translate-x-[16px] peer-checked:after:bg-popover',
  'peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--settings-accent)] peer-focus-visible:outline-offset-2',
);

/** 接管策略区块说明文字。 */
export const COMPUTER_TAKEOVER_DESC_CLASS = 'text-ink-secondary text-[length:var(--text-sm)] leading-[1.55] mb-[10px]';

/** 四张等权策略单选卡网格。 */
export const COMPUTER_OPTIONS_CLASS = 'computer-options grid grid-cols-2 gap-2 [@container_(max-width:472px)]:grid-cols-1';

/** 单个策略单选标签容器。 */
export const COMPUTER_OPTION_CLASS = 'computer-option group/option relative grid cursor-pointer';

/** 策略单选卡片主体。 */
export const COMPUTER_OPTION_CARD_CLASS = cn(
  'computer-option-card grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-[9px] p-[11px] rounded-[12px]',
  'border border-hairline bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)]',
  '[transition:background-color_140ms_ease,border-color_140ms_ease] motion-reduce:transition-none',
  'group-hover/option:bg-hover',
  'peer-checked:border-[color-mix(in_srgb,var(--settings-accent)_60%,var(--border-control))]',
  'peer-checked:bg-[color-mix(in_srgb,var(--settings-accent)_8%,var(--surface-popover))]',
  'peer-checked:group-hover/option:bg-[color-mix(in_srgb,var(--settings-accent)_8%,var(--surface-popover))]',
  'peer-checked:[&>.computer-icon]:text-[var(--settings-accent)]',
  'peer-checked:[&>.computer-icon]:bg-[color-mix(in_srgb,var(--settings-accent)_14%,var(--surface-popover))]',
  'peer-checked:[&_.computer-radio]:border-[var(--settings-accent)] peer-checked:[&_.computer-radio]:bg-[var(--settings-accent)]',
  'peer-checked:[&_.computer-radio_svg]:opacity-100',
  'peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--settings-accent)] peer-focus-visible:outline-offset-2',
);

/** 策略卡左侧图标徽章。 */
export const COMPUTER_OPTION_ICON_CLASS = cn(
  'computer-icon grid place-items-center w-[34px] h-[34px] rounded-[9px] text-ink-secondary',
  'bg-[color-mix(in_srgb,var(--surface-control)_77%,var(--surface-popover))]',
  '[transition:background-color_140ms_ease,color_140ms_ease] motion-reduce:transition-none',
);

/** 策略卡说明文字。 */
export const COMPUTER_OPTION_DESC_CLASS = 'block mt-[3px] text-ink-secondary text-[length:var(--text-sm)] leading-[1.55]';

/** 策略卡右侧单选勾选圆环。 */
export const COMPUTER_RADIO_CLASS = cn(
  'computer-radio grid place-items-center w-[18px] h-[18px] mt-[2px] rounded-full border border-border-control text-popover',
  '[transition:background-color_140ms_ease,border-color_140ms_ease] motion-reduce:transition-none',
  '[&_svg]:opacity-0',
);
