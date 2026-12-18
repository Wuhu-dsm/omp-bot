/** 右侧概览「目标」分组、运行态动效图标与目标全貌弹窗的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';
import { GLASS_POPOVER_CLASS } from '../lib/glass.styles';

/** 概览「目标」可折叠分组容器。 */
export const OV_GOAL_SECTION_CLASS = 'ov-goal-section flex flex-col gap-[2px]';

/** 目标分组折叠标题按钮。 */
export const OV_GOAL_TOGGLE_CLASS = cn(
  'ov-goal-toggle flex items-center gap-[6px] w-full min-h-[30px] py-1 px-2 border-0 rounded-[7px]',
  'bg-transparent text-ink font-sans font-semibold text-[12px] leading-[1.4] cursor-pointer text-start select-none',
  'hover:bg-hover [&[aria-expanded=false]_.ov-goal-chevron]:-rotate-90',
);

/** 目标总数徽标。 */
export const OV_GOAL_COUNT_CLASS = cn(
  'ov-goal-count inline-flex items-center justify-center min-w-[18px] h-[17px] px-[5px] rounded-full',
  'bg-[color-mix(in_srgb,var(--ink-primary)_9%,transparent)] text-ink-secondary text-[10.5px] font-[580] tabular-nums',
);

/** 目标分组折叠箭头。 */
export const OV_GOAL_CHEVRON_CLASS = 'ov-goal-chevron text-ink-muted transition-transform duration-[150ms] ease-out';

/** 目标列表容器。 */
export const OV_GOAL_LIST_CLASS = 'ov-goal-list list-none m-0 p-0 flex flex-col gap-[2px]';

/** 单条会话目标行按钮（含运行态扫光、引导态与暂停态背景，禁用 shorthand 混写）。 */
export const OV_GOAL_ITEM_CLASS = cn(
  'ov-goal-item relative flex items-center gap-2 w-full min-w-0 min-h-[30px] py-[5px] px-2 border-0 rounded-[8px]',
  'bg-transparent text-ink font-sans font-normal text-[12px] leading-[1.4] text-start cursor-pointer overflow-hidden',
  'transition-[background-color] duration-[140ms] ease-out hover:bg-hover',
  'data-[goal-status=active]:[background-image:linear-gradient(110deg,color-mix(in_srgb,var(--status-success,#34d399)_7%,transparent)_0%,color-mix(in_srgb,var(--status-success,#34d399)_14%,transparent)_45%,color-mix(in_srgb,var(--status-success,#34d399)_7%,transparent)_100%)]',
  'data-[goal-status=active]:[background-size:220%_100%] data-[goal-status=active]:animate-[wf-goal-sweep_3.2s_ease-in-out_infinite]',
  'data-[goal-status=active]:hover:[background-image:none] data-[goal-status=active]:hover:bg-[color-mix(in_srgb,var(--status-success,#34d399)_15%,var(--surface-hover))]',
  'data-[goal-status=guided]:bg-[color-mix(in_srgb,var(--prism-violet,#9b6dff)_9%,transparent)]',
  'data-[goal-status=paused]:bg-[color-mix(in_srgb,var(--status-attention,#f59e0b)_8%,transparent)]',
  'data-[goal-status=budget-limited]:bg-[color-mix(in_srgb,var(--status-attention,#f59e0b)_8%,transparent)]',
  'data-[goal-status=dropped]:[&_.ov-goal-title]:text-ink-muted',
  'motion-reduce:data-[goal-status=active]:animate-none',
);

/** 目标状态图标容器。 */
export const OV_GOAL_GLYPH_CLASS = cn(
  'ov-goal-glyph inline-flex items-center justify-center w-4 h-4 flex-none',
  'data-[status=active]:text-[var(--status-success,#34d399)]',
  'data-[status=guided]:text-[var(--prism-violet,#9b6dff)]',
  'data-[status=paused]:text-[var(--status-attention,#f59e0b)]',
  'data-[status=budget-limited]:text-[var(--status-attention,#f59e0b)]',
  'data-[status=complete]:text-ink-secondary data-[status=history]:text-ink-secondary',
  'data-[status=dropped]:text-ink-muted',
);

/** 运行中目标轨道 SVG。 */
export const OV_GOAL_SPINNER_CLASS = 'ov-goal-spinner w-4 h-4 block';

/** 运行中目标旋转圆弧。 */
export const OV_GOAL_SPINNER_ARC_CLASS = 'ov-goal-spinner-arc [transform-origin:8px_8px] animate-[wf-goal-spin_1.15s_linear_infinite] motion-reduce:animate-none';

/** 运行中目标呼吸中心点。 */
export const OV_GOAL_SPINNER_CORE_CLASS = 'ov-goal-spinner-core [transform-origin:8px_8px] animate-[wf-goal-breathe_1.6s_ease-in-out_infinite] motion-reduce:animate-none';

/** 目标单行省略标题。 */
export const OV_GOAL_TITLE_CLASS = 'ov-goal-title flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-ink';

/** 目标右侧状态/轮次标签。 */
export const OV_GOAL_TAG_CLASS = cn(
  'ov-goal-tag flex-none text-[10.5px] font-[560] tabular-nums py-px px-[6px] rounded-full',
  'data-[status=history]:text-ink-secondary data-[status=history]:bg-hover',
  'data-[status=active]:text-[var(--status-success,#34d399)] data-[status=active]:bg-[color-mix(in_srgb,var(--status-success,#34d399)_14%,transparent)]',
  'data-[status=guided]:text-[var(--prism-violet,#9b6dff)] data-[status=guided]:bg-[color-mix(in_srgb,var(--prism-violet,#9b6dff)_14%,transparent)]',
  'data-[status=paused]:text-[var(--status-attention,#f59e0b)] data-[status=paused]:bg-[color-mix(in_srgb,var(--status-attention,#f59e0b)_15%,transparent)]',
  'data-[status=budget-limited]:text-[var(--status-attention,#f59e0b)] data-[status=budget-limited]:bg-[color-mix(in_srgb,var(--status-attention,#f59e0b)_15%,transparent)]',
);

/** 目标全貌模态框遮罩层。 */
export const WF_GOAL_DIALOG_OVERLAY_CLASS = 'wf-goal-dialog-overlay fixed inset-0 z-[80] bg-[color-mix(in_srgb,#000_52%,transparent)] backdrop-blur-[5px]';

/** 目标全貌模态框主体容器。 */
export const WF_GOAL_DIALOG_CLASS = cn(
  'wf-goal-dialog fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[81]',
  'w-[min(540px,calc(100vw-32px))] max-h-[min(76vh,640px)] flex flex-col gap-3 py-4 px-[18px] rounded-[15px]',
  'text-ink',
  GLASS_POPOVER_CLASS,
  'font-sans font-normal text-[13px] leading-[1.5] focus:outline-none',
);

/** 目标全貌弹窗标题栏。 */
export const WF_GOAL_DIALOG_HEAD_CLASS = 'wf-goal-dialog-head flex items-center gap-2';

/** 目标全貌弹窗标题文案。 */
export const WF_GOAL_DIALOG_TITLE_CLASS = 'wf-goal-dialog-title m-0 text-[14.5px] font-[620] text-ink';

/** 目标全貌弹窗关闭按钮。 */
export const WF_GOAL_DIALOG_CLOSE_CLASS = cn(
  'wf-goal-dialog-close ms-auto inline-grid place-items-center w-[26px] h-[26px] p-0 border-0 rounded-[7px]',
  'bg-transparent text-ink-muted cursor-pointer hover:bg-hover hover:text-ink',
);

/** 目标描述区块标签栏。 */
export const WF_GOAL_DIALOG_LABEL_CLASS = 'wf-goal-dialog-label flex items-center justify-between text-[11.5px] font-[560] text-ink-muted';

/** 目标全文复制按钮。 */
export const WF_GOAL_COPY_BTN_CLASS = cn(
  'wf-goal-copy-btn inline-flex items-center gap-1 py-[2px] px-[7px] border border-hairline rounded-[6px]',
  'bg-[color-mix(in_srgb,var(--surface-canvas)_28%,transparent)] text-ink-secondary text-[11px] cursor-pointer hover:bg-hover hover:text-ink',
);

/** 目标全文可滚动只读文本块。 */
export const WF_GOAL_DIALOG_BODY_CLASS = cn(
  'wf-goal-dialog-body m-0 py-[11px] px-[13px] rounded-[10px] border border-hairline bg-[color-mix(in_srgb,var(--surface-canvas)_28%,transparent)] text-ink',
  'font-sans font-normal text-[13px] leading-[1.62] whitespace-pre-wrap break-words overflow-y-auto max-h-[40vh]',
);

/** 目标全貌指标自适应网格。 */
export const WF_GOAL_DIALOG_METRICS_CLASS = 'wf-goal-dialog-metrics grid [grid-template-columns:repeat(auto-fit,minmax(112px,1fr))] gap-2';

/** 目标全貌底部操作栏。 */
export const WF_GOAL_DIALOG_FOOTER_CLASS = cn(
  'wf-goal-dialog-footer flex items-center justify-end gap-2 pt-1 border-t border-hairline',
  '[&_.wf-pop-btn]:flex-none [&_.wf-pop-btn]:min-w-[84px]',
);
