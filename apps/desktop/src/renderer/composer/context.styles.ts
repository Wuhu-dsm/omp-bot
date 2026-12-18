/** 上下文用量浮层、分布格图与脱敏条目预览的 Tailwind v4 静态样式集合。 */
import type { Segment } from './context-map';
import { cpMenuButtonClass } from './composer.styles';

/** 触发器 20px 环形进度表。 */
export const cpMeterClass = 'cp-meter w-[20px] h-[20px] -rotate-90';

/** 环形进度表背景轨道圆弧。 */
export const cpMeterTrackClass = 'fill-none [stroke:var(--cp-rim)] [stroke-width:2.7]';

/** 环形进度表已用比例圆弧。 */
export const cpMeterFillClass = 'fill-none stroke-ink-secondary [stroke-width:2.7]';

/** 上下文浮层无快照时的宽度。 */
export const cpContextNarrowClass = 'w-[min(376px,100vw_-_20px)]';

/** 上下文浮层有快照时的展开宽度。 */
export const cpContextWideClass = 'has-snapshot w-[min(606px,100vw_-_20px)]';

/** 上下文统计滚动区域。 */
export const cpUsageClass =
  'cp-usage min-h-0 overflow-auto overscroll-contain [scrollbar-width:thin] text-ink-secondary tabular-nums select-text outline-none py-[10px] px-[12px]';

/** 窗口占比顶部摘要行。 */
export const cpWindowHeadClass = 'cp-window-head flex items-baseline justify-between gap-[8px] flex-wrap [@media(max-width:605px)]:gap-[4px]';

/** 窗口占比强调数值。 */
export const cpWindowHeadValueClass = 'text-ink font-semibold text-[16px]';

/** 中部格图与明细表并排容器，窄视口切换纵向堆叠。 */
export const cpDistributionClass =
  'cp-distribution flex items-center gap-[24px] py-[10px] my-[12px] border-y border-hairline [@media(max-width:605px)]:flex-col [@media(max-width:605px)]:gap-[12px]';

/** 16x16 窗口占用格图外框。 */
export const cpWindowMapClass = 'cp-window-map w-[240px] flex-none [@media(max-width:605px)]:w-[min(100%,208px)]';

/** 16 列格图网格。 */
export const cpCellsClass = 'cp-cells grid grid-cols-[repeat(16,1fr)]';

/** 单个格图单元（通过 `::before` 渲染圆角色块与悬停高光）。 */
export const cpCellClass = [
  "aspect-square p-[1.5px] before:content-[''] before:block before:h-full before:rounded-[2.5px] before:[background:var(--part)]",
  'data-[openable]:cursor-pointer data-[partial]:before:opacity-[0.6]',
  'data-[lit]:before:outline-1 data-[lit]:before:outline-ink-secondary data-[lit]:before:opacity-100',
].join(' ');

/** 格图下方提示说明。 */
export const cpCellHintClass = 'cp-cell-hint mt-[10px] text-center text-[var(--cp-muted)] text-[length:var(--text-xs)]';

/** 缓存命中率双列摘要区。 */
export const cpCacheClass =
  'cp-cache flex items-baseline justify-between gap-[8px] flex-wrap pb-[4px] [&>div:last-child]:text-right [@media(max-width:605px)]:[&>div:last-child]:text-left';

/** 缓存命中百分比数字。 */
export const cpCacheValueClass = 'text-ink font-semibold ml-[7px] text-[length:var(--text-md)]';

/** 缓存命中词元比值次级说明。 */
export const cpCacheSubClass = 'block text-[length:var(--text-xs)] text-[var(--cp-muted)]';

/** 浮层底部注释行（含压缩次数与交互引导）。 */
export const cpUsageFootClass = 'text-[length:var(--text-xs)] text-[var(--cp-muted)] mt-[7px] flex justify-between flex-wrap gap-y-0 gap-x-[8px]';

/** 无快照空态标题行。 */
export const cpUsageEmptyTitleClass = 'flex justify-between text-ink font-medium';

/** 上下文分类明细表。 */
export const cpUsageTableClass = 'flex-1 min-w-0 w-full border-collapse [font-size:inherit]';

/** 明细表表头单元格。 */
export const cpUsageThHeadClass =
  'text-right first:text-left font-normal pt-[3px] px-[4px] pb-[5px] [@media(max-width:605px)]:px-[2px] text-[var(--cp-muted)] text-[length:var(--text-xs)]';

/** 明细表主体分组，末行增加底间距。 */
export const cpUsageTbodyClass = '[&>tr:last-child>*]:pb-[8px]';

/** 明细表表尾分组（预留与剩余空间）。 */
export const cpUsageTfootClass = 'border-t border-hairline [&>tr:first-child>*]:pt-[8px]';

/** 明细表分类行，支持联动高亮与整行可点击。 */
export const cpUsageRowClass = 'relative data-[lit]:bg-hover data-[lit]:text-ink has-[button]:cursor-pointer';

/** 明细表分类名单元格，前置 9px 图例色块。 */
export const cpUsageRowThClass = [
  'text-left font-normal py-[3px] px-[4px] [@media(max-width:605px)]:px-[2px]',
  "before:content-[''] before:inline-block before:w-[9px] before:h-[9px] before:mr-[7px] before:rounded-[2.5px] before:[background:var(--part)]",
].join(' ');

/** 明细表词元数单元格。 */
export const cpUsageTokensTdClass = 'text-right font-normal py-[3px] px-[4px] [@media(max-width:605px)]:px-[2px] text-ink';

/** 明细表占比单元格。 */
export const cpUsageShareTdClass = 'text-right font-normal py-[3px] px-[4px] [@media(max-width:605px)]:px-[2px]';

/** 无分类明细时的整行提示单元格。 */
export const cpUsageEmptyTdClass = 'text-left font-normal py-[3px] px-[4px] [@media(max-width:605px)]:px-[2px]';

/** 明细表可预览分类行内按钮，通过 `::after` 扩展热区至整行。 */
export const cpUsageRowBtnClass = [
  'inline-flex items-center gap-[3px] min-h-0 w-auto p-0 align-top text-left text-inherit rounded-[6px]',
  'hover:bg-transparent focus-visible:bg-transparent focus-visible:outline-1 focus-visible:outline-border-control focus-visible:-outline-offset-1',
  "after:content-[''] after:absolute after:inset-0 [&_svg]:text-[var(--cp-muted)]",
  '[@media(max-width:605px)]:max-w-[calc(100%_-_16px)]',
].join(' ');

/** 各上下文分类对应的 `--part` 颜色变量。 */
export const cpSegmentColorClasses: Record<Segment['id'], string> = {
  used: '[--part:var(--prism-violet)]',
  'user-messages': '[--part:#528bf5]',
  'assistant-messages': '[--part:var(--prism-violet)]',
  'assistant-thinking': '[--part:#cf7dc6]',
  'tool-calls': '[--part:#f2784b]',
  'tool-output': '[--part:var(--status-attention)]',
  'built-in-tools': '[--part:#229cae]',
  'custom-tools': '[--part:var(--status-active)]',
  'system-prompt': '[--part:#778ba7]',
  'instruction-files': '[--part:var(--status-success)]',
  skills: '[--part:#b4a04f]',
  reserve: '[--stripe:color-mix(in_srgb,var(--ink-primary)_31%,transparent)] [--part:repeating-linear-gradient(135deg,var(--stripe)_0_2px,var(--surface-hover)_2px_4px)]',
  free: '[--part:color-mix(in_srgb,var(--ink-primary)_11%,transparent)]',
};

/** 脱敏分类预览容器：列表与正文独立滚动，头部常驻。 */
export const cpPreviewClass =
  'cp-preview flex flex-col max-h-[min(434px,calc(var(--radix-popover-content-available-height)_-_36px))]';

/** 预览顶栏（返回键 + 条目计数/词元估算）。 */
export const cpPreviewHeaderClass = 'flex justify-between items-center gap-[6px] border-b border-hairline pb-[8px] mb-[6px]';

/** 预览返回上一级按钮。 */
export const cpPreviewBackBtnClass = [
  'cp-context-back flex items-center w-auto -ml-[6px] py-[4px] px-[6px] min-h-[34px] gap-[4px]',
  'text-ink text-md font-semibold rounded-[9px] transition-[color,background-color] duration-[100ms]',
  'hover:bg-hover focus-visible:bg-hover focus-visible:outline-1 focus-visible:outline-border-control focus-visible:-outline-offset-1',
].join(' ');

/** 预览条目滚动列表。 */
export const cpPreviewListClass = 'cp-preview-list overflow-auto overscroll-contain min-h-0';

/** 预览条目行按钮。 */
export const cpPreviewEntryBtnClass = `${cpMenuButtonClass} gap-[10px] py-[10px] px-[6px] [&_svg]:text-[var(--cp-muted)] [&_svg]:text-xs [&_svg]:flex-none`;

/** 条目序号右对齐列。 */
export const cpPreviewIndexClass = 'cp-preview-index self-start w-[2ch] text-right text-[var(--cp-muted)] text-xs flex-none';

/** 条目主信息列。 */
export const cpPreviewItemClass = 'cp-preview-item min-w-0 flex-1';

/** 条目标题与词元估算首行。 */
export const cpPreviewItemHeadClass = 'flex justify-between gap-[8px]';

/** 条目粗体标题。 */
export const cpPreviewItemTitleClass = 'text-ink font-semibold whitespace-nowrap overflow-hidden text-ellipsis';

/** 条目词元估算次级文字。 */
export const cpPreviewEstimateClass = 'cp-preview-estimate text-[var(--cp-muted)] text-xs flex-none';

/** 条目最多两行的脱敏摘录。 */
export const cpPreviewExcerptClass = 'cp-preview-excerpt line-clamp-2 [overflow-wrap:anywhere] mt-[3px] text-ink-secondary';

/** 正文页顶部条目标题。 */
export const cpPreviewLabelClass = 'cp-preview-label block text-ink font-semibold whitespace-nowrap overflow-hidden text-ellipsis mt-[6px] mb-[10px]';

/** 条目正文滚动盒。 */
export const cpPreviewBodyClass = 'cp-preview-body overflow-auto overscroll-contain min-h-0 rounded-[8px] bg-hover focus:outline-none';

/** 条目脱敏原文等宽排版。 */
export const cpPreviewPreClass =
  'm-0 p-[12px] font-normal text-sm leading-[1.65] font-mono text-ink whitespace-pre-wrap [overflow-wrap:anywhere] [tab-size:2] select-text';

/** 预览内空态或错误居中段落。 */
export const cpPreviewMessageClass = 'p-[12px] m-0 text-center';

/** 预览分页加载更多按钮。 */
export const cpPreviewMoreBtnClass = `${cpMenuButtonClass} cp-preview-more p-[12px] m-0 text-center justify-center`;
