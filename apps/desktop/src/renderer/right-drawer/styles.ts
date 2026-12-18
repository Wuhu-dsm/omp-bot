/** 统一右侧多标签抽屉的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';

/** 右侧抽屉主容器（支持 CSS 变量实时调宽、窄窗与放大态通栏覆盖）。 */
export const RD_DRAWER_CLASS = cn(
  'sa-workspace-drawer right-drawer relative flex flex-col min-h-0 min-w-0',
  'flex-[0_0_var(--right-drawer-width,480px)]',
  'border-l border-l-[color:var(--land-rule,var(--border-hairline))] bg-[var(--land-panel,var(--surface-canvas))] text-ink',
  '[background-image:var(--land-grain,none)] [backdrop-filter:var(--land-filter,none)]',
  'font-sans font-normal text-[13px] leading-[1.5] z-[4]',
  'motion-safe:animate-[sa-enter_220ms_ease-out_both]',
  "[.sa-workspace[data-workspace-layout='narrow']>&]:absolute [.sa-workspace[data-workspace-layout='narrow']>&]:inset-0",
  "[.sa-workspace[data-workspace-layout='narrow']>&]:w-auto [.sa-workspace[data-workspace-layout='narrow']>&]:flex-auto [.sa-workspace[data-workspace-layout='narrow']>&]:border-l-0",
  "data-[expanded='true']:absolute data-[expanded='true']:inset-0 data-[expanded='true']:w-auto data-[expanded='true']:flex-auto data-[expanded='true']:border-l-0",
);

/** 抽屉左缘调宽分隔条：保留读数，按场景材质在指针高度产生局部边光。 */
export const RD_RESIZE_CLASS = cn(
  'rd-resize absolute top-0 bottom-0 -left-[5px] w-[10px] z-[12] cursor-col-resize touch-none select-none outline-none',
  "[.sa-workspace[data-workspace-layout='narrow']_&]:hidden",
  "[.right-drawer[data-expanded='true']_&]:hidden",
  '[&:is(:hover,:focus-visible,[data-measure])]:before:content-[""]',
  '[&:is(:hover,:focus-visible,[data-measure])]:before:absolute [&:is(:hover,:focus-visible,[data-measure])]:before:top-0 [&:is(:hover,:focus-visible,[data-measure])]:before:bottom-0',
  '[&:is(:hover,:focus-visible,[data-measure])]:before:left-[4px] [&:is(:hover,:focus-visible,[data-measure])]:before:w-[2px]',
  '[&:is(:hover,:focus-visible,[data-measure])]:before:[background-image:var(--land-seam)]',
  'forced-colors:focus-visible:before:bg-[Highlight]',
  'data-[measure]:after:content-[attr(data-measure)] data-[measure]:after:absolute data-[measure]:after:top-3 data-[measure]:after:right-[14px]',
  'data-[measure]:after:py-1 data-[measure]:after:px-[9px] data-[measure]:after:whitespace-nowrap data-[measure]:after:pointer-events-none',
  'data-[measure]:after:text-[length:var(--text-xs)] data-[measure]:after:tabular-nums data-[measure]:after:text-ink',
  'data-[measure]:after:bg-popover data-[measure]:after:border data-[measure]:after:border-border-popover',
  'data-[measure]:after:rounded-sm data-[measure]:after:shadow-ui-popover',
);

/** 抽屉顶部统一标签栏。 */
export const RD_TABBAR_CLASS = cn(
  'rd-tabbar flex items-center gap-1 flex-none h-[40px] px-2 border-b border-b-[color:var(--sa-line,var(--border-hairline))]',
);

/** 横向可滚动标签轨。 */
export const RD_TABS_CLASS = cn(
  'rd-tabs flex items-center gap-[3px] flex-1 min-w-0 overflow-x-auto overflow-y-hidden',
  '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
);

/** 单个标签基础样式。 */
export const RD_TAB_BASE_CLASS = cn(
  'rd-tab group inline-flex items-center gap-[5px] flex-none max-w-[168px] h-[28px] px-[8px] rounded-[7px]',
  'text-[12px] font-medium cursor-pointer select-none whitespace-nowrap',
  'transition-[background-color,color,border-color] duration-[120ms]',
  'focus-visible:outline-2 focus-visible:outline-[var(--sa-link,var(--prism-violet))] focus-visible:-outline-offset-2',
);

/** 激活标签样式。 */
export const RD_TAB_ACTIVE_CLASS = cn(
  'bg-[var(--land-picked,var(--surface-canvas))] hover:bg-[var(--land-picked-hover,var(--surface-hover))] text-ink',
  'border border-[color:var(--land-rule,var(--border-hairline))] forced-colors:border-[Highlight]',
  '[background-image:var(--land-rim)] [background-repeat:no-repeat] [background-position:bottom] [background-size:calc(100%_-_12px)_1px]',
);

/** 未激活标签样式。 */
export const RD_TAB_IDLE_CLASS = cn(
  'bg-transparent text-ink-secondary border border-transparent hover:bg-hover hover:text-ink',
);

/** 标签标题省略容器。 */
export const RD_TAB_LABEL_CLASS = 'truncate min-w-0';

/** 标签关闭小按钮。 */
export const RD_TAB_CLOSE_CLASS = cn(
  'rd-tab-close inline-grid place-items-center w-[16px] h-[16px] -mr-[2px] rounded-[4px] flex-none',
  'border-0 bg-transparent text-ink-muted hover:bg-selected hover:text-ink cursor-pointer',
);

/** 顶栏右侧动作区。 */
export const RD_BAR_ACTIONS_CLASS = 'flex items-center gap-[2px] flex-none pl-1 border-l border-hairline';

/** 顶栏图标按钮（新增、放大、关闭）。 */
export const RD_ICON_BTN_CLASS = cn(
  'inline-grid place-items-center w-[28px] h-[28px] p-0 border-0 rounded-[7px] flex-none',
  'bg-transparent text-ink-secondary cursor-pointer hover:bg-hover hover:text-ink',
  'focus-visible:outline-2 focus-visible:outline-[var(--sa-link,var(--prism-violet))] focus-visible:-outline-offset-2',
);

/** `+` 快捷新增标签菜单浮层。 */
export const RD_ADD_POP_CLASS = cn(
  'w-[184px] p-1.5 rounded-[11px] border border-border-control bg-popover text-ink',
  'shadow-[var(--shadow-float,0_12px_32px_rgb(0_0_0/35%))] flex flex-col gap-0.5 z-[70]',
  'font-sans text-[12.5px]',
);

/** `+` 菜单单项按钮。 */
export const RD_ADD_ITEM_CLASS = cn(
  'flex items-center gap-2 w-full h-[30px] px-2 rounded-[7px] border-0 bg-transparent text-ink text-left cursor-pointer',
  'hover:bg-hover [&_svg]:flex-none [&_svg]:text-ink-secondary',
);

/** 抽屉内切换标签时的内容入场。 */
export const RD_PANE_SWITCH_CLASS = cn(
  'flex-1 min-h-0 min-w-0 flex flex-col',
  'motion-safe:starting:opacity-0 motion-safe:opacity-100',
  'motion-safe:[transition:opacity_140ms_ease] motion-reduce:transition-none',
);

/** 抽屉主内容视口（填满剩余高度，供各子标签页内容渲染）。 */
export const RD_CONTENT_CLASS = cn(
  'rd-content flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden',
  // 终端字符区保留不透景的底色；原生网页与文件内容仍由各自视图绘制。
  '[.right-drawer[data-right-active-kind=terminal]_&]:[--term-bg:var(--surface-canvas)] [.right-drawer[data-right-active-kind=terminal]_&]:[--term-sub-bg:var(--surface-chrome)]',
);

/** 拖拽期间覆盖原生 Browser WebContentsView 的占位提示。 */
export const RD_BROWSER_DRAG_SHIELD_CLASS = cn(
  'flex-1 min-h-0 flex flex-col items-center justify-center gap-2 bg-canvas text-ink-muted text-[12.5px] select-none',
);

/** 内嵌目标详情 / 插件页通用滚动容器。 */
export const RD_PANE_SCROLL_CLASS = cn(
  'flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 flex flex-col gap-3',
  '[scrollbar-width:thin] [scrollbar-color:var(--border-control)_transparent]',
);

/** 内嵌页分区标题头。 */
export const RD_PANE_SUBHEAD_CLASS = 'flex items-center gap-2 pb-2 border-b border-hairline';
