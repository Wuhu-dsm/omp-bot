/** 工作区文件树与 VS Code 风格预览器的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';
import { GLASS_CLEAR_INNER_CLASS } from '../lib/glass.styles';

/** 兼容独立文件抽屉的外壳样式。 */
export const FILE_DRAWER_CLASS = cn(
  'sa-workspace-drawer flex flex-col flex-[0_0_clamp(400px,46%,640px)] min-h-0 min-w-0 bg-transparent text-ink',
  'border-l border-hairline z-[3]',
  '[.sa-workspace[data-workspace-layout="narrow"]>&]:absolute [.sa-workspace[data-workspace-layout="narrow"]>&]:inset-0',
  'data-[expanded=true]:absolute data-[expanded=true]:inset-0 data-[expanded=true]:w-auto data-[expanded=true]:border-l-0',
);

/** 兼容独立抽屉顶栏。 */
export const FILE_HEADER_CLASS = 'flex items-center gap-2 h-10 px-3 border-b border-hairline [&_h2]:m-0 [&_h2]:text-[14px] [&_h2]:font-semibold [&_h2]:flex-1';

/** 顶栏小图标按钮。 */
export const FILE_ICON_CLASS = cn(
  'inline-grid place-items-center w-6 h-6 p-0 border-0 rounded-[6px] flex-none',
  'bg-transparent text-ink-secondary cursor-pointer hover:bg-hover hover:text-ink',
);

/** 左树右预览主分栏容器。 */
export const FILE_BODY_CLASS = cn('flex flex-1 min-h-0 min-w-0 overflow-hidden', GLASS_CLEAR_INNER_CLASS);

/** 左侧工作区目录树面板。 */
export const FILE_TREE_PANE_CLASS = cn(
  'file-tree-pane flex flex-col flex-[0_0_220px] min-w-[170px] max-w-[44%] min-h-0',
  'border-r border-hairline bg-transparent',
);

/** 目录树顶栏。 */
export const FILE_TREE_HEAD_CLASS = cn(
  'flex items-center gap-1 h-8 px-2 border-b border-hairline flex-none',
  'text-[11.5px] font-semibold uppercase tracking-[0.02em] text-ink-secondary select-none',
);

/** 目录树滚动列表区域。 */
export const FILE_TREE_SCROLL_CLASS = cn(
  'flex-1 min-h-0 overflow-auto overscroll-contain py-1 px-1 text-[12.5px] leading-[1.4]',
  '[scrollbar-width:thin] [scrollbar-color:var(--border-control)_transparent]',
);

/** 目录树单项按钮（含层级缩进引导线与选中态）。 */
export const FILE_TREE_ROW_CLASS = cn(
  'file-tree-row relative flex items-center gap-1 w-full h-[26px] pr-2 rounded-[5px] border-0',
  'bg-transparent text-ink text-left cursor-pointer select-none',
  'hover:bg-hover focus-visible:outline-2 focus-visible:outline-[var(--sa-link,var(--prism-violet))] focus-visible:-outline-offset-2',
);

/** 目录树选中行高亮。 */
export const FILE_TREE_ROW_SELECTED_CLASS = 'bg-selected text-ink font-medium';

/** 目录展开箭头容器。 */
export const FILE_TREE_CHEVRON_CLASS = cn(
  'inline-grid place-items-center w-3.5 h-3.5 flex-none text-ink-muted transition-transform duration-150',
);

/** 右侧 VS Code 风格文件预览容器。 */
export const FILE_PREVIEW_PANE_CLASS = cn('file-preview-pane flex flex-col flex-1 min-w-0 min-h-0 overflow-hidden', GLASS_CLEAR_INNER_CLASS);

/** 预览顶部编辑器信息条（面包屑 + 语言 + 格式切换 + 工具按钮）。 */
export const FILE_PREVIEW_BAR_CLASS = cn(
  'flex items-center gap-2 min-h-[34px] px-2.5 py-1 border-b border-hairline flex-none flex-wrap',
  'bg-transparent text-[12px]',
);

/** 路径面包屑容器。 */
export const FILE_BREADCRUMB_CLASS = 'flex items-center gap-1 flex-1 min-w-[120px] overflow-hidden text-ink-secondary';

/** 语言/大小元信息徽标。 */
export const FILE_META_PILL_CLASS = cn(
  'inline-flex items-center h-[20px] px-1.5 rounded-[5px] flex-none',
  'bg-hover text-ink-secondary text-[11px] font-medium tabular-nums',
);

/** 格式切换分段组（预览 / 源码 / 表格 / 格式化）。 */
export const FILE_SEG_GROUP_CLASS = cn(
  'inline-flex items-center p-[2px] rounded-[7px] bg-hover border border-hairline flex-none',
);

/** 格式切换分段按钮。 */
export const FILE_SEG_BTN_CLASS = cn(
  'h-[20px] px-2 rounded-[5px] border-0 text-[11.5px] font-medium cursor-pointer transition-colors',
  'bg-transparent text-ink-secondary hover:text-ink',
  'aria-[pressed=true]:bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] aria-[pressed=true]:text-ink aria-[pressed=true]:shadow-[0_1px_2px_rgba(0,0,0,0.12)]',
);

/** Markdown 富文本预览滚动画布。 */
export const FILE_MD_BODY_CLASS = cn(
  'flex-1 min-h-0 overflow-auto overscroll-contain px-6 py-5 bg-transparent',
  '[scrollbar-width:thin] [scrollbar-color:var(--border-control)_transparent]',
);

/** 图片与媒体预览居中画布（含透明棋盘格底纹容器）。 */
export const FILE_MEDIA_STAGE_CLASS = cn(
  'flex-1 min-h-0 overflow-auto flex flex-col items-center justify-center gap-3 p-6 bg-transparent',
);

/** 图片透明棋盘格画框。 */
export const FILE_IMAGE_FRAME_CLASS = cn(
  'max-w-full max-h-[calc(100%-32px)] p-2 rounded-[10px] border border-hairline overflow-hidden',
  'bg-[repeating-conic-gradient(color-mix(in_srgb,var(--ink-primary)_7%,transparent)_0%_25%,transparent_0%_50%)_0_0/16px_16px]',
  '[&_img]:block [&_img]:max-w-full [&_img]:max-h-[65vh] [&_img]:object-contain',
);

/** CSV/TSV 表格预览容器。 */
export const FILE_TABLE_WRAP_CLASS = cn(
  'flex-1 min-h-0 overflow-auto bg-transparent text-[12.5px] font-mono',
  '[&_table]:w-full [&_table]:border-collapse',
  '[&_th]:sticky [&_th]:top-0 [&_th]:z-[1] [&_th]:bg-[color-mix(in_srgb,var(--surface-popover)_42%,transparent)] [&_th]:text-ink [&_th]:font-semibold [&_th]:text-left',
  '[&_th]:px-3 [&_th]:py-1.5 [&_th]:border-b [&_th]:border-r [&_th]:border-hairline [&_th]:whitespace-nowrap',
  '[&_td]:px-3 [&_td]:py-1 [&_td]:border-b [&_td]:border-r [&_td]:border-hairline [&_td]:text-ink-secondary [&_td]:whitespace-nowrap',
  '[&_tr:hover_td]:bg-hover/60',
);

/** 未选文件或二进制/超大文件的居中提示卡。 */
export const FILE_EMPTY_STATE_CLASS = cn(
  'flex-1 min-h-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-ink-secondary text-[13px]',
  '[&_strong]:text-ink [&_strong]:font-semibold',
);
