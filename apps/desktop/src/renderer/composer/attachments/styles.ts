/** 输入器附件条、附件菜单与附件对话框的 Tailwind CSS 工具类集合。 */
import { GLASS_POPOVER_CLASS } from '../../lib/glass.styles';


/** 工具栏附件触发按钮样式（保留圆形图标尺寸与悬停/展开高亮）。 */
export const ATTACH_TRIGGER_BTN = [
  'flex flex-none items-center justify-center w-[30px] h-[30px] min-w-[30px] p-0 rounded-full',
  'text-ink-secondary whitespace-nowrap transition-[color,background-color] duration-[140ms]',
  'hover:bg-hover hover:text-ink aria-expanded:bg-hover aria-expanded:text-ink',
  '[&_svg]:w-[20px] [&_svg]:h-[20px]',
].join(' ');

/** 附件条外层横向载物轨容器样式。 */
export const ATTACH_STRIP = [
  'flex items-center gap-[4px] min-w-0 overflow-visible m-0 mb-[8px] p-0 pb-[8px] border-b border-hairline',
  'motion-reduce:[&_*]:!transition-none',
  '[&_:is(button,[tabindex])]:focus-visible:outline-2',
  '[&_:is(button,[tabindex])]:focus-visible:outline-solid',
  '[&_:is(button,[tabindex])]:focus-visible:outline-prism-violet',
  '[&_:is(button,[tabindex])]:focus-visible:-outline-offset-2',
].join(' ');

/** 附件横向滚动视口样式（隐藏滚动条并启用平滑滚动）。 */
export const ATTACH_SCROLL = [
  'flex-1 min-w-0 overflow-x-auto overflow-y-hidden [overscroll-behavior-inline:contain]',
  'scroll-smooth motion-reduce:scroll-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-[8px]',
].join(' ');

/** 附件滚动轨道内容排布样式。 */
export const ATTACH_TRACK = 'flex w-max gap-[8px] pt-[5px] pr-[4px] pb-[2px] pl-[2px]';

/** 附件卡片基础定位与高度。 */
export const ATTACH_CARD_BASE = 'group/card relative flex-none h-[40px]';

/** 图片缩略图卡片宽度。 */
export const ATTACH_CARD_IMAGE = 'w-[40px]';

/** 常规文件与折叠粘贴卡片宽度。 */
export const ATTACH_CARD_DEFAULT = 'w-[164px]';

/** 常规附件项主体样式。 */
export const ATTACH_ITEM_BASE = [
  'box-border flex items-center gap-[7px] w-full h-full max-w-none py-0 pr-[12px] pl-[6px] rounded-[8px]',
  'bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] shadow-[inset_0_0_0_1px_var(--border-hairline)] text-ink text-left',
  'transition-[background-color,box-shadow] duration-[160ms]',
].join(' ');

/** 可点击附件项的悬停底色。 */
export const ATTACH_ITEM_INTERACTIVE = 'hover:bg-control-hover';

/** 图片附件项紧凑居中缩略图样式。 */
export const ATTACH_ITEM_IMAGE = [
  'box-border grid place-items-center overflow-hidden w-full h-full max-w-none p-0 rounded-[8px]',
  'bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] shadow-[inset_0_0_0_1px_var(--border-hairline)] text-ink text-left',
  'transition-[background-color,box-shadow] duration-[160ms] hover:bg-control-hover',
  '[&>img]:block [&>img]:w-full [&>img]:h-full [&>img]:object-cover',
].join(' ');

/** 附件类型图标底座基础样式。 */
export const ATTACH_GLYPH_BASE = [
  'grid flex-none place-items-center w-[28px] h-[28px] rounded-[6px]',
  'bg-[color-mix(in_srgb,var(--glyph-tone)_15%,var(--surface-popover))]',
  'text-[color-mix(in_srgb,var(--glyph-tone)_53%,var(--ink-primary))]',
].join(' ');

/** 附件类型图标色调映射表。 */
export const ATTACH_GLYPH_TONES = {
  /** 代码、视频或通用文件色调。 */
  blue: '[--glyph-tone:#5a75ab]',
  /** 文档、图片或粘贴文本色调。 */
  violet: '[--glyph-tone:var(--prism-violet)]',
  /** 表格或音频色调。 */
  mint: '[--glyph-tone:#309585]',
  /** 压缩文件或文件夹色调。 */
  amber: '[--glyph-tone:#c08451]',
} as const;

/** 附件卡片双行文案容器样式。 */
export const ATTACH_LABEL = 'grid min-w-0 gap-[1px] leading-[1.25]';

/** 附件卡片主标题省略样式。 */
export const ATTACH_LABEL_STRONG = 'truncate text-[length:var(--text-xs)] font-[560]';

/** 附件卡片副标签省略样式。 */
export const ATTACH_LABEL_SMALL = 'truncate text-[length:var(--text-2xs)] text-ink-secondary';

/** 附件条左右翻页按钮样式。 */
export const ATTACH_PAGE_BTN = [
  'grid place-items-center flex-none w-[24px] h-[28px] p-0 rounded-[7px]',
  'text-ink-secondary bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] shadow-[inset_0_0_0_1px_var(--border-control)]',
  'transition-[color,background-color,opacity,box-shadow] duration-[160ms]',
  'hover:bg-selected hover:text-ink [&[hidden]]:hidden',
].join(' ');

/** 附件卡片右上角圆形移除角标样式。 */
export const ATTACH_REMOVE_BTN = [
  'grid place-items-center absolute -top-[4px] -right-[4px] z-[1] w-[16px] h-[16px] min-w-[16px] p-0 rounded-full',
  'bg-popover text-ink shadow-[0_1px_3px_rgb(15_23_42/20%),inset_0_0_0_1px_var(--border-control)]',
  'dark:bg-[color-mix(in_srgb,var(--surface-popover)_92%,var(--ink-primary))] dark:text-ink',
  'dark:shadow-[0_1px_4px_rgb(0_0_0/55%),inset_0_0_0_1px_color-mix(in_srgb,var(--ink-primary)_22%,transparent)]',
  'transition-[color,background-color,opacity,box-shadow] duration-[160ms]',
  'group-hover/card:opacity-100 group-focus-within/card:opacity-100 [@media(hover:none)]:opacity-100',
  'hover:bg-ink hover:text-canvas hover:shadow-[0_1px_4px_rgb(15_23_42/28%)]',
  'dark:hover:bg-ink dark:hover:text-canvas dark:hover:shadow-[0_1px_4px_rgb(15_23_42/28%)]',
].join(' ');

/** 图片附件移除按钮静息透明度。 */
export const ATTACH_REMOVE_REST_IMAGE = 'opacity-[0.84]';

/** 非图片附件移除按钮静息透明度。 */
export const ATTACH_REMOVE_REST_DEFAULT = 'opacity-0';

/** 附件下拉菜单容器样式。 */
export const ATTACH_MENU = [
  'z-[88] min-w-[174px] p-[4px] rounded-[16px]',
  GLASS_POPOVER_CLASS,
  'text-ink text-[length:var(--text-sm)]',
].join(' ');

/** 附件下拉菜单选项样式。 */
export const ATTACH_MENU_ITEM = [
  'flex items-center gap-[8px] min-h-[30px] py-[4px] px-[8px] rounded-[6px] outline-none',
  'data-[highlighted]:bg-hover',
].join(' ');

/** 附件下拉菜单分隔线样式。 */
export const ATTACH_MENU_SEPARATOR = 'h-[1px] m-[4px] bg-hairline';

/** 粘贴方式菜单未选中项对齐占位宽度。 */
export const ATTACH_INDENT = 'w-[16px]';

/** 附件对话框遮罩层样式。 */
export const ATTACH_DIALOG_OVERLAY = 'fixed inset-0 z-[90] bg-[rgb(15_23_42/26%)] dark:bg-[rgb(0_0_0/58%)]';

/** 附件对话框弹窗容器基础样式。 */
export const ATTACH_DIALOG_CONTENT = [
  'fixed top-1/2 left-1/2 [transform:translate(-50%,-50%)] z-[91]',
  'py-[18px] px-[20px] rounded-[18px] text-ink',
  GLASS_POPOVER_CLASS,
  '[&_:is(button,input)]:focus-visible:outline-2',
  '[&_:is(button,input)]:focus-visible:outline-solid',
  '[&_:is(button,input)]:focus-visible:outline-prism-violet',
  '[&_:is(button,input)]:focus-visible:-outline-offset-2',
].join(' ');

/** 附件对话框宽度规格映射表。 */
export const ATTACH_DIALOG_WIDTH = {
  /** 脱敏确认默认宽度。 */
  default: 'w-[min(420px,calc(100%-32px))]',
  /** 目录树选择宽度。 */
  tree: 'w-[min(488px,calc(100%-32px))]',
  /** 原图预览自适应宽度。 */
  picture: 'w-max max-w-[min(980px,calc(100%-32px))]',
} as const;

/** 附件对话框标题样式。 */
export const ATTACH_DIALOG_TITLE = 'm-0 mr-[24px] text-[length:var(--text-md)] font-semibold leading-[1.45] wrap-anywhere';

/** 附件对话框说明文案样式。 */
export const ATTACH_DIALOG_DESC = 'mt-[10px] mb-0 text-ink-secondary text-[length:var(--text-sm)] leading-[1.55] break-words';

/** 附件对话框右上角关闭按钮样式。 */
export const ATTACH_DIALOG_CLOSE = [
  'absolute top-[10px] right-[10px] bottom-auto left-auto grid place-items-center',
  'w-[29px] h-[29px] rounded-[7px] text-ink-secondary hover:bg-hover hover:text-ink',
].join(' ');

/** 附件对话框底栏操作区样式。 */
export const ATTACH_DIALOG_ACTIONS = 'flex justify-end gap-[8px] mt-[18px]';

/** 附件对话框次要取消按钮样式。 */
export const ATTACH_DIALOG_CANCEL = [
  'h-[32px] px-[14px] rounded-[9px] text-[length:var(--text-sm)] font-medium',
  'border border-border-control bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] text-ink',
  'transition-[background-color,opacity] duration-[120ms] enabled:hover:bg-control-hover',
].join(' ');

/** 图片预览容器样式。 */
export const ATTACH_IMAGE_BOX = 'grid place-items-center overflow-auto mt-[12px] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] rounded-[8px]';

/** 图片预览本体适配尺寸样式。 */
export const ATTACH_IMAGE_IMG = 'block max-w-full max-h-[min(70dvh,780px)] object-contain';

/** 图片预览错误提示文案样式。 */
export const ATTACH_IMAGE_ERROR = 'mt-[10px] mb-0 pt-0 px-[12px] pb-[12px] text-ink-secondary text-[length:var(--text-sm)] leading-[1.55] break-words';

/** 文件夹层级选择树滚动容器样式。 */
export const ATTACH_FOLDER = [
  'max-h-[min(50dvh,440px)] overflow-auto mt-[12px] py-[4px] px-[5px]',
  'border border-hairline rounded-[7px] text-[length:var(--text-sm)]',
  '[&_li_ul]:ms-[12px] [&_li_ul]:ps-[4px] [&_li_ul]:border-s [&_li_ul]:border-hairline',
].join(' ');

/** 文件夹选择树列表重置样式。 */
export const ATTACH_FOLDER_LIST = 'm-0 p-0 list-none';

/** 文件夹选择树单行节点（目录按钮与文件复选标签）样式。 */
export const ATTACH_FOLDER_ROW = [
  'flex items-center gap-[7px] min-h-[31px] w-full py-[3px] px-[6px] text-start rounded-[5px]',
  'hover:bg-hover [&>span]:wrap-anywhere [&_:is(input,svg)]:flex-none [&_:is(input,svg)]:accent-prism-violet',
].join(' ');

/** 文件夹选择树空态与错误文案样式。 */
export const ATTACH_FOLDER_EMPTY = 'my-[8px] mx-[6px] text-ink-secondary text-[length:var(--text-sm)] leading-[1.55] break-words';

/** 脱敏粘贴提示横幅样式。 */
export const ATTACH_PRIVACY = [
  'flex items-center gap-[8px] my-[13px] mx-0 p-[10px] rounded-[8px]',
  'bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] text-ink text-[length:var(--text-sm)]',
  '[&_svg]:text-prism-violet [&_svg]:flex-none',
].join(' ');

/** 附件对话框主确认提交按钮样式。 */
export const ATTACH_COMMIT = [
  'min-h-[32px] py-0 px-[12px] rounded-[9px] border border-border-control bg-selected text-ink',
  'text-[length:var(--text-sm)] font-semibold enabled:hover:bg-control-hover disabled:opacity-[0.55]',
].join(' ');
