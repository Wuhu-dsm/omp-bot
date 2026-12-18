/** 停驻区外壳、并发切换条、表单卡片与待发队列的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';

/** 停驻区共享 CSS 变量，保证脱离旧原型样式后双主题色彩、阴影与字族一致。 */
export const DK_VARS = cn(
  '[--dk-subtle:color-mix(in_srgb,var(--ink-secondary)_76%,var(--ink-muted))]',
  '[--dk-accent:color-mix(in_srgb,var(--prism-violet)_70%,var(--ink-primary))]',
  '[--dk-edge:color-mix(in_srgb,var(--ink-primary)_12%,transparent)]',
  '[--dk-shadow:0_1px_2px_rgb(20_24_35/5%),0_8px_24px_-10px_rgb(20_24_35/9%)]',
  'dark:[--dk-shadow:0_3px_18px_-6px_rgb(0_0_0/32%)]',
  '[--dk-panel:var(--surface-popover)] [--dk-face:var(--font-sans)]',
);

/** 正式对话区中停驻卡片与队列面板共用的双主题毛玻璃表面。 */
export const DK_CHAT_GLASS = cn(
  '[.desktop-chat_&]:dark:bg-[color-mix(in_srgb,var(--surface-popover)_28%,transparent)]',
  '[.desktop-chat_&]:dark:backdrop-blur-[24px]',
  '[.desktop-chat_&]:light:bg-[color-mix(in_srgb,#ffffff_32%,transparent)]',
  '[.desktop-chat_&]:light:backdrop-blur-[24px]',
);

/** 停驻区按钮通用交互过渡与焦点环。 */
export const DK_BTN_BASE = cn(
  'transition-[background-color,color,opacity] duration-[140ms]',
  'focus-visible:outline-2 focus-visible:outline-[var(--prism-violet)] focus-visible:-outline-offset-2',
);

/** 停驻区外层面板容器（命名容器 `dock`），无可见子区时自动折叠隐藏。 */
export const DK_PANELS = cn(
  'dk-panels',
  DK_VARS,
  '@container/dock min-h-0 flex flex-col gap-[8px]',
  'mt-[-9px] mx-[-10px] mb-0 pt-[9px] px-[10px] pb-[7px]',
  'overflow-y-auto overscroll-contain [scrollbar-width:thin]',
  '[&:not(:has(section:not([hidden])))]:hidden',
  '[@media(max-height:660px)]:gap-[6px] [@media(max-height:660px)]:pb-[5px]',
  'motion-reduce:[&_*]:!animate-none motion-reduce:[&_*]:!transition-none',
);

/** 当前阻塞请求容器，按卡片类型、折叠态与容器宽度维持原型最小高度。 */
export const DK_REQUEST = cn(
  'flex flex-col [&[hidden]]:hidden',
  '[&:not(:has(.qa-card,.is-folded))]:min-h-[124px]',
  '[@container_dock_(max-width:520px)]:[&:not(:has(.qa-card,.is-folded))]:min-h-[146px]',
  '[&:has(.qa-card:not(.is-folded))]:min-h-[142px]',
  '[@container_dock_(max-width:560px)_and_(min-width:361px)]:[&:has(.qa-card[data-pages="1"]:not(.is-folded))]:min-h-[168px]',
  '[@container_dock_(max-width:360px)]:[&:has(.qa-card[data-pages="1"]:not([data-prompt="approval"],.is-folded))]:min-h-[168px]',
  '[@container_dock_(max-width:360px)]:[&:has([data-prompt="approval"]:not(.is-folded))]:min-h-[190px]',
  '[@container_dock_(max-width:560px)]:[&:has(.qa-card:not([data-pages="1"],.is-folded))]:min-h-[205px]',
  '[&:has(.is-folded)]:min-h-0 [&:has(.is-folded)]:shrink-0',
);

/** 当前请求逻辑边界，不增加额外布局层级。 */
export const DK_CURRENT = 'dk-current contents';

/** 已提交插话等待本轮接收的状态胶囊。 */
export const DK_STEER_STATUS = cn(
  'dk-steer-status flex-none self-center py-[5px] px-[12px] rounded-[16px]',
  'text-[var(--ink-primary)] bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)] border border-[var(--border-hairline)] text-[13px] leading-[1.5]',
);

/** 子代理请求来源提示条。 */
export const DK_SUBAGENT_SOURCE = 'dk-subagent-source flex items-center flex-wrap gap-[5px] py-[3px] px-[9px] text-[var(--ink-secondary)] text-[12px] [overflow-wrap:anywhere]';
/** 子代理名称跳转按钮。 */
export const DK_SUBAGENT_BTN = cn(DK_BTN_BASE, 'py-[3px] px-[4px] rounded-[5px] text-[var(--dk-accent)] [font:inherit] hover:bg-[var(--surface-hover)]');
/** 子代理状态辅助文案。 */
export const DK_SUBAGENT_SMALL = 'text-[var(--ink-muted)]';

/** 非子代理工具调用来源栏。 */
export const DK_SOURCE_BAR = cn(
  'dk-source-bar flex items-center gap-[8px] min-w-0 pt-[2px] pr-[4px] pb-[4px] pl-[8px] text-[12px] text-[var(--ink-muted)]',
  '[@container_dock_(max-width:560px)]:pt-[1px] [@container_dock_(max-width:560px)]:pr-[2px]',
  '[@container_dock_(max-width:560px)]:pb-[3px] [@container_dock_(max-width:560px)]:pl-[6px]',
);
/** 工具调用来源单行省略文案。 */
export const DK_SOURCE_TEXT = 'dk-source-text min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap';
/** 定位到对应工具调用行的按钮。 */
export const DK_LOCATE_BTN = cn(
  'dk-locate-btn', DK_BTN_BASE,
  'flex-none ml-auto inline-flex items-center gap-[4px] h-[22px] py-0 px-[7px] rounded-[6px]',
  'text-[12px] text-[var(--dk-accent)] bg-transparent hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]',
);

const DK_ICON_COMMON = cn(
  'dk-icon', DK_BTN_BASE,
  'flex-none inline-grid place-items-center text-[var(--dk-subtle)]',
  'enabled:hover:bg-[var(--surface-hover)] enabled:active:bg-[var(--surface-selected)]',
  'disabled:cursor-default disabled:opacity-[0.46]',
);

/** 停驻区各场景图标按钮变体样式映射。 */
export const DK_ICON_VARIANTS = {
  /** 默认行内图标按钮（如听写按钮）。 */
  default: cn(DK_ICON_COMMON, 'w-[28px] h-[28px] rounded-[8px] enabled:hover:text-[var(--ink-primary)]'),
  /** 问卷卡片头部工具按钮（折叠、关闭）。 */
  tool: cn(DK_ICON_COMMON, 'w-[28px] h-[28px] rounded-full enabled:hover:text-[var(--ink-primary)] [@container_dock_(max-width:560px)]:w-[26px]'),
  /** 多题翻页按钮。 */
  pager: cn(DK_ICON_COMMON, 'w-[28px] h-[28px] rounded-full enabled:hover:text-[var(--ink-primary)] [@container_dock_(max-width:560px)]:w-[26px] [@container_dock_(max-width:560px)]:h-[24px]'),
  /** 并发请求切换栏翻页按钮。 */
  switcher: cn(DK_ICON_COMMON, 'w-[24px] h-[24px] rounded-full enabled:hover:text-[var(--ink-primary)]'),
  /** 待发队列单行操作按钮。 */
  queueRow: cn(DK_ICON_COMMON, 'w-[25px] h-[25px] rounded-[8px] enabled:hover:text-[var(--ink-primary)] [@container_dock_(max-width:460px)]:w-[23px]'),
  /** 待发队列撤回按钮，悬停转为错误语义色。 */
  queueRowDanger: cn(DK_ICON_COMMON, 'w-[25px] h-[25px] rounded-[8px] enabled:hover:text-[var(--status-error)] [@container_dock_(max-width:460px)]:w-[23px]'),
} as const;

/** 命令词法着色样式（与历史结果代码块共享双主题色值）。 */
export const DK_TOKEN_CLASSES = {
  /** 命令名。 */ cmd: 'dk-cmd text-[#c02c58] dark:text-[#ff91b3]',
  /** 引号字符串。 */ str: 'dk-str text-[#517604] dark:text-[#b2d988]',
  /** 操作符与选项前缀。 */ op: 'dk-op text-[#9f6315] dark:text-[#efbd73]',
} as const;

/** 并发请求切换栏。 */
export const DK_SWITCHER = cn(
  'dk-switcher flex items-center gap-[8px] min-w-0 pt-[2px] pr-[2px] pb-[7px] pl-[6px] mb-[4px] border-b border-[var(--border-hairline)]',
  '[@container_dock_(max-width:560px)]:pt-[1px] [@container_dock_(max-width:560px)]:pr-0',
  '[@container_dock_(max-width:560px)]:pb-[6px] [@container_dock_(max-width:560px)]:pl-[4px] [@container_dock_(max-width:560px)]:gap-[4px]',
);
/** 并发请求横向页签列表。 */
export const DK_SWITCHER_TABS = 'dk-switcher-tabs flex-1 min-w-0 flex items-center gap-[4px] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';
/** 并发请求页签基础样式。 */
export const DK_SWITCHER_TAB_BASE = cn(
  'dk-switcher-tab', DK_BTN_BASE,
  'flex-none inline-flex items-center gap-[5px] max-w-[176px] h-[26px] py-0 pr-[9px] pl-[6px] rounded-full border text-[12.5px] leading-none whitespace-nowrap',
  '[@container_dock_(max-width:560px)]:max-w-[132px] [@container_dock_(max-width:560px)]:pr-[7px]',
  '[@container_dock_(max-width:560px)]:pl-[5px] [@container_dock_(max-width:560px)]:text-[12px]',
);
/** 并发请求页签未选中态。 */
export const DK_SWITCHER_TAB_INACTIVE = 'border-transparent bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]';
/** 并发请求页签选中态。 */
export const DK_SWITCHER_TAB_ACTIVE = 'bg-[var(--qa-active,var(--surface-selected))] border-[var(--border-hairline)] text-[var(--ink-primary)] font-medium';
/** 并发请求页签序号圆标基础样式。 */
export const DK_TAB_INDEX_BASE = 'dk-tab-index flex-none w-[16px] h-[16px] inline-grid place-items-center rounded-full text-[11px]';
/** 并发请求页签序号未选中态。 */
export const DK_TAB_INDEX_INACTIVE = 'bg-[color-mix(in_srgb,var(--ink-primary)_8%,transparent)] text-[var(--ink-secondary)]';
/** 并发请求页签序号选中态。 */
export const DK_TAB_INDEX_ACTIVE = 'bg-[color-mix(in_srgb,var(--prism-violet)_22%,transparent)] text-[var(--dk-accent)]';
/** 并发请求页签文本。 */
export const DK_TAB_LABEL = 'dk-tab-label min-w-0 overflow-hidden text-ellipsis';
/** 并发请求脏草稿圆点。 */
export const DK_TAB_DOT = 'dk-tab-dot flex-none w-[5px] h-[5px] rounded-full bg-[var(--prism-violet)]';
/** 并发请求右侧翻页控件组。 */
export const DK_SWITCHER_PAGER = 'dk-switcher-pager flex-none inline-flex items-center gap-[2px]';
/** 并发请求计数文本。 */
export const DK_SWITCHER_COUNT = 'dk-switcher-count min-w-[34px] text-center text-[12px] text-[var(--ink-secondary)] tabular-nums';

/** 输入/表单/写保护停驻卡片（`.dk-card`）。 */
export const DK_CARD = cn(
  'dk-card', DK_VARS,
  'flex flex-col min-h-0 max-h-[clamp(166px,40vh,352px)] pt-[14px] px-[16px] pb-[12px] gap-[10px]',
  'border border-[var(--dk-edge)] rounded-[18px] bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)] shadow-[0_2px_6px_rgb(15_23_42/3%)]',
  'animate-[dk-enter_0.19s_cubic-bezier(0.22,0.9,0.35,1)_both]',
  '[@container_dock_(max-width:520px)]:p-[12px] [@container_dock_(max-width:520px)]:gap-[8px]',
  '[@media(max-height:660px)]:py-[10px] [@media(max-height:660px)]:gap-[7px]',
  DK_CHAT_GLASS,
);
/** 表单卡片头部。 */
export const DK_CARD_HEADER = 'flex items-center gap-[8px] [&>svg]:flex-none [&>svg]:text-[var(--status-attention)]';
/** 表单卡片标题。 */
export const DK_CARD_TITLE = 'font-medium text-[15px] leading-[22px] [font-family:var(--dk-face)] text-[var(--ink-primary)] m-0';
/** 表单卡片可滚动内容区。 */
export const DK_CONTENT = 'dk-content overflow-y-auto [scrollbar-width:thin] overscroll-contain min-h-0 select-text [overflow-wrap:anywhere] [&_p]:m-0 [&_p]:mb-[8px] [&_p]:text-[var(--ink-secondary)] [&_p]:text-[13px]';
/** 表单字段网格容器。 */
export const DK_FIELDS = 'dk-fields flex flex-wrap gap-[10px] [@container_dock_(max-width:520px)]:gap-[7px]';
/** 单字段标签容器。 */
export const DK_FIELD = 'dk-field flex flex-[1_1_132px] min-w-0 flex-col gap-[5px]';
/** 单字段标签标题。 */
export const DK_FIELD_LABEL = 'text-[var(--ink-secondary)] text-[13px]';
/** 单字段输入控件（input / select / textarea）。 */
export const DK_FIELD_CONTROL = cn(
  'bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] text-[var(--ink-primary)] rounded-[8px] border border-[var(--dk-edge)]',
  'm-0 py-[7px] px-[10px] w-full min-w-0 leading-[20px] resize-none placeholder:text-[var(--dk-subtle)]',
  'aria-[invalid=true]:focus:outline aria-[invalid=true]:focus:outline-1 aria-[invalid=true]:focus:outline-[var(--status-error)] aria-[invalid=true]:focus:-outline-offset-1',
  '[@container_dock_(max-width:520px)]:py-[5px] [@container_dock_(max-width:520px)]:px-[7px]',
);
/** 复选框标签基础样式。 */
export const DK_CHECK_BASE = 'dk-check flex items-center gap-[8px] cursor-pointer text-[13px]';
/** 表单内复选框原生控件。 */
export const DK_CHECK_INPUT = 'm-0 w-[15px] h-[15px] accent-[var(--prism-violet)] flex-none';
/** 写保护底栏复选框原生控件。 */
export const DK_FOOTER_CHECK_INPUT = 'm-[2px] w-[15px] h-[15px] accent-[var(--prism-violet)] flex-none';
/** 表单卡片底栏。 */
export const DK_CARD_FOOTER = 'flex items-center gap-[8px] justify-end [@container_dock_(max-width:520px)]:gap-[6px]';
/** 表单校验错误文案。 */
export const DK_ERROR = 'dk-error text-[var(--status-error)] mr-auto text-[12px] empty:hidden';

const DK_FOOTER_BTN = cn(
  DK_BTN_BASE,
  'text-[13px] h-[32px] py-0 px-[15px] font-medium border border-[var(--border-control)] rounded-[10px] flex-none',
  'disabled:cursor-default disabled:opacity-[0.46] [@container_dock_(max-width:520px)]:px-[12px] [@media(max-height:660px)]:h-[30px]',
);
/** 表单主操作按钮。 */
export const DK_PRIMARY = cn('dk-primary', DK_FOOTER_BTN, 'bg-[var(--ink-primary)] text-[var(--surface-canvas)] enabled:hover:opacity-[0.86]');
/** 表单次操作按钮。 */
export const DK_SECONDARY = cn('dk-secondary', DK_FOOTER_BTN, 'hover:bg-[var(--surface-hover)]');

/** 待发消息队列容器基础样式。 */
export const DK_QUEUE_BASE = cn(
  DK_VARS,
  'flex-[0_6_auto] flex flex-col py-[5px] px-[8px] text-[var(--ink-secondary)]',
  'border border-[var(--border-hairline)] bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)] rounded-[17px] shadow-[var(--dk-shadow)]',
  '[&[hidden]]:hidden [@media(max-height:660px)]:py-[2px]',
  DK_CHAT_GLASS,
);
/** 队列收起态最小高度。 */
export const DK_QUEUE_COLLAPSED = 'min-h-[37px] [@media(max-height:660px)]:min-h-[33px]';
/** 队列展开态最小高度（多条或带继续按钮）。 */
export const DK_QUEUE_EXPANDED = 'min-h-[68px] [@media(max-height:660px)]:min-h-[63px]';
/** 队列单条展开且无继续按钮时，极短宽窗切换为同行并排。 */
export const DK_QUEUE_SINGLE_INLINE = cn(
  'min-h-[68px] [@media(max-height:660px)_and_(min-height:511px)]:min-h-[63px]',
  '[@media(max-height:510px)]:[@container_dock_(max-width:560px)]:min-h-[63px]',
  '[@media(max-height:510px)]:[@container_dock_(min-width:561px)]:flex-row',
  '[@media(max-height:510px)]:[@container_dock_(min-width:561px)]:min-h-[35px]',
  '[@media(max-height:510px)]:[@container_dock_(min-width:561px)]:gap-[6px]',
  '[@media(max-height:510px)]:[@container_dock_(min-width:561px)]:items-center',
);
/** 队列摘要栏。 */
export const DK_SUMMARY = 'dk-summary flex min-w-0 items-center gap-[6px] min-h-[27px] flex-none';
/** 队列折叠切换按钮。 */
export const DK_TOGGLE = cn(
  'dk-toggle', DK_BTN_BASE,
  'flex min-w-0 items-center gap-[6px] h-[29px] flex-1 pl-[6px] pr-[8px] rounded-[10px] text-[13px]',
  'hover:text-[var(--ink-primary)] disabled:cursor-default disabled:opacity-[0.46]',
  '[&>strong]:font-medium [&>strong]:whitespace-nowrap',
  '[&>svg]:flex-none [&>svg]:ml-auto [&>svg]:transition-transform [&>svg]:duration-[160ms] [&[aria-expanded=false]>svg]:-rotate-90',
  '[@media(max-height:660px)]:h-[27px] [@container_dock_(max-width:460px)]:gap-[5px]',
);
/** 队列计数徽章。 */
export const DK_BADGE = 'dk-badge min-w-[18px] text-[11.5px] leading-[18px] py-0 px-[4px] text-[var(--ink-secondary)] rounded-[20px] bg-[var(--surface-selected)] flex-none';
/** 队列发送时机说明。 */
export const DK_COUNT = 'dk-count text-[13px] text-[var(--dk-subtle)] overflow-hidden whitespace-nowrap text-ellipsis [@container_dock_(max-width:460px)]:text-[12px]';
/** 队列暂停后的继续发送按钮。 */
export const DK_RESUME = cn('dk-resume', DK_BTN_BASE, 'py-[3px] px-[7px] rounded-[8px] text-[var(--dk-accent)] flex-none hover:bg-[var(--surface-hover)] disabled:opacity-[0.55] disabled:cursor-default');
/** 待发消息列表滚动容器。 */
export const DK_ITEMS_BASE = cn(
  'overflow-y-auto min-h-0 [scrollbar-width:thin] overscroll-contain [&[hidden]]:hidden',
  'max-h-[round(down,min(160px,20vh),34px)] [@media(max-height:660px)]:max-h-[round(down,18vh,29px)]',
);
/** 极短宽窗单条队列时列表占满剩余宽度。 */
export const DK_ITEMS_SINGLE_INLINE = '[@media(max-height:510px)]:[@container_dock_(min-width:561px)]:flex-1 [@media(max-height:510px)]:[@container_dock_(min-width:561px)]:min-w-0';
/** 队列展开入场动画。 */
export const DK_OPENING = 'dk-opening animate-[dk-enter_0.16s_ease-out]';
/** 待发消息单行容器。 */
export const DK_ROW = cn(
  'dk-row flex min-w-0 items-center gap-0 min-h-[34px] pl-[6px] rounded-[10px]',
  'hover:bg-[var(--surface-hover)] [@media(max-height:660px)]:min-h-[29px]',
  '[&>.magic-textarea]:flex-1 [&>.magic-textarea]:min-w-0 [&>.magic-textarea>textarea]:block [&>.magic-textarea>textarea]:w-full',
);
/** 待发消息发送模式标签（排队）。 */
export const DK_MODE_FOLLOWUP = 'dk-mode mr-[7px] py-0 px-[6px] text-[12px] bg-[var(--surface-selected)] rounded-[5px] flex-none';
/** 待发消息发送模式标签（插话）。 */
export const DK_MODE_STEER = 'dk-mode mr-[7px] py-0 px-[6px] text-[12px] text-[var(--dk-accent)] bg-[color-mix(in_srgb,var(--prism-violet)_10%,transparent)] rounded-[5px] flex-none';
/** 待发消息单行预览文案。 */
export const DK_PREVIEW = 'dk-preview overflow-hidden whitespace-nowrap text-ellipsis text-[var(--ink-primary)]';
/** 待发消息附件摘要。 */
export const DK_FILES = 'dk-files flex min-w-0 items-center gap-[4px] text-[13px] ml-[6px] [&>svg]:flex-none [&>span]:overflow-hidden [&>span]:whitespace-nowrap [&>span]:text-ellipsis';
/** 待发消息行内编辑文本框。 */
export const DK_ROW_TEXTAREA = 'flex-1 min-w-0 resize-none py-[2px] px-[6px] border border-[var(--dk-edge)] rounded-[8px] bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] text-[var(--ink-primary)] leading-[21px]';
