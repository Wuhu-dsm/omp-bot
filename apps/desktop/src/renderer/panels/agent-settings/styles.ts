/** 模型角色与子代理设置面板的 Tailwind CSS v4 样式常量。 */
import { cn } from '../../lib/cn';

/** 面板内所有按钮共享的排版、过渡与禁用态（不含圆角与 display，避免变体冲突）。 */
export const AGENT_BTN_COMMON = cn(
  'justify-center items-center min-w-0 gap-[8px] font-medium select-none',
  '[transition:background-color_0.14s,border-color_0.14s,color_0.14s]',
  '[&:is([aria-disabled=true],:disabled)]:cursor-default [&:is([aria-disabled=true],:disabled)]:opacity-[0.58]',
);

/** 标准面板按钮基础样式（默认 8px 圆角与悬停底色）。 */
export const AGENT_BTN_BASE = cn(
  AGENT_BTN_COMMON,
  'inline-flex rounded-[8px] [&:not([aria-disabled=true],:disabled)]:hover:bg-[var(--surface-hover)]',
);

/** 协作设置子页共用的表面、字号和双主题强调色，不预设布局。 */
export const AGENT_SETTINGS_SURFACE = cn(
  'agent-settings',
  '[--agent-accent:#3e51ba] dark:[--agent-accent:#a9b6ff]',
  '[--agent-accent-wash:color-mix(in_srgb,var(--agent-accent)_10%,var(--surface-popover))]',
  '[--agent-focus:var(--prism-violet)]',
  'relative w-full h-full text-[var(--ink-primary)] bg-transparent',
  'font-sans font-normal text-[14px] leading-[1.55]',
  '[&_:where(h2,h3,p,fieldset)]:m-0',
  '[&_:where(small,.agent-setting-note)]:text-[12px] [&_:where(small,.agent-setting-note)]:leading-[1.55]',
  '[&_:where(small,.agent-setting-note)]:text-[var(--ink-secondary)]',
);

/** 模型与子代理目录使用可折入单栏的双栏布局。 */
export const AGENT_SETTINGS_ROOT = cn(
  AGENT_SETTINGS_SURFACE,
  'grid grid-rows-[minmax(0,1fr)_auto] grid-cols-[clamp(248px,27%,293px)_minmax(0,1fr)]',
  '[@media(max-width:700px)]:grid-cols-[minmax(0,1fr)]',
  '[@media(max-width:700px)]:[&:not([data-detail])_.agent-settings-main]:hidden',
  '[@media(max-width:700px)]:[&[data-detail]_.agent-settings-library]:hidden',
);

/** 32x32 通用图标按钮。 */
export const AGENT_ICON_BTN = cn('agent-settings-icon', AGENT_BTN_BASE, 'flex-none w-[32px] h-[32px] text-[var(--ink-secondary)]');

/** 右上角关闭面板按钮。 */
export const AGENT_CLOSE_BTN = cn('agent-settings-close', AGENT_ICON_BTN, 'absolute top-[13px] right-[13px] z-[1]');

/** 窄屏详情页左上角返回目录按钮。 */
export const AGENT_BACK_BTN = cn(
  'agent-settings-back agent-settings-icon',
  AGENT_BTN_COMMON,
  'hidden [@media(max-width:700px)]:inline-flex rounded-[8px]',
  '[&:not([aria-disabled=true],:disabled)]:hover:bg-[var(--surface-hover)]',
  'flex-none w-[32px] h-[32px] text-[var(--ink-secondary)] absolute top-[13px] left-[12px] z-[1]',
);

/** 左侧目录栏：半透明，避免盖住外层玻璃。 */
export const AGENT_LIBRARY = cn(
  'agent-settings-library flex flex-col min-h-0 min-w-0',
  'bg-[color-mix(in_srgb,var(--surface-chrome)_22%,transparent)]',
  'border-r border-[var(--border-hairline)] [@media(max-width:700px)]:border-0',
);

/** 左侧目录顶栏（返回与双页签切换）。 */
export const AGENT_LIBRARY_TOP = cn(
  'agent-settings-library-top flex items-center gap-[7px] pt-[20px] pr-[16px] pb-[16px] pl-[12px]',
  '[@media(max-width:700px)_and_(min-width:371px)]:pr-[54px]',
  '[@media(max-width:370px)]:pt-[12px] [@media(max-width:370px)]:pr-[49px] [@media(max-width:370px)]:pb-[12px] [@media(max-width:370px)]:pl-[8px]',
);

/** 协作设置分段器的尺寸与色板，伸缩由各目录布局决定。 */
export const AGENT_TAB_GROUP = 'agent-settings-tabs flex min-w-0 p-[3px] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] rounded-[9px] gap-[1px]';
export const AGENT_TABS = cn(AGENT_TAB_GROUP, 'flex-1');

/** 协作设置页签按钮。 */
export const AGENT_TAB_BTN = cn(
  AGENT_BTN_COMMON,
  'inline-flex rounded-[8px] flex-1 min-h-[34px] text-[var(--ink-secondary)] py-0 px-[6px] whitespace-nowrap',
  '[&:not([aria-pressed=true],[aria-disabled=true],:disabled)]:hover:bg-[var(--surface-hover)]',
  'aria-pressed:bg-[color-mix(in_srgb,var(--surface-popover)_42%,transparent)] aria-pressed:text-[var(--agent-accent)]',
  'aria-pressed:[box-shadow:var(--shadow-control),0_0_0_1px_var(--border-hairline)] aria-pressed:font-semibold',
);

/** 模型目录中的独立设置入口。 */
export const AGENT_SUBPAGE = 'px-4 pb-3';
export const AGENT_SUBPAGE_BTN = cn(AGENT_BTN_BASE,
  'w-full justify-start border border-hairline bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] px-2.5 py-2 text-sm [&>span]:flex-1 [&>span]:text-left');

/** 左侧搜索与新建工具栏。 */
export const AGENT_LIBRARY_TOOLS = 'agent-settings-library-tools flex items-center py-0 px-[16px] gap-[8px]';

const AGENT_TOOL_SHELL = cn(
  'flex items-center min-h-[36px] py-0 px-[9px] border border-[var(--border-control)] rounded-[9px]',
  'bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] text-[var(--ink-secondary)] shadow-[var(--shadow-control)] text-[13px]',
);

/** 目录与模型选择器共用的搜索框外壳。 */
export const AGENT_FINDER = cn(
  'agent-settings-finder',
  AGENT_TOOL_SHELL,
  'gap-[8px] flex-1 min-w-0',
  'focus-within:border-[var(--agent-focus)]',
  'focus-within:shadow-[0_0_0_2px_color-mix(in_srgb,var(--agent-focus)_18%,transparent)]',
);

/** 搜索框内输入控件。 */
export const AGENT_FINDER_INPUT = cn(
  'flex-1 min-w-0 outline-none text-[var(--ink-primary)] h-[34px]',
  'placeholder:text-[var(--ink-muted)] [&::-webkit-search-cancel-button]:hidden',
);

/** 搜索框内清除按钮。 */
export const AGENT_FINDER_CLEAR = cn(
  'agent-settings-icon',
  AGENT_BTN_BASE,
  'flex-none w-[22px] h-[24px] mr-[-4px] text-[var(--ink-secondary)]',
);

/** 新建子代理按钮。 */
export const AGENT_ADD_BTN = cn(
  'agent-settings-add',
  AGENT_BTN_COMMON,
  AGENT_TOOL_SHELL,
  'flex-none gap-[4px] [&:not([aria-disabled=true],:disabled)]:hover:bg-[var(--surface-hover)]',
);

/** 可滚动分组目录容器。 */
export const AGENT_CATALOG = cn(
  'agent-settings-catalog flex-1 overflow-auto overscroll-contain min-h-0 mt-[12px] pt-0 px-[12px] pb-[16px]',
  '[&>p]:py-[14px] [&>p]:px-[10px] [&>p]:text-[var(--ink-secondary)]',
);

/** 目录分组折叠项。 */
export const AGENT_CATALOG_DETAILS = '[&+details]:mt-[9px] [&:not([open])>summary>svg:first-child]:[transform:rotate(-90deg)]';

/** 目录分组标题行。 */
export const AGENT_CATALOG_SUMMARY = cn(
  'list-none cursor-pointer flex gap-[7px] items-center pt-[8px] pr-[9px] pb-[7px] pl-[5px] rounded-[6px]',
  'text-[var(--ink-secondary)] text-[13px] select-none [&::-webkit-details-marker]:hidden',
  '[&>svg:first-child]:[transition:transform_0.16s]',
  '[&>span]:min-w-0 [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap',
  '[&>small]:ml-auto [&>small]:whitespace-nowrap',
);

/** 目录条目行按钮。 */
export const AGENT_CATALOG_ROW = cn(
  AGENT_BTN_COMMON,
  'flex gap-[7px] justify-start w-full min-h-[41px] pt-[6px] pr-[9px] pb-[6px] pl-[21px] my-[1px] mx-0 text-left rounded-[8px]',
  '[&>small]:ml-auto [&>small]:whitespace-nowrap',
  '[&:not([aria-current=true],[aria-disabled=true],:disabled)]:hover:bg-[var(--surface-hover)]',
  'aria-[current=true]:bg-[var(--agent-accent-wash)] aria-[current=true]:text-[var(--agent-accent)] aria-[current=true]:font-semibold',
);

/** 目录条目图标槽位。 */
export const AGENT_CATALOG_SYMBOL = 'agent-catalog-symbol grid place-items-center w-[24px] flex-none';

/** 目录条目名称（单行省略）。 */
export const AGENT_CATALOG_NAME = 'agent-catalog-name min-w-0 overflow-hidden text-ellipsis whitespace-nowrap';

/** 目录空态提示容器。 */
export const AGENT_CATALOG_EMPTY = 'agent-catalog-empty py-[14px] px-[10px] text-[var(--ink-secondary)]';

/** 目录空态清除搜索按钮。 */
export const AGENT_CATALOG_EMPTY_BTN = cn(AGENT_BTN_BASE, 'py-[5px] px-[7px] text-[var(--agent-accent)]');

/** 目录底部工作区路径与刷新栏。 */
export const AGENT_LOCATION = cn(
  'agent-settings-location flex items-center justify-between gap-[8px] min-h-[44px]',
  'pt-[5px] pr-[12px] pb-[5px] pl-[20px] border-t border-[var(--border-hairline)] text-[var(--ink-secondary)] text-[12px]',
  '[&>span]:min-w-0 [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap',
);

/** 右侧详情主列容器。 */
export const AGENT_MAIN = 'agent-settings-main relative h-full min-w-0 min-h-0';

/** 右侧可滚动详情检视器。 */
export const AGENT_INSPECTOR = cn(
  'agent-settings-inspector h-full pt-[47px] px-[clamp(25px,4vw,55px)] pb-[32px]',
  'overflow-auto [overflow-wrap:anywhere] overscroll-contain',
  '[@media(max-width:700px)]:pt-[53px] [@media(max-width:700px)]:px-[15px] [@media(max-width:700px)]:pb-[24px]',
);

/** 详情页顶部标识头。 */
export const AGENT_HERO = cn(
  'agent-settings-hero flex items-center gap-[17px] [@media(max-width:700px)]:gap-[11px]',
  'motion-safe:animate-[agent-inspector-in_0.18s_ease-out]',
  '[&>div]:min-w-0 [&>div]:flex-1',
);

/** 详情页主标题。 */
export const AGENT_HERO_TITLE = 'text-[clamp(20px,3vw,26px)] leading-[1.25] tracking-[-0.4px] font-[650]';

/** 详情页来源副标题。 */
export const AGENT_HERO_CAPTION = 'block mt-[5px] [font-family:var(--font-mono),var(--font-sans)] [overflow-wrap:anywhere]';

/** 模型详情大图标着色。 */
export const AGENT_MODEL_MARK = 'agent-model-mark text-[var(--agent-accent)]';

/** 子代理启停开关按钮。 */
export const AGENT_POWER_SWITCH = cn(
  'agent-setting-power',
  AGENT_BTN_COMMON,
  'inline-flex h-[24px] w-[42px] flex-none rounded-[15px] relative bg-[var(--ink-muted)]',
  '[&:not([aria-disabled=true],[aria-checked=true])]:hover:bg-[var(--ink-secondary)]',
  'aria-checked:bg-[var(--agent-accent)]',
  '[&[aria-checked=true]:not([aria-disabled=true])]:hover:bg-[color-mix(in_srgb,var(--agent-accent)_84%,var(--ink-primary))]',
  'after:content-[""] after:absolute after:left-[3px] after:top-[3px] after:w-[18px] after:h-[18px]',
  'after:rounded-full after:bg-[var(--surface-popover)] after:shadow-[var(--shadow-control)] after:[transition:transform_0.18s]',
  'aria-checked:after:[transform:translateX(18px)]',
);

/** 详情页用途说明段落。 */
export const AGENT_PURPOSE = 'agent-setting-purpose mt-[16px] mx-0 mb-[23px] text-[var(--ink-secondary)] whitespace-pre-wrap';

/** 自定义定义编辑/删除按钮栏。 */
export const AGENT_DEF_ACTIONS = 'agent-definition-actions flex items-center gap-[8px] flex-wrap mt-[-8px] mx-0 mb-[17px]';

/** 编辑定义按钮。 */
export const AGENT_DEF_EDIT_BTN = cn(AGENT_BTN_BASE, 'min-h-[32px] py-0 px-[11px] text-[13px] border border-[var(--border-control)]');

/** 删除定义按钮。 */
export const AGENT_DEF_DELETE_BTN = cn(AGENT_BTN_BASE, 'min-h-[32px] py-0 px-[11px] text-[13px] text-[var(--status-error)]');

/** 继承来源说明段落。 */
export const AGENT_DEF_ORIGIN = 'agent-setting-note agent-definition-origin mt-[-8px] mx-0 mb-[17px]';

/** 属性表外层容器。 */
export const AGENT_PROPERTIES = 'agent-setting-properties border-t border-[var(--border-control)]';

/** 单条设置属性行。 */
export const AGENT_PROPERTY = cn(
  'agent-setting-property grid grid-cols-[minmax(96px,29%)_minmax(0,1fr)] gap-[12px] items-center',
  'py-[10px] px-0 min-h-[61px] border-b border-[var(--border-hairline)]',
  '[&_b]:font-[620] [&_small]:block [&_small]:mt-[3px]',
  '[@media(max-width:370px)]:grid-cols-[minmax(0,1fr)] [@media(max-width:370px)]:gap-[4px]',
  '[@media(max-width:370px)]:[&>div:first-child]:flex [@media(max-width:370px)]:[&>div:first-child]:items-baseline',
  '[@media(max-width:370px)]:[&>div:first-child]:flex-wrap [@media(max-width:370px)]:[&>div:first-child]:gap-y-0 [@media(max-width:370px)]:[&>div:first-child]:gap-x-[8px]',
);

/** 属性值与恢复按钮组合行。 */
export const AGENT_SETTING_VALUE = 'agent-setting-value flex items-center gap-[9px]';

/** 模型/覆盖下拉触发按钮。 */
export const AGENT_PICK_BTN = cn(
  'agent-setting-pick',
  AGENT_BTN_COMMON,
  'inline-flex justify-between flex-1 w-full min-h-[35px] py-[4px] px-[10px] rounded-[8px] border border-[var(--border-control)]',
  '[&>span]:text-left [&>span]:[overflow-wrap:anywhere] [&>span]:min-w-0',
  '[&:not([data-role-reference=true],[aria-disabled=true],:disabled)]:hover:bg-[var(--surface-hover)]',
  'data-[role-reference=true]:bg-[var(--agent-accent-wash)] data-[role-reference=true]:text-[var(--agent-accent)]',
  'data-[role-reference=true]:border-[color-mix(in_srgb,var(--agent-accent)_34%,transparent)]',
);

/** 清除全局覆盖图标按钮。 */
export const AGENT_RESET_BTN = cn(AGENT_ICON_BTN, 'agent-setting-reset ml-auto');

/** 思考等级分段选择器。 */
export const AGENT_LEVELS = 'agent-setting-levels flex flex-wrap w-fit max-w-full p-[3px] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] rounded-[9px] gap-[1px] border border-[var(--border-hairline)]';

/** 思考等级单档位按钮。 */
export const AGENT_LEVEL_BTN = cn(
  AGENT_BTN_COMMON,
  'inline-flex py-[3px] px-[10px] min-h-[28px] text-[var(--ink-secondary)] text-[13px] rounded-[6px]',
  '[&:not([aria-pressed=true],[aria-disabled=true],:disabled)]:hover:bg-[var(--surface-hover)]',
  'aria-pressed:bg-[color-mix(in_srgb,var(--surface-popover)_42%,transparent)] aria-pressed:text-[var(--agent-accent)]',
  'aria-pressed:[box-shadow:var(--shadow-control),0_0_0_1px_var(--border-hairline)] aria-pressed:font-semibold',
);

/** 标签组容器（思考等级/角色/工具）。 */
export const AGENT_TAGS = 'agent-setting-tags flex items-center gap-[6px] flex-wrap';

/** 标签组内单个代码徽标。 */
export const AGENT_TAG_CODE = '[font-family:var(--font-mono),var(--font-sans)] text-[13px] py-[4px] px-[7px] border border-[var(--border-control)] rounded-[6px] text-[var(--ink-secondary)]';

/** 详情次级分区标题。 */
export const AGENT_CAPTION = 'agent-setting-caption flex items-center font-[620] mt-[21px] mx-0 mb-[10px] justify-between gap-[12px]';

/** 系统提示词只读代码块。 */
export const AGENT_PROMPT = cn(
  'agent-setting-prompt m-0 py-[13px] px-[15px] text-[var(--ink-secondary)] font-sans text-[13.5px] leading-[1.8]',
  'bg-[color-mix(in_srgb,var(--surface-chrome)_28%,transparent)] border border-[var(--border-hairline)] rounded-[9px]',
  'max-h-[168px] overflow-auto whitespace-pre-wrap select-text',
);

/** 关联角色/代理跳转行按钮。 */
export const AGENT_REFERENCE_BTN = cn(
  'agent-setting-reference',
  AGENT_BTN_BASE,
  'justify-start w-full min-h-[39px] py-[5px] px-[10px] text-left [&>small]:ml-auto [&>small]:whitespace-nowrap',
);

/** 详情区辅助注释段落。 */
export const AGENT_NOTE = 'agent-setting-note mt-[10px] mx-0 mb-0';

/** 面板底部状态/错误提示条。 */
export const AGENT_NOTICE = cn(
  'agent-settings-notice col-span-full flex gap-[12px] items-center justify-between',
  'py-[7px] px-[17px] border-t border-[var(--border-hairline)] bg-[color-mix(in_srgb,var(--surface-chrome)_24%,transparent)] text-[13px]',
  '[&>span]:min-w-0 [&>span]:[overflow-wrap:anywhere] [&[role=alert]]:text-[var(--status-error)]',
);

/** 底部提示条文字操作按钮（重新读取）。 */
export const AGENT_NOTICE_BTN = cn(AGENT_BTN_BASE, 'flex-none py-[4px] px-[8px] text-[var(--agent-accent)]');

/** 底部提示条关闭图标按钮。 */
export const AGENT_NOTICE_CLOSE_BTN = cn(AGENT_ICON_BTN, 'py-[4px] px-[8px]');
