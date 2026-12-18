/** Markdown 正文、代码围栏、文件链接、手动复制弹层与公式/图表预览的 Tailwind CSS v4 样式常量。 */
import { cn } from '../../lib/cn';
import { GLASS_POPOVER_CLASS } from '../../lib/glass.styles';

/**
 * 正文容器：含双主题语法变量、标题/列表/表格/行内代码排版、流式光标与入场动效。
 * 流式光标仅在 Streamdown 末块最后一条文字后绘制，避免列表、引文、表格和代码块重复绘制。
 */
export const MD_PROSE = cn(
  'stream-prose desktop-markdown',
  // 双主题语法配色变量（同时在非对话流场景下独立可用）
  '[--syntax-keyword:#8241a1] [--syntax-call:#345db5] [--syntax-literal:#9d4c10] [--syntax-string:#087452] [--syntax-note:#636e82]',
  'dark:[--syntax-keyword:#c9a1fc] dark:[--syntax-call:#83c8ff] dark:[--syntax-literal:#f2b878] dark:[--syntax-string:#83d6af] dark:[--syntax-note:#939aaf]',
  // 正式对话流内的正文字号、背景对比度文字阴影与入场动画
  '[.desktop-stream_&]:text-[15px]',
  '[.desktop-stream_&]:dark:[text-shadow:0_0_2px_#06070b,0_1px_4px_#06070b,0_1px_10px_rgb(6_7_11/72%)]',
  '[.desktop-stream_&]:light:[text-shadow:0_0_2px_rgb(255_255_255/92%),0_1px_6px_rgb(255_255_255/88%)]',
  '[html[data-bg="gameboy"][data-theme="light"]_.desktop-stream_&]:[text-shadow:0_0_2px_rgb(235_242_220/92%),0_1px_5px_rgb(235_242_220/88%)]',
  'motion-safe:[.desktop-stream_.mixed-flow>&]:animate-[stream-enter_160ms_ease-out]',
  // Streamdown 根块与相邻块间距
  '[&>[data-streamdown]]:block',
  '[&>div>*+*]:mt-[12px] [&>*+*]:mt-[12px]',
  // 重置块级外边距并恢复列表符号（抵消 Tailwind v4 preflight 与 Streamdown li 的 py-1）
  '[&_:where(p,ul,ol,h1,h2,h3,h4,h5,h6,blockquote,pre)]:m-0',
  '[&_:where(ul:not([class*="task"]),ol)]:[list-style:revert]',
  '[&_:is(ul,ol)]:pl-[23px] [&_li]:py-0 [&_li+li]:mt-[5px] [&_li:empty]:hidden',
  '[&_li::marker]:text-[var(--stream-secondary,color-mix(in_srgb,var(--ink-secondary)_72%,var(--ink-muted)))]',
  // 强调、标题、链接与引文
  '[&_strong]:font-semibold',
  '[&_:is(h1,h2,h3,h4,h5,h6)]:text-[1.08em] [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_:is(h1,h2,h3,h4,h5,h6)]:leading-[1.5]',
  '[&_h1]:text-[1.35em] [&_h2]:text-[1.2em]',
  '[&_a]:text-[var(--syntax-call)] [&_a]:underline-offset-[3px]',
  '[&_blockquote]:pl-[14px] [&_blockquote]:border-l-[3px] [&_blockquote]:border-l-[var(--border-control)] [&_blockquote]:text-ink-secondary',
  // 表格排版
  '[&_table]:border-collapse [&_table]:w-full [&_table]:text-[var(--text-md)]',
  '[&_:is(th,td)]:py-[6px] [&_:is(th,td)]:px-[12px] [&_:is(th,td)]:text-left [&_:is(th,td)]:border [&_:is(th,td)]:border-[var(--border-control)]',
  '[&_th]:bg-[color-mix(in_srgb,var(--surface-chrome)_32%,transparent)]',
  // 行内代码与公式回退/辅助节点
  '[&_code]:[font-family:var(--stream-mono,var(--font-mono))]',
  '[&_:not(pre)>code]:py-[2px] [&_:not(pre)>code]:px-[5px] [&_:not(pre)>code]:rounded-[6px] [&_:not(pre)>code]:bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] [&_:not(pre)>code]:text-[0.9em]',
  '[&_.desktop-math-source]:whitespace-pre-wrap [&_.desktop-math-source]:[overflow-wrap:anywhere] [&_.desktop-math-source]:font-mono',
  '[&_.katex-mathml]:select-none',
  // 流式末尾光标（完整静态字面量，供 Tailwind v4 静态扫描提取）
  "[&[data-streaming]>div_:is(p,h1,h2,h3,h4,h5,h6,li):last-child:not(:is(ul,ol,blockquote,li):not(:last-child)_*,.stream-table_*,.stream-snippet_*,li:has(>:is(p,ul,ol,blockquote,pre,.stream-snippet,.stream-table):last-child))]:after:content-['']",
  '[&[data-streaming]>div_:is(p,h1,h2,h3,h4,h5,h6,li):last-child:not(:is(ul,ol,blockquote,li):not(:last-child)_*,.stream-table_*,.stream-snippet_*,li:has(>:is(p,ul,ol,blockquote,pre,.stream-snippet,.stream-table):last-child))]:after:inline-block',
  '[&[data-streaming]>div_:is(p,h1,h2,h3,h4,h5,h6,li):last-child:not(:is(ul,ol,blockquote,li):not(:last-child)_*,.stream-table_*,.stream-snippet_*,li:has(>:is(p,ul,ol,blockquote,pre,.stream-snippet,.stream-table):last-child))]:after:w-[7px]',
  '[&[data-streaming]>div_:is(p,h1,h2,h3,h4,h5,h6,li):last-child:not(:is(ul,ol,blockquote,li):not(:last-child)_*,.stream-table_*,.stream-snippet_*,li:has(>:is(p,ul,ol,blockquote,pre,.stream-snippet,.stream-table):last-child))]:after:h-[15px]',
  '[&[data-streaming]>div_:is(p,h1,h2,h3,h4,h5,h6,li):last-child:not(:is(ul,ol,blockquote,li):not(:last-child)_*,.stream-table_*,.stream-snippet_*,li:has(>:is(p,ul,ol,blockquote,pre,.stream-snippet,.stream-table):last-child))]:after:ms-[4px]',
  '[&[data-streaming]>div_:is(p,h1,h2,h3,h4,h5,h6,li):last-child:not(:is(ul,ol,blockquote,li):not(:last-child)_*,.stream-table_*,.stream-snippet_*,li:has(>:is(p,ul,ol,blockquote,pre,.stream-snippet,.stream-table):last-child))]:after:rounded-[2px]',
  '[&[data-streaming]>div_:is(p,h1,h2,h3,h4,h5,h6,li):last-child:not(:is(ul,ol,blockquote,li):not(:last-child)_*,.stream-table_*,.stream-snippet_*,li:has(>:is(p,ul,ol,blockquote,pre,.stream-snippet,.stream-table):last-child))]:after:align-[-2.5px]',
  '[&[data-streaming]>div_:is(p,h1,h2,h3,h4,h5,h6,li):last-child:not(:is(ul,ol,blockquote,li):not(:last-child)_*,.stream-table_*,.stream-snippet_*,li:has(>:is(p,ul,ol,blockquote,pre,.stream-snippet,.stream-table):last-child))]:after:[background:linear-gradient(135deg,var(--prism-pink),var(--prism-violet),var(--prism-cyan))]',
  '[&[data-streaming]>div_:is(p,h1,h2,h3,h4,h5,h6,li):last-child:not(:is(ul,ol,blockquote,li):not(:last-child)_*,.stream-table_*,.stream-snippet_*,li:has(>:is(p,ul,ol,blockquote,pre,.stream-snippet,.stream-table):last-child))]:after:[animation:var(--omp-caret,none)]',
);

/** Markdown 表格横向滚动容器（含正式对话区双主题毛玻璃表面）。 */
export const MD_TABLE = cn(
  'stream-table overflow-x-auto [&:not(:has(tr:not([hidden])))]:hidden',
  '[&_th]:max-w-[36ch] [&_th]:[overflow-wrap:anywhere] [&_td]:max-w-[36ch] [&_td]:[overflow-wrap:anywhere]',
  '[.desktop-stream_&]:[text-shadow:none]',
  '[.desktop-chat_&]:dark:bg-[color-mix(in_srgb,var(--surface-popover)_28%,transparent)] [.desktop-chat_&]:dark:backdrop-blur-[24px]',
  '[.desktop-chat_&]:light:bg-[color-mix(in_srgb,#ffffff_32%,transparent)] [.desktop-chat_&]:light:backdrop-blur-[24px]',
);

/** 代码围栏外框，含 pre 排版与 hljs 语法兼容回退色。 */
export const MD_SNIPPET = cn(
  'stream-snippet my-[16px] overflow-hidden border border-border-control rounded-[13px] bg-[color-mix(in_srgb,var(--surface-chrome)_32%,transparent)]',
  '[.desktop-stream_&]:[text-shadow:none]',
  '[&_pre]:pt-[13px] [&_pre]:px-[16px] [&_pre]:pb-[15px] [&_pre]:overflow-x-auto [&_pre]:whitespace-pre',
  '[&_pre]:font-normal [&_pre]:text-[13.5px] [&_pre]:leading-[1.62] [&_pre]:[font-family:var(--stream-mono,var(--font-mono))]',
  '[&_pre]:[font-variant-ligatures:none] [&_pre]:[tab-size:2] [&_pre]:[scrollbar-width:thin]',
  '[@container_(max-width:640px)]:[&_pre]:p-[12px]',
  '[&_code]:[font:inherit]',
  '[&_:is(.hljs-keyword,.hljs-selector-tag,.hljs-doctag,.hljs-meta,.hljs-operator)]:text-[var(--syntax-keyword)]',
  '[&_:is(.hljs-title,.hljs-name,.hljs-type,.hljs-built_in,.hljs-attr,.hljs-selector-class,.hljs-attribute)]:text-[var(--syntax-call)]',
  '[&_:is(.hljs-string,.hljs-addition,.hljs-template-tag,.hljs-regexp)]:text-[var(--syntax-string)]',
  '[&_:is(.hljs-literal,.hljs-number,.hljs-symbol,.hljs-variable,.hljs-bullet,.hljs-deletion)]:text-[var(--syntax-literal)]',
  '[&_:is(.hljs-comment,.hljs-quote)]:text-[var(--syntax-note)]',
);

/** 代码围栏顶部语言与操作栏。 */
export const MD_SNIPPET_HEAD = cn(
  'stream-file flex items-center gap-[8px] min-h-[37px] pt-0 pr-[7px] pb-0 pl-[16px]',
  'border-b border-hairline text-[var(--stream-secondary,color-mix(in_srgb,var(--ink-secondary)_72%,var(--ink-muted)))] text-[var(--text-sm)] leading-[1.4]',
  '[&_span]:overflow-hidden [&_span]:whitespace-nowrap [&_span]:text-ellipsis',
  '[@container_(max-width:640px)]:ps-[12px] [@container_(max-width:640px)]:pe-[4px]',
);

/** 代码围栏复制按钮。 */
export const MD_SNIPPET_COPY = 'stream-copy ml-auto flex-none text-[var(--text-xs)]';

/** Markdown 图片替代文本占位。 */
export const MD_IMAGE_ALT = 'desktop-md-image text-ink-secondary';

/** 本地文件路径内联跳转按钮。 */
export const MD_FILE_LINK = cn(
  'md-file-link inline-flex items-center max-w-full gap-[4px] py-0 px-[2px]',
  'text-[var(--syntax-call)] [font:inherit] font-medium align-bottom rounded-[6px] cursor-pointer select-text',
  '[&_svg]:flex-none [&_span]:overflow-hidden [&_span]:whitespace-nowrap [&_span]:text-ellipsis',
  'hover:bg-[color-mix(in_srgb,var(--syntax-call)_11%,transparent)]',
  'focus-visible:bg-[color-mix(in_srgb,var(--syntax-call)_11%,transparent)]',
  'aria-[current]:bg-[color-mix(in_srgb,var(--syntax-call)_11%,transparent)]',
  'hover:[&_span]:underline hover:[&_span]:underline-offset-[3px]',
  'focus-visible:[&_span]:underline focus-visible:[&_span]:underline-offset-[3px]',
);

/** Shiki 双主题离线词法片段。 */
export const MD_SYNTAX_TOKEN = 'desktop-syntax-token text-[var(--syntax-light,inherit)] dark:text-[var(--syntax-dark,inherit)]';

/** 屏幕阅读器隐藏状态播报节点。 */
export const STREAM_NOTICE = 'stream-notice absolute top-0 left-0 w-px h-px [clip-path:inset(50%)] overflow-hidden m-0';

/** 手动复制弹层遮罩。 */
export const COPY_OVERLAY = 'desktop-copy-overlay fixed inset-0 z-[60] bg-[color-mix(in_srgb,var(--ink-primary)_20%,transparent)]';

/** 手动复制弹层主卡片。 */
export const COPY_DIALOG = cn(
  'desktop-copy-dialog fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[61]',
  'w-[min(520px,calc(100%-32px))] p-[18px] rounded-[18px]',
  GLASS_POPOVER_CLASS,
  'text-ink',
  '[&_h2]:m-0 [&_h2]:text-[var(--text-md)] [&_h2]:font-semibold',
  '[&_p]:my-[8px] [&_p]:mx-0 [&_p]:text-ink-secondary [&_p]:text-[var(--text-sm)]',
  '[&_textarea]:block [&_textarea]:w-full [&_textarea]:min-h-[132px] [&_textarea]:p-[8px] [&_textarea]:resize-y',
  '[&_textarea]:border [&_textarea]:border-border-control [&_textarea]:rounded-[8px]',
  '[&_textarea]:bg-[color-mix(in_srgb,var(--surface-chrome)_32%,transparent)] [&_textarea]:text-[var(--text-sm)] [&_textarea]:leading-[1.55] [&_textarea]:font-mono',
);

/** 手动复制弹层关闭按钮。 */
export const COPY_CLOSE = 'desktop-copy-close absolute top-[10px] right-[10px] p-[5px] rounded-[9px] hover:bg-hover';

/** 行内与块级公式容器基础样式。 */
export const MATH_INLINE = cn(
  'desktop-math relative text-ink max-w-full',
  '[&>.katex]:inline-block [&>.katex]:max-w-[calc(100%-1.4rem)] [&>.katex]:overflow-x-auto [&>.katex]:overflow-y-hidden [&>.katex]:align-middle',
  '[&>.desktop-visual-zoom]:opacity-[0.55] hover:[&>.desktop-visual-zoom]:opacity-100 focus-within:[&>.desktop-visual-zoom]:opacity-100',
  '[&>.desktop-visual-zoom]:w-[1.4rem] [&>.desktop-visual-zoom]:h-[1.35rem] [&>.desktop-visual-zoom]:align-middle',
);

/** 块级公式容器样式。 */
export const MATH_BLOCK = cn(
  'desktop-math relative text-ink min-w-0',
  '[&>.desktop-visual-zoom]:opacity-[0.55] hover:[&>.desktop-visual-zoom]:opacity-100 focus-within:[&>.desktop-visual-zoom]:opacity-100',
  '[&>.desktop-visual-zoom]:absolute [&>.desktop-visual-zoom]:top-[3px] [&>.desktop-visual-zoom]:right-[3px]',
);

/** 块级公式横向滚动区域。 */
export const MATH_SCROLL = cn(
  'desktop-math-scroll min-w-0 overflow-auto [overscroll-behavior-inline:contain] [scrollbar-width:thin]',
  'grid [grid-template-columns:minmax(max-content,1fr)] py-[8px] px-[34px] [&>.katex-display]:m-0',
);

/** 公式与图表操作图标按钮（放大、复制源码）。 */
export const VISUAL_ZOOM_BTN = cn(
  'desktop-visual-zoom inline-grid place-items-center flex-none w-[28px] h-[28px]',
  'text-ink-secondary rounded-[9px]',
  'transition-[color,background-color,opacity] duration-[120ms] ease-out motion-reduce:transition-none',
  'hover:text-ink hover:bg-control-hover focus-visible:text-ink focus-visible:bg-control-hover',
);

/** 视觉放大弹层关闭按钮。 */
export const VISUAL_CLOSE_BTN = cn(
  'desktop-visual-close inline-grid place-items-center flex-none w-[30px] h-[30px]',
  'text-ink-secondary rounded-[9px]',
  'transition-[color,background-color,opacity] duration-[120ms] ease-out motion-reduce:transition-none',
  'hover:text-ink hover:bg-control-hover focus-visible:text-ink focus-visible:bg-control-hover',
);

/** Mermaid 图表外框与标题栏。 */
export const DIAGRAM_FIGURE = cn(
  'desktop-diagram min-w-0 mx-0 border border-border-control rounded-[13px] bg-[color-mix(in_srgb,var(--surface-chrome)_32%,transparent)]',
  '[&_figcaption]:flex [&_figcaption]:items-center [&_figcaption]:justify-between [&_figcaption]:gap-[8px]',
  '[&_figcaption]:pt-[5px] [&_figcaption]:pr-[6px] [&_figcaption]:pb-[5px] [&_figcaption]:pl-[12px]',
  '[&_figcaption]:border-b [&_figcaption]:border-hairline [&_figcaption]:text-ink-secondary [&_figcaption]:text-[var(--text-xs)] [&_figcaption]:font-medium',
  '[&_img]:block [&_img]:mx-auto [&_img]:max-w-none',
);

/** 图表标题栏右侧按钮组。 */
export const DIAGRAM_CONTROLS = 'desktop-diagram-controls flex gap-[2px]';

/** 图表可平移画布容器。 */
export const DIAGRAM_SCROLL = cn(
  'desktop-diagram-scroll min-w-0 overflow-auto [overscroll-behavior-inline:contain] [scrollbar-width:thin]',
  'max-h-[min(470px,68vh)] rounded-b-[var(--radius-lg)] p-[14px]',
);

/** 图表渲染状态提示文本。 */
export const DIAGRAM_STATUS = 'desktop-diagram-status block text-ink-secondary text-[var(--text-xs)]';

/** 公式与图表放大预览遮罩。 */
export const VISUAL_SCRIM = 'desktop-visual-scrim fixed inset-0 z-[62] bg-scrim animate-[desktop-visual-fade_150ms_ease_both] motion-reduce:animate-none';

/** 公式与图表放大预览弹层。 */
export const VISUAL_DIALOG = cn(
  'desktop-visual-dialog fixed top-1/2 left-1/2 z-[63] -translate-x-1/2 -translate-y-1/2',
  'flex flex-col w-[min(850px,calc(100vw-32px))] max-h-[calc(100vh-32px)] min-w-0',
  'rounded-[18px] text-ink',
  GLASS_POPOVER_CLASS,
  'animate-[desktop-visual-appear_190ms_cubic-bezier(0.2,0.75,0.25,1)_both] motion-reduce:animate-none',
  '[&>header]:flex [&>header]:items-start [&>header]:justify-between [&>header]:gap-[14px]',
  '[&>header]:py-[15px] [&>header]:px-[17px] [&>header]:border-b [&>header]:border-hairline',
  '[&_h2]:m-0 [&_h2]:text-[var(--text-md)] [&_h2]:font-[650]',
  '[&_p]:mt-[3px] [&_p]:mx-0 [&_p]:mb-0 [&_p]:text-ink-secondary [&_p]:text-[var(--text-xs)]',
  '[&_.katex-mathml]:select-none',
);

/** 放大预览视口滚动画布。 */
export const VISUAL_VIEWPORT = cn(
  'desktop-visual-viewport min-w-0 min-h-0 overflow-auto [overscroll-behavior-inline:contain] [scrollbar-width:thin]',
  'p-[clamp(12px,3vw,28px)] rounded-b-[18px] bg-transparent',
);

/** 放大预览内容画纸（1.55x 缩放）。 */
export const VISUAL_SHEET = 'desktop-visual-sheet w-max min-w-full text-center [zoom:1.55] [&_.katex-display]:m-0 [&_img]:block [&_img]:mx-auto [&_img]:max-w-none';
