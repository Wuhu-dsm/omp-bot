/** 会话概览侧栏与子代理摘要列表的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';
import { SA_EVENT_STATUS_TONES } from '../subagents/styles';

/** 概览内交互按钮与折叠摘要的通用焦点环。 */
const OVERVIEW_FOCUS = 'focus-visible:outline-2 focus-visible:outline-[var(--sa-link)] focus-visible:-outline-offset-2';

/** 概览行按钮与折叠标题共用的布局、悬停与图标约束。 */
const OVERVIEW_ITEM_BASE = cn(
  'flex items-center gap-[7px] min-w-0 rounded-[7px] text-start cursor-pointer [font:inherit]',
  'hover:bg-hover [&>svg]:flex-none',
  OVERVIEW_FOCUS,
);

/** 会话概览外层面板：兼顾浮动展开态与宽屏侧栏占位态，同时承接子区共享的 .overview-roster / .overview-count 规则。 */
export const OVERVIEW_ASIDE = cn(
  'sa-top overview',
  '[--overview-border:color-mix(in_srgb,var(--ink-primary)_12%,transparent)]',
  '[--overview-surface:color-mix(in_srgb,var(--surface-popover)_93%,transparent)]',
  '[html[data-bg]_&]:[--overview-border:var(--border-control)]',
  '[html[data-bg]_&]:[--overview-surface:color-mix(in_srgb,var(--surface-popover)_68%,transparent)]',
  '[html[data-bg]_&]:backdrop-blur-[10px] [html[data-bg]_&]:backdrop-saturate-[126%]',
  'box-border self-end flex flex-col flex-none max-w-[calc(100%-24px)] max-h-[min(440px,43vh)] min-w-0',
  'mt-[10px] mx-[12px] mb-0 border border-[var(--overview-border)] rounded-[13px]',
  'bg-[var(--overview-surface)] text-ink font-normal text-[12px] leading-[1.45] font-sans',
  'data-[open=true]:w-[min(356px,calc(100%-24px))]',
  'data-[open=true]:shadow-[0_5px_19px_-9px_color-mix(in_srgb,var(--ink-primary)_28%,transparent)]',
  'data-[open=true]:backdrop-blur-[16px]',
  '[.sa-main[data-overview-side]>&]:self-start [.sa-main[data-overview-side]>&]:justify-self-stretch',
  '[.sa-main[data-overview-side]>&]:w-auto [.sa-main[data-overview-side]>&]:max-w-none [.sa-main[data-overview-side]>&]:ms-0',
  'data-[floating=true]:absolute data-[floating=true]:top-0 data-[floating=true]:right-0 data-[floating=true]:z-[12]',
  'data-[floating=true]:w-[min(328px,calc(100%-24px))] data-[floating=true]:max-h-[min(460px,calc(100%-24px))]',
  '[&_button]:focus-visible:outline-2 [&_button]:focus-visible:outline-[var(--sa-link)] [&_button]:focus-visible:-outline-offset-2',
  '[&_summary]:focus-visible:outline-2 [&_summary]:focus-visible:outline-[var(--sa-link)] [&_summary]:focus-visible:-outline-offset-2',
  '[&>.overview-head]:flex [&>.overview-head]:items-center [&>.overview-head]:gap-[7px] [&>.overview-head]:flex-none',
  '[&>.overview-head]:min-w-0 [&>.overview-head]:min-h-[32px] [&>.overview-head]:py-[4px] [&>.overview-head]:px-[10px]',
  '[&>.overview-head]:font-semibold [&>.overview-head]:text-ink-secondary [&>.overview-head]:whitespace-nowrap [&>.overview-head]:select-none',
  '[&>.overview-head>svg:first-child]:flex-none [&>.overview-head>svg:first-child]:text-[var(--sa-link)]',
  '[&_.overview-roster]:flex [&_.overview-roster]:items-center [&_.overview-roster]:gap-[7px] [&_.overview-roster]:min-w-0 [&_.overview-roster]:min-h-[32px]',
  '[&_.overview-roster]:w-full [&_.overview-roster]:rounded-[7px] [&_.overview-roster]:py-[4px] [&_.overview-roster]:px-[8px]',
  '[&_.overview-roster]:text-inherit [&_.overview-roster]:[font:inherit] [&_.overview-roster]:font-semibold [&_.overview-roster]:text-start [&_.overview-roster]:cursor-pointer',
  '[&_.overview-roster:hover]:bg-hover [&_.overview-roster>svg]:flex-none',
  '[&_.overview-count]:flex-none [&_.overview-count]:rounded-full [&_.overview-count]:py-0 [&_.overview-count]:px-[6px]',
  '[&_.overview-count]:text-ink-secondary [&_.overview-count]:bg-hover [&_.overview-count]:font-normal [&_.overview-count]:text-[11px] [&_.overview-count]:leading-[1.5] [&_.overview-count]:font-sans [&_.overview-count]:tabular-nums',
);

/** 概览主体独立滚动容器与各子区块顶部分隔线。 */
export const OVERVIEW_BODY = cn(
  'overview-body min-h-0 min-w-0 pt-[4px] px-[6px] pb-[6px] border-t border-t-[var(--overview-border)]',
  'overflow-auto overscroll-contain [scrollbar-width:thin] [scrollbar-color:var(--border-control)_transparent]',
  '[&[hidden]]:hidden',
  '[&>*+*]:border-t [&>*+*]:border-t-[var(--overview-border)] [&>*+*]:mt-[4px] [&>*+*]:pt-[4px]',
);

/** 概览内分组入口按钮（如「子代理」列表入口）。 */
export const OVERVIEW_ROSTER = cn('overview-roster', OVERVIEW_ITEM_BASE, 'min-h-[32px] w-full py-[4px] px-[8px] text-inherit font-semibold');

/** 概览入口右侧跳转箭头。 */
export const OVERVIEW_ROSTER_ARROW = 'overview-roster-arrow ms-auto text-ink-muted';

/** 概览数量胶囊。 */
export const OVERVIEW_COUNT = 'overview-count flex-none rounded-full py-0 px-[6px] text-ink-secondary bg-hover font-normal text-[11px] leading-[1.5] font-sans tabular-nums';

/** 概览子代理折叠分组容器。 */
export const OVERVIEW_DETAILS = '[&[open]>summary>svg]:rotate-90';

/** 概览子代理折叠分组标题行。 */
export const OVERVIEW_SUMMARY = cn(
  OVERVIEW_ITEM_BASE,
  'min-h-[26px] py-[4px] pe-[8px] ps-[12px] text-ink-secondary list-none [&::-webkit-details-marker]:hidden',
  '[&>svg]:transition-transform [&>svg]:duration-[140ms] [&>svg]:ease-[ease] motion-reduce:[&>svg]:transition-none',
);

/** 概览子代理列表容器。 */
export const OVERVIEW_AGENT_LIST = 'overview-agent-list list-none mt-0 mx-0 mb-[2px] p-0';

/** 概览单条子代理跳转按钮。 */
export const OVERVIEW_AGENT = cn('overview-agent', OVERVIEW_ITEM_BASE, 'min-h-[32px] w-full py-[4px] pe-[8px] ps-[13px] text-inherit');

/** 概览子代理名称列。 */
export const OVERVIEW_AGENT_NAME = 'overview-agent-name flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap';

/** 概览子代理上级名称副标。 */
export const OVERVIEW_AGENT_PARENT = 'block overflow-hidden text-ellipsis whitespace-nowrap text-[10px] text-ink-muted';

/** 概览子代理当前意图副标。 */
export const OVERVIEW_AGENT_INTENT = 'overview-agent-intent block overflow-hidden text-ellipsis whitespace-nowrap mt-[2px] text-[12px] text-ink-secondary';

/** 概览顶部当前分支与工作树信息行容器。 */
export const OVERVIEW_CONTEXT_CLASS = cn(
  'overview-context flex items-center gap-1.5 min-w-0 px-[10px] py-[5px] border-t border-t-[var(--overview-border)]',
  'bg-[color-mix(in_srgb,var(--surface-canvas)_45%,transparent)] text-[11.5px] leading-[1.35] flex-none select-none',
);

/** 当前分支标签容器。 */
export const OVERVIEW_CONTEXT_BRANCH_CLASS = 'inline-flex items-center gap-1 min-w-0 flex-1 font-medium text-ink';

/** 主工作区 / 非 Git 徽标。 */
export const OVERVIEW_CONTEXT_BADGE_CLASS = cn(
  'inline-flex items-center gap-1 max-w-[48%] min-w-0 flex-none px-1.5 py-[1px] rounded-full',
  'bg-hover text-ink-secondary text-[10.5px] font-medium',
);

/** 独立工作树强调徽标。 */
export const OVERVIEW_CONTEXT_LINKED_BADGE_CLASS = cn(
  'inline-flex items-center gap-1 max-w-[54%] min-w-0 flex-none px-1.5 py-[1px] rounded-full',
  'bg-[color-mix(in_srgb,var(--prism-violet)_14%,transparent)] text-[var(--sa-link,var(--prism-violet))] text-[10.5px] font-medium',
);

/** 概览子代理右侧状态文案与运行态脉冲圆点。 */
export const OVERVIEW_STATUS = cn(
  'overview-status flex-none text-ink-secondary text-[11px]',
  SA_EVENT_STATUS_TONES,
  "data-[event-status=running]:before:inline-block data-[event-status=running]:before:w-[5px] data-[event-status=running]:before:h-[5px]",
  'data-[event-status=running]:before:mt-0 data-[event-status=running]:before:mr-[5px] data-[event-status=running]:before:mb-[2px] data-[event-status=running]:before:ml-0',
  "data-[event-status=running]:before:rounded-full data-[event-status=running]:before:bg-status-active data-[event-status=running]:before:content-['']",
  'data-[event-status=running]:before:animate-[sa-active_2.2s_ease-in-out_infinite] motion-reduce:before:!animate-none',
);
