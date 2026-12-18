/** 本轮底部文件改动卡（TurnDiffCard）的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';

/** 改动卡自包含变量，保证脱离旧原型样式表后浅深双主题增删行与图标色一致。 */
const TURN_DIFF_VARS = cn(
  '[--tool-good:#16a34a] dark:[--tool-good:#4ade80]',
  '[--tool-bad:color-mix(in_srgb,var(--status-error)_90%,var(--ink-primary))]',
  '[--tool-blue:#326ec5] dark:[--tool-blue:#80b5ff]',
  '[--tool-green:#00886e] dark:[--tool-green:#54d8b2]',
);

/** 本轮底部文件改动卡外框。 */
export const TURN_DIFF_CARD_CLASS = cn(
  'turn-diff-card',
  TURN_DIFF_VARS,
  'mt-[12px] mb-[6px] mx-0 min-w-0 overflow-clip',
  'border border-[var(--border-control)] rounded-[var(--radius-lg)]',
  'bg-[color-mix(in_srgb,var(--surface-chrome)_32%,transparent)]',
  'dark:bg-[color-mix(in_srgb,var(--surface-popover)_28%,transparent)] dark:backdrop-blur-[24px]',
  'light:bg-[color-mix(in_srgb,#ffffff_32%,transparent)] light:backdrop-blur-[24px]',
  'text-[var(--ink-primary)] font-sans font-normal text-[length:var(--text-sm)] leading-[1.45] tabular-nums',
  '[&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-[var(--sa-link,var(--status-active))] [&_button:focus-visible]:-outline-offset-2',
);

/** 改动卡头部条。 */
export const TURN_DIFF_HEAD_CLASS = cn(
  'turn-diff-head flex items-center gap-[8px] min-h-[44px] py-[6px] pr-[8px] pl-[14px]',
  '[@container_(max-width:500px)]:py-[6px] [@container_(max-width:500px)]:pr-[8px] [@container_(max-width:500px)]:pl-[12px]',
);

/** 改动卡折叠切换按钮。 */
export const TURN_DIFF_TOGGLE_CLASS = cn(
  'turn-diff-toggle group/tdc-toggle',
  'flex flex-[1_1_0] min-w-0 items-center justify-start gap-[8px] min-h-[30px] py-[2px] pr-[4px] pl-0',
  'border-0 rounded-[9px] bg-transparent text-inherit [font:inherit] text-start cursor-pointer',
);

/** 改动卡头部文件数摘要文案。 */
export const TURN_DIFF_SUMMARY_CLASS = 'turn-diff-summary flex-[0_1_auto] min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-medium text-[var(--ink-primary)]';

/** 改动卡头部展开箭头。 */
export const TURN_DIFF_CHEVRON_CLASS = cn(
  'turn-diff-chevron flex-none text-[var(--ink-muted)]',
  '[transition:transform_140ms_ease] motion-reduce:transition-none',
  'group-hover/tdc-toggle:text-[var(--ink-primary)] group-aria-[expanded=true]/tdc-toggle:rotate-90',
);

/** 改动卡头部审阅按钮。 */
export const TURN_DIFF_REVIEW_BTN_CLASS = cn(
  'turn-diff-review-btn',
  'inline-flex flex-none items-center gap-[5px] min-h-[28px] py-0 px-[10px]',
  'border border-[var(--border-control)] rounded-[9px]',
  'bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] text-[var(--ink-primary)]',
  'font-sans font-medium text-[length:var(--text-xs)] leading-none whitespace-nowrap cursor-pointer',
  '[transition:background-color_120ms_ease] motion-reduce:transition-none hover:bg-[var(--surface-control-hover)]',
  '[&>svg]:flex-none [&>svg]:text-[var(--ink-secondary)]',
);

/** 增删行数胶囊。 */
export const TURN_DIFF_COUNTS_CLASS = 'turn-diff-counts inline-flex flex-none items-center gap-[5px] font-sans font-medium text-[length:var(--text-xs)] leading-[1.3] tabular-nums';

/** 新增行数文字。 */
export const TURN_DIFF_ADD_CLASS = 'turn-diff-add text-[var(--tool-good,var(--status-success))]';

/** 删除行数文字。 */
export const TURN_DIFF_REMOVE_CLASS = 'turn-diff-remove text-[var(--tool-bad,var(--status-error))]';

/** 降级状态元信息（待核验 / 无基线等）。 */
export const TURN_DIFF_META_CLASS = 'turn-diff-meta flex-none text-[var(--ink-muted)] text-[length:var(--text-xs)] whitespace-nowrap';

/** 展开文件列表容器。 */
export const TURN_DIFF_BODY_CLASS = 'turn-diff-body border-t border-[var(--border-hairline)]';

/** 展开文件独立滚动列表。 */
export const TURN_DIFF_LIST_CLASS = cn(
  'turn-diff-list list-none m-0 py-[4px] px-0 max-h-[min(320px,42vh)]',
  'overflow-y-auto overscroll-contain [scrollbar-width:thin] [scrollbar-color:var(--border-control)_transparent]',
);

/** 逐文件基础行样式。 */
export const TURN_DIFF_ROW_CLASS = cn(
  'turn-diff-row flex items-center justify-start gap-[8px] w-full min-w-0 min-h-[32px] py-[4px] px-[14px]',
  'border-0 bg-transparent text-inherit [font:inherit] text-start',
  '[@container_(max-width:500px)]:px-[12px]',
  '[&>.tool-mark]:flex-none [&>.tool-mark]:text-[var(--tool-blue,var(--ink-secondary))]',
  '[&[data-language=json]>.tool-mark]:text-[var(--tool-green,var(--status-success))]',
  '[&>:is(.turn-diff-counts,.turn-diff-meta)]:ms-auto',
);

/** 可点击审阅的逐文件行交互样式。 */
export const TURN_DIFF_ROW_BUTTON_CLASS = cn(
  TURN_DIFF_ROW_CLASS,
  'cursor-pointer [transition:background-color_120ms_ease] motion-reduce:transition-none hover:bg-[var(--surface-hover)]',
);

/** 逐文件行文件名。 */
export const TURN_DIFF_NAME_CLASS = 'turn-diff-name flex-[0_1_auto] min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-medium text-[var(--ink-primary)]';

/** 逐文件行左截断目录。 */
export const TURN_DIFF_DIR_CLASS = cn(
  'turn-diff-dir flex-[1_1_0] min-w-0 overflow-hidden text-ellipsis whitespace-nowrap',
  '[direction:rtl] text-left text-[var(--ink-muted)] text-[length:var(--text-xs)]',
  '[@container_(max-width:500px)]:hidden',
);
