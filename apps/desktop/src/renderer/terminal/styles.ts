/** 终端抽屉、只读后台服务输出与概览服务入口的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';

/** 右侧多标签终端抽屉外壳（固定宽度与双主题变量，严格 containment 防止 CLS）。 */
export const TERM_DRAWER_CLASS = cn(
  'sa-workspace-drawer term-drawer',
  'flex flex-col flex-[0_0_clamp(400px,46%,640px)]! min-h-0 min-w-0',
  'border-l border-[var(--sa-line,var(--border-hairline))] text-ink font-sans text-[13px] leading-[1.5] z-[3]',
  'animate-[sa-enter_180ms_ease-out_both] motion-reduce:animate-none!',
  '[.sa-workspace[data-workspace-layout="narrow"]>&]:absolute [.sa-workspace[data-workspace-layout="narrow"]>&]:inset-0',
  '[.sa-workspace[data-workspace-layout="narrow"]>&]:w-auto [.sa-workspace[data-workspace-layout="narrow"]>&]:border-l-0',
  'data-[expanded=true]:absolute data-[expanded=true]:inset-0 data-[expanded=true]:w-auto data-[expanded=true]:border-l-0',
  '[--term-bg:#08090c] [--term-bar-bg:var(--surface-sidebar,var(--surface-canvas))] [--term-sub-bg:var(--surface-popover)]',
  '[--term-blue:#63b3ff] [--term-blue-tint:rgb(99_179_255/14%)]',
  '[--term-green:#34d399] [--term-green-tint:rgb(52_211_153/14%)]',
  '[--term-danger-tint:rgb(248_113_113/14%)]',
  'light:[--term-bg:#f9fafc] light:[--term-blue:#0284c7] light:[--term-blue-tint:rgb(2_132_199/11%)]',
  'light:[--term-green:#059669] light:[--term-green-tint:rgb(5_150_105/11%)] light:[--term-danger-tint:rgb(220_38_38/11%)]',
  '[html[data-bg][data-theme]_&]:[--term-bg:var(--theme-term-bg,var(--surface-chrome))]',
  '[html[data-bg][data-theme]_&]:[--term-bar-bg:color-mix(in_srgb,var(--surface-chrome)_58%,transparent)]',
  '[html[data-bg][data-theme]_&]:[--term-sub-bg:color-mix(in_srgb,var(--surface-popover)_52%,transparent)]',
  '[html[data-bg][data-theme]_&]:backdrop-blur-[8px] [html[data-bg][data-theme]_&]:backdrop-saturate-[126%]',
  '[html[data-bg][data-theme]_&]:[&_:is(.term-xterm-host,.term-xterm-host_.xterm-viewport,.term-pane)]:bg-transparent!',
  'bg-[var(--term-bg)]! [contain:layout_style]',
);

/** 40px 固定高度多标签顶栏。 */
export const TERM_TABBAR_CLASS = cn(
  'term-tabbar flex items-center gap-[4px] h-[40px] flex-[0_0_40px] px-[8px]',
  'border-b border-hairline bg-[var(--term-bar-bg)] [contain:layout_style]',
);

/** 横向可滚动标签列表（隐藏滚动条并保留两端渐隐遮罩）。 */
export const TERM_TABS_CLASS = cn(
  'term-tabs flex items-center gap-[3px] flex-auto min-w-0 overflow-x-auto',
  '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
  '[mask-image:linear-gradient(90deg,transparent_0,#000_6px,#000_calc(100%_-_10px),transparent_100%)]',
);

/** 单个终端标签基础样式。 */
export const TERM_TAB_BASE_CLASS = cn(
  'term-tab inline-flex items-center gap-[5px] h-[28px] max-w-[172px] pr-[7px] pl-[8px] rounded-[7px]',
  'text-[12px] whitespace-nowrap flex-none cursor-pointer select-none',
  'focus-visible:outline-2 focus-visible:outline-[var(--sa-link,var(--term-blue))] focus-visible:-outline-offset-2',
);

/** 未激活终端标签态。 */
export const TERM_TAB_IDLE_CLASS = 'text-ink-secondary hover:bg-hover hover:text-ink';

/** 当前激活终端标签态。 */
export const TERM_TAB_ACTIVE_CLASS = 'is-active bg-selected text-ink font-[540]';

/** 标签前缀终端符号 `>_`。 */
export const TERM_TAB_GLYPH_CLASS = 'term-tab-glyph flex-none font-mono text-[11px] opacity-[0.72]';

/** 标签标题单行截断文本。 */
export const TERM_TAB_LABEL_CLASS = 'term-tab-label min-w-0 overflow-hidden text-ellipsis';

const TERM_TAB_BADGE_BASE = 'term-tab-badge flex-none px-[5px] rounded-[4px] text-[10px] leading-[1.5] font-[540]';

/** 代理交互 PTY 标签徽标。 */
export const TERM_TAB_BADGE_PTY_CLASS = cn(TERM_TAB_BADGE_BASE, 'is-pty bg-[var(--term-blue-tint)] text-[var(--term-blue)]');

/** 后台服务只读标签徽标。 */
export const TERM_TAB_BADGE_SERVICE_CLASS = cn(TERM_TAB_BADGE_BASE, 'is-service bg-[var(--term-green-tint)] text-[var(--term-green)]');

/** 标签内部关闭按钮。 */
export const TERM_TAB_CLOSE_CLASS = cn(
  'term-tab-close flex-none inline-grid place-items-center w-[18px] h-[18px] p-0 rounded-[4px]',
  'text-ink-muted hover:bg-hover hover:text-ink',
);

/** 顶栏通用图标按钮（新建、放大、收起）。 */
export const TERM_ICON_BTN_CLASS = cn(
  'term-icon-btn flex-none inline-grid place-items-center w-[28px] h-[28px] p-0 rounded-[7px]',
  'text-ink-secondary hover:bg-hover hover:text-ink',
);

/** 顶栏右侧操作按钮容器。 */
export const TERM_BAR_RIGHT_CLASS = 'term-bar-right flex items-center gap-[2px] flex-none';

/** 交互终端主体面板容器。 */
export const TERM_BODY_PANE_CLASS = 'term-body-pane flex flex-col flex-[1_1_0] min-h-0 min-w-0';

/** 后台服务只读主体面板容器。 */
export const TERM_SERVICE_PANE_CLASS = 'term-service-pane flex flex-col flex-[1_1_0] min-h-0 min-w-0';

/** 34px 固定高度副栏。 */
export const TERM_SUBBAR_CLASS = cn(
  'term-subbar flex items-center justify-between gap-[10px] h-[34px] flex-[0_0_34px] px-[12px]',
  'border-b border-hairline bg-[var(--term-sub-bg)] text-[12px] text-ink-secondary [contain:layout_style]',
);

/** 副栏左侧标题与路径组合容器。 */
export const TERM_SUB_LEFT_CLASS = 'term-sub-left flex items-center gap-[8px] min-w-0';

/** 副栏标题文本。 */
export const TERM_SUB_TITLE_CLASS = 'term-sub-title flex-none font-[560] text-ink whitespace-nowrap';

/** 副栏工作目录单行截断路径。 */
export const TERM_SUB_PATH_CLASS = 'term-sub-path min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[11.5px] text-ink-muted';

/** 运行状态语义胶囊。 */
export const TERM_PILL_CLASS = cn(
  'term-pill flex-none py-[1px] px-[7px] rounded-[5px] text-[11px] bg-selected text-ink-secondary tabular-nums',
  'data-[state=running]:bg-[var(--term-blue-tint)] data-[state=running]:text-[var(--term-blue)]',
  'data-[state=aborted]:bg-[var(--term-danger-tint)] data-[state=aborted]:text-status-error',
  'data-[state=timed_out]:bg-[var(--term-danger-tint)] data-[state=timed_out]:text-status-error',
);

/** 危险操作按钮（终止命令 / 停止服务）。 */
export const TERM_DANGER_BTN_CLASS = cn(
  'term-danger-btn flex-none inline-flex items-center gap-[5px] h-[24px] px-[9px] rounded-[6px] text-[12px]',
  'bg-[var(--term-danger-tint)] text-status-error enabled:hover:brightness-[1.08]',
);

/** 34px 固定高度命令条（代理 PTY 与后台服务共用）。 */
export const TERM_CMDBAR_CLASS = cn(
  'term-cmdbar flex items-center justify-between gap-[8px] h-[34px] flex-[0_0_34px] px-[12px]',
  'border-b border-hairline bg-[var(--term-bg)] font-mono text-[12px] [contain:layout_style]',
  '[&_code]:min-w-0 [&_code]:overflow-hidden [&_code]:text-ellipsis [&_code]:whitespace-nowrap',
);

/** 命令条复制按钮。 */
export const TERM_COPY_BTN_CLASS = cn(
  'term-copy-btn flex-none inline-flex items-center gap-[4px] h-[24px] px-[7px] rounded-[6px]',
  'font-sans text-[11.5px] text-ink-secondary hover:bg-hover hover:text-ink',
);

/** 真交互 xterm.js 视口宿主容器（strict containment 杜绝布局偏移）。 */
export const TERM_XTERM_HOST_CLASS = cn(
  'term-xterm-host flex-[1_1_0] min-h-0 min-w-0 py-[8px] px-[10px] overflow-hidden bg-[var(--term-bg)] [contain:strict]',
  '[&_.xterm]:h-full [&_.xterm-viewport]:[scrollbar-width:thin] [&_.xterm-viewport]:[scrollbar-color:var(--border-control)_transparent]',
);

/** 后台服务只读日志流滚动容器。 */
export const TERM_SERVICE_LOG_CLASS = cn(
  'term-service-log flex-[1_1_0] min-h-0 overflow-auto overscroll-contain py-[10px] px-[12px]',
  'bg-[var(--term-bg)] font-mono text-[12.5px] leading-[1.58]',
  '[scrollbar-width:thin] [scrollbar-color:var(--border-control)_transparent]',
);

/** 日志单行网格布局（行号 + 正文）。 */
export const TERM_LOG_ROW_CLASS = 'term-log-row grid grid-cols-[32px_minmax(0,1fr)] gap-[8px]';

/** 日志行号列。 */
export const TERM_LOG_LN_CLASS = 'term-log-ln text-ink-muted text-right select-none tabular-nums';

/** 日志正文列。 */
export const TERM_LOG_TEXT_CLASS = 'term-log-text whitespace-pre-wrap break-all text-ink';

/** 日志状态提示文本。 */
export const TERM_LOG_NOTE_CLASS = 'term-log-note my-[6px] font-sans text-[12px] text-ink-muted';

/** 30px 固定高度底栏说明条。 */
export const TERM_FOOTBAR_CLASS = cn(
  'term-footbar flex items-center h-[30px] flex-[0_0_30px] px-[12px]',
  'border-t border-hairline bg-[var(--term-sub-bg)] text-[11.5px] text-ink-muted',
);

/** 空态占位容器。 */
export const TERM_EMPTY_CLASS = 'term-empty flex flex-col items-center justify-center gap-[10px] flex-1 text-ink-muted text-[13px]';

/** 空态新建终端按钮。 */
export const TERM_EMPTY_BTN_CLASS = cn(
  'term-empty-btn inline-flex items-center gap-[6px] py-[6px] px-[12px] rounded-[8px]',
  'bg-selected text-ink text-[12.5px] hover:bg-hover',
);

/** 概览内「终端」新建入口按钮。 */
export const OVERVIEW_ROSTER_BTN_CLASS = cn(
  'overview-roster flex items-center gap-[7px] w-full min-w-0 min-h-[32px] rounded-[7px] py-[4px] px-[8px]',
  'text-inherit [font:inherit] font-semibold text-start cursor-pointer hover:bg-hover [&>svg]:flex-none',
  'focus-visible:outline-2 focus-visible:outline-[var(--sa-link,var(--prism-violet))] focus-visible:-outline-offset-2',
);

/** 概览内数字计数胶囊。 */
export const OVERVIEW_COUNT_CLASS = cn(
  'overview-count flex-none rounded-full px-[6px] text-ink-secondary bg-hover',
  'font-sans font-normal text-[11px] leading-[1.5] tabular-nums',
);

/** 概览内后台服务区块头。 */
export const OVERVIEW_SERVICES_HEAD_CLASS = 'overview-services-head flex items-center gap-[6px] py-[4px] px-[8px] text-[11.5px] font-semibold text-ink-secondary';

/** 概览内后台服务列表容器。 */
export const OVERVIEW_SERVICES_LIST_CLASS = 'overview-services-list list-none m-0 pt-0 px-[2px] pb-[2px] flex flex-col gap-[4px]';

/** 概览内单个后台服务行。 */
export const OVERVIEW_SERVICE_ROW_CLASS = cn(
  'overview-service-row flex items-center gap-[6px] py-[4px] px-[6px] rounded-[8px]',
  'border border-hairline bg-canvas hover:bg-hover',
);

/** 概览内打开后台服务只读输出的按钮。 */
export const OVERVIEW_SERVICE_OPEN_CLASS = cn(
  'overview-service-open flex-1 min-w-0 flex items-center gap-[7px] text-left text-[12px] text-ink',
  '[&>span:last-child]:overflow-hidden [&>span:last-child]:text-ellipsis [&>span:last-child]:whitespace-nowrap',
);

/** 概览内服务前缀终端符号。 */
export const OVERVIEW_SERVICE_GLYPH_CLASS = 'overview-service-glyph flex-none font-mono text-[11px] text-ink-secondary';

/** 概览内停止后台服务图标按钮。 */
export const OVERVIEW_SERVICE_STOP_CLASS = cn(
  'overview-service-stop flex-none inline-grid place-items-center w-[24px] h-[24px] rounded-full text-ink-secondary',
  'hover:bg-[rgb(248_113_113/14%)] hover:text-status-error',
);

/** 停止后台服务二次确认弹窗遮罩层。 */
export const TERM_CONFIRM_OVERLAY_CLASS = 'sa-confirm-overlay fixed z-[210] inset-0 bg-[rgb(0_0_0/45%)]';

/** 停止后台服务二次确认弹窗主体。 */
export const TERM_CONFIRM_CONTENT_CLASS = cn(
  'sa-confirm fixed z-[211] top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2',
  'w-[min(400px,calc(100vw_-_24px))] box-border p-[18px]',
  'border border-border-popover shadow-ui-popover rounded-[13px]',
  'bg-popover text-ink font-sans text-[14px] leading-[1.55]',
  '[&_p]:m-0 [&_p]:text-ink-secondary [&_p]:[overflow-wrap:anywhere]',
  '[&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-[var(--sa-link,var(--prism-violet))] [&_button:focus-visible]:-outline-offset-2',
);

/** 停止后台服务二次确认弹窗标题。 */
export const TERM_CONFIRM_TITLE_CLASS = 'term-confirm-title flex items-center gap-[7px] text-[16px] mt-0 mb-[7px]';

/** 二次确认弹窗底部操作栏。 */
export const TERM_CONFIRM_ACTIONS_CLASS = 'sa-confirm-actions flex flex-wrap justify-end gap-[6px] mt-[14px]';

/** 二次确认弹窗取消按钮。 */
export const TERM_CONFIRM_CANCEL_CLASS = 'py-[5px] px-[10px] rounded-[7px] text-inherit [font:inherit] enabled:hover:bg-hover disabled:opacity-55';

/** 二次确认弹窗危险确认按钮。 */
export const TERM_CONFIRM_DANGER_CLASS = cn(
  'sa-confirm-danger py-[5px] px-[10px] rounded-[7px] [font:inherit]',
  'text-status-error bg-[color-mix(in_srgb,var(--status-error)_10%,transparent)]',
  'enabled:hover:bg-hover disabled:opacity-55',
);
