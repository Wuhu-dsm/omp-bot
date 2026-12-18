/** 设置内嵌「用量统计」视图的 Tailwind CSS v4 样式常量，严格消费双主题 Token 并保留等宽数字对齐。 */
import { cn } from '../../lib/cn';

/** 用量统计根容器（承载双主题热力图与图表 CSS 变量）。 */
export const US_ROOT = cn(
  'us-root h-full flex flex-col min-h-0 tabular-nums',
  '[--us-card:color-mix(in_srgb,var(--surface-popover)_32%,transparent)]',
  '[--heat-0:rgba(255,255,255,0.055)]',
  '[--heat-1:rgba(147,98,244,0.26)]',
  '[--heat-2:rgba(147,98,244,0.5)]',
  '[--heat-3:rgba(92,168,248,0.72)]',
  '[--heat-4:#22d3ee]',
  '[--chart-input:#638cff]',
  '[--chart-cache-read:#22d3ee]',
  '[--chart-cache-write:#f5b54a]',
  '[--chart-output:#a77bfa]',
  '[--chart-cost:#f472b6]',
  '[--chart-grid:rgba(255,255,255,0.06)]',
  'light:[--us-card:color-mix(in_srgb,#ffffff_32%,transparent)]',
  'light:[--heat-0:rgba(15,23,42,0.06)]',
  'light:[--heat-1:rgba(147,98,244,0.22)]',
  'light:[--heat-2:rgba(147,98,244,0.44)]',
  'light:[--heat-3:rgba(44,115,201,0.72)]',
  'light:[--heat-4:#0891b2]',
  'light:[--chart-input:#3b6fd8]',
  'light:[--chart-cache-read:#0891b2]',
  'light:[--chart-cache-write:#d97706]',
  'light:[--chart-output:#7c3aed]',
  'light:[--chart-cost:#db2777]',
  'light:[--chart-grid:rgba(15,23,42,0.065)]',
);

/** 顶部标题栏与操作区。 */
export const US_HEAD =
  'us-head flex-none pt-[20px] pr-[56px] pb-[14px] pl-[28px] border-b border-[var(--border-hairline)] flex items-start justify-between gap-[14px] flex-wrap';

/** 标题与副标题容器。 */
export const US_TITLE_WRAP = 'us-title-wrap [&_h2]:m-0 [&_h2]:text-[20px] [&_h2]:leading-[1.35] [&_h2]:font-semibold';

/** 顶部副标题与同步状态行。 */
export const US_SUB =
  'us-sub mt-[4px] mx-0 mb-0 text-[length:var(--text-xs)] text-[var(--ink-muted)] flex items-center gap-[8px] flex-wrap';

/** 同步状态胶囊徽章。 */
export const US_SYNC_PILL =
  'us-sync-pill inline-flex items-center gap-[5px] py-[1px] px-[7px] rounded-[99px] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] text-[var(--ink-secondary)]';

/** 同步状态圆点指示灯。 */
export const US_SYNC_DOT = cn(
  'us-sync-dot w-[6px] h-[6px] rounded-full bg-[var(--status-success)]',
  'data-[state="syncing"]:bg-[var(--status-active)] data-[state="syncing"]:animate-[us-pulse_1.2s_infinite]',
  'data-[state="error"]:bg-[var(--status-attention)]',
);

/** 刷新图标旋转动画。 */
export const US_SPIN = 'us-spin motion-safe:animate-[us-spin_1s_linear_infinite]';

/** 右上角控件组。 */
export const US_CONTROLS = 'us-controls flex items-center gap-[8px] flex-wrap';

/** 分段切换条容器。 */
export const US_SEG =
  'us-seg inline-flex p-[3px] rounded-[10px] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] border border-[var(--border-hairline)] gap-[2px]';

/** 分段切换条按钮。 */
export const US_SEG_BTN = cn(
  'h-[26px] py-0 px-[10px] rounded-[7px] text-[length:var(--text-xs)] text-[var(--ink-secondary)] whitespace-nowrap',
  'hover:text-[var(--ink-primary)]',
  'aria-pressed:bg-[color-mix(in_srgb,var(--surface-popover)_42%,transparent)] aria-pressed:text-[var(--ink-primary)] aria-pressed:font-medium aria-pressed:shadow-[var(--shadow-control)]',
);

/** 通用次级操作按钮。 */
export const US_BTN = cn(
  'us-btn h-[32px] py-0 px-[11px] rounded-[9px] border border-[var(--border-control)]',
  'bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] text-[var(--ink-primary)] text-[length:var(--text-xs)]',
  'inline-flex items-center gap-[6px] enabled:hover:bg-[var(--surface-control-hover)] disabled:opacity-[0.55] disabled:cursor-wait',
);

/** 可滚动内容区（启用容器宽度查询）。 */
export const US_SCROLL = 'us-scroll flex-1 min-h-0 overflow-auto overscroll-contain pt-[18px] px-[28px] pb-[28px] @container';

/** 居中纵向卡片堆栈。 */
export const US_STACK = 'us-stack flex flex-col gap-[16px] max-w-[1040px] mx-auto my-0';

/** 4 列响应式 KPI 指标网格。 */
export const US_KPI_GRID =
  'us-kpi-grid grid grid-cols-4 gap-[12px] [@container_(480px<width<=860px)]:grid-cols-2 [@container_(width<=480px)]:grid-cols-[1fr]';

/** 单个 KPI 指标卡片。 */
export const US_KPI =
  'us-kpi py-[14px] px-[16px] rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--us-card)] flex flex-col gap-[6px]';

/** KPI 顶部标签。 */
export const US_KPI_TOP = 'us-kpi-top text-[length:var(--text-xs)] text-[var(--ink-muted)]';

/** KPI 主数值与迷你折线行。 */
export const US_KPI_VAL_ROW = 'us-kpi-val-row flex items-baseline justify-between gap-[10px]';

/** KPI 主数值文案。 */
export const US_KPI_VAL =
  'us-kpi-val text-[22px] leading-[1.2] font-semibold text-[var(--ink-primary)] tracking-[-0.02em]';

/** KPI 底部说明单行省略文案。 */
export const US_KPI_SUB =
  'us-kpi-sub text-[length:var(--text-xs)] text-[var(--ink-secondary)] whitespace-nowrap overflow-hidden text-ellipsis';

/** KPI 迷你折线 SVG。 */
export const US_SPARK = 'us-spark w-[64px] h-[22px] flex-none';

/** 通用内容卡片。 */
export const US_CARD =
  'us-card py-[16px] px-[18px] rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--us-card)]';

/** 卡片头部标题行。 */
export const US_CARD_HEAD =
  'us-card-head flex items-center justify-between gap-[12px] mb-[12px] flex-wrap [&_h3]:m-0 [&_h3]:text-[length:var(--text-md)] [&_h3]:font-medium';

/** 卡片辅助元信息文案。 */
export const US_CARD_META = 'us-card-meta text-[length:var(--text-xs)] text-[var(--ink-muted)]';

/** Token 构成比例条。 */
export const US_MIX_BAR =
  'us-mix-bar h-[8px] rounded-[99px] overflow-hidden flex gap-[2px] bg-[var(--surface-control)] [&_i]:block [&_i]:h-full [&_i]:rounded-[2px]';

/** Token 构成图例列表。 */
export const US_LEGEND =
  'us-legend mt-[10px] flex flex-wrap gap-[14px] text-[length:var(--text-xs)] text-[var(--ink-secondary)]';

/** 单条图例项。 */
export const US_LEGEND_ITEM =
  'us-legend-item inline-flex items-center gap-[6px] [&_strong]:text-[var(--ink-primary)] [&_strong]:font-medium';

/** 图例色点。 */
export const US_LEGEND_DOT = 'us-legend-dot w-[8px] h-[8px] rounded-full flex-none';

/** 热力图横向滚动包装层。 */
export const US_HEAT_WRAP = 'us-heat-wrap relative overflow-x-auto pt-[3px] pr-[4px] pb-[6px] pl-[2px]';

/** 热力图最小宽度画布。 */
export const US_HEAT_INNER = 'us-heat-inner min-w-[720px] w-full';

/** 热力图月份刻度行。 */
export const US_HEAT_MONTHS = cn(
  'us-heat-months grid [grid-template-columns:repeat(var(--weeks,53),minmax(10px,1fr))] gap-[3px]',
  'mt-0 mr-0 mb-[5px] ml-[24px] text-[10.5px] text-[var(--ink-muted)] h-[14px] [&_span]:whitespace-nowrap',
);

/** 热力图主体（星期列 + 格子网格）。 */
export const US_HEAT_BODY = 'us-heat-body flex gap-[6px] items-start';

/** 热力图左侧星期标签列。 */
export const US_HEAT_WEEKDAYS =
  'us-heat-weekdays w-[18px] flex-none grid [grid-template-rows:repeat(7,13px)] gap-[3px] text-[10px] text-[var(--ink-muted)] leading-[13px]';

/** 热力图 7 行按列流动格子网格。 */
export const US_HEAT_GRID =
  'us-heat-grid flex-1 grid grid-flow-col [grid-template-rows:repeat(7,13px)] [grid-template-columns:repeat(var(--weeks,53),minmax(10px,1fr))] gap-[3px]';

/** 热力图单个日期方格（含 5 档色阶、空占位与选中高亮）。 */
export const US_CELL = cn(
  'us-cell w-full h-[13px] rounded-[3px] bg-[var(--heat-0)] [transition:transform_0.1s_ease]',
  'data-[level="1"]:bg-[var(--heat-1)] data-[level="2"]:bg-[var(--heat-2)]',
  'data-[level="3"]:bg-[var(--heat-3)] data-[level="4"]:bg-[var(--heat-4)]',
  'data-[empty="true"]:bg-transparent data-[empty="true"]:pointer-events-none',
  'hover:scale-[1.22] hover:z-[2]',
  'aria-selected:outline-2 aria-selected:outline-[var(--ink-primary)] aria-selected:outline-offset-[1px] aria-selected:z-[3]',
);

/** 热力图底部汇总与色阶图例栏。 */
export const US_HEAT_FOOT =
  'us-heat-foot mt-[12px] flex items-center justify-between gap-[12px] flex-wrap text-[length:var(--text-xs)] text-[var(--ink-muted)]';

/** 热力图少→多色阶示例。 */
export const US_HEAT_SCALE =
  'us-heat-scale inline-flex items-center gap-[4px] [&_i]:w-[11px] [&_i]:h-[11px] [&_i]:rounded-[3px] [&_i]:inline-block';

/** 选中日期明细条。 */
export const US_DAY_DETAIL = cn(
  'us-day-detail mt-[12px] py-[10px] px-[14px] rounded-[var(--radius-md)] border border-[var(--border-control)]',
  'bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)] flex items-center justify-between gap-[12px] flex-wrap text-[length:var(--text-xs)]',
);

/** 选中日期指标列表。 */
export const US_DAY_METRICS =
  'us-day-metrics flex items-center gap-[14px] flex-wrap text-[var(--ink-secondary)] [&_strong]:text-[var(--ink-primary)] [&_strong]:font-medium';

/** 动态趋势图外框。 */
export const US_CHART_BOX = 'us-chart-box relative w-full h-[186px]';

/** 动态趋势图 SVG。 */
export const US_CHART_SVG = 'us-chart-svg w-full h-full overflow-visible';

/** 动态趋势图单根柱条。 */
export const US_CHART_BAR = 'us-chart-bar cursor-pointer [transition:opacity_0.12s_ease] hover:opacity-[0.85]';

/** 图表与表格空态文案。 */
export const US_CHART_EMPTY =
  'us-chart-empty py-[26px] px-[12px] text-center text-[length:var(--text-xs)] text-[var(--ink-muted)]';

/** 固定定位悬停明细浮层。 */
export const US_TOOLTIP = cn(
  'us-tooltip fixed z-[60] pointer-events-none py-[8px] px-[11px] rounded-[var(--radius-md)]',
  'bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] backdrop-blur-[18px] border border-[var(--border-popover)] shadow-[var(--shadow-popover)]',
  'text-[length:var(--text-xs)] text-[var(--ink-primary)] min-w-[176px]',
);

/** 浮层日期标题。 */
export const US_TOOLTIP_DATE = 'us-tooltip-date font-medium mb-[4px]';

/** 浮层单行指标。 */
export const US_TOOLTIP_ROW =
  'us-tooltip-row flex justify-between gap-[14px] text-[var(--ink-secondary)] [&_strong]:text-[var(--ink-primary)] [&_strong]:font-medium';

/** 按模型 / 按项目明细表格。 */
export const US_TABLE = cn(
  'us-table w-full border-collapse text-[length:var(--text-sm)]',
  '[&_th]:text-left [&_th]:text-[length:var(--text-xs)] [&_th]:font-medium [&_th]:text-[var(--ink-muted)]',
  '[&_th]:pt-0 [&_th]:px-[8px] [&_th]:pb-[9px] [&_th]:border-b [&_th]:border-[var(--border-hairline)]',
  '[&_td]:py-[9px] [&_td]:px-[8px] [&_td]:border-b [&_td]:border-[var(--border-hairline)] [&_td]:align-middle',
  '[&_tr:last-child_td]:border-b-0',
  '[&_th.num]:text-right [&_th.num]:whitespace-nowrap',
  '[&_td.num]:text-right [&_td.num]:whitespace-nowrap',
);

/** 模型或项目主名称。 */
export const US_MODEL_NAME = 'us-model-name font-medium text-[var(--ink-primary)]';

/** 模型供应商或项目路径副标题。 */
export const US_MODEL_SUB = 'us-model-sub text-[length:var(--text-2xs)] text-[var(--ink-muted)] block break-all';

/** 占比进度条轨道。 */
export const US_SHARE_TRACK =
  'us-share-track w-[80px] h-[6px] rounded-[99px] bg-[var(--surface-control)] overflow-hidden inline-block align-middle mr-[8px]';

/** 占比进度条填充。 */
export const US_SHARE_FILL = 'us-share-fill block h-full rounded-[99px] bg-[var(--prism-violet)]';

/** 共享账号配额卡片 2 列网格。 */
export const US_QUOTA_GRID = 'us-quota-grid grid grid-cols-2 gap-[12px] [@container_(width<=680px)]:grid-cols-[1fr]';

/** 单个供应商配额卡片。 */
export const US_QUOTA_CARD =
  'us-quota-card py-[13px] px-[15px] rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)] flex flex-col gap-[10px]';

/** 供应商配额卡片头部。 */
export const US_QUOTA_HEAD = 'us-quota-head flex items-center justify-between gap-[8px] text-[length:var(--text-sm)] font-medium';

/** 供应商头像与名称组。 */
export const US_QUOTA_NAME = cn(
  'us-quota-name inline-flex items-center gap-[7px]',
  '[&_.provider-avatar]:w-[16px] [&_.provider-avatar]:h-[16px] [&_.provider-avatar]:inline-grid [&_.provider-avatar]:place-items-center',
  '[&_.provider-avatar_:is(img,svg)]:w-full [&_.provider-avatar_:is(img,svg)]:h-full [&_.provider-avatar_:is(img,svg)]:object-contain',
);

/** 单条限额窗口行。 */
export const US_QUOTA_ROW = 'us-quota-row flex flex-col gap-[4px] text-[length:var(--text-xs)]';

/** 限额名称与剩余元信息行。 */
export const US_QUOTA_META = 'us-quota-meta flex justify-between gap-[10px] text-[var(--ink-secondary)]';

/** 限额名称单行省略。 */
export const US_QUOTA_LABEL = 'us-quota-label overflow-hidden text-ellipsis whitespace-nowrap';

/** 限额已用进度条轨道。 */
export const US_METER = 'us-meter h-[6px] rounded-[99px] bg-[var(--surface-control)] overflow-hidden';

/** 限额已用进度条填充（按警戒阈值切换状态色）。 */
export const US_METER_FILL = cn(
  'block h-full rounded-[99px] bg-[var(--status-active)]',
  'data-[tone="warning"]:bg-[var(--status-attention)]',
  'data-[tone="error"]:bg-[var(--status-error)]',
);

/** 配额空态提示条。 */
export const US_QUOTA_EMPTY =
  'us-quota-empty flex items-center justify-between gap-[12px] text-[length:var(--text-xs)] text-[var(--ink-muted)] py-[8px] px-0';

/** 配额底部复用说明。 */
export const US_QUOTA_NOTE = cn(US_CARD_META, 'us-quota-note mt-[10px] mx-0 mb-0');

/** 年度回顾顶部主视觉横幅。 */
export const US_WRAP_HERO = cn(
  'us-wrap-hero py-[20px] px-[22px] rounded-[var(--radius-xl)] border border-[var(--border-control)]',
  '[background:linear-gradient(135deg,color-mix(in_srgb,var(--prism-violet)_12%,var(--us-card)),color-mix(in_srgb,var(--prism-cyan)_8%,var(--us-card)))]',
  'flex items-end justify-between gap-[16px] flex-wrap',
  '[&_h3]:mt-[4px] [&_h3]:mx-0 [&_h3]:mb-[6px] [&_h3]:text-[23px] [&_h3]:leading-[1.25] [&_h3]:font-semibold',
  '[&_p]:m-0 [&_p]:text-[length:var(--text-sm)] [&_p]:text-[var(--ink-secondary)]',
);

/** 年度回顾横幅角标。 */
export const US_WRAP_TAG = 'us-wrap-tag text-[length:var(--text-xs)] text-[var(--settings-accent)] font-medium';

/** 年度回顾 3 列响应式亮点卡片网格。 */
export const US_WRAP_GRID =
  'us-wrap-grid grid grid-cols-3 gap-[12px] [@container_(480px<width<=720px)]:grid-cols-2 [@container_(width<=480px)]:grid-cols-[1fr]';

/** 年度回顾单个亮点卡片。 */
export const US_WRAP_CARD = cn(
  'us-wrap-card py-[15px] px-[16px] rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--us-card)] flex flex-col gap-[5px]',
  '[&_small]:text-[length:var(--text-xs)] [&_small]:text-[var(--ink-muted)]',
  '[&_strong]:text-[20px] [&_strong]:font-semibold [&_strong]:text-[var(--ink-primary)]',
  '[&_span]:text-[length:var(--text-xs)] [&_span]:text-[var(--ink-secondary)]',
);

/** 12 个月协作时长柱状图容器。 */
export const US_MONTH_BARS = 'us-month-bars grid grid-cols-12 gap-[8px] items-end h-[108px] pt-[8px]';

/** 单个月份柱列。 */
export const US_MONTH_COL =
  'us-month-col flex flex-col items-center gap-[6px] h-full justify-end [&_em]:not-italic [&_em]:text-[10.5px] [&_em]:text-[var(--ink-muted)]';

/** 单个月份渐变柱条。 */
export const US_MONTH_BAR =
  'us-month-bar w-full max-w-[28px] rounded-t-[5px] rounded-b-[2px] [background:linear-gradient(180deg,var(--prism-cyan),var(--prism-violet))]';

/** 全页空态 / 加载态 / 错误态占位容器。 */
export const US_EMPTY = cn(
  'us-empty py-[56px] px-[24px] text-center flex flex-col items-center gap-[10px] text-[var(--ink-secondary)]',
  '[&_h3]:mt-[4px] [&_h3]:mx-0 [&_h3]:mb-0 [&_h3]:text-[length:var(--text-md)] [&_h3]:text-[var(--ink-primary)]',
  '[&_p]:m-0 [&_p]:max-w-[400px] [&_p]:text-[length:var(--text-sm)] [&_p]:text-[var(--ink-muted)]',
);

/** 底部数据来源说明栏。 */
export const US_NOTE =
  'us-note text-[length:var(--text-2xs)] text-[var(--ink-muted)] flex items-center justify-between gap-[12px] flex-wrap';
