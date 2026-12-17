/** 全局搜索面板、结果列表与内嵌单选菜单的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';

/** 搜索面板根容器（顶部范围栏与底栏固定，中间结果区独立滚动）。 */
export const SEARCH_PANEL_CLASS = cn(
  'search-panel w-[min(680px,100vw-36px)] max-h-[min(528px,100dvh-52px)] grid',
  'grid-cols-[minmax(0,1fr)] grid-rows-[56px_minmax(0,1fr)_42px]',
  'max-[540px]:grid-rows-[51px_minmax(0,1fr)_40px]',
  '[@media(max-height:420px)]:grid-rows-[48px_minmax(0,1fr)]',
  'font-normal text-[14px] leading-[1.5] tabular-nums text-ink text-left select-none',
  '[html[data-bg]_&]:bg-[color-mix(in_srgb,var(--surface-popover)_88%,transparent)] [html[data-bg]_&]:backdrop-blur-[20px] [html[data-bg]_&]:backdrop-saturate-[128%]',
  '[font-family:"Segoe_UI_Variable_Text","Segoe_UI","PingFang_SC","Microsoft_YaHei_UI",var(--font-sans)]',
  '[--search-dim:color-mix(in_srgb,var(--ink-secondary)_63%,var(--ink-muted))]',
  '[--search-accent:color-mix(in_srgb,var(--prism-violet)_68%,var(--ink-primary))]',
  '[--search-wash:color-mix(in_srgb,var(--prism-violet)_12%,transparent)]',
  '[&_:where(svg)]:flex-none [&_[hidden]]:!hidden',
);

/** 顶部检索输入栏。 */
export const SEARCH_BAR_CLASS = cn(
  'search-bar flex items-center px-3 gap-[9px] relative border-b border-hairline',
  'max-[540px]:px-2 max-[540px]:gap-[5px] max-[370px]:gap-[2px]',
);

/** 左侧范围切换胶囊按钮。 */
export const SEARCH_SCOPE_CLASS = cn(
  'search-scope flex items-center flex-none justify-center gap-[7px]',
  'bg-[color-mix(in_srgb,var(--ink-primary)_6%,transparent)] font-medium',
  'pr-3 pl-[15px] rounded-[20px] h-[33px]',
  'hover:bg-control-hover aria-expanded:bg-control-hover [&_svg]:text-ink-secondary',
  'max-[540px]:text-[13px] max-[540px]:pr-[9px] max-[540px]:pl-[11px] max-[540px]:gap-1 max-[540px]:h-[30px]',
);

/** 搜索组合框输入框。 */
export const SEARCH_INPUT_CLASS = cn(
  'search-input flex-1 min-w-0 px-[2px] py-0 m-0 border-0 bg-transparent h-10 outline-none',
  'text-[16px] caret-[var(--search-accent)] placeholder:text-[var(--search-dim)] focus-visible:outline-none',
  'max-[540px]:text-[14px] max-[370px]:placeholder:text-[12.5px]',
);

/** 清空关键词圆按钮。 */
export const SEARCH_CLEAR_CLASS = cn(
  'search-clear search-icon flex items-center flex-none justify-center w-6 h-6 rounded-full text-ink-secondary',
  'hover:bg-hover hover:text-ink',
);

/** 项目筛选开关图标按钮。 */
export const SEARCH_FILTER_CLASS = cn(
  'search-filter search-icon flex items-center flex-none justify-center w-[30px] h-[30px] rounded-sm text-ink-secondary',
  'hover:bg-hover hover:text-ink aria-expanded:bg-hover aria-expanded:text-ink',
  'data-[active]:text-[var(--search-accent)]',
);

/** 已选项目筛选移除徽章按钮。 */
export const SEARCH_PROJECT_CLASS = cn(
  'search-project flex items-center gap-[5px] max-w-[28%] py-1 px-2 text-[12px]',
  'text-[var(--search-accent)] bg-[var(--search-wash)] rounded-sm',
  'hover:bg-[color-mix(in_srgb,var(--prism-violet)_18%,transparent)]',
  'max-[540px]:gap-[3px] max-[540px]:p-1 max-[540px]:max-w-[24%] max-[540px]:[&_svg:first-child]:hidden',
);

/** 单行省略文本共用类。 */
export const SEARCH_TRUNCATE_CLASS = 'min-w-0 whitespace-nowrap overflow-hidden text-ellipsis';

/** 范围与项目选择浮层菜单。 */
export const SEARCH_MENU_CLASS = cn(
  'search-menu absolute z-[2] top-[calc(100%-2px)] left-[9px] p-[5px] w-[168px]',
  'max-h-[min(414px,100dvh-105px)] overflow-auto overscroll-contain',
  'border border-border-popover shadow-ui-popover rounded-[13px] bg-popover',
  'animate-[rv-open_0.12s_ease-out]',
  'data-[type=project]:left-auto data-[type=project]:right-[9px] data-[type=project]:w-[min(224px,100%-18px)]',
);

/** 菜单内单选项按钮。 */
export const SEARCH_MENU_ITEM_CLASS = cn(
  'flex items-center w-full gap-[10px] h-[34px] px-[10px] text-ink-secondary rounded-sm text-[13.5px]',
  'aria-checked:text-ink aria-checked:bg-selected hover:text-ink hover:bg-hover',
  'focus-visible:outline-[1.5px] focus-visible:outline-[var(--search-accent)]',
  '[&_svg:last-child]:ml-auto [&_svg:last-child]:invisible aria-checked:[&_svg:last-child]:visible',
);

/** 搜索结果滚动区域。 */
export const SEARCH_RESULTS_CLASS = 'search-results pt-[5px] px-[7px] pb-2 overflow-auto overscroll-contain';

/** 搜索结果分组容器。 */
export const SEARCH_GROUP_CLASS = 'search-group group/search-group [&+.search-group]:mt-[6px]';

/** 分组标题栏。 */
export const SEARCH_HEADING_CLASS = cn(
  'search-heading flex items-center h-[26px] px-[11px] text-[12px] text-[var(--search-dim)] font-medium leading-[18px]',
  'max-[540px]:pl-2',
);

/** 分组标题跳转按钮。 */
export const SEARCH_HEADING_BTN_CLASS = 'flex items-center gap-[3px] h-[23px] -ml-[5px] px-[5px] rounded-[5px] hover:text-ink hover:bg-hover';

/** 单条搜索结果行（单行 36px 基线，有正文摘录时自动顶对齐）。 */
export const SEARCH_ROW_CLASS = cn(
  'search-row grid grid-cols-[16px_minmax(0,1fr)_auto] gap-[10px] items-center min-h-[36px] py-[6px] px-[11px] rounded-[9px]',
  'cursor-pointer scroll-my-[5px]',
  'has-[.search-snippet]:items-start has-[.search-snippet]:py-2 has-[.search-snippet]:[&>svg]:mt-[3px]',
  '[&>svg]:text-ink-secondary aria-selected:bg-selected aria-selected:[&>svg:not(.tool-mark)]:text-ink',
  '[&_.tool-mark]:text-[#356ec0] dark:[&_.tool-mark]:text-[#86b6fa] data-[language=json]:[&_.tool-mark]:text-status-success',
  'max-[540px]:px-2 max-[540px]:gap-[7px]',
);

/** 结果正文列容器。 */
export const SEARCH_CONTENT_CLASS = 'search-content min-w-0';

/** 结果主标题行。 */
export const SEARCH_TITLE_CLASS = 'search-title flex items-center gap-[10px] leading-[22px] max-[540px]:gap-[6px]';

/** 结果主标题文字。 */
export const SEARCH_TITLE_STRONG_CLASS = cn(
  SEARCH_TRUNCATE_CLASS,
  'text-[length:var(--text-md)] font-normal max-[540px]:text-[13.5px]',
);

/** 结果副信息（项目名或路径）。 */
export const SEARCH_DETAIL_CLASS = cn(
  'search-detail flex items-center gap-[5px] min-w-0 flex-none max-w-[44%] text-[var(--search-dim)] text-[13px]',
  'group-data-[kind=files]/search-group:max-w-[58%]',
  'max-[540px]:max-w-[32%] max-[540px]:text-[12px] max-[540px]:[&_svg]:hidden max-[540px]:group-data-[kind=files]/search-group:max-w-[39%]',
);

/** 结果右侧时间或尾部标记。 */
export const SEARCH_TIME_CLASS = 'search-time text-[var(--search-dim)] text-[12.5px] leading-[21px] max-[540px]:text-[12px]';

/** 历史正文命中摘录行。 */
export const SEARCH_SNIPPET_CLASS = cn(
  SEARCH_TRUNCATE_CLASS,
  'search-snippet text-[var(--search-dim)] text-[12.5px] leading-[21px] mt-[2px]',
);

/** 关键词高亮 mark 标记。 */
export const SEARCH_MARK_CLASS = 'rounded-[3px] text-ink bg-[color-mix(in_srgb,var(--prism-violet)_21%,transparent)]';

const SEARCH_KBD_BASE_CLASS = cn(
  'inline-grid place-items-center font-[450] text-[11.5px] leading-none font-sans rounded-[5px]',
  'text-ink-secondary bg-selected min-w-[19px] h-[19px]',
);

/** 搜索面板内键盘按键帽。 */
export const SEARCH_KBD_CLASS = cn(SEARCH_KBD_BASE_CLASS, 'px-[5px]');

/** 底部键盘提示栏。 */
export const SEARCH_HINTS_CLASS = cn(
  'search-hints flex items-center px-[18px] border-t border-hairline text-[12px] text-[var(--search-dim)] gap-[18px]',
  'max-[540px]:px-[14px] max-[540px]:gap-3 [@media(max-height:420px)]:hidden',
);

/** 底栏静态提示项。 */
export const SEARCH_HINT_SPAN_CLASS = 'flex items-center gap-1';

/** 底栏可点击关闭按钮。 */
export const SEARCH_HINT_CLOSE_CLASS = cn(
  'search-close group/hint flex items-center gap-1 h-7 rounded-[5px] hover:text-ink',
  'max-[370px]:text-[0px] max-[370px]:gap-0',
);

/** 底栏右侧回车确认按钮。 */
export const SEARCH_HINT_CONFIRM_CLASS = 'search-confirm group/hint flex items-center ml-auto gap-[7px] h-7 rounded-[5px] hover:text-ink';

/** 底栏含图标的按键帽。 */
export const SEARCH_HINT_ICON_KBD_CLASS = cn(SEARCH_KBD_BASE_CLASS, 'px-[3px] group-hover/hint:bg-control-hover');

/** 底栏回车按键帽。 */
export const SEARCH_CONFIRM_KBD_CLASS = cn(SEARCH_KBD_BASE_CLASS, 'w-6 px-[3px] group-hover/hint:bg-control-hover');

/** 底栏纯文本按键帽（如 Esc）。 */
export const SEARCH_HINT_TEXT_KBD_CLASS = cn(SEARCH_KBD_BASE_CLASS, 'px-[5px] group-hover/hint:bg-control-hover');

/** 空态或加载态居中容器。 */
export const SEARCH_EMPTY_CLASS = cn(
  'search-empty min-h-[min(150px,100dvh-112px)] flex flex-col items-center justify-center',
  'text-[var(--search-dim)] gap-[5px] [@media(max-height:420px)]:gap-px',
);

/** 空态主提示语。 */
export const SEARCH_EMPTY_TITLE_CLASS = 'mt-[7px] font-medium text-ink [@media(max-height:420px)]:mt-px';

/** 空态恢复操作按钮。 */
export const SEARCH_EMPTY_BTN_CLASS = 'flex items-center py-[3px] px-2 text-[13px] rounded-[6px] text-[var(--search-accent)] hover:bg-[var(--search-wash)]';

/** 屏幕阅读器实时播报区。 */
export const SEARCH_LIVE_CLASS = 'search-live absolute w-px h-px [clip-path:inset(50%)] overflow-hidden';
