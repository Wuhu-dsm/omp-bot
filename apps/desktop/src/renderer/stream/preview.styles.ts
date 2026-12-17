/** 文件与读取结果分栏预览（FilePreview / PreviewCode / ReadResult / LocalPreview）的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';

/** 预览分栏与代码语法高亮共享变量。 */
const PREVIEW_VARS = cn(
  '[--stream-mono:"JetBrains_Mono","Cascadia_Code",Consolas,"Microsoft_YaHei_UI",monospace]',
  '[--stream-secondary:color-mix(in_srgb,var(--ink-secondary)_72%,var(--ink-muted))]',
  '[--tool-accent:color-mix(in_srgb,var(--prism-violet)_78%,var(--ink-primary))]',
  '[--tool-good:color-mix(in_srgb,var(--status-success)_90%,var(--ink-primary))]',
  '[--tool-bad:color-mix(in_srgb,var(--status-error)_90%,var(--ink-primary))]',
  '[--syntax-keyword:#8241a1] dark:[--syntax-keyword:#c9a1fc]',
  '[--syntax-call:#345db5] dark:[--syntax-call:#83c8ff]',
  '[--syntax-literal:#9d4c10] dark:[--syntax-literal:#f2b878]',
  '[--syntax-string:#087452] dark:[--syntax-string:#83d6af]',
  '[--syntax-note:#636e82] dark:[--syntax-note:#939aaf]',
  '[--tool-blue:var(--syntax-call,var(--status-active))]',
  '[--tool-green:var(--status-success)]',
);

/** 代码语法高亮着色选择器（适配 highlight.js 词法类名）。 */
export const TOOL_SYNTAX_CLASS = cn(
  'tool-syntax',
  '[--syntax-keyword:#8241a1] dark:[--syntax-keyword:#c9a1fc]',
  '[--syntax-call:#345db5] dark:[--syntax-call:#83c8ff]',
  '[--syntax-literal:#9d4c10] dark:[--syntax-literal:#f2b878]',
  '[--syntax-string:#087452] dark:[--syntax-string:#83d6af]',
  '[--syntax-note:#636e82] dark:[--syntax-note:#939aaf]',
  '[&_:is(.hljs-keyword,.hljs-selector-tag,.hljs-doctag,.hljs-meta,.hljs-operator)]:text-[var(--syntax-keyword)]',
  '[&_:is(.hljs-title,.hljs-name,.hljs-type,.hljs-built_in,.hljs-attr,.hljs-selector-class,.hljs-attribute)]:text-[var(--syntax-call)]',
  '[&_:is(.hljs-string,.hljs-addition,.hljs-template-tag,.hljs-regexp)]:text-[var(--syntax-string)]',
  '[&_:is(.hljs-literal,.hljs-number,.hljs-symbol,.hljs-variable,.hljs-bullet,.hljs-deletion)]:text-[var(--syntax-literal)]',
  '[&_:is(.hljs-comment,.hljs-quote)]:text-[var(--syntax-note)]',
);

/** 分栏拖拽分隔条。 */
export const PV_RESIZE_CLASS = cn(
  'pv-resize relative flex-none w-px bg-[var(--border-control)] outline-none cursor-col-resize touch-none z-[1]',
  '[--tool-accent:color-mix(in_srgb,var(--prism-violet)_78%,var(--ink-primary))]',
  'before:content-[""] before:absolute before:inset-y-0 before:-inset-x-[4px]',
  'after:content-[""] after:absolute after:inset-y-0 after:-inset-x-px after:opacity-0 after:bg-[var(--tool-accent)]',
  'motion-safe:after:transition-opacity motion-safe:after:duration-[160ms]',
  'hover:after:opacity-80 hover:after:bg-[var(--prism-violet)]',
  'focus-visible:after:opacity-80 focus-visible:after:bg-[var(--prism-violet)]',
  '[.pv-dragging_&]:after:opacity-80 [.pv-dragging_&]:after:bg-[var(--prism-violet)]',
);

/** 文件预览分栏外壳。 */
export const PV_PANEL_CLASS = cn(
  'pv-panel desktop-file-preview',
  PREVIEW_VARS,
  'flex-none grid grid-rows-[auto_auto_minmax(0,1fr)] grid-cols-[minmax(0,1fr)] min-w-0 h-full',
  'bg-[var(--surface-canvas)] text-[var(--ink-primary)] text-[length:var(--text-sm)] tabular-nums select-text',
  'motion-safe:animate-[pv-enter_0.2s_ease-out]',
  '[.pv-dragging_&]:cursor-col-resize [.pv-dragging_&]:select-none',
  '[&_button]:inline-flex [&_button]:items-center [&_button]:justify-center [&_button]:gap-[5px]',
  '[&_button]:border-0 [&_button]:py-[4px] [&_button]:px-[8px] [&_button]:rounded-[var(--radius-sm)]',
  '[&_button]:text-[var(--stream-secondary)] [&_button]:select-none',
  '[&_button:hover]:bg-[var(--surface-hover)] [&_button:hover]:text-[var(--ink-primary)]',
  '[&_button:focus-visible]:bg-[var(--surface-hover)] [&_button:focus-visible]:text-[var(--ink-primary)]',
  '[&_.tool-icon]:w-[28px] [&_.tool-icon]:h-[28px] [&_.tool-icon]:p-0 [&_.tool-icon]:flex-none',
);

/** 窄窗或展开态覆盖全区定位。 */
export const PV_OVERLAY_CLASS = 'is-overlay absolute inset-0 z-[4]';

/** 预览顶栏。 */
export const PV_HEAD_CLASS = cn(
  'pv-head flex items-center gap-[8px] min-h-[45px] py-[6px] pr-[10px] pl-[17px]',
  'border-b border-[var(--border-hairline)]',
  '[@container_(max-width:500px)]:pr-[7px] [@container_(max-width:500px)]:pl-[12px] [@container_(max-width:500px)]:gap-[4px]',
);

/** 预览顶栏路径区域。 */
export const PV_PATH_CLASS = cn(
  'pv-path flex flex-1 items-center min-w-0 gap-[6px]',
  '[&_svg]:flex-none',
  '[&_.tool-mark]:text-[var(--tool-blue)] [&[data-language=json]_.tool-mark]:text-[var(--tool-green)]',
  '[&>div]:flex [&>div]:items-center [&>div]:gap-[5px] [&>div]:text-[var(--stream-secondary)]',
  '[&>div]:overflow-hidden [&>div]:whitespace-nowrap [&>div]:justify-end',
  '[@container_(max-width:500px)]:[&>div]:hidden',
  '[&_strong]:font-medium [&_strong]:text-[14px] [&_strong]:overflow-hidden [&_strong]:text-ellipsis',
  '[&_strong]:whitespace-nowrap [&_strong]:flex-[0_0_auto] [&_strong]:max-w-[76%]',
  '[@container_(max-width:500px)]:[&_strong]:max-w-[calc(100%-22px)]',
);

/** 预览顶栏右侧操作组。 */
export const PV_ACTIONS_CLASS = cn(
  'pv-actions flex items-center ml-auto gap-[2px]',
  '[&_button[aria-pressed=true]]:bg-[var(--surface-selected)] [&_button[aria-pressed=true]]:text-[var(--ink-primary)]',
  '[&_button[data-feedback=ok]]:text-[var(--status-success)]',
);

/** 预览顶栏单图标按钮基础类。 */
export const PV_ICON_BTN_CLASS = 'tool-icon w-[28px] h-[28px] p-0 flex-none';

/** 预览模式与定位栏。 */
export const PV_MODES_CLASS = cn(
  'pv-modes flex items-center min-h-[39px] py-0 pr-[12px] pl-[17px] gap-[12px]',
  'text-[var(--stream-secondary)] border-b border-[var(--border-control)]',
  '[&:has(.pv-range-note)>:first-child]:flex-none',
  '[@container_(max-width:500px)]:pr-[5px] [@container_(max-width:500px)]:pl-[10px] [@container_(max-width:500px)]:gap-[6px]',
);

/** 读取结果模式栏扩展样式（允许换行与分段定位）。 */
export const PV_READ_MODES_CLASS = cn(
  'pv-read-modes flex-wrap gap-y-0 gap-x-[10px]',
  '[&>:first-child]:flex-none',
  '[&:has(.pv-read-facts)]:pt-[4px]',
  '[&:has(.pv-read-facts)>.pv-jumps]:min-h-[30px]',
);

/** 预览模式切换按钮分组容器。 */
export const PV_MODE_GROUP_CLASS = 'flex items-center self-stretch gap-[15px]';

/** 预览模式页签按钮（网页 / 文件 / 差异）。 */
export const PV_MODE_BTN_CLASS = cn(
  'relative self-stretch !rounded-none !py-0 !px-[3px] bg-transparent',
  'aria-[pressed=true]:font-medium aria-[pressed=true]:text-[var(--ink-primary)]',
  'aria-[pressed=true]:after:content-[""] aria-[pressed=true]:after:absolute',
  'aria-[pressed=true]:after:inset-x-0 aria-[pressed=true]:after:-bottom-px',
  'aria-[pressed=true]:after:h-[2px] aria-[pressed=true]:after:bg-[var(--tool-accent)] aria-[pressed=true]:after:rounded-[2px]',
);

/** 预览增删行数统计。 */
export const PV_STATS_CLASS = 'pv-stats flex items-center self-stretch gap-[6px] pl-[4px] font-medium';

/** 预览新增行数色。 */
export const PV_ADD_CLASS = 'tool-add text-[var(--tool-good)]';

/** 预览删除行数色。 */
export const PV_REMOVE_CLASS = 'tool-remove text-[var(--tool-bad)]';

/** 读取范围异常说明文案。 */
export const PV_RANGE_NOTE_CLASS = 'pv-range-note min-w-0 [overflow-wrap:anywhere] py-[5px] text-[length:var(--text-xs)] leading-[1.5]';

/** 多段读取范围横向滚动定位条。 */
export const PV_JUMPS_CLASS = 'pv-jumps flex items-center self-stretch gap-[2px] min-w-0 max-w-full ml-auto overflow-x-auto [overscroll-behavior-inline:contain]';

/** 多段定位条内的单段定位按钮。 */
export const PV_JUMP_ITEM_CLASS = 'pv-jump flex-none ml-0 whitespace-nowrap text-[length:var(--text-xs)]';

/** 差异模式单定位按钮。 */
export const PV_JUMP_DIFF_CLASS = 'pv-jump ml-auto text-[length:var(--text-xs)]';

/** 在浏览器中打开按钮。 */
export const PV_BROWSER_CLASS = 'pv-browser ml-auto text-[length:var(--text-sm)] whitespace-nowrap text-[var(--ink-primary)] [.pv-jump+&]:ml-0';

/** 选择器与冲突摘要补充栏。 */
export const PV_READ_FACTS_CLASS = cn(
  'pv-read-facts flex flex-[1_0_100%] flex-wrap items-center gap-y-[2px] gap-x-[12px] min-w-0 py-[4px]',
  'text-[length:var(--text-xs)] leading-[16px] [overflow-wrap:anywhere]',
  '[&_code]:font-[family-name:var(--stream-mono)]',
);

/** 代码视图主滚动区。 */
export const PV_CODE_CLASS = cn(
  'pv-code',
  TOOL_SYNTAX_CLASS,
  'overflow-auto overscroll-contain pt-[13px] pb-[32px]',
  'font-normal text-[13.5px] leading-[1.7] font-[family-name:var(--stream-mono)]',
  '[font-variant-ligatures:none] whitespace-pre [tab-size:2]',
  'motion-safe:animate-[stream-enter_0.16s_ease-out]',
  '[@container_(max-width:500px)]:text-[13px]',
);

/** 代码自动换行修饰类。 */
export const PV_WRAP_CODE_CLASS = 'pv-wrap [&_code]:min-w-0 [&_code]:whitespace-pre-wrap [&_code]:[overflow-wrap:anywhere]';

/** 代码行列表容器（不换行时按最长行撑宽）。 */
export const PV_LINES_CLASS = 'pv-lines';

/** 不换行时的代码行宽度类。 */
export const PV_LINES_NOWRAP_CLASS = 'w-max min-w-full';

/** 单行代码容器。 */
export const PV_ROW_CLASS = cn(
  'pv-row flex items-start min-h-[1lh] [--pv-bg:var(--surface-canvas)] bg-[var(--pv-bg)]',
  '[&[data-mark=focus]]:[--pv-bg:color-mix(in_srgb,var(--prism-violet)_10%,var(--surface-canvas))]',
  '[&[data-mark=focus]_.pv-line]:text-[var(--tool-accent)] [&[data-mark=focus]_.pv-line]:shadow-[inset_2px_0_var(--tool-accent)]',
  '[&[data-mark=add]]:[--pv-bg:color-mix(in_srgb,var(--status-success)_11%,var(--surface-canvas))]',
  '[&[data-mark=remove]]:[--pv-bg:color-mix(in_srgb,var(--status-error)_12%,var(--surface-canvas))]',
  '[&[data-mark=add]_:is(.pv-sign,.pv-line)]:text-[var(--tool-good)]',
  '[&[data-mark=remove]_:is(.pv-sign,.pv-line)]:text-[var(--tool-bad)]',
  '[&_code]:py-0 [&_code]:pr-[20px] [&_code]:pl-[9px] [&_code]:[font:inherit]',
  '[@container_(max-width:500px)]:[&_code]:pr-[10px] [@container_(max-width:500px)]:[&_code]:pl-[6px]',
);

/** 代码行号列。 */
export const PV_LINE_CLASS = cn(
  'pv-line text-[12px] leading-[22.95px] flex-none w-[3.25em] text-right',
  'text-[var(--stream-secondary)] bg-[var(--pv-bg)] select-none pr-[12px] sticky left-0',
  '[.pv-line+&]:left-[3.25em]',
  '[@container_(max-width:500px)]:leading-[22.1px] [@container_(max-width:500px)]:w-[2.5em]',
  '[@container_(max-width:500px)]:pr-[6px] [@container_(max-width:500px)]:[.pv-line+&]:left-[2.5em]',
);

/** 差异增删符号列。 */
export const PV_SIGN_CLASS = cn(
  'pv-sign flex-none w-[18px] text-[14px] leading-[22.95px] text-center font-semibold',
  'text-[var(--stream-secondary)] bg-[var(--pv-bg)] select-none',
  '[@container_(max-width:500px)]:leading-[22.1px] [@container_(max-width:500px)]:w-[14px]',
);

/** 普通读取结果与媒体预览容器。 */
export const PV_RESULT_CLASS = cn(
  'pv-result overflow-auto overscroll-contain m-0 p-[16px]',
  'font-normal text-[13.5px] leading-[1.7] font-[family-name:var(--stream-mono)]',
);

/** 读取结果自动换行类。 */
export const PV_RESULT_WRAP_CLASS = 'pv-wrap whitespace-pre-wrap [overflow-wrap:anywhere]';

/** 纯图片/音视频居中展示容器类。 */
export const PV_IMAGE_CLASS = cn(
  'pv-image grid place-items-center grid-rows-[minmax(0,1fr)] grid-cols-[minmax(0,1fr)]',
  '[&_:is(img,video,audio)]:block [&_:is(img,video,audio)]:max-w-full [&_:is(img,video,audio)]:max-h-full [&_:is(img,video,audio)]:object-contain',
);

/** 批量读取目标列表头。 */
export const PV_READ_TARGETS_CLASS = cn(
  'pv-read-targets mb-[6px] font-sans text-[length:var(--text-sm)] leading-[1.5] [overflow-wrap:anywhere]',
  '[&_ol]:mt-[4px] [&_ol]:mb-[12px] [&_ol]:mx-0 [&_ol]:ps-[24px] [&_ol]:font-[family-name:var(--stream-mono)]',
);

/** 读取原文预格式化块。 */
export const PV_READ_TEXT_CLASS = 'pv-read-text m-0 [font:inherit] whitespace-pre [.pv-wrap_&]:whitespace-pre-wrap [.pv-wrap_&]:[overflow-wrap:anywhere]';

/** 图文混排结果里的附加图片区。 */
export const PV_READ_IMAGE_CLASS = 'pv-read-image grid place-items-center mt-[12px] [&_img]:block [&_img]:max-w-full [&_img]:max-h-[48vh] [&_img]:object-contain';

/** 预览空态或不可用提示文案。 */
export const PV_EMPTY_CLASS = 'desktop-preview-empty m-[16px] font-sans text-[length:var(--text-sm)] leading-[1.5] text-[var(--ink-muted)]';

/** 内嵌 HTML 网页预览 iframe。 */
export const PV_WEB_CLASS = 'pv-web w-full h-full border-0 bg-white [&[hidden]]:hidden';

/** 本地不可内嵌文件的元信息提示卡片。 */
export const PV_FILE_INFO_CLASS = cn(
  'pv-file-info flex flex-col items-center justify-center gap-[8px] p-[20px] text-center',
  '[overflow-wrap:anywhere] text-[var(--ink-secondary)]',
  '[&_strong]:text-[var(--ink-primary)] [&_strong]:text-[length:var(--text-md)]',
);
