/** 改动审阅概览入口、右侧抽屉、Git 实时视图与快照差异视图的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';

/** 概览顶部审阅入口按钮。 */
export const RV_SUMMARY_CLASS = cn(
  'rv-summary flex items-center gap-[8px] w-full min-w-0 min-h-[34px] py-[4px] px-[8px] rounded-sm',
  'text-ink [font:inherit] text-start hover:bg-hover [&>svg]:flex-none [&>svg]:text-ink-secondary',
  'focus-visible:outline-2 focus-visible:outline-[var(--sa-link,var(--status-active))] focus-visible:-outline-offset-2',
  'motion-safe:[transition:background-color_120ms_ease]',
);

/** 概览入口单行截断标题。 */
export const RV_SUMMARY_LABEL_CLASS = 'rv-summary-label flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap';

/** 概览入口计数副文本。 */
export const RV_SUMMARY_SMALL_CLASS = 'text-ink-secondary text-[length:var(--text-xs)] whitespace-nowrap';

/** 增删行数紧凑胶囊。 */
export const RV_COUNTS_CLASS = cn(
  'rv-counts inline-flex flex-none items-center gap-[5px] font-sans text-[length:var(--text-xs)] leading-[1.3]',
  'font-semibold tabular-nums [&>:first-child]:text-status-success [&>:last-child]:text-status-error',
);

/** 右侧审阅抽屉外壳（保留容器查询、右栏几何与代码预览双主题变量）。 */
export const RV_DRAWER_CLASS = cn(
  'sa-workspace-drawer rv-drawer desktop-file-preview',
  'flex flex-col flex-[0_0_clamp(344px,36%,520px)] min-w-0 min-h-0 overflow-hidden',
  'border-l border-[var(--sa-line,var(--border-hairline))] text-ink bg-[var(--sa-panel,var(--surface-canvas))]',
  '[html[data-bg]_&]:bg-[color-mix(in_srgb,var(--surface-chrome)_58%,transparent)] [html[data-bg]_&]:backdrop-blur-[9px] [html[data-bg]_&]:backdrop-saturate-[126%]',
  'font-sans text-[13px] leading-[1.5] z-[3] [container-type:inline-size] tabular-nums select-text',
  'animate-[sa-enter_180ms_ease-out_both] motion-reduce:animate-none!',
  '[.sa-workspace[data-workspace-layout="narrow"]>&]:absolute [.sa-workspace[data-workspace-layout="narrow"]>&]:inset-0',
  '[.sa-workspace[data-workspace-layout="narrow"]>&]:w-auto [.sa-workspace[data-workspace-layout="narrow"]>&]:border-l-0',
  'data-[expanded=true]:absolute data-[expanded=true]:inset-0 data-[expanded=true]:w-auto data-[expanded=true]:border-l-0',
  '[--stream-mono:"JetBrains_Mono","Cascadia_Code",Consolas,"Microsoft_YaHei_UI",monospace]',
  '[--stream-secondary:color-mix(in_srgb,var(--ink-secondary)_72%,var(--ink-muted))]',
  '[--tool-accent:color-mix(in_srgb,var(--prism-violet)_78%,var(--ink-primary))]',
  '[--tool-good:color-mix(in_srgb,var(--status-success)_90%,var(--ink-primary))]',
  '[--tool-bad:color-mix(in_srgb,var(--status-error)_90%,var(--ink-primary))]',
  '[--tool-blue:var(--syntax-call,var(--status-active))] [--tool-green:var(--status-success)]',
  '[&_:is(button,.pv-code):focus-visible]:outline-2 [&_:is(button,.pv-code):focus-visible]:outline-[var(--sa-link,var(--status-active))]',
  '[&_:is(button,.pv-code):focus-visible]:-outline-offset-2',
);

const RV_BAR_BASE = 'flex items-center flex-none gap-[8px] min-w-0 px-[12px] border-b border-border-control';

/** 抽屉 44px 顶栏。 */
export const RV_HEADER_CLASS = cn('rv-header', RV_BAR_BASE, 'min-h-[44px] [&>svg]:flex-none [&>svg]:text-ink-secondary');

/** 抽屉顶栏标题。 */
export const RV_HEADER_TITLE_CLASS = 'flex-1 m-0 text-[length:var(--text-md)] font-[650] focus:outline-none';

/** 抽屉内 28px 图标按钮（放大、收起、刷新、跨文件翻页）。 */
export const RV_ICON_BTN_CLASS = cn(
  'rv-icon inline-flex items-center justify-center gap-[5px] border-0 rounded-sm select-none',
  'w-[28px] h-[28px] p-0 flex-none text-[var(--stream-secondary,var(--ink-secondary))]',
  'hover:bg-hover hover:text-ink focus-visible:bg-hover focus-visible:text-ink',
  'aria-pressed:bg-selected aria-pressed:hover:bg-selected',
  'aria-disabled:opacity-45 aria-disabled:cursor-default aria-disabled:bg-transparent! aria-disabled:text-[var(--stream-secondary,var(--ink-secondary))]!',
  'motion-safe:[transition:background-color_120ms_ease]',
);

/** 审阅副状态条（本轮/会话统计回执）。 */
export const RV_RECEIPT_CLASS = cn(
  'rv-receipt', RV_BAR_BASE,
  'min-h-[31px] flex-wrap gap-y-[3px] gap-x-[8px] text-ink-secondary text-[length:var(--text-xs)]',
);

/** 实时 Git 副状态条（两端对齐）。 */
export const RV_GIT_RECEIPT_CLASS = cn(RV_RECEIPT_CLASS, 'rv-git-receipt justify-between');

/** 副状态条右侧推齐辅助文本。 */
export const RV_RECEIPT_SMALL_CLASS = 'ms-auto text-ink-secondary text-[length:var(--text-xs)]';

/** 实时 Git 副栏右侧控件组。 */
export const RV_GIT_CONTROLS_CLASS = 'rv-git-controls inline-flex items-center gap-[6px] ms-auto';

/** 审阅抽屉内标准辅助小字。 */
export const RV_SMALL_CLASS = 'text-ink-secondary text-[length:var(--text-xs)]';

/** 审阅范围切换标签栏（未提交 / 对比分支 / 本轮 / 会话快照）。 */
export const RV_MODES_CLASS = cn(
  'rv-modes flex items-center flex-none gap-[4px] overflow-x-auto py-[6px] px-[10px]',
  'border-b border-border-control bg-[color-mix(in_srgb,var(--surface-panel)_55%,transparent)]',
);

/** 审阅范围切换按钮基础样式。 */
export const RV_MODE_BTN_BASE = cn(
  'inline-flex items-center justify-center gap-[5px] border-0 select-none flex-none min-h-[26px]',
  'py-[3px] px-[10px] rounded-sm text-[length:var(--text-xs)] font-[550] whitespace-nowrap',
  'disabled:opacity-[0.42] disabled:cursor-not-allowed',
);

/** 未选中的审阅范围按钮态。 */
export const RV_MODE_BTN_IDLE = 'text-ink-secondary enabled:hover:bg-hover enabled:hover:text-ink';

/** 当前选中的审阅范围按钮态。 */
export const RV_MODE_BTN_ACTIVE = 'bg-selected text-ink';

/** 对比分支基线选择器容器。 */
export const RV_BASE_PICKER_CLASS = 'rv-base-picker inline-flex items-center gap-[4px] text-ink-secondary text-[length:var(--text-xs)]';

/** 对比分支基线原生下拉框。 */
export const RV_BASE_SELECT_CLASS = 'max-w-[150px] h-[24px] px-[6px] rounded-sm border border-border-control bg-canvas text-ink [font:inherit]';

/** Git 文件状态语义徽标。 */
export const RV_BADGE_CLASS = cn(
  'rv-badge flex-none py-[1px] px-[6px] rounded-full text-[10px] font-semibold leading-[1.5]',
  'text-ink-secondary bg-hover whitespace-nowrap',
  'data-[tone=staged]:text-status-active data-[tone=staged]:bg-[color-mix(in_srgb,var(--status-active)_14%,transparent)]',
  'data-[tone=add]:text-status-success data-[tone=add]:bg-[color-mix(in_srgb,var(--status-success)_14%,transparent)]',
  'data-[tone=remove]:text-status-error data-[tone=remove]:bg-[color-mix(in_srgb,var(--status-error)_14%,transparent)]',
  'data-[tone=error]:text-status-error data-[tone=error]:bg-[color-mix(in_srgb,var(--status-error)_14%,transparent)]',
  'data-[tone=warn]:text-status-attention data-[tone=warn]:bg-[color-mix(in_srgb,var(--status-attention)_16%,transparent)]',
);

/** 重命名原路径弱化提示。 */
export const RV_RENAME_HINT_CLASS = 'rv-rename-hint font-normal text-ink-secondary text-[length:var(--text-xs)]';

/** 刷新图标旋转动效。 */
export const RV_SPIN_CLASS = 'rv-spin animate-[rv-spin_700ms_linear_infinite]';

/** 文件清单与差异正文双栏容器（宽屏 >= 660px 切为横向分栏）。 */
export const RV_BODY_CLASS = 'rv-body flex flex-1 flex-col min-w-0 min-h-0 [@container_(min-width:660px)]:flex-row';

/** 右侧单文件差异详情容器。 */
export const RV_DETAIL_CLASS = 'rv-detail flex flex-1 flex-col min-w-0 min-h-0';

/** 文件清单导航栏。 */
export const RV_FILES_CLASS = cn(
  'rv-files flex flex-col flex-[0_1_auto] min-h-0 border-b border-border-control',
  '[@container_(min-width:660px)]:flex-[0_0_min(30%,270px)] [@container_(min-width:660px)]:border-b-0',
  '[@container_(min-width:660px)]:border-e [@container_(min-width:660px)]:border-border-control',
);

/** 文件清单小标题。 */
export const RV_FILES_HEADING_CLASS = 'm-0 pt-[8px] px-[12px] pb-[3px] text-ink-secondary text-[length:var(--text-xs)] font-semibold';

/** 文件清单滚动列表。 */
export const RV_FILES_LIST_CLASS = cn(
  'list-none m-0 pt-[3px] px-[6px] pb-[6px] max-h-[min(145px,25vh)] min-h-0 overflow-y-auto overscroll-contain',
  '[@container_(min-width:660px)]:max-h-none [&>li+li]:mt-[2px]',
);

/** 文件清单单行按钮。 */
export const RV_FILE_BTN_CLASS = cn(
  'flex items-center justify-start gap-[8px] w-full min-h-[34px] py-[4px] pr-[8px] pl-[10px] border-0 rounded-sm',
  'text-start text-ink select-none hover:bg-hover',
  'aria-[current=true]:bg-selected aria-[current=true]:hover:bg-selected',
  'aria-[current=true]:shadow-[inset_2px_0_var(--sa-link,var(--status-active))]',
  'motion-safe:[transition:background-color_120ms_ease]',
);

/** 文件名与目录双行容器。 */
export const RV_FILE_PATH_CLASS = cn(
  'rv-file-path flex-1 min-w-0',
  '[&>:is(strong,small)]:block [&>:is(strong,small)]:overflow-hidden [&>:is(strong,small)]:text-ellipsis [&>:is(strong,small)]:whitespace-nowrap',
  '[&>strong]:text-[length:var(--text-sm)] [&>strong]:font-[550]',
);

/** 文件清单路径副行（10px）。 */
export const RV_FILE_DIR_CLASS = 'text-ink-secondary text-[10px]';

/** 差异详情顶栏（当前文件名 + 上下文件步进）。 */
export const RV_FILE_HEAD_CLASS = cn('rv-file-head', RV_BAR_BASE, 'min-h-[37px]');

/** 差异详情当前文件名。 */
export const RV_SELECTED_PATH_CLASS = cn(
  'rv-selected-path flex-1 block overflow-hidden text-ellipsis whitespace-nowrap',
  'font-semibold text-[length:var(--text-sm)] leading-[1.4] [font-family:var(--stream-mono,var(--font-mono))]',
);

/** 跨文件前后翻页计数区。 */
export const RV_FILE_STEP_CLASS = 'rv-file-step flex items-center flex-none gap-[4px] text-ink-secondary font-sans text-[length:var(--text-xs)] leading-[1.3] tabular-nums';

/** 历史快照段切换栏。 */
export const RV_VERSIONS_CLASS = cn(
  'rv-versions flex items-center flex-none gap-[4px] overflow-auto py-[4px] px-[8px]',
  'border-b border-border-control overscroll-x-contain',
);

/** 历史快照段切换按钮。 */
export const RV_VERSION_BTN_CLASS = cn(
  'inline-flex items-center justify-center gap-[5px] border-0 py-[4px] px-[8px] rounded-sm select-none',
  'flex-none min-h-[27px] whitespace-nowrap text-[length:var(--text-xs)] text-[var(--stream-secondary,var(--ink-secondary))]',
  'hover:bg-hover hover:text-ink aria-pressed:text-ink aria-pressed:bg-selected aria-pressed:hover:bg-selected',
  'motion-safe:[transition:background-color_120ms_ease]',
);

/** 快照证据摘要行。 */
export const RV_EVIDENCE_CLASS = cn(
  'rv-evidence', RV_BAR_BASE,
  'min-h-[31px] flex-wrap gap-y-[3px] gap-x-[8px] text-ink-secondary text-[length:var(--text-xs)]',
);

/** 审阅告警/缺省说明条。 */
export const RV_NOTICE_CLASS = cn(
  'rv-notice m-0 py-[8px] px-[12px] text-ink-secondary font-sans text-[length:var(--text-xs)] leading-[1.5]',
  'flex items-start flex-none gap-[6px] bg-[color-mix(in_srgb,var(--status-attention)_8%,transparent)]',
  'border-b border-border-control [&>svg]:flex-none [&>svg]:mt-[1px]',
);

/** 审阅空态或降级说明容器。 */
export const RV_EMPTY_CLASS = 'rv-empty m-0 py-[22px] px-[12px] text-ink-secondary font-sans text-[length:var(--text-sm)] leading-[1.5]';

/** 代码差异预览主体容器。 */
export const RV_DIFF_CLASS = 'rv-diff flex flex-1 min-w-0 min-h-0 [&_.pv-code]:flex-1 [&_.pv-code]:min-w-0';
