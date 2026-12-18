/** 底栏只读资源占用浮层与进程列表的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';
import { GLASS_POPOVER_CLASS } from '../lib/glass.styles';

/** 状态栏资源占用触发按钮。 */
export const POOL_TRIGGER_CLASS = cn(
  'm2-sb-item pool-trigger flex-none inline-flex items-center gap-[5px] px-[6px] h-[21px]',
  'text-[11.5px] tabular-nums text-ink-secondary whitespace-nowrap',
  'aria-expanded:bg-selected aria-expanded:hover:bg-selected aria-expanded:text-ink',
  'focus-visible:outline-2 focus-visible:outline-[var(--worker-color,#9362f4)] focus-visible:-outline-offset-2',
  '[&_b]:text-ink [&_b]:font-medium',
);

/** 资源占用原生非模态浮层根容器。 */
export const POOL_PANEL_CLASS = cn(
  'pool-panel group/pool fixed top-auto right-auto bottom-[33px] left-3 w-[min(458px,100vw-24px)] max-h-[calc(100dvh-79px)]',
  'max-[450px]:left-2 max-[450px]:w-[calc(100vw-16px)]',
  '[@media(max-height:410px)]:max-h-[calc(100dvh-42px)]',
  'm-0 p-0 overflow-hidden text-ink border border-border-popover rounded-[16px]',
  GLASS_POPOVER_CLASS,
  'font-normal text-[13px] leading-[1.5] font-sans tabular-nums [text-rendering:geometricPrecision]',
  '[--worker-color:#8661e1] [--desktop-color:#1299ad] [--helper-color:#a4aabc] [--gutter:17px]',
  'dark:[--worker-color:#a784f8] dark:[--desktop-color:#49cada] dark:[--helper-color:#737f98]',
  'max-[450px]:[--gutter:13px]',
  '[&:popover-open]:flex [&:popover-open]:flex-col motion-safe:[&:popover-open]:animate-[pool-appear_0.16s_ease-out]',
  '[&_[hidden]]:!hidden',
  '[&_[data-group=worker]]:[--group:var(--worker-color)]',
  '[&_[data-group=desktop]]:[--group:var(--desktop-color)]',
  '[&_[data-group=helper]]:[--group:var(--helper-color)]',
  '[&_:where(button,summary)]:cursor-pointer [&_:where(button,summary)]:border-0 [&_:where(button,summary)]:bg-transparent [&_:where(button,summary)]:text-inherit [&_:where(button,summary)]:[font:inherit]',
  '[&_:where(button,summary):focus-visible]:outline-2 [&_:where(button,summary):focus-visible]:outline-[var(--worker-color,#9362f4)] [&_:where(button,summary):focus-visible]:-outline-offset-2',
);

/** 浮层顶部标题栏。 */
export const POOL_HEAD_CLASS = cn(
  'pool-head flex-none flex items-center h-[45px] gap-2 pt-1 pr-[10px] pb-0 pl-[var(--gutter)]',
  '[@media(max-height:410px)]:h-[35px] [&>svg]:text-[var(--worker-color)]',
);

/** 浮层标题。 */
export const POOL_TITLE_CLASS = 'm-0 font-semibold text-[14px] leading-[1.5] font-sans';

/** 进程总数计数。 */
export const POOL_COUNT_CLASS = 'pool-count ml-auto text-ink-secondary text-[12px]';

/** 关闭浮层图标按钮。 */
export const POOL_CLOSE_CLASS = cn(
  'pool-close flex items-center justify-center p-0 h-[27px] w-[27px] text-ink-secondary rounded-[7px]',
  'hover:bg-hover hover:text-ink',
);

/** 总内存与分布条概览区域。 */
export const POOL_OVERVIEW_CLASS = 'pool-overview flex-none pt-[5px] px-[var(--gutter)] pb-4 [@media(max-height:410px)]:pt-0 [@media(max-height:410px)]:pb-[9px]';

/** 内存数值与占比摘要行。 */
export const POOL_USAGE_CLASS = 'pool-usage flex items-baseline gap-2 text-[12px] text-ink-secondary';

/** 主内存大号数值。 */
export const POOL_USAGE_STRONG_CLASS = cn(
  'text-ink font-[550] text-[24px] leading-[1.36] font-sans tracking-[-0.6px] tabular-nums',
  'max-[450px]:text-[21px] [@media(max-height:410px)]:text-[20px]',
);

/** 系统总内存或单组占比副注。 */
export const POOL_USAGE_SMALL_CLASS = 'ml-auto text-[length:inherit] max-[450px]:text-[11.5px]';

/** 进程分组内存分布比例条。 */
export const POOL_METER_CLASS = cn(
  'pool-meter group/meter flex items-center gap-[2px] mt-[10px] h-[6px] rounded-[5px] overflow-hidden bg-control',
  '[@media(max-height:410px)]:mt-[5px] [@media(max-height:410px)]:h-1',
);

/** 内存分布条单段色块。 */
export const POOL_METER_SEGMENT_CLASS = cn(
  'basis-0 h-full bg-[var(--group)] motion-safe:[transition:opacity_0.14s_ease]',
  'group-has-[[data-highlight]]/meter:[&:not([data-highlight])]:opacity-35',
);

/** 三列表格网格（窄屏折叠 PID 到第二行）。 */
export const POOL_GRID_CLASS = 'pool-grid grid grid-cols-[minmax(0,1fr)_62px_83px] items-center gap-x-2 max-[450px]:grid-cols-[minmax(0,1fr)_75px] max-[450px]:gap-x-[6px]';

/** 进程表列头。 */
export const POOL_COLUMNS_CLASS = cn(
  POOL_GRID_CLASS,
  'pool-columns flex-none py-1 px-[var(--gutter)] h-[34px] text-[12px] text-ink-secondary border-y border-hairline',
);

/** 列头中的右侧状态小标。 */
export const POOL_STATUS_LABEL_CLASS = 'pool-status-label float-right';

/** 列头 PID 标签（窄屏隐藏）。 */
export const POOL_COLUMNS_PID_CLASS = 'pool-pid text-right whitespace-nowrap tabular-nums max-[450px]:hidden';

/** 列头内存排序按钮。 */
export const POOL_SORT_CLASS = cn(
  'pool-sort flex items-center justify-self-end gap-[3px] -mr-[6px] py-[3px] px-[6px] rounded-[6px] text-ink',
  'hover:bg-hover hover:text-ink',
  'motion-safe:[&_svg]:[transition:transform_0.16s_ease] data-[direction=asc]:[&_svg]:rotate-180',
);

/** 进程列表滚动容器。 */
export const POOL_LIST_CLASS = 'pool-list min-h-0 overflow-y-auto [scrollbar-width:thin] overscroll-contain pt-[5px] pb-[7px]';

/** 进程分组折叠项容器。 */
export const POOL_DETAILS_CLASS = 'group/details m-0 p-0';

/** 进程分组标题摘要行。 */
export const POOL_SUMMARY_CLASS = cn(
  POOL_GRID_CLASS,
  'mx-[6px] px-[calc(var(--gutter)-6px)] min-h-[35px] rounded-[9px] list-none [&::-webkit-details-marker]:hidden font-medium',
  'hover:bg-hover hover:text-ink',
  'group-data-[highlight]/details:group-has-[.pool-meter_[data-highlight]]/pool:bg-[color-mix(in_srgb,var(--group)_9%,transparent)]',
);

/** 分组摘要左侧图标与名称容器。 */
export const POOL_SUMMARY_LABEL_CLASS = 'flex items-center gap-[7px]';

/** 分组展开箭头图标。 */
export const POOL_SUMMARY_CHEVRON_CLASS = 'text-ink-secondary motion-safe:[transition:transform_0.16s_ease] group-open/details:rotate-90';

/** 分组颜色指示圆点。 */
export const POOL_SUMMARY_DOT_CLASS = 'w-2 h-2 bg-[var(--group)] rounded-full';

/** 分组进程数量小字。 */
export const POOL_SUMMARY_COUNT_CLASS = 'font-normal text-[12px] text-ink-secondary';

/** 内存列右对齐数值。 */
export const POOL_SIZE_CLASS = 'pool-size text-right whitespace-nowrap tabular-nums col-start-3 max-[450px]:col-start-2 max-[450px]:row-start-1';

/** 单条进程明细行。 */
export const POOL_PROCESS_CLASS = cn(
  POOL_GRID_CLASS,
  'pool-process min-h-[32px] py-[5px] pr-[var(--gutter)] pl-[calc(var(--gutter)+36px)]',
  'max-[450px]:pl-[calc(var(--gutter)+21px)] hover:bg-[color-mix(in_srgb,var(--surface-hover)_70%,transparent)]',
);

/** 进程名称、项目名与状态两列网格。 */
export const POOL_NAME_CLASS = 'pool-name min-w-0 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-[6px] gap-y-0 max-[450px]:row-start-1 max-[450px]:row-end-3';

/** 进程主名称。 */
export const POOL_NAME_TITLE_CLASS = 'whitespace-nowrap text-ellipsis overflow-hidden [font:inherit] text-[13px]';

/** 进程所属项目副名。 */
export const POOL_NAME_SUB_CLASS = 'whitespace-nowrap text-ellipsis overflow-hidden text-[12px] text-ink-secondary row-start-2';

/** 会话内核进程实时状态徽标。 */
export const POOL_STATE_CLASS = cn(
  'pool-state col-start-2 row-start-1 row-end-3 whitespace-nowrap text-[12px] text-ink-secondary',
  'data-[state=running]:text-[color-mix(in_srgb,var(--desktop-color)_74%,var(--ink-primary))]',
  'data-[state=pending]:text-[color-mix(in_srgb,var(--status-attention)_74%,var(--ink-primary))]',
  'data-[state=starting]:text-[var(--desktop-color)]',
);

/** 进程明细行 PID 数值（窄屏带 PID 前缀排至次行）。 */
export const POOL_PROCESS_PID_CLASS = cn(
  'pool-pid text-right whitespace-nowrap tabular-nums text-[12px] text-ink-secondary',
  'max-[450px]:col-start-2 max-[450px]:row-start-2 max-[450px]:text-[11px] max-[450px]:before:content-["PID_"]',
);

/** 空态或加载态行内边距。 */
export const POOL_EMPTY_CLASS = 'pool-empty py-2 px-[var(--gutter)] text-ink-secondary';
