/** 工具分组、思考段、连续读取段与嵌套子工具的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';
import {
  DEMAND_SCROLLBAR_CLASS,
  STREAM_TEXT_SHADOW,
  TOOL_BTN_INTERACTIVE,
  TOOL_VARS,
} from './tool.styles';

/** 嵌套子工具缩进引导线容器。 */
export const NESTED_TOOLS_CLASS = 'nested-tools mt-[2px] mr-0 mb-[4px] ml-[10px] pl-[12px] border-l border-[var(--border-hairline)] min-w-0';

/** 嵌套子工具折叠按钮。 */
export const NESTED_TOGGLE_CLASS = cn(
  'nested-toggle inline-flex items-center gap-[4px] h-[24px] py-0 pr-[4px] pl-0 border-0 rounded-[5px]',
  'bg-transparent text-[var(--ink-muted)] text-[12px] leading-none cursor-pointer hover:text-[var(--ink-primary)]',
  '[&_svg]:[transition:transform_0.14s_ease] aria-[expanded=true]:[&_svg]:rotate-90',
);

/** 嵌套子工具列表容器。 */
export const NESTED_TOOLS_LIST_CLASS = 'nested-tools-list flex flex-col min-w-0';

/** 连续读取折叠段外壳。 */
export const READ_BUNDLE_CLASS = 'read-bundle min-w-0 -ms-[11px]';

/** 单次读取透明布局壳（保持子项焦点位置）。 */
export const READ_RUN_SINGLE_CLASS = 'read-run-single contents [&>.read-bundle-rows]:contents';

/** 连续读取折叠切换按钮。 */
export const READ_BUNDLE_TOGGLE_CLASS = cn(
  'read-bundle-toggle stream-toggle',
  TOOL_BTN_INTERACTIVE,
  'flex justify-start gap-[6px] min-w-0 max-w-full min-h-[var(--tool-row-height)] py-0 px-[5px] text-start text-[length:var(--text-sm)]',
  '[&>span]:min-w-0 [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap',
  '[&>:is(svg,strong)]:flex-none [&>strong]:text-[var(--status-error)] [&>strong]:font-medium',
  'motion-safe:[&>svg]:[transition:transform_0.18s_ease] motion-reduce:[&>svg]:transition-none',
  'aria-[expanded=true]:[&>svg:first-child]:transform-none aria-[expanded=true]:[&>.read-bundle-chevron]:rotate-90',
);

/** 连续读取展开子行容器。 */
export const READ_BUNDLE_ROWS_CLASS = 'read-bundle-rows [&:not(:empty)]:ms-[4px] [&:not(:empty)]:ps-[6px] [&:not(:empty)]:border-s [&:not(:empty)]:border-[var(--border-control)] [&>.tool-row]:min-w-0';

/** 活动标题与思考行共用的文字扫光样式。 */
const ACTIVE_SHIMMER_CLASS = cn(
  'playing:motion-safe:[&[data-active]>span]:[background-image:linear-gradient(105deg,var(--stream-secondary)_0%,var(--stream-secondary)_36%,var(--omp-shimmer-peak)_50%,var(--stream-secondary)_64%,var(--stream-secondary)_100%)]',
  'playing:motion-safe:[&[data-active]>span]:[background-position:100%_0] playing:motion-safe:[&[data-active]>span]:[background-size:260%_100%] playing:motion-safe:[&[data-active]>span]:[background-repeat:repeat-x]',
  'playing:motion-safe:[&[data-active]>span]:[-webkit-background-clip:text] playing:motion-safe:[&[data-active]>span]:bg-clip-text playing:motion-safe:[&[data-active]>span]:text-transparent',
  'playing:motion-safe:[&[data-active]>span]:[text-shadow:none] playing:motion-safe:[&[data-active]>span]:animate-[omp-title-shimmer_2.1s_linear_infinite]',
  'forced-colors:playing:[&[data-active]>span]:[background-image:none] forced-colors:playing:[&[data-active]>span]:text-[CanvasText] forced-colors:playing:[&[data-active]>span]:animate-none',
);

/** 工具分组容器。 */
export const MIXED_GROUP_CLASS = cn('mixed-group', TOOL_VARS, 'animate-none');

/** 工具组标题基础样式。 */
export const MIXED_TITLE_CLASS = cn(
  'mixed-title',
  STREAM_TEXT_SHADOW,
  ACTIVE_SHIMMER_CLASS,
  'flex items-center justify-start w-fit max-w-full h-[34px] py-0 px-[6px] -ml-[6px] gap-[6px]',
  'text-[14px] font-medium text-[var(--stream-secondary)] text-left',
  '[&>span]:flex-[0_1_auto] [&>span]:min-w-0 [&>span]:whitespace-nowrap [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:text-[14px] [&>span]:font-medium',
  '[&>time]:m-0 [&>time]:text-[var(--ink-muted)] [&>time]:text-[length:var(--text-sm)] [&>:is(time,svg)]:flex-none [&>:is(time,svg)]:whitespace-nowrap',
  '[&>svg]:ms-auto motion-safe:[&>svg]:[transition:transform_0.18s_ease] aria-[expanded=true]:[&>svg]:rotate-90',
);

/** 可展开的工具组标题按钮。 */
export const MIXED_TITLE_BTN_CLASS = cn(
  MIXED_TITLE_CLASS,
  'stream-toggle rounded-[var(--radius-sm)] select-none motion-safe:[transition:background-color_0.14s,color_0.14s]',
  'hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] hover:[&_time]:text-[var(--ink-primary)]',
  'focus-visible:bg-[var(--surface-hover)] focus-visible:text-[var(--ink-primary)] focus-visible:[&_time]:text-[var(--ink-primary)]',
  'focus-visible:outline-2 focus-visible:outline-[var(--stream-accent)] focus-visible:[&_span]:underline focus-visible:[&_span]:underline-offset-[3px]',
  'disabled:cursor-default disabled:[&_svg]:invisible',
);

/** 缓存保活轻量提示标签。 */
export const STREAM_WARMING_NOTE_CLASS = cn(
  'stream-warming-note flex-none inline-flex items-center gap-[5px] ms-[6px]',
  'text-[var(--ink-muted)] text-[12px] font-normal whitespace-nowrap',
  'before:content-[""] before:w-[5px] before:h-[5px] before:rounded-full before:bg-[var(--prism-violet)] before:opacity-[0.72]',
);

/** 工具组内列表容器。 */
export const MIXED_LIST_CLASS = cn(
  'mixed-list pl-[16px] [&>.tool-row]:min-w-0',
  '[&.has-read-bundles]:max-h-[max(var(--tool-row-height),round(down,40cqh,var(--tool-row-height)))]',
  '[&.has-read-bundles]:overflow-auto [&.has-read-bundles]:overscroll-x-contain',
  '[&.has-read-bundles.is-full]:[scroll-snap-type:none]',
  '[&.has-read-bundles:focus-visible]:outline [&.has-read-bundles:focus-visible]:outline-1',
  '[&.has-read-bundles:focus-visible]:outline-[var(--stream-accent)] [&.has-read-bundles:focus-visible]:-outline-offset-1',
  '[&.is-full>.read-run-single>.read-bundle-rows>.tool-row]:snap-start',
);

/** 工具组展开可滚动态。 */
export const MIXED_LIST_FULL_CLASS = cn(
  'is-full',
  DEMAND_SCROLLBAR_CLASS,
  'max-h-[max(var(--tool-row-height),round(down,40cqh,var(--tool-row-height)))] overflow-auto overscroll-x-contain [scroll-snap-type:y_mandatory]',
);

/** 思考段外层容器。 */
export const MIXED_THOUGHT_CLASS = cn(
  'mixed-thought',
  STREAM_TEXT_SHADOW,
  'text-[var(--ink-secondary)] text-[length:var(--text-base)] font-normal py-0 px-[16px] [overflow-wrap:anywhere] [&>div]:whitespace-pre-wrap',
);

/** 思考正文展开按钮（含摘要标题）。 */
export const STREAM_THINKING_TOGGLE_CLASS = cn(
  'stream-thinking stream-toggle',
  TOOL_BTN_INTERACTIVE,
  ACTIVE_SHIMMER_CLASS,
  'flex justify-start max-w-full min-h-[var(--tool-row-height)] gap-[7px] m-0 py-0 pr-[6px] pl-0 [font-size:inherit] leading-[1.55]',
  '[&>:is(span,time)]:[font-size:inherit] [&>:is(span,time)]:m-0',
  '[&>span]:min-w-0 [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap',
  '[&>:is(time,svg)]:flex-none motion-safe:[&>svg]:[transition:transform_0.18s_ease] aria-[expanded=true]:[&>svg]:rotate-90',
);

/** 仅展开完整标题时的轻量按钮。 */
export const STREAM_TITLE_TOGGLE_CLASS = cn(
  'stream-toggle',
  TOOL_BTN_INTERACTIVE,
  'justify-start min-h-[var(--tool-row-height)] gap-[6px] py-[4px] pr-[8px] pl-0 text-[length:var(--text-sm)] leading-[1.5]',
  'motion-safe:[&>svg]:[transition:transform_0.18s_ease] aria-[expanded=true]:[&>svg]:rotate-90',
);

/** 思考中三色棱镜跳动圆点。 */
export const OMP_THINK_DOTS_CLASS = cn(
  'omp-think-dots inline-flex items-center flex-none gap-[4px] not-italic',
  '[&_i]:w-[5px] [&_i]:h-[5px] [&_i]:rounded-full [&_i]:text-[var(--prism-violet)] [&_i]:bg-current',
  '[&_i:nth-child(2)]:text-[var(--prism-pink)] [&_i:nth-child(3)]:text-[var(--prism-cyan)]',
  'dark:[&_i]:shadow-[0_0_7px_color-mix(in_srgb,currentColor_52%,transparent)]',
  'playing:motion-safe:[&_i]:animate-[omp-dot-bounce_1.2s_ease-in-out_infinite]',
  'playing:motion-safe:[&_i:nth-child(2)]:[animation-delay:0.16s]',
  'playing:motion-safe:[&_i:nth-child(3)]:[animation-delay:0.32s]',
);

/** 思考正文独立滚动容器。 */
export const STREAM_THOUGHT_CLASS = cn(
  'stream-thought',
  DEMAND_SCROLLBAR_CLASS,
  'max-h-[min(8lh,30cqh)] overflow-y-auto overscroll-y-contain [overflow-anchor:none]',
);
