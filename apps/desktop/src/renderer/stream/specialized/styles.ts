/** 专项工具记录与平铺多文件改动行的 Tailwind CSS v4 样式常量。 */
import { cn } from '../../lib/cn';
import {
  TOOL_BTN_INTERACTIVE,
  TOOL_DETAIL_CLASS,
  TOOL_FILE_ROW_CLASS,
  TOOL_SUMMARY_CLASS,
} from '../tool.styles';

/** 专项工具记录外层容器。 */
export const SPECIALIZED_RECORD_CLASS = cn(
  'specialized-record min-w-0',
  '[&_button:focus-visible]:outline [&_button:focus-visible]:outline-1',
  '[&_button:focus-visible]:outline-[var(--tool-accent)] [&_button:focus-visible]:-outline-offset-1',
);

/** 平铺多文件改动记录外层容器。 */
export const FLAT_CHANGES_RECORD_CLASS = cn(SPECIALIZED_RECORD_CLASS, 'flat-changes flex flex-col');

/** 专项工具标题行布局。 */
export const SPECIALIZED_HEADING_CLASS = 'specialized-heading flex items-center gap-[4px]';

/** 专项工具折叠切换摘要按钮。 */
export const SPECIALIZED_TOGGLE_CLASS = cn(
  TOOL_SUMMARY_CLASS,
  'specialized-toggle flex flex-[1_1_0%] min-w-0 items-center gap-[6px] ps-0 pe-[5px] text-start',
  '[&>.tool-title]:flex-[0_1_auto] [&>.tool-title]:min-w-0 [&>.tool-title]:overflow-hidden [&>.tool-title]:text-ellipsis [&>.tool-title]:whitespace-nowrap',
  '[&>.tool-verb]:flex-none [&>:is(.specialized-icon,.tool-chevron)]:flex-none',
);

/** 专项工具行首语义图标。 */
export const SPECIALIZED_ICON_CLASS = 'specialized-icon flex-none text-[var(--tool-accent)]';

/** 专项工具结果计数文本。 */
export const SPECIALIZED_COUNT_CLASS = 'specialized-count min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[var(--ink-secondary)] text-[length:var(--text-xs)]';

/** 专项工具行内增删行汇总。 */
export const SPECIALIZED_DELTAS_CLASS = 'specialized-deltas flex-none inline-flex gap-[5px] text-[length:var(--text-xs)] leading-[1.4] font-[family-name:var(--stream-mono)]';

/** 专项工具局部/失败/脱敏警示文案。 */
export const SPECIALIZED_WARNING_CLASS = 'specialized-warning flex-none text-[var(--tool-bad)] text-[length:var(--text-xs)] max-w-[32%] text-ellipsis whitespace-nowrap overflow-hidden';

/** 专项改动右侧审阅入口按钮。 */
export const SPECIALIZED_REVIEW_BTN_CLASS = cn(
  'specialized-review inline-flex flex-none items-center justify-center gap-[2px] py-[3px] px-[5px]',
  'text-[var(--tool-accent)] border border-transparent rounded-[var(--radius-sm)] whitespace-nowrap text-[length:var(--text-xs)]',
  'hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]',
  'focus-visible:bg-[var(--surface-hover)] focus-visible:text-[var(--ink-primary)]',
);

/** 专项工具展开详情卡片。 */
export const SPECIALIZED_DETAIL_CLASS = cn(TOOL_DETAIL_CLASS, 'specialized-detail min-w-0');

/** 专项检索/任务/网页来源细轨列表。 */
export const SPECIALIZED_LIST_CLASS = cn(
  'specialized-list grid mt-[4px] mx-[8px] mb-[6px] pt-0 pr-0 pb-0 pl-[9px] list-none border-s border-[var(--border-control)]',
  '[&>li]:flex [&>li]:items-baseline [&>li]:flex-wrap [&>li]:gap-y-[2px] [&>li]:gap-x-[6px] [&>li]:py-[3px]',
  '[&>li]:min-w-0 [&>li]:text-[length:var(--text-xs)] [&>li]:text-[var(--stream-secondary)]',
  '[&>li>bdi]:flex-[1_1_10ch] [&>li>bdi]:min-w-0 [&>li>bdi]:[overflow-wrap:anywhere] [&>li>bdi]:text-[var(--ink-primary)]',
  '[&>li[data-task-state=completed]]:text-[var(--tool-good)]',
);

/** 专项列表内等宽路径文本。 */
export const SPECIALIZED_PATH_CLASS = 'specialized-path font-[family-name:var(--stream-mono)]';

/** 专项展开附注文案。 */
export const SPECIALIZED_NOTE_CLASS = 'specialized-note my-[5px] mx-[8px] text-[var(--stream-secondary)] text-[length:var(--text-xs)] [overflow-wrap:anywhere]';

/** 多文件改动平铺单行（与普通写入/编辑行同级对齐）。 */
export const FLAT_CHANGE_ROW_CLASS = cn(
  TOOL_FILE_ROW_CLASS,
  'flat-change-row min-h-[var(--tool-row-height)] gap-0',
  '[&[data-file-state=failed]>.tool-lead-icon]:text-[var(--tool-bad)]',
  '[&[data-file-state=failed]>.tool-verb]:text-[var(--tool-bad)]',
  '[&[data-file-state=failed]_.specialized-file-state]:text-[var(--tool-bad)]',
);

/** 文件状态附注标签（未核验 / 待应用 / 内容已脱敏）。 */
export const SPECIALIZED_FILE_STATE_CLASS = 'specialized-file-state flex-none ms-[4px] text-[var(--stream-secondary)] text-[length:var(--text-xs)] whitespace-nowrap';

/** 平铺多文件改动底部的状态与原始记录入口栏。 */
export const FLAT_CHANGES_META_CLASS = 'flat-changes-meta flex items-center gap-[6px] min-h-[24px] ps-[20px]';

/** 平铺多文件改动展开原始记录按钮。 */
export const FLAT_RAW_TOGGLE_CLASS = cn(
  'flat-raw-toggle inline-flex items-center gap-[2px] h-[22px] py-0 px-[5px]',
  'text-[var(--ink-muted)] text-[length:var(--text-xs)] leading-none rounded-[var(--radius-sm)]',
  'hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]',
  'focus-visible:bg-[var(--surface-hover)] focus-visible:text-[var(--ink-primary)]',
  '[&>.tool-chevron]:[transition:transform_0.14s_ease] aria-[expanded=true]:[&>.tool-chevron]:rotate-90',
);

/** 单文件差异增删行数按钮。 */
export const CHANGE_DIFF_BTN_CLASS = cn(
  'tool-changes',
  TOOL_BTN_INTERACTIVE,
  'flex-none whitespace-nowrap min-h-[28px] py-0 px-[6px] gap-[6px] text-[length:var(--text-sm)] font-medium animate-none',
  'aria-[current=true]:bg-[color-mix(in_srgb,var(--prism-violet)_12%,transparent)] aria-[current=true]:text-[var(--ink-primary)]',
);

/** 新增行数文字。 */
export const TOOL_ADD_CLASS = 'tool-add text-[var(--tool-good)]';

/** 删除行数文字。 */
export const TOOL_REMOVE_CLASS = 'tool-remove text-[var(--tool-bad)]';
