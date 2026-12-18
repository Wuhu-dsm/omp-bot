/** 后台命令、项目服务列表、抽屉详情、原始输出与监测组件的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';
import { GLASS_POPOVER_CLASS } from '../lib/glass.styles';

/** 后台活动共享语义色彩变量，颜色自动适配工作台双主题。 */
export const JOB_VARS = cn(
  '[--job-trace:color-mix(in_srgb,var(--prism-violet)_45%,var(--border-control))]',
  '[--job-mark:color-mix(in_srgb,var(--prism-violet)_55%,var(--ink-primary))]',
  '[--job-fail:color-mix(in_srgb,var(--status-error)_77%,var(--ink-primary))]',
  '[--job-wait:color-mix(in_srgb,var(--status-attention)_68%,var(--ink-primary))]',
  '[--job-live:color-mix(in_srgb,var(--status-active)_65%,var(--ink-primary))]',
);

/** 后台活动控件通用键盘焦点环。 */
const JOB_FOCUS = 'focus-visible:outline-2 focus-visible:outline-[var(--job-mark)] focus-visible:-outline-offset-2';

/** 概览内后台活动摘要区。 */
export const JOB_SUMMARY = cn('job-summary', JOB_VARS, 'min-w-0');

/** 后台活动分组列表根容器。 */
export const JOB_LIST = cn('job-list', JOB_VARS, 'min-w-0 [&_li]:min-w-0 [&_ul]:m-0 [&_ul]:p-0 [&_ul]:list-none');

/** 后台活动原生折叠分组容器。 */
export const JOB_GROUP = cn(
  'job-group',
  '[&+.job-group]:border-t [&+.job-group]:border-t-hairline [&+.job-group]:mt-[4px] [&+.job-group]:pt-[4px]',
  '[&[open]>summary>.job-chevron]:rotate-90',
  '[&>ul]:mt-[2px] [&>.job-owner-tree]:mt-[2px]',
);

/** 后台活动折叠分组标题行。 */
export const JOB_GROUP_SUMMARY = cn(
  'flex items-center gap-[7px] min-h-[31px] py-[4px] px-[8px] list-none',
  'text-ink-secondary font-semibold rounded-[7px] cursor-pointer hover:bg-hover',
  '[&::-webkit-details-marker]:hidden',
  JOB_FOCUS,
);

/** 分组折叠箭头图标。 */
export const JOB_CHEVRON = 'job-chevron flex-none transition-transform duration-[150ms] ease-[ease] motion-reduce:transition-none';
/** 分组数量徽标。 */
export const JOB_COUNT = 'job-count text-ink-secondary py-0 px-[6px] rounded-[7px] bg-hover font-medium';
/** 分组失败项统计文案。 */
export const JOB_FAILURES = 'job-failures ms-auto text-[var(--job-fail)] font-medium';

/** 作业归属层级树容器。 */
export const JOB_OWNER_TREE = 'job-owner-tree min-w-0 [&_ul]:ps-[clamp(4px,1vw,9px)] [&_ul]:ms-[13px] [&_ul]:border-s [&_ul]:border-s-[var(--job-trace)]';

/** 归属层级节点标题（带前置圆点）。 */
export const JOB_OWNER = cn(
  'job-owner py-[3px] px-[6px] text-[var(--text-2xs)] text-ink-secondary overflow-hidden text-ellipsis whitespace-nowrap',
  "before:inline-block before:content-[''] before:w-[5px] before:h-[5px] before:mt-0 before:mr-[6px] before:mb-[2px] before:ml-[3px] before:rounded-full before:bg-[var(--job-trace)]",
);

/** 单个后台任务列表项容器。 */
export const JOB_TASK = 'job-task min-w-0';

/** 后台命令与项目服务列表行按钮。 */
export const JOB_ROW = cn(
  'job-row flex items-center gap-[7px] text-start w-full min-w-0 min-h-[34px] py-[3px] px-[8px] rounded-[7px] text-[13px]',
  '[&>svg]:text-ink-secondary [&>svg]:flex-none enabled:hover:bg-hover',
  '[&[data-service-status=running]>.job-row-state]:text-[var(--job-live)]',
  '[&[data-service-status=failed]>.job-row-state]:text-[var(--job-fail)]',
  '[&[data-service-status=starting]>.job-row-state]:text-[var(--job-wait)]',
  JOB_FOCUS,
);

/** 列表行主标题与副标题单行省略容器。 */
export const JOB_ROW_TITLE = cn(
  'job-row-title flex-1 block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap',
  '[&>small]:block [&>small]:min-w-0 [&>small]:overflow-hidden [&>small]:text-ellipsis [&>small]:whitespace-nowrap',
  '[&>small]:text-ink-secondary [&>small]:text-[var(--text-2xs)]',
);

/** 列表行右侧状态与进度列。 */
export const JOB_ROW_STATE = 'job-row-state grid flex-none justify-items-end text-ink-secondary text-[var(--text-2xs)] [&>small]:text-ink-secondary [&>small]:text-[var(--text-2xs)]';
/** 列表行进度百分比。 */
export const JOB_ROW_PROGRESS = 'job-row-progress text-[var(--job-mark)] tabular-nums';

/** 作业/服务状态徽标与运行态弱脉冲动效。 */
export const JOB_STATUS = cn(
  'job-status inline-flex items-center gap-[3px] w-fit text-ink-secondary whitespace-nowrap [&_svg]:flex-none',
  'data-[job-status=running]:text-[var(--job-live)] data-[service-status=running]:text-[var(--job-live)]',
  '[&[data-job-status=running]>svg]:animate-[job-pulse_1.9s_ease-in-out_infinite] motion-reduce:[&[data-job-status=running]>svg]:animate-none',
  '[&[data-job-status=completed]>svg]:text-status-success',
  'data-[job-status=failed]:text-[var(--job-fail)] data-[service-status=failed]:text-[var(--job-fail)]',
  'data-[job-status=queued]:text-[var(--job-wait)] data-[service-status=starting]:text-[var(--job-wait)]',
);

/** 列表空态或不确定状态提示文案。 */
export const JOB_LIST_NOTE = 'job-list-note m-[8px] text-ink-secondary text-[var(--text-xs)]';

/** 后台活动右侧抽屉容器。 */
export const JOB_DRAWER = cn('sa-workspace-drawer job-drawer', JOB_VARS, 'flex min-w-0 min-h-0 flex-col bg-transparent text-ink font-normal text-[13px] leading-[1.55] font-sans');

/** 后台活动抽屉顶栏。 */
export const JOB_DRAWER_HEAD = cn(
  'job-drawer-head flex flex-none items-center gap-[7px] min-h-[48px] py-0 px-[13px] border-b border-b-hairline',
  '[&>h2]:flex-1 [&>h2]:m-0 [&>h2]:min-w-0 [&>h2]:text-[14px] [&>h2]:font-[620] [&>svg]:text-ink-secondary',
);

/** 抽屉 30×30 图标按钮。 */
export const JOB_ICON_BUTTON = cn(
  'job-icon-button inline-flex flex-none items-center justify-center gap-[5px] min-h-[30px] w-[30px] rounded-[7px] text-ink-secondary whitespace-nowrap',
  'enabled:hover:bg-hover',
  JOB_FOCUS,
);

/** 抽屉文本动作按钮。 */
export const JOB_TEXT_BUTTON = cn(
  'job-text-button inline-flex flex-none items-center justify-center gap-[5px] min-h-[30px] py-[2px] px-[8px] rounded-[7px] text-ink-secondary text-[12px] whitespace-nowrap',
  'disabled:opacity-[0.55] disabled:cursor-default enabled:hover:bg-hover',
  JOB_FOCUS,
);

/** 危险文本动作按钮（停止命令/停止服务）。 */
export const JOB_DANGER_BUTTON = cn(
  'job-text-button job-danger inline-flex flex-none items-center justify-center gap-[5px] min-h-[30px] py-[2px] px-[8px] rounded-[7px] text-[12px] whitespace-nowrap',
  'text-[var(--job-fail)] bg-[color-mix(in_srgb,var(--job-fail)_10%,transparent)]',
  'enabled:hover:bg-[color-mix(in_srgb,var(--job-fail)_17%,transparent)]',
  'disabled:opacity-[0.55] disabled:cursor-default',
  JOB_FOCUS,
);

/** 危险状态提示文本。 */
export const JOB_DANGER_TEXT = 'job-danger text-[var(--job-fail)]';

/** 抽屉可滚动主体区。 */
export const JOB_DRAWER_BODY = cn(
  'job-drawer-body flex-1 min-h-0 pt-[10px] px-[clamp(11px,1.8vw,20px)] pb-[18px] overflow-auto',
  '[&[hidden]]:hidden [&>*]:w-full [&>*]:max-w-[960px] [&>*]:mx-auto',
);

/** 作业/服务详情布局网格。 */
export const JOB_INSPECTION = cn('job-inspection', JOB_VARS, 'grid gap-[10px] min-w-0');

/** 详情标题行与状态副标。 */
export const JOB_DETAIL_HEADING = cn(
  'job-detail-heading flex justify-between items-start gap-[8px]',
  '[&>div]:min-w-0 [&_h3]:m-0 [&_h3]:text-[15px] [&_h3]:font-[630] [&_h3]:[overflow-wrap:anywhere] [&_.job-status]:text-[12px]',
);

/** 详情事实徽标流。 */
export const JOB_FACTS = cn(
  'job-facts flex items-start flex-wrap gap-[4px] empty:hidden',
  '[&>span]:py-[1px] [&>span]:px-[6px] [&>span]:min-w-0 [&>span]:text-ink-secondary [&>span]:bg-hover [&>span]:rounded-[5px] [&>span]:text-[11px] [&>span]:[overflow-wrap:anywhere]',
  '[&>[data-job-progress]]:text-[var(--job-mark)] [&>[data-job-handoff]]:text-[var(--job-mark)]',
);

const JOB_TIMES_LAYOUT = 'grid gap-[2px] text-[12px] [&>div]:grid [&>div]:[grid-template-columns:5.3em_minmax(0,1fr)] [&>div]:gap-[5px] [&_dt]:text-ink-secondary [&_dd]:m-0 [&_dd]:min-w-0 [&_dd]:[overflow-wrap:anywhere]';

/** 详情时间与目录元信息定义表。 */
export const JOB_TIMES = cn('job-times m-0', JOB_TIMES_LAYOUT);
/** 停止服务确认弹窗中的影响摘要定义表。 */
export const JOB_IMPACT = cn('job-times job-impact', JOB_VARS, JOB_TIMES_LAYOUT, 'mt-0 mx-0 mb-[8px] p-[8px] bg-hover rounded-[7px]');

/** 详情状态提示条。 */
export const JOB_NOTICE = 'job-notice m-0 text-ink-secondary border-s-2 border-s-[var(--job-trace)] py-[4px] px-[8px] text-[12px]';

/** 脱敏命令与原始输出卡片外壳。 */
export const JOB_CARD = 'min-w-0 border border-hairline rounded-[14px] bg-[color-mix(in_srgb,var(--surface-popover)_28%,transparent)] overflow-hidden';
/** 卡片头部操作栏。 */
export const JOB_OUTPUT_HEAD = 'job-output-head flex justify-between items-center min-h-[39px] pt-[3px] pr-[7px] pb-[3px] pl-[11px] border-b border-b-hairline bg-transparent [&_h3]:m-0 [&_h3]:text-[12px] [&_h3]:font-semibold';

const JOB_CODE_PRE = 'm-0 overflow-auto py-[8px] px-[11px] text-ink [tab-size:4] font-normal text-[12px] leading-[1.68] font-mono whitespace-pre select-text';

/** 脱敏命令代码区域。 */
export const JOB_COMMAND_PRE = cn(JOB_CODE_PRE, 'max-h-[min(20vh,180px)]', JOB_FOCUS);
/** 原始命令输出可滚动区域。 */
export const JOB_OUTPUT_TEXT = cn('job-output-text', JOB_CODE_PRE, 'max-h-[clamp(110px,48vh,570px)] min-h-[64px] [overflow-anchor:none] overscroll-y-contain focus-visible:relative', JOB_FOCUS);
/** 原始输出左侧行号槽。 */
export const JOB_LINE_NUMBER = 'job-line-number inline-block me-[13px] pe-[8px] box-content border-e border-e-hairline text-ink-muted text-end select-none';
/** 输出截断或暂停跟随提示横幅。 */
export const JOB_OUTPUT_NOTE = 'job-output-note m-0 py-[4px] px-[10px] bg-hover text-ink-secondary font-normal text-[12px] leading-[1.55] font-sans';
/** 无输出占位文案。 */
export const JOB_OUTPUT_EMPTY = 'job-output-empty block py-[4px] text-ink-secondary font-normal text-[12px] leading-[1.55] font-sans';

/** 作业监测视图卡片容器。 */
export const JOB_WIDGET = cn(
  'job-widget', JOB_VARS,
  'grid min-w-0 gap-[7px] py-[8px] px-[10px] border border-hairline border-s-2 border-s-[var(--job-trace)] rounded-[7px] text-[var(--job-mark)] bg-hover',
  '[.job-task>&]:mt-[1px] [.job-task>&]:mx-[7px] [.job-task>&]:mb-[6px] [.job-task>&]:py-[5px] [.job-task>&]:px-[7px] [.job-task>&]:gap-[3px]',
  '[&_h3]:m-0 [&_h3]:text-ink-secondary [&_h3]:min-w-0 [&_h3]:font-[540] [&_h3]:text-[12px] [&_h3]:overflow-hidden [&_h3]:text-ellipsis [&_h3]:whitespace-nowrap',
  '[&_h4]:m-0 [&_h4]:text-ink-secondary [&_h4]:min-w-0 [&_h4]:font-[540] [&_h4]:text-[12px]',
  '[&_p]:m-0 [&_dl]:m-0 [&_ul]:m-0 [&_ul]:p-0 [&_ul]:list-none [&_dd]:m-0 [&_dd]:p-0 [&_dd]:list-none [&_dd]:tabular-nums',
  '[&_dt]:text-ink-secondary [&_dt]:text-[11px] [&_dd>small]:ms-[5px] [&_dd>small]:text-[10px]',
  '[&_[data-tone=success]]:text-status-success [&_[data-tone=error]]:text-[var(--job-fail)]',
  '[&_[data-tone=warning]]:text-[var(--job-wait)] [&_[data-tone=attention]]:text-[var(--job-wait)]',
  '[&_[data-tone=dim]]:text-ink-secondary [&_[data-tone=muted]]:text-ink-secondary',
);

/** 监测卡片说明与文本块。 */
export const JOB_WIDGET_NOTE = 'job-widget-note text-ink-secondary text-[11px] [overflow-wrap:anywhere] [.job-task_&]:overflow-hidden [.job-task_&]:text-ellipsis [.job-task_&]:whitespace-nowrap';
/** 监测文本块节点。 */
export const JOB_WIDGET_TEXT = 'job-widget-block job-widget-text grid min-w-0 gap-[2px] text-ink-secondary text-[11px] [overflow-wrap:anywhere] [.job-task_&]:overflow-hidden [.job-task_&]:text-ellipsis [.job-task_&]:whitespace-nowrap';
/** 监测头指标等宽高亮数字。 */
export const JOB_WIDGET_HEADLINE = 'job-widget-headline font-mono font-[660] text-[13px] [&>small]:ms-[5px] [&>small]:text-[10px]';
/** 监测标题与右值基线对齐行。 */
export const JOB_WIDGET_VALUE = 'job-widget-value flex flex-wrap justify-between items-baseline gap-[5px] min-w-0 [&>:first-child]:flex-1 [&>:first-child]:[overflow-wrap:anywhere] [&>:last-child]:tabular-nums';
/** 监测统计指标列表。 */
export const JOB_WIDGET_STATS = 'job-widget-stats flex flex-wrap gap-y-[3px] gap-x-[12px]';
/** 监测紧凑网格卡片列表。 */
export const JOB_WIDGET_GRID = 'job-widget-grid flex flex-wrap gap-y-[3px] gap-x-[12px] [&_li]:grid [&_li]:border [&_li]:border-hairline [&_li]:rounded-[4px] [&_li]:py-[1px] [&_li]:px-[4px] [&_li>span:first-child]:text-ink-secondary [&_li>span:first-child]:text-[11px] [&_strong]:tabular-nums';
/** 监测子块纵向网格。 */
export const JOB_WIDGET_BLOCK = 'job-widget-block grid min-w-0 gap-[2px]';
/** 监测多条形图列表。 */
export const JOB_WIDGET_BARS = 'job-widget-bars grid gap-[3px]';
/** 监测单进度条轨道与填充条。 */
export const JOB_WIDGET_BAR = 'job-widget-bar block overflow-hidden w-full h-[4px] rounded-[4px] bg-selected [&>i]:block [&>i]:h-full [&>i]:bg-current';
/** 监测微型趋势柱状图。 */
export const JOB_WIDGET_SPARK = 'job-widget-spark block w-full h-[47px] [.job-task_&]:h-[23px] [&_rect]:opacity-[0.7]';
/** 监测参考线图例行。 */
export const JOB_WIDGET_MARKS = 'job-widget-marks flex flex-wrap gap-y-[3px] gap-x-[8px] text-ink-secondary text-[11px]';

/** 停止项目服务确认弹窗遮罩层。 */
export const JOB_CONFIRM_OVERLAY = 'job-confirm-overlay fixed z-[211] inset-0 bg-scrim';
/** 停止项目服务确认弹窗主体。 */
export const JOB_CONFIRM = cn(
  'job-confirm', JOB_VARS,
  'fixed z-[212] top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2',
  'w-[min(450px,calc(100vw-24px))] max-h-[calc(100vh-32px)] overflow-auto p-[17px]',
  'rounded-[18px] text-ink',
  GLASS_POPOVER_CLASS,
  '[&_h2]:flex [&_h2]:gap-[7px] [&_h2]:items-center [&_h2]:text-[16px] [&_h2]:mt-0 [&_h2]:mx-0 [&_h2]:mb-[5px] [&_h2_svg]:text-[var(--job-wait)]',
  '[&_p]:mt-0 [&_p]:mx-0 [&_p]:mb-[8px]',
);
/** 确认弹窗底部按钮栏。 */
export const JOB_CONFIRM_ACTIONS = 'job-confirm-actions flex flex-wrap justify-end gap-[6px] mt-[11px]';
