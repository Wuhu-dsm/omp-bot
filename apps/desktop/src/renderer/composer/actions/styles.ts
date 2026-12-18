/** 输入器斜杠命令与项目文件补全浮层的 Tailwind CSS 工具类集合。 */
import { GLASS_POPOVER_CLASS } from '../../lib/glass.styles';

/** 补全浮层的基础定位、容器尺寸、边框、阴影与排版样式。 */
export const INPUT_ACTIONS_BASE = [
  'absolute z-[12] grid overflow-hidden',
  GLASS_POPOVER_CLASS,
  'text-ink border border-border-popover',
  'font-sans font-normal text-[length:var(--text-sm)] leading-[1.45] [text-shadow:none]',
].join(' ');

/** 文件补全浮层的三段网格布局与锚定位置。 */
export const INPUT_ACTIONS_FILE = [
  'start-0 [inset-block-end:calc(100%+8px)] [inline-size:min(100%,37rem)]',
  'grid-rows-[auto_minmax(0,1fr)_auto] has-[.input-actions-list:empty]:grid-rows-[auto_auto]',
  '[max-block-size:min(22rem,44dvh)] rounded-[16px]',
].join(' ');

/** 极简斜杠命令浮层的全宽无顶底栏单段网格布局。 */
export const INPUT_ACTIONS_SLASH = [
  '[inset-inline:0] [inline-size:100%] [inset-block-end:calc(100%+6px)]',
  'grid-rows-[minmax(0,1fr)] [max-block-size:min(18.5rem,44dvh)] rounded-xl',
].join(' ');

/** 文件补全浮层顶栏样式。 */
export const INPUT_ACTIONS_HEADER = [
  'flex items-center justify-between gap-y-[6px] gap-x-[12px] py-[8px] px-[11px]',
  'text-ink-secondary [border-block-end:1px_solid_var(--border-hairline)]',
].join(' ');

/** 文件补全浮层顶栏标题与图标样式。 */
export const INPUT_ACTIONS_TITLE = 'flex items-center gap-[7px] text-ink font-semibold [&_svg]:text-prism-violet';

/** 文件补全浮层底栏键盘提示样式。 */
export const INPUT_ACTIONS_FOOTER = [
  'flex flex-wrap items-center justify-start gap-y-[6px] gap-x-[12px] py-[8px] px-[11px]',
  'text-ink-secondary [border-block-start:1px_solid_var(--border-hairline)]',
  '[&_kbd]:[font:inherit] [&_kbd]:text-ink',
].join(' ');

/** 文件补全结果列表滚动区样式。 */
export const INPUT_ACTIONS_LIST_FILE = [
  'overflow-y-auto overscroll-contain p-[4px] empty:hidden',
  '[&_svg]:flex-none [&_svg]:text-ink-secondary',
].join(' ');

/** 斜杠命令列表滚动区与细滚动条样式。 */
export const INPUT_ACTIONS_LIST_SLASH = [
  'overflow-y-auto overscroll-contain py-[6px] px-[6px] empty:hidden',
  '[&::-webkit-scrollbar]:w-[8px]',
  '[&::-webkit-scrollbar-button]:hidden',
  '[&::-webkit-scrollbar-track]:bg-transparent',
  '[&::-webkit-scrollbar-thumb]:bg-[color-mix(in_srgb,var(--ink-secondary)_42%,transparent)]',
  '[&::-webkit-scrollbar-thumb]:border-2 [&::-webkit-scrollbar-thumb]:border-solid [&::-webkit-scrollbar-thumb]:border-transparent',
  '[&::-webkit-scrollbar-thumb]:bg-clip-content [&::-webkit-scrollbar-thumb]:rounded-full',
].join(' ');

/** 文件补全单行选项样式。 */
export const INPUT_ACTION_OPTION_FILE = [
  'flex items-center gap-[9px] py-[6px] px-[10px] [min-block-size:36px] cursor-pointer rounded-[9px]',
  'hover:bg-hover aria-selected:bg-selected aria-selected:hover:bg-selected',
].join(' ');

/** 斜杠命令单行选项样式。 */
export const INPUT_ACTION_OPTION_SLASH = [
  'flex items-center gap-[10px] py-[7px] px-[16px] [min-block-size:35px] cursor-pointer rounded-[9px]',
  'hover:bg-hover aria-selected:bg-selected aria-selected:hover:bg-selected',
  'data-[slash-disabled=true]:opacity-[0.56]',
  '[&>svg]:flex-none [&>svg]:text-[color-mix(in_srgb,var(--ink-primary)_78%,transparent)]',
].join(' ');

/** 文件相对路径等宽折行样式。 */
export const INPUT_ACTION_PATH = 'font-mono wrap-anywhere';

/** 斜杠命令名称样式。 */
export const INPUT_ACTION_NAME = 'flex-none text-[13.5px] font-medium text-ink whitespace-nowrap';

/** 斜杠命令简述单行省略样式。 */
export const INPUT_ACTION_LABEL = '[min-inline-size:0] text-[13px] font-normal text-ink-secondary truncate';

/** 斜杠命令无匹配结果空态样式。 */
export const INPUT_ACTIONS_EMPTY = 'py-[12px] px-[16px] text-[13px] text-ink-secondary';
