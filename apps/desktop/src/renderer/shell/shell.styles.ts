/** 桌面壳层共用 Tailwind v4 样式常量：窗口骨架、顶栏、状态栏、动作菜单、状态灯与确认/设置弹窗。 */
import { cn } from '../lib/cn';

/** 顶部 2px 四态语义流光光束。 */
export const TOP_PRISM_BEAM_CLASS = cn(
  'top-prism-beam fixed top-0 left-0 right-0 h-[2px] z-[60] opacity-45',
  '[background-image:linear-gradient(90deg,transparent_0%,#f84fcc_22%,#9362f4_50%,#00dbe4_78%,transparent_100%)]',
  '[background-size:200%_100%] [transition:opacity_0.3s_ease,filter_0.3s_ease]',
  '[html[data-run-state="running"]_&]:opacity-96',
  '[html[data-run-state="pause"]_&]:opacity-78 [html[data-run-state="pause"]_&]:[background-image:linear-gradient(90deg,transparent_0%,#00dbe4_35%,#6ee7f2_50%,#00dbe4_65%,transparent_100%)]',
  '[html[data-run-state="pending"]_&]:opacity-92 [html[data-run-state="pending"]_&]:[background-image:linear-gradient(90deg,transparent_0%,#f59e0b_30%,#fbbf24_50%,#f59e0b_70%,transparent_100%)]',
  '[html[data-run-state="unknown"]_&]:opacity-95 [html[data-run-state="unknown"]_&]:[background-image:linear-gradient(90deg,transparent_0%,#f43f5e_30%,#fb7185_50%,#f43f5e_70%,transparent_100%)]',
  '[html[data-shimmer="on"][data-run-state="running"]_&]:animate-[prismSlide_4.2s_linear_infinite]',
  '[html[data-shimmer="on"][data-run-state="pause"]_&]:animate-[prismSlide_9s_ease-in-out_infinite]',
  '[html[data-shimmer="on"][data-run-state="pending"]_&]:animate-[pulseGlow_1.8s_ease-in-out_infinite]',
  '[html[data-shimmer="on"][data-run-state="unknown"]_&]:animate-[pulseGlow_1.8s_ease-in-out_infinite]',
  '[html[data-bg]_&]:[background-image:linear-gradient(90deg,var(--prism-pink),var(--prism-violet),var(--prism-cyan))] [html[data-bg]_&]:shadow-[var(--prism-glow)]',
  'motion-reduce:animate-none! motion-reduce:transition-none!',
);

/** 主舞台容器。 */
export const MAIN_STAGE_CLASS = cn(
  'main-stage m2-main relative flex flex-col min-w-0 min-h-0 h-full overflow-hidden bg-transparent',
  '[container-name:stage] [container-type:inline-size] max-[850px]:col-start-1',
);

/** 主舞台内容区。 */
export const STAGE_BODY_CLASS = 'stage-body relative z-[5] flex-1 min-h-0 flex flex-col';

/** 欢迎舞台容器（居中偏上排布 π 雕塑与输入器，保留底部全景视窗）。 */
export const WELCOME_STAGE_CLASS = cn(
  'welcome-stage welcome-centered flex-1 min-h-full flex flex-col justify-center items-center overflow-y-auto',
  'pt-2 px-[clamp(16px,3.6cqw,44px)] pb-[clamp(110px,23vh,210px)] text-center',
  '[transition:opacity_0.24s_ease,transform_0.24s_cubic-bezier(0.22,1,0.36,1)] [&>*]:shrink-0',
  'motion-safe:starting:opacity-0 motion-safe:opacity-100 motion-reduce:transition-none',
);

/** 欢迎舞台中央垂直堆叠容器。 */
export const WELCOME_CENTER_STACK_CLASS = 'welcome-center-stack flex flex-col items-center w-full max-w-[var(--cp-width)] gap-3';

/** 欢迎页共享输入器槽位。 */
export const WELCOME_DRAFT_SLOT_CLASS = 'cp-slot w-full max-w-[var(--cp-width)] [container-name:draft] [container-type:inline-size]';

/** 悬浮信息卡层：穿透指针事件并保留子内容相对定位以参与尺寸测量。 */
export const HOVER_CARD_LAYER_CLASS = 'pointer-events-none [&_[data-radix-popper-content-wrapper]]:pointer-events-none [&_.m2-hover-bubble]:pointer-events-none';

/** 探索时只隐藏前景，保留舞台的布局尺寸和焦点归还目标。 */
export const WORKBENCH_CHROME_CLASS = cn(
  'data-[exploring]:opacity-0 data-[exploring]:pointer-events-none',
  '[transition:opacity_200ms_ease] motion-reduce:transition-none',
);

/** 窗口根骨架。 */
export const WINDOW_ROOT_CLASS = 'm2-window relative z-[5] flex flex-col h-screen w-screen';

/** 窗口主内容两列网格。 */
export const WINDOW_SHELL_BASE_CLASS = cn(
  'm2-shell relative flex-1 min-h-0 grid',
  '[transition-duration:0.16s] [transition-timing-function:ease]',
  'max-[850px]:grid-cols-[minmax(0,1fr)] max-[850px]:[transition-property:grid-template-columns]',
  '[@media(width>850px)]:grid-cols-[calc(var(--session-width)*var(--sidebar-open))_minmax(0,1fr)]',
  '[@media(width>850px)]:[transition-property:--sidebar-open]',
);

/** 侧栏折叠时的网格态。 */
export const WINDOW_SHELL_COLLAPSED_CLASS = 'sidebar-collapsed [@media(width>850px)]:[--sidebar-open:0]';

/** 拖拽侧栏分隔线时的全局指针与禁选态。 */
export const WINDOW_SHELL_RESIZING_CLASS = 'cursor-col-resize select-none';

/** 侧栏右缘拖拽分隔线。 */
export const SIDEBAR_RESIZE_CLASS = cn(
  'sidebar-resize absolute row-start-1 col-start-2 row-end-2 col-end-3 top-0 bottom-0 -left-[2px] w-[10px] z-[16]',
  'cursor-col-resize touch-none select-none outline-none max-[850px]:hidden',
  '[&:is(:hover,:focus-visible,[data-measure])]:before:content-[""]',
  '[&:is(:hover,:focus-visible,[data-measure])]:before:absolute [&:is(:hover,:focus-visible,[data-measure])]:before:top-0 [&:is(:hover,:focus-visible,[data-measure])]:before:bottom-0 [&:is(:hover,:focus-visible,[data-measure])]:before:left-px [&:is(:hover,:focus-visible,[data-measure])]:before:w-[2px]',
  '[&:is(:hover,:focus-visible,[data-measure])]:before:[background-image:var(--land-seam)]',
  'data-[measure]:after:content-[attr(data-measure)] data-[measure]:after:absolute data-[measure]:after:top-3 data-[measure]:after:left-[14px]',
  'data-[measure]:after:py-1 data-[measure]:after:px-[9px] data-[measure]:after:whitespace-nowrap data-[measure]:after:pointer-events-none',
  'data-[measure]:after:text-[length:var(--text-xs)] data-[measure]:after:tabular-nums data-[measure]:after:text-ink',
  'data-[measure]:after:bg-popover data-[measure]:after:border data-[measure]:after:border-border-popover',
  'data-[measure]:after:rounded-sm data-[measure]:after:shadow-ui-popover',
);

/** 顶栏基础样式。 */
export const TITLEBAR_BASE_CLASS = cn(
  'm2-titlebar h-[38px] shrink-0 grid grid-cols-[268px_minmax(0,1fr)_auto] max-[720px]:grid-cols-[auto_minmax(0,1fr)_auto]',
  'items-center border-b border-hairline bg-[color-mix(in_srgb,var(--surface-chrome)_92%,transparent)]',
  'backdrop-blur-[14px] select-none z-30',
  '[html[data-bg]_&]:bg-[color-mix(in_srgb,var(--surface-chrome)_80%,transparent)] [html[data-bg]_&]:backdrop-blur-[8px]',
  '[-webkit-app-region:drag] [app-region:drag] [&_button]:[-webkit-app-region:no-drag] [&_button]:[app-region:no-drag]',
);

/** 侧栏展开时顶栏左列对齐侧栏宽度。 */
export const TITLEBAR_EXPANDED_CLASS = '[@media(width>850px)]:grid-cols-[var(--session-width,268px)_minmax(0,1fr)_auto]';

/** 顶栏左侧区域。 */
export const TITLEBAR_LEFT_CLASS = 'm2-titlebar-left flex items-center gap-[6px] px-3 h-full max-[540px]:px-[5px] max-[540px]:gap-[2px]';

/** 顶栏品牌首页按钮。 */
export const TITLEBAR_BRAND_BTN_CLASS = 'm2-tb-brand inline-flex items-center justify-center w-7 h-7 rounded-xs mr-1 hover:bg-hover';

/** 顶栏品牌 π 图标容器。 */
export const PI_LOGO_WRAP_CLASS = 'pi-logo-wrap relative inline-flex items-center justify-center w-6 h-6 overflow-hidden rounded-[6px]';

/** 顶栏品牌扫光层。 */
export const PI_SHINE_SWEEP_CLASS = cn(
  'pi-shine-sweep absolute -inset-[40%] pointer-events-none -translate-x-[140%]',
  '[background:linear-gradient(120deg,transparent_35%,rgba(255,255,255,0.65)_50%,transparent_65%)]',
  '[html[data-shimmer="on"]_&]:animate-[logoShine_5.5s_ease-in-out_infinite]',
  'motion-reduce:animate-none! motion-reduce:transition-none!',
);

/** 按下态背景，接上已定义的 --bg-active。 */
export const PRESS_ACTIVE_CLASS = 'enabled:active:bg-[var(--bg-active)]';

/** 禁用控件单独弱化，避免和可点态接近。 */
export const PRESS_DISABLED_CLASS = 'disabled:opacity-[0.38] disabled:saturate-[0.45] disabled:cursor-default disabled:hover:bg-transparent';

/** 顶栏通用图标按钮。 */
export const TITLEBAR_ICON_BTN_CLASS = cn(
  'm2-tb-icon w-7 h-7 rounded-xs inline-flex items-center justify-center text-ink',
  '[transition:background_0.14s,color_0.14s] hover:bg-hover hover:text-ink',
  '[&>span]:inline-flex [&>span]:items-center [&>span]:justify-center',
);

/** 顶栏侧栏切换按钮（含折叠时的待处理琥珀点与未读紫点）。 */
export const SIDEBAR_TOGGLE_BTN_CLASS = cn(
  TITLEBAR_ICON_BTN_CLASS,
  PRESS_ACTIVE_CLASS,
  'relative',
  'data-[pending]:after:content-[""] data-[pending]:after:absolute data-[pending]:after:top-[3px] data-[pending]:after:right-[2px]',
  'data-[pending]:after:w-[6px] data-[pending]:after:h-[6px] data-[pending]:after:rounded-full',
  'data-[pending]:after:bg-status-attention data-[pending]:after:shadow-[0_0_0_2px_var(--surface-chrome)]',
  'data-[unread]:before:content-[""] data-[unread]:before:absolute data-[unread]:before:bottom-[3px] data-[unread]:before:right-[2px]',
  'data-[unread]:before:w-[6px] data-[unread]:before:h-[6px] data-[unread]:before:flex-none data-[unread]:before:rounded-full',
  'data-[unread]:before:bg-prism-violet data-[unread]:before:shadow-[0_0_0_2px_var(--surface-chrome)]',
);

/** 顶栏中央面包屑。 */
export const TITLEBAR_CENTER_CLASS = cn(
  'm2-titlebar-center flex items-center gap-[7px] px-[14px] max-[540px]:px-1',
  'min-w-0 overflow-hidden whitespace-nowrap text-[length:var(--text-sm)] text-ink-muted',
);

/** 顶栏右侧区域。 */
export const TITLEBAR_RIGHT_CLASS = 'm2-titlebar-right flex items-center gap-[6px] h-full pl-2 max-[540px]:p-0 max-[540px]:gap-0';

/** 顶栏智能体快捷图标组。 */
export const AGENT_SHORTCUTS_CLASS = cn(
  'agent-shortcuts flex items-center gap-1 max-[580px]:hidden',
  'after:content-[""] after:w-px after:h-[14px] after:ml-1 after:bg-hairline',
);

/** 顶栏智能体快捷图标按钮。 */
export const AGENT_SHORTCUT_BTN_CLASS = cn(
  TITLEBAR_ICON_BTN_CLASS,
  'aria-pressed:bg-hover aria-pressed:text-ink',
  PRESS_DISABLED_CLASS,
  'focus-visible:outline-2 focus-visible:outline-prism-violet focus-visible:-outline-offset-1',
  'hover:[&_svg]:[stroke:url(#m2PrismGrad)] focus-visible:[&_svg]:[stroke:url(#m2PrismGrad)]',
  'motion-safe:[&_svg]:[transition:transform_180ms_ease] motion-safe:hover:[&_svg]:-translate-y-px motion-safe:active:[&_svg]:scale-[0.92]',
);

/** 窗口控制按钮组。 */
export const WIN_CONTROLS_CLASS = 'm2-win-controls flex items-stretch ml-[2px] [.m2-titlebar_&]:h-full';

/** 窗口最小化/最大化按钮。 */
export const WIN_CTL_BTN_CLASS = cn(
  'win-ctl-btn w-[42px] max-[540px]:w-[30px] h-full inline-flex items-center justify-center',
  'text-ink-secondary [transition:background_0.14s,color_0.14s] hover:bg-hover hover:text-ink',
);

/** 窗口关闭按钮。 */
export const WIN_CTL_CLOSE_BTN_CLASS = cn(WIN_CTL_BTN_CLASS, 'close hover:bg-[#e11d48] hover:text-white');

/** 底部全局状态栏（含子级状态项共用基础规则）。 */
export const STATUSBAR_CLASS = cn(
  'm2-statusbar h-[26px] shrink-0 flex items-center justify-between px-3 max-[540px]:px-1',
  'border-t border-hairline bg-[color-mix(in_srgb,var(--surface-chrome)_95%,transparent)]',
  '[html[data-bg]_&]:bg-[color-mix(in_srgb,var(--surface-chrome)_56%,transparent)] [html[data-bg]_&]:backdrop-blur-[8px] [html[data-bg]_&]:backdrop-saturate-[124%]',
  'text-[length:var(--text-2xs)] text-ink-muted select-none z-30',
  '[&_:where(.m2-sb-item)]:inline-flex [&_:where(.m2-sb-item)]:items-center [&_:where(.m2-sb-item)]:gap-[6px]',
  '[&_:where(.m2-sb-item)]:h-5 [&_:where(.m2-sb-item)]:px-[6px] [&_:where(.m2-sb-item)]:rounded-xs',
  '[&_:where(.m2-sb-item)]:text-ink-secondary [&_:where(.m2-sb-item)]:text-[11.5px] [&_:where(.m2-sb-item)]:[transition:background_0.12s,color_0.12s]',
  '[&_:where(.m2-sb-item:not(.static)):hover]:bg-hover [&_:where(.m2-sb-item:not(.static)):hover]:text-ink',
  '[&_:where(.m2-sb-item_.mono)]:font-sans',
);

/** 状态栏左侧区域。 */
export const STATUSBAR_LEFT_CLASS = 'm2-sb-left flex items-center min-w-0 gap-[6px] max-[540px]:gap-px';

/** 状态栏缓存保活轻量提示。 */
export const STATUSBAR_WARMING_CLASS = cn(
  'm2-sb-warming inline-flex items-center gap-[5px] px-[6px] text-ink-muted text-[11.5px] whitespace-nowrap',
  'before:content-[""] before:w-[5px] before:h-[5px] before:rounded-full before:bg-prism-violet before:opacity-72',
);

/** 状态指示灯基础尺寸与排版（调用方前置 `status-lamp ${kind}` 语义标记）。 */
export const STATUS_LAMP_BASE_CLASS = 'w-[7px] h-[7px] rounded-[99px] shrink-0 inline-block';
export const STATUS_LAMP_KIND_CLASS = {
  active: 'bg-status-active shadow-[0_0_0_3px_var(--status-active-halo)]',
  attention: 'bg-status-attention shadow-[0_0_0_3px_var(--status-attention-halo)]',
  idle: 'bg-status-idle shadow-[0_0_0_2.5px_var(--status-idle-halo)]',
} as const;

/** 会话/项目操作浮层菜单容器。 */
export const ACTION_MENU_CLASS = cn(
  'm2-action-menu relative z-[85] w-[224px] p-[6px] rounded-lg',
  'bg-popover border border-border-popover shadow-ui-popover flex flex-col gap-px',
);

/** 浮层菜单项。 */
export const MENU_ITEM_CLASS = cn(
  'm2-menu-item w-full h-[33px] flex items-center gap-[10px] px-[10px] rounded-sm',
  'text-ink text-[length:var(--text-sm)] font-[450] text-left [transition:background_0.1s]',
  'hover:bg-hover data-[highlighted]:bg-hover data-[highlighted]:outline-none',
  '[&_svg]:text-ink-secondary [&_svg]:shrink-0',
);

/** 浮层危险操作菜单项。 */
export const MENU_ITEM_DANGER_CLASS = cn(MENU_ITEM_CLASS, 'danger text-status-error [&_svg]:text-status-error');

/** 浮层菜单快捷键标签。 */
export const MENU_KBD_CLASS = 'm2-menu-kbd ml-auto text-[length:var(--text-2xs)] text-ink-muted font-sans';

/** 浮层菜单分割线。 */
export const MENU_SEP_CLASS = 'm2-menu-sep h-px my-1 mx-[6px] bg-hairline';

/** 二次确认与项目设置弹窗遮罩。 */
export const CONFIRM_OVERLAY_CLASS = 'desktop-confirm-overlay fixed inset-0 z-[90] bg-[rgba(15,23,42,0.26)] dark:bg-[rgba(0,0,0,0.58)]';

/** 二次确认弹窗容器。 */
export const CONFIRM_DIALOG_CLASS = cn(
  'desktop-confirm-dialog fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[91]',
  'w-[min(420px,calc(100%-32px))] py-[18px] px-5 border border-border-popover rounded-xl bg-popover shadow-ui-popover text-ink',
);

/** 弹窗标题。 */
export const CONFIRM_TITLE_CLASS = 'm-0 mr-6 text-[length:var(--text-md)] font-semibold leading-[1.45]';

/** 弹窗描述文案。 */
export const CONFIRM_DESC_CLASS = 'mt-[10px] mb-0 text-ink-secondary text-[length:var(--text-sm)] leading-[1.55] break-words';

/** 弹窗底部操作区。 */
export const CONFIRM_ACTIONS_CLASS = 'desktop-confirm-actions flex justify-end gap-2 mt-[18px]';

/** 弹窗取消按钮。 */
export const CONFIRM_CANCEL_BTN_CLASS = cn(
  'desktop-confirm-cancel h-8 px-[14px] rounded-sm text-[length:var(--text-sm)] font-medium [transition:background-color_0.12s,opacity_0.12s]',
  'border border-border-control bg-control text-ink enabled:hover:bg-control-hover',
  'focus-visible:outline-2 focus-visible:outline-prism-violet focus-visible:outline-offset-2 disabled:opacity-55 disabled:cursor-default',
);

/** 弹窗危险确认按钮。 */
export const CONFIRM_DANGER_BTN_CLASS = cn(
  'desktop-confirm-danger h-8 px-[14px] rounded-sm text-[length:var(--text-sm)] font-medium [transition:background-color_0.12s,opacity_0.12s]',
  'border border-transparent bg-status-error dark:bg-[color-mix(in_srgb,var(--status-error)_74%,#9f1239)] text-white',
  'enabled:hover:opacity-90 focus-visible:outline-2 focus-visible:outline-prism-violet focus-visible:outline-offset-2 disabled:opacity-55 disabled:cursor-default',
);

/** 弹窗右上角关闭按钮。 */
export const DIALOG_CLOSE_BTN_CLASS = 'desktop-copy-close absolute top-[10px] right-[10px] p-[5px] rounded-sm hover:bg-hover';
