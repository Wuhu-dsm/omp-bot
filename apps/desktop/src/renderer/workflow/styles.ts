/** 自主运行模式胶囊、全局暂停条、概览定时任务与斜杠内联指令的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';
import { GLASS_POPOVER_CLASS } from '../lib/glass.styles';
import { cpControlBaseClass } from '../composer/composer.styles';

/** 会话顶部全局暂停 NoticeBar 容器。 */
export const WF_PAUSE_NOTICE_CLASS = cn(
  'wf-pause-notice flex items-center justify-center gap-2 min-h-[32px] py-[5px] px-4 flex-none',
  'border-b border-[color-mix(in_srgb,var(--status-attention,#f59e0b)_34%,transparent)]',
  'bg-[color-mix(in_srgb,var(--status-attention,#f59e0b)_12%,transparent)]',
  'font-sans font-normal text-[12px] leading-[1.45]',
);

/** 全局暂停徽标。 */
export const WF_PAUSE_BADGE_CLASS = 'wf-pause-badge inline-flex items-center gap-1 flex-none font-[640] text-[var(--status-attention,#f59e0b)]';

/** 全局暂停说明文案。 */
export const WF_PAUSE_DESC_CLASS = 'wf-pause-desc text-ink-secondary min-w-0 overflow-hidden text-ellipsis whitespace-nowrap';

/** 底栏停止按钮旁的独立暂停/继续圆形按钮。 */
export const CP_PAUSE_BTN_CLASS = cn(
  'cp-pause-btn w-[28px] h-[28px] flex-none rounded-full inline-grid place-items-center p-0',
  'border border-border-control bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] text-ink cursor-pointer',
  'transition-[background-color,border-color,color] duration-[140ms] ease-out',
  'enabled:hover:bg-selected',
  'data-[paused=true]:bg-[var(--status-attention,#f59e0b)] data-[paused=true]:border-[var(--status-attention,#f59e0b)] data-[paused=true]:text-[#161107]',
  'disabled:opacity-45 disabled:cursor-default',
);

/** 底栏互斥模式胶囊触发按钮。 */
export const WF_MODE_TRIGGER_CLASS = cn(
  cpControlBaseClass,
  'wf-mode-trigger px-[8px] [@container_draft_(max-width:525px)]:px-[6px] [@container_draft_(max-width:400px)]:px-[4px]',
  'data-[mode-kind=goal]:text-[var(--status-success,#34d399)] data-[mode-kind=goal]:bg-[color-mix(in_srgb,var(--status-success,#34d399)_12%,transparent)] data-[mode-kind=goal]:font-[560]',
  'data-[mode-kind=goal-paused]:text-[var(--status-attention,#f59e0b)] data-[mode-kind=goal-paused]:bg-[color-mix(in_srgb,var(--status-attention,#f59e0b)_13%,transparent)] data-[mode-kind=goal-paused]:font-[560]',
  'data-[mode-kind=goal-limited]:text-[var(--status-attention,#f59e0b)] data-[mode-kind=goal-limited]:bg-[color-mix(in_srgb,var(--status-attention,#f59e0b)_13%,transparent)] data-[mode-kind=goal-limited]:font-[560]',
  'data-[mode-kind=guided]:text-[var(--prism-violet,#9b6dff)] data-[mode-kind=guided]:bg-[color-mix(in_srgb,var(--prism-violet,#9b6dff)_13%,transparent)] data-[mode-kind=guided]:font-[560]',
  'data-[mode-kind=plan]:text-[var(--prism-violet,#9b6dff)] data-[mode-kind=plan]:bg-[color-mix(in_srgb,var(--prism-violet,#9b6dff)_13%,transparent)] data-[mode-kind=plan]:font-[560]',
  'data-[mode-kind=precise]:text-[var(--status-active,#22d3ee)] data-[mode-kind=precise]:bg-[color-mix(in_srgb,var(--status-active,#22d3ee)_13%,transparent)] data-[mode-kind=precise]:font-[560]',
);

/** 对标 Codex 的紧凑一体化目标模式胶囊外壳（内置图标、标签与紧凑关闭按钮）。 */
export const WF_MODE_CAPSULE_CLASS = cn(
  'wf-mode-capsule inline-flex items-center flex-none h-[26px] rounded-full border select-none',
  'text-[12px] leading-[1] font-[560] transition-[background-color,border-color,color] duration-[140ms]',
  'data-[mode-kind=goal]:text-[var(--status-success,#34d399)]',
  'data-[mode-kind=goal]:bg-[color-mix(in_srgb,var(--status-success,#34d399)_11%,transparent)]',
  'data-[mode-kind=goal]:border-[color-mix(in_srgb,var(--status-success,#34d399)_28%,transparent)]',
  'data-[mode-kind=goal-paused]:text-[var(--status-attention,#f59e0b)]',
  'data-[mode-kind=goal-paused]:bg-[color-mix(in_srgb,var(--status-attention,#f59e0b)_12%,transparent)]',
  'data-[mode-kind=goal-paused]:border-[color-mix(in_srgb,var(--status-attention,#f59e0b)_30%,transparent)]',
  'data-[mode-kind=goal-limited]:text-[var(--status-attention,#f59e0b)]',
  'data-[mode-kind=goal-limited]:bg-[color-mix(in_srgb,var(--status-attention,#f59e0b)_12%,transparent)]',
  'data-[mode-kind=goal-limited]:border-[color-mix(in_srgb,var(--status-attention,#f59e0b)_30%,transparent)]',
  'data-[mode-kind=guided]:text-[var(--prism-violet,#9b6dff)]',
  'data-[mode-kind=guided]:bg-[color-mix(in_srgb,var(--prism-violet,#9b6dff)_12%,transparent)]',
  'data-[mode-kind=guided]:border-[color-mix(in_srgb,var(--prism-violet,#9b6dff)_30%,transparent)]',
);

/** 一体化胶囊左侧主体（图标 + 状态文案，紧凑不撑宽）。 */
export const WF_MODE_CAPSULE_MAIN_CLASS = cn(
  'inline-flex items-center gap-[5px] h-full pl-[9px] pr-[6px] rounded-l-full border-0 bg-transparent text-inherit',
  'font-[inherit] text-[12px] leading-[1] whitespace-nowrap',
  'enabled:cursor-pointer enabled:hover:bg-[color-mix(in_srgb,currentColor_10%,transparent)]',
  'focus-visible:outline-2 focus-visible:outline-current focus-visible:-outline-offset-2',
);

/** 一体化胶囊内嵌竖向细分隔线。 */
export const WF_MODE_CAPSULE_DIVIDER_CLASS = 'w-px h-[12px] flex-none bg-[color-mix(in_srgb,currentColor_24%,transparent)]';

/** 一体化胶囊内置紧凑圆形关闭按钮（严格固定 20×20，不参与 flex-1 拉伸）。 */
export const WF_MODE_EXIT_BTN_CLASS = cn(
  'wf-goal-exit inline-grid place-items-center flex-none w-[20px] h-[20px] mx-[3px] p-0 border-0 rounded-full',
  'bg-transparent text-current opacity-75 cursor-pointer transition-[opacity,background-color] duration-[120ms]',
  'hover:opacity-100 hover:bg-[color-mix(in_srgb,currentColor_16%,transparent)]',
  'focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-current focus-visible:-outline-offset-1',
);

/** 模式胶囊点击展开的详情/切换浮层。 */
export const WF_MODE_POP_CLASS = cn(
  'wf-mode-pop w-[308px] p-[10px] rounded-[16px]',
  GLASS_POPOVER_CLASS,
  'shadow-[var(--shadow-float,0_12px_32px_rgb(0_0_0/35%))] flex flex-col gap-[9px] z-[60]',
  'font-sans font-normal text-[12.5px] leading-[1.45] text-ink',
);

/** 模式浮层头部条。 */
export const WF_POP_HEAD_CLASS = 'wf-pop-head flex items-center justify-between gap-2 [&_strong]:text-[13px] [&_strong]:font-semibold [&_strong]:text-ink';

/** 模式浮层状态徽标。 */
export const WF_POP_PILL_CLASS = cn(
  'wf-pop-pill py-px px-[7px] rounded-full text-[11px] font-[580]',
  'bg-[color-mix(in_srgb,var(--status-success,#34d399)_14%,transparent)] text-[var(--status-success,#34d399)]',
  'data-[tone=warn]:bg-[color-mix(in_srgb,var(--status-attention,#f59e0b)_15%,transparent)] data-[tone=warn]:text-[var(--status-attention,#f59e0b)]',
  'data-[tone=cyan]:bg-[color-mix(in_srgb,var(--status-active,#22d3ee)_15%,transparent)] data-[tone=cyan]:text-[var(--status-active,#22d3ee)]',
  'data-[tone=violet]:bg-[color-mix(in_srgb,var(--prism-violet,#9b6dff)_15%,transparent)] data-[tone=violet]:text-[var(--prism-violet,#9b6dff)]',
  'data-[tone=muted]:bg-[color-mix(in_srgb,var(--ink-muted)_16%,transparent)] data-[tone=muted]:text-ink-muted',
);

/** 模式浮层目标摘要区。 */
export const WF_POP_OBJECTIVE_CLASS = cn(
  'wf-pop-objective text-[12.5px] text-ink-secondary leading-[1.48] py-[7px] px-[9px] rounded-[8px]',
  'bg-[color-mix(in_srgb,var(--surface-canvas)_28%,transparent)] border border-hairline max-h-[92px] overflow-y-auto break-words',
);

/** 模式浮层指标双列网格。 */
export const WF_POP_METRICS_CLASS = 'wf-pop-metrics grid grid-cols-2 gap-[6px]';

/** 模式浮层单个指标卡片。 */
export const WF_POP_METRIC_CLASS = cn(
  'wf-pop-metric py-[6px] px-[8px] rounded-[8px] bg-[color-mix(in_srgb,var(--surface-canvas)_28%,transparent)] border border-hairline',
  '[&_span]:block [&_span]:text-[10.5px] [&_span]:text-ink-muted',
  '[&_strong]:block [&_strong]:mt-px [&_strong]:text-[12.5px] [&_strong]:font-semibold [&_strong]:tabular-nums',
);

/** 预算进度条轨道。 */
export const WF_POP_BAR_CLASS = 'wf-pop-bar h-1 rounded-full bg-selected overflow-hidden';

/** 预算进度条填充。 */
export const WF_POP_BAR_FILL_CLASS = 'wf-pop-bar-fill h-full rounded-[inherit] bg-[var(--status-success,#34d399)]';

/** 模式浮层底部动作按钮栏。 */
export const WF_POP_ACTIONS_CLASS = 'wf-pop-actions flex items-center gap-[6px]';

/** 模式浮层标准动作按钮。 */
export const WF_POP_BTN_CLASS = cn(
  'wf-pop-btn flex-1 py-[6px] px-[10px] rounded-[8px] text-[12px] font-[560]',
  'border border-border-control bg-hover text-ink cursor-pointer text-center enabled:hover:bg-selected',
);

/** 模式浮层危险动作按钮（放弃/退出）。 */
export const WF_POP_BTN_DANGER_CLASS = cn(
  WF_POP_BTN_CLASS,
  'danger text-[var(--status-danger,#f87171)]',
  'border-[color-mix(in_srgb,var(--status-danger,#f87171)_35%,transparent)]',
  'bg-[color-mix(in_srgb,var(--status-danger,#f87171)_10%,transparent)]',
  'enabled:hover:bg-[color-mix(in_srgb,var(--status-danger,#f87171)_18%,transparent)]',
);

/** 输入框内联斜杠芯片包装容器。 */
export const CP_INPUT_SHELL_CLASS = cn(
  'cp-input-shell flex items-start gap-[6px] w-full min-w-0',
  '[&>.magic-textarea]:flex-1 [&>.magic-textarea]:min-w-0 [&>.magic-textarea>textarea]:w-full',
);

/** 命中斜杠芯片时的左侧对齐修正。 */
export const CP_INPUT_SHELL_SLASH_CLASS = 'has-slash pl-[12px] [&>.magic-textarea>textarea]:pl-[2px]';

/** 输入框首部内联斜杠指令徽标。 */
export const WF_SLASH_CHIP_CLASS = cn(
  'wf-slash-chip inline-flex items-center gap-[5px] flex-none mt-[10px] py-[2px] pr-[7px] pl-[6px] rounded-[7px]',
  'bg-[color-mix(in_srgb,var(--ink-primary)_7%,transparent)] font-sans font-[660] text-[13.5px] leading-[1.4] text-ink tracking-[-0.01em] select-none',
  '[&[data-slash-chip=goal]_svg]:text-[var(--status-success,#34d399)]',
  '[&[data-slash-chip=guided-goal]_svg]:text-[var(--prism-violet,#9b6dff)]',
  '[&[data-slash-chip=plan]_svg]:text-[var(--prism-violet,#9b6dff)]',
  '[&[data-slash-chip=precise]_svg]:text-[var(--status-active,#22d3ee)]',
  '[&[data-slash-chip=schedule]_svg]:text-[var(--status-active,#63b3ff)]',
);

/** 斜杠指令芯片右侧清除按钮。 */
export const WF_SLASH_CHIP_CLEAR_CLASS = cn(
  'wf-slash-chip-clear inline-grid place-items-center w-4 h-4 p-0 border-0 rounded-[4px]',
  'bg-transparent text-ink-muted cursor-pointer hover:text-ink hover:bg-hover',
);

/** 用户气泡内的同款斜杠指令内联徽标。 */
export const WF_BUBBLE_SLASH_CLASS = cn(
  'wf-bubble-slash inline-flex items-center gap-1 mr-[6px] align-[-2px] font-[660] text-ink',
  '[&[data-bubble-slash=goal]_svg]:text-[var(--status-success,#34d399)]',
  '[&[data-bubble-slash=guided-goal]_svg]:text-[var(--prism-violet,#9b6dff)]',
  '[&[data-bubble-slash=plan]_svg]:text-[var(--prism-violet,#9b6dff)]',
  '[&[data-bubble-slash=precise]_svg]:text-[var(--status-active,#22d3ee)]',
  '[&[data-bubble-slash=schedule]_svg]:text-[var(--status-active,#63b3ff)]',
);

/** 概览「定时任务」分组容器。 */
export const OV_SCHEDULE_SECTION_CLASS = 'ov-schedule-section flex flex-col gap-[5px]';

/** 定时任务分组标题栏。 */
export const OV_SCHEDULE_HEAD_CLASS = 'ov-schedule-head flex items-center justify-between px-1 text-[11.5px] font-[560] text-ink-muted';

/** 定时任务列表容器。 */
export const OV_SCHEDULE_LIST_CLASS = 'ov-schedule-list list-none m-0 p-0 flex flex-col gap-[5px]';

/** 单条定时任务卡片。 */
export const OV_SCHEDULE_ITEM_CLASS = 'ov-schedule-item flex flex-col gap-1 py-[7px] px-[8px] rounded-[9px] border border-hairline bg-[color-mix(in_srgb,var(--surface-canvas)_28%,transparent)]';

/** 定时任务顶部时间与操作行。 */
export const OV_SCHEDULE_TOP_CLASS = 'ov-schedule-top flex items-center justify-between gap-[6px]';

/** 定时任务执行时间。 */
export const OV_SCHEDULE_TIME_CLASS = 'ov-schedule-time inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--status-active,#63b3ff)] tabular-nums';

/** 定时任务跨休眠徽标。 */
export const OV_SCHEDULE_WAKE_CLASS = 'ov-schedule-wake text-[10px] font-[520] px-1 rounded-[4px] bg-[color-mix(in_srgb,var(--status-active,#63b3ff)_12%,transparent)] text-[var(--status-active,#63b3ff)]';

/** 定时任务操作按钮组。 */
export const OV_SCHEDULE_ACTIONS_CLASS = 'ov-schedule-actions flex items-center gap-[2px]';

/** 定时任务标准行操作按钮。 */
export const OV_SCHEDULE_BTN_CLASS = 'ov-schedule-btn py-[2px] px-[5px] border-0 rounded-[5px] bg-transparent text-[11px] text-ink-muted cursor-pointer hover:bg-hover hover:text-ink';

/** 定时任务取消按钮。 */
export const OV_SCHEDULE_BTN_DANGER_CLASS = cn(
  OV_SCHEDULE_BTN_CLASS,
  'danger hover:text-[var(--status-danger,#f87171)] hover:bg-[color-mix(in_srgb,var(--status-danger,#f87171)_12%,transparent)]',
);

/** 定时任务正文摘要（最多两行省略）。 */
export const OV_SCHEDULE_TEXT_CLASS = 'ov-schedule-text text-[12px] text-ink-secondary leading-[1.4] line-clamp-2 break-words';

/** 定时任务倒计时副文本。 */
export const OV_SCHEDULE_SUB_CLASS = 'ov-schedule-sub text-[10.5px] text-ink-muted tabular-nums';
