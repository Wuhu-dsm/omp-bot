/** 全局底栏原生配额条、配额详情浮层、右键选择浮层与今日 Token 入口的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';

/** 16px 供应商头像通用布局（底栏配额条与右键选择浮层共用）。 */
const QUOTA_AVATAR_16 = cn(
  '[&_.provider-avatar]:inline-grid [&_.provider-avatar]:place-items-center [&_.provider-avatar]:w-[16px] [&_.provider-avatar]:h-[16px]',
  '[&_.provider-avatar]:flex-none [&_.provider-avatar]:text-[length:var(--text-xs)] [&_.provider-avatar]:leading-none',
  '[&_.provider-avatar_:is(img,svg)]:w-full [&_.provider-avatar_:is(img,svg)]:h-full [&_.provider-avatar_:is(img,svg)]:object-contain',
);

/** 20px 供应商头像通用布局（配额详情浮层内的供应商分组标题）。 */
const QUOTA_AVATAR_20 = cn(
  '[&_.provider-avatar]:inline-grid [&_.provider-avatar]:place-items-center [&_.provider-avatar]:w-[20px] [&_.provider-avatar]:h-[20px]',
  '[&_.provider-avatar]:flex-none [&_.provider-avatar]:text-[length:var(--text-xs)] [&_.provider-avatar]:leading-none',
  '[&_.provider-avatar_:is(img,svg)]:w-full [&_.provider-avatar_:is(img,svg)]:h-full [&_.provider-avatar_:is(img,svg)]:object-contain',
);

/** 底栏配额条容器（空间不足时仅截去整项，保持底栏定高）。 */
export const QUOTA_STRIP = cn(
  'quota-strip min-w-0 whitespace-nowrap flex items-center border-s border-[var(--border-control)] ps-[5px]',
  '[@media(max-width:500px)]:ps-[1px]',
  QUOTA_AVATAR_16,
);

/** 底栏配额触发按钮（沿用状态栏基础项 `.m2-sb-item`）。 */
export const QUOTA_BUTTON =
  'm2-sb-item quota-button min-w-0 [&.quota-button[aria-expanded=true]]:bg-[var(--surface-selected)]';

/** 底栏配额多供应商值列表（定高 20px 折行裁切，窄窗下自动隐藏）。 */
export const QUOTA_VALUES = cn(
  'quota-values min-w-0 flex items-center flex-wrap h-[20px] overflow-hidden gap-y-0 gap-x-[12px]',
  '[@media(max-width:500px)]:gap-x-[6px] [@media(max-width:390px)]:hidden',
  '[&>span]:flex [&>span]:items-center [&>span]:h-[20px] [&>span]:gap-[5px] [&>span]:text-[var(--ink-primary)] [&>span]:font-medium',
);

/** 底栏内嵌手动刷新按钮。 */
export const QUOTA_REFRESH_STRIP = cn(
  'quota-refresh flex-none flex items-center py-[3px] px-[6px] text-[var(--ink-secondary)] rounded-[var(--radius-xs)]',
  'enabled:hover:bg-[var(--surface-selected)] disabled:opacity-50 disabled:cursor-wait',
  '[@media(max-width:500px)]:hidden',
);

/** 配额浮层标题栏手动刷新按钮。 */
export const QUOTA_REFRESH_PANEL = cn(
  'quota-refresh flex-none flex items-center gap-[8px] rounded-[var(--radius-sm)] p-[6px] me-auto',
  'enabled:hover:bg-[var(--surface-hover)] enabled:hover:text-[var(--ink-primary)] disabled:opacity-50 disabled:cursor-wait',
);

/** 手动刷新旋转图标。 */
export const QUOTA_SPIN_ICON =
  'quota-spin-icon motion-safe:in-data-[refreshing=true]:animate-[quota-spin_1.2s_linear_infinite]';

/** 配额详情浮层与右键选择浮层共用的外框、定位、排版与双主题变量。 */
const QUOTA_PANEL_BASE = cn(
  'fixed [inset:auto_auto_33px_clamp(8px,100vw_-_480px,110px)]',
  'max-h-[min(590px,100dvh_-_54px)] m-0',
  'border border-[var(--border-popover)] shadow-[var(--shadow-popover)]',
  'text-[var(--ink-primary)] bg-[var(--surface-popover)]',
  'font-normal text-[length:var(--text-sm)] leading-[1.5] font-sans tabular-nums whitespace-normal',
  'dark:[--quota-accent:#80b4ff]',
  '[&:popover-open]:flex [&:popover-open]:flex-col',
);

/** 配额详情主浮层（`#quota-view`）。 */
export const QUOTA_VIEW_PANEL = cn(
  'quota-panel',
  QUOTA_PANEL_BASE,
  'w-[min(460px,100vw_-_16px)] overflow-hidden p-0 rounded-[var(--radius-xl)]',
);

/** 配额浮层顶部标题栏。 */
export const QUOTA_PANEL_HEADER =
  'flex items-center pt-[12px] pr-[12px] pb-[8px] pl-[18px] gap-[3px] text-[var(--ink-secondary)]';

/** 配额浮层标题。 */
export const QUOTA_PANEL_TITLE = 'font-semibold m-0 text-[length:var(--text-md)] text-[var(--ink-primary)]';

/** 配额浮层通用工具按钮（已用/剩余切换、展示项设置）。 */
export const QUOTA_PANEL_BTN = cn(
  'flex items-center gap-[8px] rounded-[var(--radius-sm)] p-[6px]',
  'enabled:hover:bg-[var(--surface-hover)] enabled:hover:text-[var(--ink-primary)]',
);

/** 详细/精简切换分段容器。 */
export const QUOTA_TABS =
  'quota-tabs flex items-center gap-[8px] p-[3px] border border-[var(--border-control)] rounded-[var(--radius-md)] mt-0 mx-[14px] mb-[10px]';

/** 详细/精简切换分段按钮。 */
export const QUOTA_TAB_BTN = cn(
  'flex items-center gap-[8px] rounded-[var(--radius-sm)] flex-1 justify-center p-[3px] text-[var(--ink-secondary)]',
  'aria-pressed:bg-[var(--surface-selected)] aria-pressed:text-[var(--ink-primary)] aria-pressed:font-medium',
  'enabled:hover:bg-[var(--surface-hover)] enabled:hover:text-[var(--ink-primary)]',
);

/** 配额浮层常规状态提示文案。 */
export const QUOTA_STATUS_MSG = 'text-[var(--ink-secondary)] mt-0 mx-[16px] mb-[12px]';

/** 配额浮层错误提示文案。 */
export const QUOTA_ERROR_MSG = 'quota-error text-[var(--status-error)] mt-0 mx-[16px] mb-[12px]';

/** 配额列表滚动区域。 */
export const QUOTA_LIST = 'quota-list overflow-auto overscroll-contain border-t border-[var(--border-hairline)] p-[6px]';

/** 单个供应商分组容器。 */
export const QUOTA_PROVIDER = cn('quota-provider', QUOTA_AVATAR_20);

/** 详细模式下的供应商分组标题。 */
export const QUOTA_PROVIDER_TITLE =
  'flex items-center gap-[8px] font-semibold m-0 text-[length:var(--text-md)] py-[10px] px-[12px] w-full text-start';

/** 精简模式下的供应商折叠摘要按钮。 */
export const QUOTA_SUMMARY_BTN = cn(
  'quota-summary flex items-center gap-[8px] rounded-[var(--radius-sm)] py-[10px] px-[12px] w-full text-start',
  'enabled:hover:bg-[var(--surface-hover)] enabled:hover:text-[var(--ink-primary)]',
  '[&_strong]:font-semibold [&_strong]:m-0 [&_strong]:overflow-hidden [&_strong]:whitespace-nowrap [&_strong]:text-ellipsis [&_strong]:me-auto',
  '[&>svg]:text-[var(--ink-secondary)] [&[aria-expanded=true]>svg]:rotate-90',
  '[&_time]:text-[length:var(--text-xs)] [&_time]:text-[var(--ink-secondary)] [&_time]:whitespace-nowrap',
  '[@media(max-width:500px)]:[&_time]:text-[length:var(--text-2xs)] [@media(max-width:390px)]:[&_time]:hidden',
  '[&_b]:font-semibold [&_b]:m-0 [&_b]:text-end [&_b]:min-w-[42px]',
);

/** 限额进度条基础轨道。 */
const QUOTA_METER_BASE = 'quota-meter h-[6px] rounded-[6px] bg-[var(--surface-selected)] block overflow-hidden';

/** 精简摘要行内的定宽进度条轨道（窄窗隐藏）。 */
export const QUOTA_METER_SUMMARY = cn(QUOTA_METER_BASE, 'w-[40px] flex-none [@media(max-width:500px)]:hidden');

/** 详细限额行内的全宽进度条轨道。 */
export const QUOTA_METER_LIMIT = cn(QUOTA_METER_BASE, 'my-[6px] mx-0');

/** 限额进度条填充。 */
export const QUOTA_METER_FILL = 'block h-full bg-[var(--status-success)] rounded-[inherit]';

/** 单个账号配额卡片。 */
export const QUOTA_ACCOUNT = cn(
  'quota-account mt-0 mx-[8px] mb-[10px] py-[11px] px-[13px] rounded-[var(--radius-lg)]',
  'border border-[var(--border-control)] [overflow-wrap:anywhere]',
  'data-[preferred="true"]:border-[color-mix(in_srgb,var(--quota-accent,#2c73c9)_36%,var(--border-control))]',
  '[&_small]:text-[length:var(--text-xs)] [&_small]:text-[var(--ink-secondary)] [&_small]:block [&_small]:mt-[4px]',
);

/** 账号卡片顶部名称与操作栏。 */
export const QUOTA_ACCOUNT_NAME = 'quota-account-name flex items-center justify-between gap-[8px] flex-wrap';

/** 账号名称与优先徽章组。 */
export const QUOTA_ACCOUNT_TITLE =
  'quota-account-title flex items-center gap-[6px] min-w-0 flex-wrap [&_strong]:font-medium [&_strong]:m-0';

/** 账号更新时间与切换优先按钮组。 */
export const QUOTA_ACCOUNT_META =
  'quota-account-meta flex items-center gap-[8px] flex-none ms-auto [&_time]:text-[length:var(--text-xs)] [&_time]:text-[var(--ink-secondary)] [&_time]:whitespace-nowrap';

/** 当前优先账号徽章。 */
export const QUOTA_BADGE = cn(
  'quota-badge inline-flex items-center flex-none py-[1px] px-[7px] rounded-[999px]',
  'text-[length:var(--text-2xs)] font-medium leading-[1.5]',
  'text-[var(--quota-accent,#2c73c9)]',
  'bg-[color-mix(in_srgb,var(--quota-accent,#2c73c9)_12%,transparent)]',
  'border border-[color-mix(in_srgb,var(--quota-accent,#2c73c9)_26%,transparent)]',
);

const QUOTA_SWITCH_BASE = cn(
  'flex items-center gap-[8px] min-h-[24px] py-[2px] px-[8px] border rounded-[var(--radius-sm)]',
  'text-[length:var(--text-xs)] leading-[1.3] whitespace-nowrap',
  'enabled:hover:bg-[var(--surface-hover)] enabled:hover:text-[var(--ink-primary)]',
  'disabled:opacity-[0.55] disabled:cursor-default',
);

/** 设为默认优先账号按钮。 */
export const QUOTA_SWITCH_PRIMARY = cn('quota-switch', QUOTA_SWITCH_BASE, 'border-[var(--border-control)] text-[var(--ink-primary)]');

/** 恢复自动调度次级按钮。 */
export const QUOTA_SWITCH_SUBTLE = cn(
  'quota-switch quota-switch-subtle',
  QUOTA_SWITCH_BASE,
  'text-[var(--ink-secondary)] border-[var(--border-hairline)]',
);

/** 单条原生限额窗口容器。 */
export const QUOTA_LIMIT = 'quota-limit mt-[12px]';

/** 限额窗口标题、重置时间与主读数行。 */
export const QUOTA_LIMIT_HEAD = cn(
  'flex items-center gap-x-[8px] gap-y-[3px] flex-wrap',
  '[&_strong]:font-semibold [&_strong]:m-0',
  '[&_time]:text-[length:var(--text-xs)] [&_time]:text-[var(--ink-secondary)] [&_time]:whitespace-nowrap',
  '[&_b]:font-semibold [&_b]:m-0 [&_b]:text-end [&_b]:min-w-[42px] [&_b]:ms-auto',
);

/** 右键底栏展示项选择浮层（`#quota-choices`）。 */
export const QUOTA_CHOICES_PANEL = cn(
  'quota-panel quota-choices',
  QUOTA_PANEL_BASE,
  'w-max max-w-[min(320px,100vw_-_16px)] p-[5px] overflow-auto rounded-[var(--radius-lg)]',
  QUOTA_AVATAR_16,
);

/** 右键选择浮层单个复选/操作按钮。 */
export const QUOTA_CHOICE_BTN = cn(
  'flex items-center flex-none whitespace-nowrap pt-[7px] pr-[12px] pb-[7px] pl-[8px] gap-[7px] rounded-[var(--radius-sm)]',
  'enabled:hover:bg-[var(--surface-hover)] enabled:hover:text-[var(--ink-primary)]',
  '[&[aria-checked=false]>svg]:invisible',
  '[&>span:last-child]:overflow-hidden [&>span:last-child]:whitespace-nowrap [&>span:last-child]:text-ellipsis',
);

/** 底栏左侧「今日 Token」轻入口容器。 */
export const TODAY_TOKEN_STRIP =
  'today-token-strip flex items-center flex-none border-s border-[var(--border-control)] ps-[5px]';

/** 底栏「今日 Token」触发按钮（高于状态栏基础 `.m2-sb-item` 的间距覆盖）。 */
export const TODAY_TOKEN_BTN =
  'm2-sb-item today-token-btn inline-flex items-center [&.today-token-btn]:gap-[5px] whitespace-nowrap [&_b]:font-medium [&_b]:text-[var(--ink-primary)]';

/** 底栏「今日 Token」圆点指示器。 */
export const TODAY_TOKEN_DOT = 'today-token-dot w-[6px] h-[6px] rounded-full bg-[var(--status-active)] flex-none';
