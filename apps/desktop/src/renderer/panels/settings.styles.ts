/** 设置面板及预览缩略图、单选控件与快捷键表的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';
import { GLASS_CLEAR_INNER_CLASS } from '../lib/glass.styles';

/** 设置面板根容器（定义浅色/深色设置专用变量与双栏网格）。玻璃只铺在外层对话框。 */
export const SETTINGS_PANEL_CLASS = cn(
  'settings-panel outline-none relative w-full h-full grid',
  'grid-cols-[clamp(184px,20%,216px)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]',
  'max-[720px]:grid-cols-[minmax(0,1fr)] max-[720px]:grid-rows-[auto_minmax(0,1fr)]',
  'font-normal text-[14px] leading-[1.5] tabular-nums text-ink',
  GLASS_CLEAR_INNER_CLASS,
  '[font-family:"Segoe_UI_Variable_Text","Segoe_UI","PingFang_SC","Microsoft_YaHei_UI",var(--font-sans)]',
  '[--settings-accent:#2c73c9]',
  '[--settings-note:color-mix(in_srgb,var(--ink-secondary)_48%,var(--ink-muted))]',
  '[--settings-rail:color-mix(in_srgb,var(--surface-chrome)_22%,transparent)]',
  '[--settings-track:color-mix(in_srgb,var(--surface-control)_42%,transparent)]',
  '[--settings-thumb:color-mix(in_srgb,var(--surface-popover)_48%,transparent)]',
  '[--settings-prism:linear-gradient(105deg,var(--prism-pink),var(--prism-violet)_50%,var(--prism-cyan))]',
  'dark:[--settings-accent:#80b4ff]',
  'dark:[--settings-rail:color-mix(in_srgb,var(--surface-chrome)_18%,transparent)]',
  'dark:[--settings-note:var(--ink-secondary)]',
  'dark:[--settings-track:color-mix(in_srgb,var(--surface-control)_36%,transparent)]',
  'dark:[--settings-thumb:color-mix(in_srgb,var(--surface-control-hover)_48%,transparent)]',
  '[&_:where(button)]:select-none [&_:where(svg)]:flex-none [&_:where(svg)]:block',
  '[&_:where(:focus-visible)]:outline-2 [&_:where(:focus-visible)]:outline-[var(--settings-accent)] [&_:where(:focus-visible)]:-outline-offset-2',
  '[&_[hidden]]:!hidden [&_.lucide-pi]:text-[var(--prism-violet)]',
  '[&_svg[fill="url(#prism)"]]:[fill:url(#m2PrismGrad)]',
  'motion-reduce:[&_*]:!transition-none',
);

/** 右上角关闭按钮。 */
export const SETTINGS_CLOSE_CLASS = cn(
  'settings-close absolute top-[17px] right-[18px] w-8 h-8 grid place-items-center rounded-full',
  'text-[var(--settings-note)] hover:text-ink hover:bg-hover',
  'max-[960px]:top-[10px] max-[960px]:right-[10px] max-[720px]:top-[13px] [@media(max-height:380px)]:top-[8px]',
);

/** 左侧导航栏容器。 */
export const SETTINGS_SIDEBAR_CLASS = cn(
  'settings-sidebar min-h-0 pt-4 flex flex-col bg-[var(--settings-rail)]',
  'max-[720px]:pt-3 max-[720px]:px-3 max-[720px]:pb-2 max-[720px]:gap-2',
  '[@media(max-height:380px)]:pt-[7px]',
);

/** 左侧顶部的设置检索框容器。 */
export const SETTINGS_SEARCH_CLASS = cn(
  'settings-search flex-none flex items-center gap-[7px] h-9 rounded-[24px] border border-hairline',
  'mx-3 pr-[7px] pl-[11px] text-[var(--settings-note)] bg-hover',
  'focus-within:border-[var(--settings-accent)] focus-within:bg-hover',
  'max-[720px]:ml-0 max-[720px]:mr-10 max-[720px]:my-0 max-[720px]:h-[34px]',
);

/** 设置检索输入框。 */
export const SETTINGS_SEARCH_INPUT_CLASS = cn(
  'min-w-0 flex-1 h-full p-0 m-0 border-0 bg-transparent text-ink text-[length:var(--text-sm)]',
  'placeholder:text-ink-muted focus:outline-none focus-visible:outline-none',
);

/** 设置检索清除按钮。 */
export const SETTINGS_SEARCH_CLEAR_CLASS = cn(
  'grid place-items-center rounded-full text-[var(--settings-note)] w-[22px] h-[22px]',
  'hover:text-ink hover:bg-hover',
);

/** 分类导航列表容器。 */
export const SETTINGS_CATEGORIES_CLASS = cn(
  'settings-categories flex-1 py-[13px] px-[10px] min-h-0 overflow-auto',
  'max-[720px]:flex max-[720px]:gap-1 max-[720px]:flex-none max-[720px]:p-0',
);

/** 分类导航顶部标题。 */
export const SETTINGS_CATEGORIES_HEADING_CLASS = 'text-[var(--settings-note)] px-[10px] pb-[5px] text-[length:var(--text-sm)] font-medium max-[720px]:hidden';

/** 分类导航项按钮。 */
export const SETTINGS_CATEGORY_BTN_CLASS = cn(
  'block w-full h-9 px-[11px] text-left rounded-md text-[length:var(--text-md)] text-ink-secondary whitespace-nowrap',
  'mt-[2px] first-of-type:mt-0 hover:text-ink hover:bg-hover',
  'aria-[current=page]:bg-selected aria-[current=page]:hover:bg-selected aria-[current=page]:text-ink aria-[current=page]:font-medium',
  'max-[720px]:flex-none max-[720px]:w-auto max-[720px]:h-[31px] max-[720px]:text-[14px] max-[720px]:px-[13px] max-[720px]:py-0 max-[720px]:mt-0',
);

/** 侧栏底部品牌标识。 */
export const SETTINGS_BRAND_CLASS = cn(
  'settings-brand flex gap-[9px] items-center py-[18px] px-5 border-t border-hairline',
  'text-ink-secondary text-[length:var(--text-md)] font-medium select-none',
  'max-[720px]:hidden [@media(max-height:380px)]:hidden',
);

/** 右侧主列容器。 */
export const SETTINGS_MAIN_CLASS = 'settings-main flex min-h-0 min-w-0 flex-col';

/** 主列内容滚动容器（提供行内尺寸查询上下文）。 */
export const SETTINGS_SCROLL_CLASS = cn(
  'settings-scroll flex-1 px-[clamp(36px,5.2vw,64px)] overflow-auto overscroll-contain scroll-py-[18px]',
  '[container-type:inline-size] max-[960px]:px-[44px] max-[720px]:px-[18px]',
);

/** 正文限宽包装。 */
export const SETTINGS_CONTENT_CLASS = cn(
  'settings-content max-w-[688px] mx-auto pt-[34px] pb-[40px]',
  '[@media(max-height:740px)_and_(min-width:721px)]:pt-[23px] [@media(max-height:740px)_and_(min-width:721px)]:pb-[22px]',
  'max-[720px]:pt-[18px] max-[720px]:pb-[24px]',
);

/** 页面主标题。 */
export const SETTINGS_TITLE_CLASS = 'text-[22px] leading-[1.4] font-semibold max-[720px]:text-[19px]';

/** 页面副标题说明。 */
export const SETTINGS_SUMMARY_CLASS = 'text-[var(--settings-note)] mt-[7px] text-[length:var(--text-md)] max-[720px]:mt-1 max-[720px]:text-[length:var(--text-base)]';

/** 设置分组区块。 */
export const SETTINGS_GROUP_CLASS = cn(
  'settings-group mt-[30px]',
  '[@media(max-height:740px)_and_(min-width:721px)]:mt-[22px]',
  'max-[720px]:mt-5',
);

/** 设置分组小标题。 */
export const SETTINGS_GROUP_HEADING_CLASS = 'text-[16px] font-medium mb-[11px] max-[720px]:text-[15px] max-[720px]:mb-2';

/** 分组内条目容器（含 `.settings-row` 时启用圆角外框与行间分隔线）。 */
export const SETTINGS_ITEMS_CLASS = cn(
  'settings-items',
  'has-[>.settings-row]:border has-[>.settings-row]:border-border-control has-[>.settings-row]:rounded-xl',
  '[&>.settings-row+*]:border-t [&>.settings-row+*]:border-hairline',
);

/** 保存失败警示条。 */
export const SETTINGS_WARNING_CLASS = cn(
  'settings-warning flex items-center gap-2 mt-[14px] mr-[60px] mb-0 ml-[24px]',
  'max-[720px]:mt-2 max-[720px]:mx-3 max-[720px]:mb-0',
  'text-ink text-[length:var(--text-sm)] bg-[color-mix(in_srgb,var(--status-attention)_8%,var(--surface-popover))]',
  'border border-border-control rounded-md py-[9px] px-[14px] [&_svg]:text-status-attention',
);

/** 空搜索结果重置按钮。 */
export const SETTINGS_RESET_CLASS = 'settings-reset mt-5 py-[7px] px-4 bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] rounded-[20px] hover:bg-control-hover';

/** 原生单选隐藏输入（占满整个点击表面，通过 peer 驱动状态）。 */
export const SETTINGS_CHOICE_INPUT_CLASS = 'peer absolute inset-0 w-full h-full p-0 m-0 border-0 bg-transparent cursor-pointer opacity-0';

/** 外观主题双卡单选组。 */
export const SETTINGS_THEMES_CLASS = 'settings-choice settings-themes flex items-stretch select-none gap-[14px] [@container_(max-width:500px)]:gap-[10px]';

/** 外观主题单选标签容器。 */
export const SETTINGS_THEMES_LABEL_CLASS = 'relative min-w-0 cursor-pointer flex-1';

/** 外观主题卡片可视表面。 */
export const SETTINGS_CARD_CLASS = cn(
  'settings-card block rounded-xl border border-border-control pt-3 px-3 pb-0',
  '[transition:background-color_0.13s,border-color_0.13s,color_0.13s]',
  'peer-[:hover:not(:checked)]:bg-hover',
  'peer-checked:border-[var(--settings-accent)]',
  'peer-checked:bg-[color-mix(in_srgb,var(--settings-accent)_12%,transparent)]',
  'peer-checked:shadow-[0_0_0_1px_color-mix(in_srgb,var(--settings-accent)_22%,transparent)]',
  'peer-checked:[&_.settings-tick]:bg-[var(--settings-accent)] peer-checked:[&_.settings-tick]:border-transparent peer-checked:[&_.settings-tick]:text-popover',
  'peer-checked:[&_.settings-tick_svg]:opacity-100',
  'peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--settings-accent)] peer-focus-visible:outline-offset-2',
  '[@container_(max-width:500px)]:pt-[7px] [@container_(max-width:500px)]:px-[7px] [@container_(max-width:500px)]:pb-0 [@container_(max-width:500px)]:rounded-lg',
);

/** 外观主题卡片底栏标题区。 */
export const SETTINGS_CAPTION_CLASS = cn(
  'settings-caption h-[44px] flex items-center gap-2 px-[3px] text-ink font-medium text-[length:var(--text-md)]',
  '[@container_(max-width:500px)]:h-[38px] [@container_(max-width:500px)]:text-[length:var(--text-base)]',
  '[@container_(max-width:500px)]:gap-[5px] [@container_(max-width:500px)]:[&>svg]:w-[15px]',
);

/** 选中勾选圆点（主题卡与动态背景卡共用）。 */
export const SETTINGS_TICK_CLASS = cn(
  'settings-tick ml-auto border border-[color-mix(in_srgb,var(--ink-muted)_44%,transparent)]',
  'grid place-items-center w-[17px] h-[17px] rounded-full [&_svg]:opacity-0 [&_svg]:[stroke-width:2.6]',
);

/** 标准设置行（左侧说明 + 右侧分段开关）。 */
export const SETTINGS_ROW_CLASS = cn(
  'settings-row flex items-center justify-between gap-[18px] py-4 px-[18px] text-[length:var(--text-md)]',
  '[@container_(max-width:500px)]:py-3 [@container_(max-width:500px)]:px-[14px]',
  '[@container_(max-width:500px)]:items-start [@container_(max-width:500px)]:flex-col [@container_(max-width:500px)]:gap-[10px]',
);

/** 设置行辅助说明文字。 */
export const SETTINGS_ROW_HINT_CLASS = 'text-[var(--settings-note)] text-[length:var(--text-base)] mt-[3px] mb-0 mx-0';

/** 胶囊分段单选容器。 */
export const SETTINGS_SEGMENTS_CLASS = cn(
  'settings-choice settings-segments flex items-stretch select-none flex-none border border-hairline p-[3px] rounded-[24px] bg-[var(--settings-track)]',
  '[@container_(max-width:500px)]:w-full',
);

/** 胶囊分段单选标签。 */
export const SETTINGS_SEGMENT_LABEL_CLASS = 'relative min-w-0 cursor-pointer [@container_(max-width:500px)]:flex-1';

/** 胶囊分段单选项表面。 */
export const SETTINGS_SEGMENT_SPAN_CLASS = cn(
  'grid place-items-center rounded-[22px] px-[14px] min-w-[66px] h-[29px] text-[length:var(--text-base)] text-ink-secondary',
  'border border-transparent whitespace-nowrap [transition:background-color_0.13s,border-color_0.13s,color_0.13s]',
  'peer-hover:text-ink',
  'peer-checked:text-ink peer-checked:border-hairline peer-checked:bg-[var(--settings-thumb)] peer-checked:shadow-ui-control peer-checked:font-medium',
  'peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--settings-accent)] peer-focus-visible:outline-offset-0',
);

/** 组底跳转链接按钮。 */
export const SETTINGS_LINK_CLASS = cn(
  'settings-link w-full flex items-center gap-[5px] py-3 px-[18px] text-[var(--settings-note)] text-[length:var(--text-base)]',
  'rounded-b-xl hover:bg-hover hover:text-ink',
  '[@container_(max-width:500px)]:py-3 [@container_(max-width:500px)]:px-[14px]',
);

/** 快捷键展示行。 */
export const SETTINGS_BINDING_CLASS = cn(
  'settings-row settings-binding flex items-center justify-between gap-[18px] py-[13px] px-[18px] text-[length:var(--text-md)]',
  'first:rounded-t-xl last:rounded-b-xl',
  '[@container_(max-width:500px)]:py-3 [@container_(max-width:500px)]:px-[14px]',
);

/** 快捷键按键组容器。 */
export const SETTINGS_KEYS_CLASS = 'settings-keys flex gap-[5px]';

/** 快捷键单个键帽。 */
export const SETTINGS_KBD_CLASS = cn(
  'font-medium text-[13px] leading-[24px] [font-family:"Segoe_UI_Variable_Text","Segoe_UI",var(--font-sans)]',
  'min-w-[26px] text-center px-[7px] rounded-[6px] border border-border-control text-ink-secondary bg-[var(--settings-rail)] shadow-ui-control',
);

const SETTINGS_PREVIEW_BASE = cn(
  'relative overflow-hidden bg-[color-mix(in_srgb,var(--surface-canvas)_28%,transparent)] border border-border-control grid pointer-events-none select-none',
  'before:content-[""] before:absolute before:inset-x-0 before:top-0 before:h-[2px] before:[background:var(--settings-prism)] before:opacity-[0.68]',
);

/** 外观主题迷你缩略图容器（通过局部 data-theme 切换独立主题色）。 */
export const SETTINGS_MINI_CLASS = cn(
  'settings-mini',
  SETTINGS_PREVIEW_BASE,
  'grid-cols-[23%_minmax(0,1fr)] rounded-[10px] h-[clamp(78px,16cqw,110px)] text-ink',
);

/** 迷你缩略图左侧导航骨架。 */
export const SETTINGS_MINI_NAV_CLASS = cn(
  'settings-mini-nav border-r border-hairline bg-[color-mix(in_srgb,var(--surface-chrome)_32%,transparent)] flex flex-col gap-[10%] pt-[10px] px-[14%] pb-[6px]',
  '[@container_(max-width:500px)]:py-2 [@container_(max-width:500px)]:px-[14%]',
  '[&_svg]:mt-0 [&_svg]:mr-0 [&_svg]:mb-[2px] [&_svg]:-ml-[2px] [@container_(max-width:500px)]:[&_svg]:w-[10px]',
);

/** 迷你缩略图骨架占位条。 */
export const SETTINGS_MINI_BAR_CLASS = 'block bg-current opacity-[0.17] rounded-[4px] h-[4px] [@container_(max-width:500px)]:h-[3px]';

/** 迷你缩略图右侧对话骨架。 */
export const SETTINGS_MINI_CHAT_CLASS = cn(
  'settings-mini-chat flex flex-col pt-[13px] px-[10%] pb-[9px] gap-[8%]',
  '[@container_(max-width:500px)]:pt-[10px] [@container_(max-width:500px)]:px-[9%] [@container_(max-width:500px)]:pb-[7px]',
);

/** 迷你缩略图右侧用户气泡占位块。 */
export const SETTINGS_MINI_BUBBLE_CLASS = 'mt-0 mr-0 mb-[2%] ml-auto w-[43%] h-[20%] rounded-[12px] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)]';

/** 迷你缩略图底部输入框骨架。 */
export const SETTINGS_MINI_INPUT_CLASS = 'flex justify-end items-center mt-auto border border-border-control rounded-[8px] h-[28%] pr-[4px] bg-[color-mix(in_srgb,var(--surface-chrome)_32%,transparent)]';

/** 迷你缩略图发送圆点图标。 */
export const SETTINGS_MINI_SEND_ICON_CLASS = '[background:var(--settings-prism)] text-white rounded-full [@container_(max-width:500px)]:w-2 [@container_(max-width:500px)]:h-2';

/** 外观页只读工作台大预览容器。 */
export const SETTINGS_DEMO_CLASS = cn(
  'settings-demo',
  SETTINGS_PREVIEW_BASE,
  'grid-cols-[24%_minmax(0,1fr)] min-h-[214px] text-[length:var(--text-sm)] rounded-xl',
  '[@container_(max-width:500px)]:grid-cols-1',
);

/** 大预览左侧导航栏。 */
export const SETTINGS_DEMO_NAV_CLASS = 'settings-demo-nav border-r border-hairline bg-[color-mix(in_srgb,var(--surface-chrome)_32%,transparent)] py-[14px] px-[9px] [@container_(max-width:500px)]:hidden';

/** 大预览侧栏条目基础样式。 */
export const SETTINGS_DEMO_NAV_ITEM_CLASS = 'flex items-center gap-2 py-[5px] px-2 text-[length:var(--text-xs)]';

/** 大预览侧栏顶部品牌行。 */
export const SETTINGS_DEMO_NAV_BRAND_CLASS = 'flex items-center gap-2 py-[5px] px-2 text-[length:var(--text-base)] font-medium';

/** 大预览侧栏选中会话行。 */
export const SETTINGS_DEMO_NAV_ACTIVE_CLASS = 'flex items-center gap-2 py-[5px] px-2 text-[length:var(--text-xs)] bg-selected rounded-[7px]';

/** 大预览侧栏分组标签。 */
export const SETTINGS_DEMO_NAV_LABEL_CLASS = 'block mt-3 mx-2 mb-[5px] text-ink-muted';

/** 大预览侧栏状态圆点。 */
export const SETTINGS_DEMO_NAV_DOT_CLASS = 'w-[6px] h-[6px] rounded-full bg-status-active';

/** 大预览右侧对话示意区。 */
export const SETTINGS_DEMO_CHAT_CLASS = 'settings-demo-chat flex flex-col pt-6 px-[7%] pb-[18px] gap-5 [@container_(max-width:500px)]:py-[18px] [@container_(max-width:500px)]:px-[14px]';

/** 大预览用户提问气泡。 */
export const SETTINGS_DEMO_BUBBLE_CLASS = 'self-end py-[9px] px-[14px] rounded-[16px] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)]';

/** 大预览底部输入条示意。 */
export const SETTINGS_DEMO_INPUT_CLASS = 'flex items-center gap-2 mt-auto py-[10px] px-3 justify-between rounded-[8px] border border-border-control text-ink-muted bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)]';

/** 大预览发送圆点图标。 */
export const SETTINGS_DEMO_SEND_ICON_CLASS = '[background:var(--settings-prism)] text-white rounded-full p-[3px]';
