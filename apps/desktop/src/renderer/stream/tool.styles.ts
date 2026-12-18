/** 工具调用行、工具分组、终端输出、读取行、读取段与嵌套子工具的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';
import { TOOL_SYNTAX_CLASS } from './preview.styles';

/** 对话流工具与分组共享的 CSS 变量。 */
export const TOOL_VARS = cn(
  '[--stream-mono:"JetBrains_Mono","Cascadia_Code",Consolas,"Microsoft_YaHei_UI",monospace]',
  '[--stream-secondary:color-mix(in_srgb,var(--ink-secondary)_72%,var(--ink-muted))]',
  '[--stream-accent:color-mix(in_srgb,var(--prism-violet)_73%,var(--ink-primary))]',
  '[--stream-shadow:0_1px_2px_rgb(0_0_0/3%),0_9px_26px_-10px_rgb(26_30_49/11%)]',
  'dark:[--stream-shadow:0_6px_24px_-8px_rgb(0_0_0/35%)]',
  '[--tool-row-height:34px]',
  '[--omp-tool-ok:#16a34a] dark:[--omp-tool-ok:#4ade80]',
  '[--omp-shimmer-peak:var(--ink-faint)] dark:[--omp-shimmer-peak:var(--ink-primary)]',
  '[--tool-good:var(--omp-tool-ok)]',
  '[--tool-bad:color-mix(in_srgb,var(--status-error)_90%,var(--ink-primary))]',
  '[--tool-accent:color-mix(in_srgb,var(--prism-violet)_78%,var(--ink-primary))]',
  '[--tool-blue:#326ec5] dark:[--tool-blue:#80b5ff]',
  '[--tool-green:#00886e] dark:[--tool-green:#54d8b2]',
);

/** Bash 工具行专属 ANSI 16 色双主题变量与滚动边距。 */
export const BASH_ANSI_VARS = cn(
  'scroll-my-[14px]',
  '[--ansi-0:#25262e] [--ansi-1:#ba3446] [--ansi-2:#08764f] [--ansi-3:#925a0c]',
  '[--ansi-4:var(--tool-blue)] [--ansi-5:#7651b6] [--ansi-6:#126b81] [--ansi-7:#474952]',
  '[--ansi-8:#6a6e7a] [--ansi-9:#d42a47] [--ansi-10:#008359] [--ansi-11:#a46208]',
  '[--ansi-12:#315ec9] [--ansi-13:#8a4ac6] [--ansi-14:#037b86] [--ansi-15:#17171d]',
  'dark:[--ansi-0:#90949e] dark:[--ansi-1:#fb8590] dark:[--ansi-2:#60d6a3] dark:[--ansi-3:#e4bd76]',
  'dark:[--ansi-4:var(--tool-blue)] dark:[--ansi-5:#bf9cfb] dark:[--ansi-6:#75c4dc] dark:[--ansi-7:#d3d6e0]',
  'dark:[--ansi-8:#989aa8] dark:[--ansi-9:#ff718b] dark:[--ansi-10:#6de9b0] dark:[--ansi-11:#ffda8b]',
  'dark:[--ansi-12:#92bdff] dark:[--ansi-13:#d6b2ff] dark:[--ansi-14:#8ce3ef] dark:[--ansi-15:#fafafd]',
);

/** 对话区浮于像素背景之上的双主题文字阴影，提升可读性。 */
export const STREAM_TEXT_SHADOW = cn(
  'dark:[text-shadow:0_0_2px_#06070b,0_1px_4px_#06070b,0_1px_10px_rgb(6_7_11/72%)]',
  'light:[text-shadow:0_0_2px_rgb(255_255_255/92%),0_1px_6px_rgb(255_255_255/88%)]',
  '[html[data-bg="gameboy"][data-theme="light"]_&]:[text-shadow:0_0_2px_rgb(235_242_220/92%),0_1px_5px_rgb(235_242_220/88%)]',
);

/** 按需显隐 8px 内部滚动条（工具组、思考区、终端输出共用）。 */
export const DEMAND_SCROLLBAR_CLASS = cn(
  '[scrollbar-width:auto] [scrollbar-color:auto]',
  '[&::-webkit-scrollbar]:w-[8px] [&::-webkit-scrollbar]:h-[8px]',
  '[&::-webkit-scrollbar-track]:bg-transparent',
  '[&::-webkit-scrollbar-thumb]:bg-transparent [&::-webkit-scrollbar-thumb]:border-2 [&::-webkit-scrollbar-thumb]:border-transparent [&::-webkit-scrollbar-thumb]:rounded-[99px] [&::-webkit-scrollbar-thumb]:bg-clip-padding',
  '[&:is([data-scrolling=true],[data-scrollbar-hover=true])::-webkit-scrollbar-thumb]:bg-[var(--rule-strong)]',
  '[&:is([data-scrolling=true],[data-scrollbar-hover=true])::-webkit-scrollbar-thumb:hover]:bg-[var(--fg-faint)]',
  '[&::-webkit-scrollbar-thumb:active]:bg-[var(--ink-secondary)]',
);

/** 对话流内可交互按钮的通用悬停与过渡基线。 */
export const TOOL_BTN_INTERACTIVE = cn(
  'inline-flex items-center justify-center rounded-[9px] text-[var(--stream-secondary)] tabular-nums select-none',
  'motion-safe:[transition:background-color_0.14s,color_0.14s]',
  'hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]',
  'focus-visible:bg-[var(--surface-hover)] focus-visible:text-[var(--ink-primary)]',
);

/** 单条工具调用外层容器（含运行态扫光、脉冲、报错着色与定位高亮）。 */
export const TOOL_ROW_CLASS = cn(
  'tool-row stream-fold',
  TOOL_VARS,
  STREAM_TEXT_SHADOW,
  'grid grid-rows-[1fr] opacity-100 min-w-0 text-[length:var(--text-base)] font-normal leading-[1.55] text-[var(--stream-secondary)]',
  '[&[inert]]:grid-rows-[0fr] [&[inert]]:opacity-0 [&>div]:min-h-0 [&>div]:overflow-hidden',
  'motion-safe:[transition:grid-template-rows_0.2s_ease,opacity_0.14s_ease]',
  '[.mixed-list.is-full>&]:snap-start [.mixed-list.is-full>&]:scroll-my-0',
  '[&_button]:[font-size:inherit] [&_button]:[line-height:inherit]',
  '[&[data-located=true]]:rounded-[8px] [&[data-located=true]]:bg-[color-mix(in_srgb,var(--prism-violet)_10%,transparent)]',
  '[&[data-located=true]]:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--prism-violet)_42%,transparent)]',
  '[&[data-located=true]]:[transition:background-color_0.25s_ease,box-shadow_0.25s_ease]',
  '[&[data-state=running]_.tool-activity]:inline-block',
  '[&[data-state=running]_.tool-verb]:bg-none [&[data-state=running]_.tool-verb]:text-[var(--ink-primary)] [&[data-state=running]_.tool-verb]:animate-none',
  '[&[data-state=running]_.tool-title]:text-[var(--ink-primary)]',
  '[&[data-state=running]_:is(.tool-file,.tool-summary)]:bg-transparent',
  'playing:motion-safe:[&[data-state=running]_.tool-activity]:animate-[omp-tool-pulse_1.3s_ease-in-out_infinite]',
  'playing:motion-safe:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:[background-image:linear-gradient(105deg,transparent_36%,color-mix(in_srgb,var(--prism-cyan)_62%,var(--ink-primary))_46%,color-mix(in_srgb,var(--prism-violet)_58%,var(--ink-primary))_51%,color-mix(in_srgb,var(--prism-pink)_50%,var(--ink-primary))_56%,transparent_64%)]',
  'playing:motion-safe:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:[background-position:100%_0]',
  'playing:motion-safe:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:[background-size:260%_100%]',
  'playing:motion-safe:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:[background-repeat:no-repeat]',
  'playing:motion-safe:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:[background-color:var(--ink-primary)]',
  'playing:motion-safe:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:[-webkit-background-clip:text]',
  'playing:motion-safe:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:bg-clip-text',
  'playing:motion-safe:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:text-transparent',
  'playing:motion-safe:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:[text-shadow:none]',
  'playing:motion-safe:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:animate-[omp-tool-sweep_1.65s_linear_infinite]',
  'motion-safe:[&:has(.tool-target,.tool-title)_.tool-verb]:[--sweep-end:-100%]',
  'motion-safe:[&:has(.tool-verb)_:is(.tool-target,.tool-title)]:[--sweep-start:200%]',
  'forced-colors:playing:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:[background-image:none]',
  'forced-colors:playing:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:[background-color:transparent]',
  'forced-colors:playing:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:text-[CanvasText]',
  'forced-colors:playing:[&[data-state=running]_:is(.tool-verb,.tool-target,.tool-title)]:animate-none',
  '[&[data-state=error]_.tool-exit]:text-[var(--tool-bad)]',
  '[&[data-state=error]_.tool-file-row_.tool-verb]:text-[var(--tool-bad)]',
  '[&[data-state=error]_.tool-file-row>.tool-lead-icon]:text-[var(--tool-bad)]',
  '[&[data-state=error]_.tool-summary>.tool-lead-icon]:text-[var(--tool-bad)]',
  '[&[data-state=error]_.tool-summary_.tool-verb]:text-[var(--tool-bad)]',
  '[&[data-state=error]_.tool-read_:is(.tool-mark,.tool-verb,.tool-range)]:text-[var(--tool-bad)]',
  '[&[data-state=unfinished]_.tool-exit]:text-[var(--stream-secondary)]',
  '[&[data-state=done]_.tool-read[data-source=file]_.tool-name]:text-[color-mix(in_srgb,var(--prism-pink)_50%,var(--ink-primary))]',
);

/** 文件操作行（读/写/改）。 */
export const TOOL_FILE_ROW_CLASS = 'tool-file-row flex items-center min-w-0 min-h-[var(--tool-row-height)] border-0 ps-0 pe-[3px]';

/** 行首语义图标。 */
export const TOOL_LEAD_ICON_CLASS = 'tool-lead-icon flex-none text-[var(--tool-accent)] mr-0 transform-none';

/** 文件行动作词。 */
export const TOOL_FILE_VERB_CLASS = 'tool-verb flex-none whitespace-nowrap pl-0 mr-[3px] leading-[34px]';

/** 读取行动作词（零外边距）。 */
export const TOOL_READ_VERB_CLASS = 'tool-verb flex-none whitespace-nowrap pl-0 m-0 leading-[34px]';

/** 摘要行动作词。 */
export const TOOL_SUMMARY_VERB_CLASS = 'tool-verb flex-none whitespace-nowrap pl-0';

/** 写入/编辑文件按钮。 */
export const TOOL_FILE_MUTATION_CLASS = cn(
  'tool-file tool-mutation',
  TOOL_BTN_INTERACTIVE,
  'justify-start min-w-0 h-[30px] py-0 px-[5px] gap-0 text-[var(--ink-secondary)] font-medium',
  'aria-[current=true]:bg-[color-mix(in_srgb,var(--prism-violet)_12%,transparent)] aria-[current=true]:text-[var(--ink-primary)]',
  'disabled:cursor-default disabled:hover:text-[var(--ink-secondary)] disabled:hover:bg-transparent',
  'aria-[disabled=true]:cursor-default [&[aria-disabled=true]:hover:not(:focus-visible)]:bg-transparent',
  '[&_svg]:shrink-0 [&_.tool-mark]:text-[var(--tool-blue)] [&[data-language=json]_.tool-mark]:text-[var(--tool-green)]',
);

/** 读取文件/目标按钮。 */
export const TOOL_READ_BTN_CLASS = cn(
  'tool-file tool-read',
  TOOL_BTN_INTERACTIVE,
  'justify-start min-w-0 h-[34px] ps-0 pe-[5px] gap-[5px] text-[var(--ink-secondary)] font-normal',
  'aria-[current=true]:bg-[color-mix(in_srgb,var(--prism-violet)_12%,transparent)] aria-[current=true]:text-[var(--ink-primary)]',
  'aria-[disabled=true]:cursor-default [&[aria-disabled=true]:hover:not(:focus-visible)]:bg-transparent',
  '[&_svg]:shrink-0 [&_.tool-mark]:text-[var(--ink-secondary)] [&_.tool-mark]:shrink-0',
  '[&_.tool-name]:text-[var(--ink-primary)] [&_.tool-name]:m-0 [&_.tool-name]:font-medium',
  '[&[title]:focus-visible]:after:content-[attr(title)] [&[title]:focus-visible]:after:absolute',
  '[&[title]:focus-visible]:after:bottom-[10px] [&[title]:focus-visible]:after:left-[14px]',
  '[&[title]:focus-visible]:after:max-w-[90%] [&[title]:focus-visible]:after:z-[2]',
  '[&[title]:focus-visible]:after:bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] [&[title]:focus-visible]:after:text-[var(--ink-primary)]',
  '[&[title]:focus-visible]:after:py-[6px] [&[title]:focus-visible]:after:px-[10px]',
  '[&[title]:focus-visible]:after:shadow-[var(--shadow-popover)] [&[title]:focus-visible]:after:rounded-[9px]',
  '[&[title]:focus-visible]:after:text-[length:var(--text-xs)]',
);

/** 读取范围或补充说明文字。 */
export const TOOL_RANGE_CLASS = 'tool-range flex-[0_1_auto] min-w-0 max-w-[64%] overflow-hidden text-ellipsis whitespace-nowrap m-0 text-[0.94em] text-[var(--stream-secondary)] font-normal';

/** 文件/目标中段省略容器。 */
export const TOOL_TARGET_CLASS = cn(
  'tool-name tool-target inline-flex min-w-0 ml-[6px] overflow-hidden text-ellipsis whitespace-nowrap',
  '[&>span]:min-w-0 [&>span]:overflow-hidden [&>span]:text-ellipsis',
  '[&>:nth-child(2)]:flex-none [&>:nth-child(2)]:max-w-full',
);

/** 文件类型图标默认着色类。 */
export const FILE_MARK_CLASS = 'tool-mark text-[var(--tool-blue)]';

/** 运行中 6x6 发光脉冲点。 */
export const TOOL_ACTIVITY_CLASS = 'tool-activity hidden flex-none whitespace-nowrap w-[6px] h-[6px] mx-[6px] rounded-full border-0 bg-[var(--status-active)] shadow-[0_0_0_3px_var(--status-active-halo)] animate-none';

/** 文件行失败提示。 */
export const TOOL_PROBLEM_CLASS = cn(
  'tool-problem inline-flex items-center gap-[6px] min-w-0 ms-[4px] text-[length:var(--text-sm)] text-[var(--tool-bad)]',
  '[&>svg]:translate-y-px [&>span]:block [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap',
  '[@container_(max-width:500px)]:[&>span]:max-w-[12ch]',
);

/** 执行结果状态文案（成功 / 退出码 / 失败 / 未完成）。 */
export const TOOL_EXIT_CLASS = 'tool-exit flex-none whitespace-nowrap inline-flex items-center gap-[3px] ml-[2px] text-[length:var(--text-sm)] font-medium text-[var(--tool-good)] empty:hidden animate-none [&_svg]:[stroke-width:2] [&>svg]:translate-y-px';

/** 文件写入失败或无快照时的结果展开按钮。 */
export const TOOL_FILE_RESULT_BTN_CLASS = cn(
  'desktop-file-result',
  TOOL_BTN_INTERACTIVE,
  'flex-none h-[30px] gap-[6px] py-0 px-[4px]',
);

/** 带待审批/终端徽标的摘要行外框。 */
export const TOOL_SUMMARY_LINE_CLASS = 'tool-summary-line flex items-center gap-[8px] min-w-0';

/** 命令与通用工具摘要按钮。 */
export const TOOL_SUMMARY_CLASS = cn(
  'tool-summary group/summary',
  TOOL_BTN_INTERACTIVE,
  'justify-start w-full min-h-[var(--tool-row-height)] gap-[7px] py-0 pr-[6px] pl-0 border-0 text-left',
  '[&_svg]:shrink-0',
  '[.tool-summary-line>&]:flex-[0_1_auto] [.tool-summary-line>&]:w-auto [.tool-summary-line>&]:min-w-0',
);

/** 摘要行标题文字。 */
export const TOOL_TITLE_CLASS = 'tool-title overflow-hidden text-ellipsis whitespace-nowrap text-[var(--ink-secondary)] group-hover/summary:text-[var(--ink-primary)] group-focus-visible/summary:text-[var(--ink-primary)]';

/** 摘要行右侧展开箭头。 */
export const TOOL_CHEVRON_CLASS = cn(
  'tool-chevron flex-none text-inherit mr-0 -ml-[3px]',
  'motion-safe:[transition:transform_0.16s_ease]',
  'group-aria-[expanded=true]/summary:rotate-90',
);

/** 工具详情折叠动画容器。 */
export const TOOL_SLIDE_CLASS = cn(
  'tool-slide grid grid-rows-[1fr] opacity-100',
  '[&[inert]]:grid-rows-[0fr] [&[inert]]:opacity-0',
  '[&>div]:min-w-0 [&>div]:min-h-0 [&>div]:overflow-hidden',
  'motion-safe:[transition:grid-template-rows_0.2s_ease,opacity_0.16s_ease]',
  '[.mixed-list.is-full_&:not([inert])]:[block-size:calc-size(auto,round(up,size,var(--tool-row-height)))]',
);

/** 工具详情毛玻璃卡片容器。 */
export const TOOL_DETAIL_CLASS = cn(
  'tool-detail',
  TOOL_SYNTAX_CLASS,
  'mt-[4px] mb-[10px] mx-0 border border-[var(--border-control)] rounded-[var(--radius-md)] overflow-hidden text-[var(--ink-primary)] [text-shadow:none]',
  'dark:bg-[color-mix(in_srgb,var(--surface-popover)_28%,transparent)] dark:backdrop-blur-[24px]',
  'light:bg-[color-mix(in_srgb,#ffffff_32%,transparent)] light:backdrop-blur-[24px]',
  '[[data-tool=bash]_&]:rounded-[12px]',
  '[&_code]:[font:inherit]',
);

/** 工具详情顶部工具栏。 */
export const TOOL_TOOLBAR_CLASS = cn(
  'tool-toolbar flex items-center gap-[7px] pt-[5px] pr-[7px] pb-0 pl-[13px]',
  'text-[var(--stream-secondary)] text-[length:var(--text-xs)] bg-[color-mix(in_srgb,var(--surface-chrome)_32%,transparent)]',
  '[&_strong]:font-medium [&_time]:ml-auto [&_time]:whitespace-nowrap [&>svg]:text-[var(--tool-accent)]',
  '[&>span]:min-w-0 [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap',
  '[[data-tool=bash]_&]:pt-[6px] [[data-tool=bash]_&]:pr-[8px] [[data-tool=bash]_&]:pb-0 [[data-tool=bash]_&]:pl-[14px] [[data-tool=bash]_&]:gap-[8px]',
  '[[data-tool=bash]_&_strong]:text-[var(--ink-secondary)] [[data-tool=bash]_&>span]:[direction:rtl] [[data-tool=bash]_&>span]:text-left',
  '[@container_(max-width:510px)]:[[data-tool=bash]_&]:pl-[10px] [@container_(max-width:510px)]:[[data-tool=bash]_&]:gap-[5px]',
);

/** 工具详情复制/小图标按钮。 */
export const TOOL_ICON_BTN_CLASS = cn(
  'tool-icon',
  TOOL_BTN_INTERACTIVE,
  'flex-none p-0 w-[28px] h-[28px] rounded-[6px]',
  '[&[data-feedback=ok]]:text-[var(--tool-good)] [&[data-feedback=error]]:text-[var(--tool-bad)]',
);

/** 工具执行命令/参数输入区。 */
export const TOOL_INPUT_CLASS = cn(
  'tool-input m-0 pt-[8px] px-[14px] pb-[12px] max-h-[200px] overflow-auto',
  'whitespace-pre-wrap [overflow-wrap:anywhere] overscroll-x-contain [tab-size:2]',
  'font-normal text-[13px] leading-[1.6] font-[family-name:var(--stream-mono)] [font-variant-ligatures:none] bg-[color-mix(in_srgb,var(--surface-chrome)_32%,transparent)]',
  '[[data-tool=bash]_&]:pt-[4px] [[data-tool=bash]_&]:px-[16px] [[data-tool=bash]_&]:pb-[12px]',
  '[[data-tool=bash]_&]:text-[13.5px] [[data-tool=bash]_&]:leading-[21px]',
  '[[data-tool=bash]_&_code]:before:content-["$_"] [[data-tool=bash]_&_code]:before:text-[var(--tool-accent)]',
  '[[data-tool=bash]_&_code]:before:font-semibold [[data-tool=bash]_&_code]:before:select-none',
  '[@container_(max-width:510px)]:[[data-tool=bash]_&]:pl-[11px] [@container_(max-width:510px)]:[[data-tool=bash]_&]:text-[12.5px]',
);

/** 工具输出外包容器。 */
export const TOOL_OUTPUT_WRAP_CLASS = cn(
  'tool-output-wrap relative border-t border-[var(--border-control)]',
  '[&[data-more]]:after:content-[""] [&[data-more]]:after:absolute [&[data-more]]:after:bottom-0',
  '[&[data-more]]:after:left-0 [&[data-more]]:after:right-[10px] [&[data-more]]:after:h-[20px]',
  '[&[data-more]]:after:bg-[linear-gradient(transparent,color-mix(in_srgb,var(--surface-canvas)_42%,transparent))] [&[data-more]]:after:pointer-events-none',
);

/** 工具输出区基础样式（非 Bash）。 */
export const TOOL_OUTPUT_BASE_CLASS = cn(
  'tool-output',
  DEMAND_SCROLLBAR_CLASS,
  'm-0 max-h-[181px] pt-[11px] pr-[44px] pb-[11px] pl-[14px] overflow-auto',
  'whitespace-pre-wrap [overflow-wrap:anywhere] overscroll-x-contain [tab-size:2]',
  'font-normal text-[13px] leading-[1.6] font-[family-name:var(--stream-mono)] [font-variant-ligatures:none]',
);

/** Bash 终端输出区覆盖样式。 */
export const TOOL_OUTPUT_SHELL_CLASS = cn(
  'relative pt-[13px] pr-[42px] pb-[14px] pl-[16px] max-h-[min(324px,40vh)]',
  'text-[13px] leading-[21px] tracking-normal tabular-nums',
  'text-[color-mix(in_srgb,var(--ink-primary)_91%,var(--ink-secondary))]',
  'selection:bg-[color-mix(in_srgb,var(--prism-violet)_30%,transparent)]',
  '[&_*::selection]:bg-[color-mix(in_srgb,var(--prism-violet)_30%,transparent)]',
  '[@container_(max-width:510px)]:pl-[11px] [@container_(max-width:510px)]:pr-[36px] [@container_(max-width:510px)]:text-[12.5px]',
);

/** Bash 运行态尾光标样式。 */
export const TOOL_OUTPUT_SHELL_RUNNING_CLASS = cn(
  '[&:not(:has(.term-caret))]:after:content-[""] [&:not(:has(.term-caret))]:after:inline-block',
  '[&:not(:has(.term-caret))]:after:w-[7px] [&:not(:has(.term-caret))]:after:h-[15px]',
  '[&:not(:has(.term-caret))]:after:ml-[4px] [&:not(:has(.term-caret))]:after:rounded-[1px]',
  '[&:not(:has(.term-caret))]:after:bg-[var(--tool-accent)] [&:not(:has(.term-caret))]:after:align-[-2px]',
  '[&[data-next-line]:not(:has(.term-caret))]:after:block [&[data-next-line]:not(:has(.term-caret))]:after:my-[3px] [&[data-next-line]:not(:has(.term-caret))]:after:mx-0',
  'playing:motion-safe:after:animate-[term-cursor_1.05s_ease-in-out_infinite]',
);

/** 非 Bash 空输出文案色。 */
export const TOOL_OUTPUT_EMPTY_CLASS = 'is-empty text-[var(--ink-secondary)]';

/** Bash 已结束且无输出时的伪元素占位文案。 */
export const TOOL_OUTPUT_SHELL_EMPTY_DONE_CLASS = 'is-empty text-[var(--ink-secondary)] before:content-["无输出"] before:text-[var(--stream-secondary)]';

/** Bash 运行中且暂无输出时的伪元素占位文案。 */
export const TOOL_OUTPUT_SHELL_EMPTY_RUNNING_CLASS = 'is-empty text-[var(--ink-secondary)] before:content-["等待输出…"] before:text-[var(--stream-secondary)]';

/** 输出区复制按钮定位类。 */
export const TOOL_OUTPUT_COPY_CLASS = cn(TOOL_ICON_BTN_CLASS, 'absolute right-[8px] top-[7px]');

/** 输出区回到底部按钮样式。 */
export const TOOL_OUTPUT_DOWN_CLASS = cn(
  TOOL_ICON_BTN_CLASS,
  'term-down absolute top-auto bottom-[8px] right-[9px] z-[1] rounded-full',
  'border border-[var(--border-control)] shadow-[var(--stream-shadow)] bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)]',
);

/** 终端行内定位光标。 */
export const TERM_CARET_CLASS = cn(
  'term-caret hidden absolute mt-[3px] mr-0 mb-0 ml-0 opacity-[0.68]',
  '[[data-tool=bash][data-state=running]_&]:inline-block [[data-tool=bash][data-state=running]_&]:w-[7px]',
  '[[data-tool=bash][data-state=running]_&]:h-[15px] [[data-tool=bash][data-state=running]_&]:rounded-[1px]',
  '[[data-tool=bash][data-state=running]_&]:bg-[var(--tool-accent)] [[data-tool=bash][data-state=running]_&]:align-[-2px]',
  'playing:motion-safe:[[data-tool=bash][data-state=running]_&]:animate-[term-cursor_1.05s_ease-in-out_infinite]',
);

/** 审批联动徽标胶囊。 */
export const TOOL_APPROVAL_PILL_CLASS = cn(
  'tool-approval-pill flex-none inline-flex items-center h-[20px] py-0 px-[8px] rounded-full',
  'border border-[color-mix(in_srgb,var(--status-attention)_42%,transparent)]',
  'bg-[color-mix(in_srgb,var(--status-attention)_12%,transparent)] text-[var(--status-attention)]',
  'text-[11.5px] font-medium leading-none whitespace-nowrap cursor-pointer',
  '[transition:background-color_0.14s,border-color_0.14s,color_0.14s]',
  'hover:bg-[color-mix(in_srgb,var(--status-attention)_20%,transparent)]',
  '[&[data-active]]:border-[color-mix(in_srgb,var(--prism-violet)_52%,transparent)]',
  '[&[data-active]]:bg-[color-mix(in_srgb,var(--prism-violet)_16%,transparent)]',
  '[&[data-active]]:text-[var(--tool-accent,var(--prism-violet))]',
  'focus-visible:outline-2 focus-visible:outline-[var(--prism-violet)] focus-visible:outline-offset-[1px]',
);

/** 交互式 PTY 终端状态徽标组。 */
export const TOOL_PTY_BADGE_CLASS = 'tool-pty-badge inline-flex items-center gap-[6px] ms-[6px] flex-none';

/** 交互式 PTY 状态文字胶囊。 */
export const TOOL_PTY_PILL_CLASS = 'tool-pty-pill py-px px-[7px] rounded-full text-[11px] bg-[rgb(99_179_255/14%)] text-[#63b3ff] light:bg-[rgb(2_132_199/11%)] light:text-[#0284c7]';

/** 交互式 PTY 聚焦按钮。 */
export const TOOL_PTY_FOCUS_CLASS = 'tool-pty-focus py-[2px] px-[8px] rounded-[6px] text-[11.5px] bg-[var(--surface-selected)] text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]';

/** 生图状态标题行。 */
export const IMAGE_CAPTION_CLASS = 'image-caption flex items-center gap-[8px] min-h-[25px] text-[var(--stream-secondary)] text-[14px] [&_span]:text-[var(--ink-muted)] [&_span]:text-[length:var(--text-sm)] [&_span]:before:content-["·"] [&_span]:before:mr-[8px]';
