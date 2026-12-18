/** 侧栏、项目分组、会话行与悬停信息气泡的 Tailwind v4 样式常量。 */
import { cn } from '../lib/cn';
import { PRESS_ACTIVE_CLASS } from './shell.styles';

/** 左侧栏容器基础样式。 */
export const SIDEBAR_BASE_CLASS = cn(
  'sidebar m2-sidebar h-full min-h-0 min-w-0 flex flex-col z-[15]',
  'bg-[var(--land-panel,var(--surface-chrome))] [background-image:var(--land-grain,none)] [backdrop-filter:var(--land-filter,none)]',
  'border-r border-r-[color:var(--land-rule,var(--border-hairline))]',
  '[transition:opacity_0.16s_ease] motion-reduce:transition-none',
  'max-[850px]:absolute max-[850px]:top-0 max-[850px]:bottom-0 max-[850px]:left-0',
  'max-[850px]:w-[min(282px,84vw)] max-[850px]:z-[12] max-[850px]:bg-[var(--land-float,var(--surface-chrome))] max-[850px]:shadow-ui-popover',
);

/** 侧栏收起态：透明度与列宽同一时长收回。 */
export const SIDEBAR_COLLAPSED_CLASS = 'overflow-hidden border-r-0 opacity-0 pointer-events-none max-[850px]:invisible';

/** 侧栏顶部工具区。 */
export const SIDEBAR_TOOLS_CLASS = 'm2-sidebar-tools pt-3 px-3 pb-[10px]';

/** 侧栏新建会话全宽按钮。 */
export const SIDEBAR_NEW_BTN_CLASS = cn(
  'm2-new-btn w-full h-9 flex items-center gap-[9px] px-[13px] rounded-md',
  'bg-control border border-border-control shadow-ui-control text-ink text-[length:var(--text-base)] font-[450]',
  '[transition:background_0.14s,border-color_0.14s] hover:bg-control-hover',
  PRESS_ACTIVE_CLASS,
);

/** 侧栏可滚动列表区。 */
export const SIDEBAR_SCROLL_CLASS = 'sidebar-scroll m2-sidebar-scroll flex-1 min-h-0 pt-[2px] px-[10px] pb-3 overflow-y-auto overscroll-contain [scrollbar-width:thin]';

/** 侧栏静态分区标题。 */
export const SIDEBAR_SEC_LABEL_CLASS = 'm2-sec-label pt-[10px] px-[10px] pb-[5px] text-[length:var(--text-sm)] font-medium text-ink-muted tracking-[0.02em]';

/** 侧栏项目分区标题行。 */
export const SIDEBAR_SEC_HEAD_CLASS = 'sidebar-sec-head flex items-center justify-between pr-1';

/** 侧栏添加项目图标按钮。 */
export const SIDEBAR_SEC_ACTION_CLASS = cn(
  'sidebar-sec-action grid place-items-center w-6 h-6 mt-[5px] rounded-sm text-ink-muted',
  '[transition:background-color_0.12s,color_0.12s] hover:bg-hover hover:text-ink',
  'focus-visible:outline-2 focus-visible:outline-prism-violet focus-visible:-outline-offset-2',
);

/** 项目分组头外框（悬停项目名或菜单展开时绘制整行底色）。 */
export const SIDEBAR_GROUP_HEAD_CLASS = cn(
  'sidebar-group-head flex items-center gap-[2px] pr-1 rounded-sm',
  'has-[.m2-proj-head:hover]:bg-hover',
  '[&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-prism-violet [&_button:focus-visible]:-outline-offset-2',
);

/** 鼠标设备上未悬停/未聚焦/未开菜单时隐藏项目行右侧快捷图标。 */
export const SIDEBAR_GROUP_HEAD_IDLE_HIDE_CLASS = cn(
  '[@media(hover:hover)]:[&:not(:hover,:focus-within)_.sidebar-create]:opacity-0',
  '[@media(hover:hover)]:[&:not(:hover,:focus-within)_.sidebar-proj-more]:opacity-0',
);

/** 项目目录标题按钮。 */
export const PROJ_HEAD_CLASS = cn(
  'm2-proj-head min-w-0 flex-1 w-full h-[30px] flex items-center gap-2 px-[10px] rounded-sm',
  'text-ink-secondary text-[length:var(--text-sm)] font-medium [transition:background_0.12s,color_0.12s]',
  'hover:bg-transparent hover:text-ink [&_svg]:text-ink-muted [&_svg]:shrink-0',
  '[&_span]:whitespace-nowrap [&_span]:overflow-hidden [&_span]:text-ellipsis',
  'data-[pending]:after:content-[""] data-[pending]:after:w-[6px] data-[pending]:after:h-[6px] data-[pending]:after:rounded-full',
  'data-[pending]:after:bg-status-attention data-[pending]:after:shadow-[0_0_0_2px_var(--surface-chrome)] data-[pending]:after:ml-auto',
  'data-[unread]:data-[pending]:after:flex-none data-[unread]:data-[pending]:after:ml-0',
);

/** 侧栏项目行右侧圆形小图标按钮（新建/更多）。 */
export const SIDEBAR_CIRCLE_ICON_BTN_CLASS = cn(
  'grid place-items-center flex-[0_0_24px] h-6 rounded-full text-ink-muted',
  '[transition:background-color_0.12s,color_0.12s,opacity_0.12s] hover:bg-selected hover:text-ink',
);

/** 无项目临时会话区块。 */
export const SIDEBAR_CONVERSATIONS_CLASS = 'sidebar-conversations mt-[10px] [&_.m2-session-row]:pl-[10px]';

/** 无项目临时会话折叠按钮。 */
export const SIDEBAR_CONVERSATIONS_LABEL_CLASS = cn(
  'm2-sec-label flex flex-1 items-center gap-[6px] h-[30px] px-[10px] py-0 rounded-sm',
  'text-[length:var(--text-sm)] font-medium text-ink-muted tracking-[0.02em] hover:bg-hover hover:text-ink',
);

/** 侧栏底部操作区。 */
export const SIDEBAR_FOOTER_CLASS = 'm2-sidebar-footer py-2 px-[10px] border-t border-hairline flex flex-col gap-[2px]';

/** 侧栏底部按钮。 */
export const SIDEBAR_FOOTER_BTN_CLASS = cn(
  'm2-footer-btn w-full h-8 flex items-center gap-[9px] px-[10px] rounded-sm',
  'text-ink-secondary text-[length:var(--text-sm)] font-[450] [transition:background_0.12s,color_0.12s]',
  'hover:bg-hover hover:text-ink [&_svg]:text-ink-muted [&_svg]:shrink-0',
  PRESS_ACTIVE_CLASS,
);

/** 紫点未读角标基础样式。 */
export const SESSION_UNREAD_DOT_CLASS = 'session-unread w-[6px] h-[6px] flex-none rounded-full bg-prism-violet';

/** 会话行基础样式（含双主题扫光变量）。 */
export const SESSION_ROW_BASE_CLASS = cn(
  'm2-session-row group/row relative flex items-center h-[34px] my-px mx-0 pr-2 pl-[18px] rounded-sm',
  'text-ink-secondary text-[length:var(--text-base)] font-normal cursor-pointer [transition:background_0.12s,color_0.12s]',
  'hover:bg-hover hover:text-ink',
  'active:bg-[var(--bg-active)] [&.active]:active:bg-[var(--bg-active)]',
  'focus-visible:outline-2 focus-visible:outline-[var(--land-focus,var(--prism-violet))] focus-visible:-outline-offset-2',
  '[--session-shimmer-base:var(--ink-secondary)] [--session-shimmer-peak:color-mix(in_srgb,var(--ink-faint)_75%,#fff)]',
  'dark:[--session-shimmer-peak:#fff]',
  '[&:is(.active,:hover,.is-hovered,[data-unread])]:[--session-shimmer-base:var(--ink-primary)]',
  'dark:[&:is(.active,:hover,.is-hovered,[data-unread])]:[--session-shimmer-base:color-mix(in_srgb,var(--ink-primary)_76%,var(--ink-secondary))]',
);

/** 激活会话以材质嵌片与独立短刻线区分，不复用状态灯的含义。 */
export const SESSION_ROW_ACTIVE_CLASS = cn(
  'active bg-[var(--land-picked,var(--surface-selected))] text-ink font-medium',
  '[&.active:is(:hover,.is-hovered)]:bg-[var(--land-picked-hover,var(--surface-selected))]',
  'shadow-[inset_0_0_0_1px_var(--land-rule,var(--border-control))]',
  "before:content-[''] before:absolute before:pointer-events-none before:inset-y-[8px] before:left-px before:w-[2px]",
  'before:[background-image:var(--land-index)] forced-colors:outline forced-colors:-outline-offset-1',
);

/** 运行中会话状态灯的呼吸动画与高对比度回退。 */
export const SESSION_LAMP_RUNNING_CLASS = 'motion-safe:animate-[omp-session-lamp-pulse_1.6s_ease-in-out_infinite] forced-colors:animate-none!';

/** 会话标题基础样式。 */
export const SESSION_TITLE_BASE_CLASS = cn(
  'm2-session-title flex-1 min-w-0 ml-[9px] whitespace-nowrap overflow-hidden',
  '[-webkit-mask-image:linear-gradient(90deg,#000_84%,transparent_100%)] [mask-image:linear-gradient(90deg,#000_84%,transparent_100%)]',
);

/** 运行中会话标题的平滑扫光与高对比度回退。 */
export const SESSION_TITLE_RUNNING_CLASS = cn(
  'motion-safe:[background-image:linear-gradient(105deg,var(--session-shimmer-base)_0%,var(--session-shimmer-base)_36%,var(--session-shimmer-peak)_50%,var(--session-shimmer-base)_64%,var(--session-shimmer-base)_100%)]',
  'motion-safe:[background-position:100%_0] motion-safe:[background-size:260%_100%] motion-safe:bg-repeat-x',
  'motion-safe:[-webkit-background-clip:text] motion-safe:bg-clip-text motion-safe:text-transparent',
  'motion-safe:animate-[omp-session-title-shimmer_2.1s_linear_infinite]',
  'forced-colors:[background-image:none]! forced-colors:text-[CanvasText]! forced-colors:animate-none!',
);

/** 会话原地重命名输入框。 */
export const SESSION_EDIT_INPUT_CLASS = 'm2-session-edit min-w-0 flex-1 ml-[9px] py-[3px] px-[5px] border border-border-popover rounded-xs bg-popover text-ink [font:inherit]';

/** 会话更新时间标签。 */
export const SESSION_TIME_CLASS = 'm2-session-time ml-[6px] text-[length:var(--text-xs)] text-ink-muted tabular-nums shrink-0 group-hover/row:hidden group-focus-within/row:hidden';

/** 会话行更多操作按钮。 */
export const SESSION_MORE_BTN_CLASS = cn(
  'm2-session-more w-6 h-6 rounded-[99px] items-center justify-center text-ink-secondary shrink-0 ml-1',
  '[transition:background_0.12s,color_0.12s] hover:bg-selected hover:text-ink',
);

/** 右侧悬停信息气泡。 */
export const HOVER_BUBBLE_CLASS = cn(
  'm2-hover-bubble relative z-[80] w-[286px] py-[13px] px-[15px] rounded-lg',
  'bg-popover border border-border-popover shadow-ui-popover pointer-events-none',
);

/** 悬停信息气泡标题。 */
export const HOVER_TITLE_CLASS = 'm2-hover-title text-[length:var(--text-md)] font-medium text-ink leading-[1.4] mb-[9px] break-words';

/** 悬停信息气泡元信息行。 */
export const HOVER_META_CLASS = 'm2-hover-meta flex items-center gap-[7px] text-[length:var(--text-xs)] text-ink-secondary leading-[1.65] [&_svg]:text-ink-muted [&_svg]:shrink-0';
