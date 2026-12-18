/** 对话流主舞台、虚拟列表、轮次头部/结算、混合过程流、问答/审批回执与用户气泡的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';

/** 对话流按需滚动条规则（禁止在滚动容器上使用 `:active`，覆盖主区与内部可滚列表/思考/输出）。 */
const STREAM_DEMAND_SCROLLBAR = cn(
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output)]:[scrollbar-width:auto]',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output)]:[scrollbar-color:auto]',
  '[&_.stream-scroll::-webkit-scrollbar]:w-[var(--stream-gutter)] [&_.stream-scroll::-webkit-scrollbar]:h-[var(--stream-gutter)]',
  '[&_:is(.mixed-list.is-full,.stream-thought,.tool-output)::-webkit-scrollbar]:w-[8px]',
  '[&_:is(.mixed-list.is-full,.stream-thought,.tool-output)::-webkit-scrollbar]:h-[8px]',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output)::-webkit-scrollbar-track]:bg-transparent',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output)::-webkit-scrollbar-thumb]:bg-transparent',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output)::-webkit-scrollbar-thumb]:border-2',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output)::-webkit-scrollbar-thumb]:border-solid',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output)::-webkit-scrollbar-thumb]:border-transparent',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output)::-webkit-scrollbar-thumb]:rounded-[99px]',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output)::-webkit-scrollbar-thumb]:[background-clip:padding-box]',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output):is([data-scrolling="true"],[data-scrollbar-hover="true"])::-webkit-scrollbar-thumb]:bg-[var(--rule-strong)]',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output):is([data-scrolling="true"],[data-scrollbar-hover="true"])::-webkit-scrollbar-thumb]:border-2',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output):is([data-scrolling="true"],[data-scrollbar-hover="true"])::-webkit-scrollbar-thumb]:border-solid',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output):is([data-scrolling="true"],[data-scrollbar-hover="true"])::-webkit-scrollbar-thumb]:border-transparent',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output):is([data-scrolling="true"],[data-scrollbar-hover="true"])::-webkit-scrollbar-thumb]:[background-clip:padding-box]',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output):is([data-scrolling="true"],[data-scrollbar-hover="true"])::-webkit-scrollbar-thumb:hover]:bg-[var(--fg-faint)]',
  '[&_:is(.stream-scroll,.mixed-list.is-full,.stream-thought,.tool-output)::-webkit-scrollbar-thumb:active]:bg-ink-secondary',
);

/** 过程组、思考行、棱镜思考点与运行态文字扫光规则（承载于 `.desktop-stream`，不改动 ToolGroup 标记类名）。 */
const STREAM_PROCESS_AND_MOTION = cn(
  // 禁止 .mixed-group 挂载位移抖动
  '[&_.mixed-group]:animate-none',
  // 工具组标题（14px/500，单调低于顶部过程标题 15px）
  '[&_.mixed-flow_.mixed-title]:flex [&_.mixed-flow_.mixed-title]:items-center [&_.mixed-flow_.mixed-title]:justify-start',
  '[&_.mixed-flow_.mixed-title]:w-fit [&_.mixed-flow_.mixed-title]:max-w-full [&_.mixed-flow_.mixed-title]:h-[34px]',
  '[&_.mixed-flow_.mixed-title]:py-0 [&_.mixed-flow_.mixed-title]:px-[6px] [&_.mixed-flow_.mixed-title]:ml-[-6px]',
  '[&_.mixed-flow_.mixed-title]:gap-[6px] [&_.mixed-flow_.mixed-title]:text-[var(--stream-secondary)] [&_.mixed-flow_.mixed-title]:text-left',
  '[&_.mixed-flow_.mixed-title]:text-[14px] [&_.mixed-flow_.mixed-title]:font-medium',
  '[&_.mixed-flow_.mixed-title>span]:text-[14px] [&_.mixed-flow_.mixed-title>span]:font-medium',
  '[@container_(max-width:640px)]:[&_.mixed-flow_.mixed-title]:text-[14px]',
  '[@container_(max-width:640px)]:[&_.mixed-flow_.mixed-title>span]:text-[14px]',
  '[&_.mixed-flow_button.mixed-title:hover]:text-ink [&_.mixed-flow_button.mixed-title:focus-visible]:text-ink',
  '[&_.mixed-flow_button.mixed-title:hover_time]:text-ink [&_.mixed-flow_button.mixed-title:focus-visible_time]:text-ink',
  '[&_.mixed-title>span]:flex-[0_1_auto] [&_.mixed-title>span]:min-w-0 [&_.mixed-title>span]:whitespace-nowrap [&_.mixed-title>span]:overflow-hidden [&_.mixed-title>span]:text-ellipsis',
  '[&_.mixed-title>time]:m-0 [&_.mixed-title>svg]:ms-auto [&_.mixed-title_:is(time,svg)]:flex-none [&_.mixed-title_:is(time,svg)]:whitespace-nowrap',
  '[&_.mixed-title:disabled]:cursor-default [&_.mixed-title:disabled_svg]:invisible',
  '[&_.mixed-title:focus-visible]:outline-2 [&_.mixed-title:focus-visible]:outline-[var(--stream-accent)]',
  '[&_.mixed-group_.mixed-title:focus-visible_span]:underline [&_.mixed-group_.mixed-title:focus-visible_span]:underline-offset-[3px]',
  // 缓存保活轻量提示
  '[&_.mixed-title>.stream-warming-note]:flex-none [&_.mixed-title>.stream-warming-note]:inline-flex [&_.mixed-title>.stream-warming-note]:items-center',
  '[&_.mixed-title>.stream-warming-note]:gap-[5px] [&_.mixed-title>.stream-warming-note]:ms-[6px]',
  '[&_.mixed-title>.stream-warming-note]:text-ink-muted [&_.mixed-title>.stream-warming-note]:text-[12px] [&_.mixed-title>.stream-warming-note]:font-normal [&_.mixed-title>.stream-warming-note]:whitespace-nowrap',
  "[&_.mixed-title>.stream-warming-note]:before:content-[''] [&_.mixed-title>.stream-warming-note]:before:w-[5px] [&_.mixed-title>.stream-warming-note]:before:h-[5px]",
  '[&_.mixed-title>.stream-warming-note]:before:rounded-full [&_.mixed-title>.stream-warming-note]:before:bg-prism-violet [&_.mixed-title>.stream-warming-note]:before:opacity-[0.72]',
  // 工具组列表、吸附滚停与详情补齐行高边界
  '[&_.mixed-list]:pl-[16px] [&_.mixed-list>.tool-row]:min-w-0',
  '[&_.mixed-list.is-full]:max-h-[max(var(--tool-row-height),round(down,40cqh,var(--tool-row-height)))]',
  '[&_.mixed-list.is-full]:overflow-auto [&_.mixed-list.is-full]:[overscroll-behavior-x:contain] [&_.mixed-list.is-full]:[scroll-snap-type:y_mandatory]',
  '[&_.mixed-list.is-full>.tool-row]:[scroll-snap-align:start] [&_.mixed-list.is-full>.tool-row]:[scroll-margin-block:0]',
  '[&_.mixed-list.is-full_.tool-slide:not([inert])]:[block-size:calc-size(auto,round(up,size,var(--tool-row-height)))]',
  // 思考段与稳定滚动锚定（禁止 overflow-anchor 漂移）
  '[&_.mixed-thought]:text-ink-secondary [&_.mixed-thought]:text-[var(--text-base)] [&_.mixed-thought]:font-normal',
  '[&_.mixed-thought]:py-0 [&_.mixed-thought]:px-[16px] [&_.mixed-thought]:[overflow-wrap:anywhere]',
  '[&_.mixed-thought>div]:whitespace-pre-wrap',
  '[&_.mixed-thought_.stream-toggle]:pl-0 [&_.mixed-thought_.stream-toggle]:min-h-[var(--tool-row-height)]',
  '[&_.mixed-thought_.stream-thinking]:flex [&_.mixed-thought_.stream-thinking]:items-center [&_.mixed-thought_.stream-thinking]:max-w-full',
  '[&_.mixed-thought_.stream-thinking]:min-h-[var(--tool-row-height)] [&_.mixed-thought_.stream-thinking]:gap-[7px]',
  '[&_.mixed-thought_.stream-thinking]:m-0 [&_.mixed-thought_.stream-thinking]:py-0 [&_.mixed-thought_.stream-thinking]:pr-[6px] [&_.mixed-thought_.stream-thinking]:pl-0',
  '[&_.mixed-thought_.stream-thinking]:text-[var(--stream-secondary)] [&_.mixed-thought_.stream-thinking]:[font-size:inherit] [&_.mixed-thought_.stream-thinking]:leading-[1.55]',
  '[&_.stream-thinking>:is(span,time)]:[font-size:inherit] [&_.stream-thinking>:is(span,time)]:m-0',
  '[&_.stream-thinking>span]:min-w-0 [&_.stream-thinking>span]:overflow-hidden [&_.stream-thinking>span]:text-ellipsis [&_.stream-thinking>span]:whitespace-nowrap',
  '[&_.stream-thinking>:is(time,svg)]:flex-none',
  '[&_.stream-thought]:max-h-[min(8lh,30cqh)] [&_.stream-thought]:overflow-y-auto [&_.stream-thought]:[overscroll-behavior-y:contain] [&_.stream-thought]:[overflow-anchor:none]',
  '[&_.mixed-thought:not(.mixed-summary)_.stream-thought]:text-[var(--text-sm)]',
  '[&_.mixed-flow_.stream-toggle[aria-expanded=true]_svg]:rotate-90',
  'motion-safe:[&_.stream-toggle_svg]:transition-transform motion-safe:[&_.stream-toggle_svg]:duration-[180ms] motion-safe:[&_.stream-toggle_svg]:ease-out',
  // 棱镜思考三点（5px 彩点，暗色微发光，播放中依次弹跳）
  '[&_.omp-think-dots]:inline-flex [&_.omp-think-dots]:items-center [&_.omp-think-dots]:flex-none [&_.omp-think-dots]:gap-[4px] [&_.omp-think-dots]:not-italic',
  '[&_.omp-think-dots_i]:w-[5px] [&_.omp-think-dots_i]:h-[5px] [&_.omp-think-dots_i]:rounded-full [&_.omp-think-dots_i]:text-prism-violet [&_.omp-think-dots_i]:bg-current',
  '[&_.omp-think-dots_i:nth-child(2)]:text-prism-pink [&_.omp-think-dots_i:nth-child(3)]:text-prism-cyan',
  'dark:[&_.omp-think-dots_i]:[box-shadow:0_0_7px_color-mix(in_srgb,currentColor_52%,transparent)]',
  'playing:motion-safe:[&_.omp-think-dots_i]:animate-[omp-dot-bounce_1.2s_ease-in-out_infinite]',
  'playing:motion-safe:[&_.omp-think-dots_i:nth-child(2)]:[animation-delay:0.16s]',
  'playing:motion-safe:[&_.omp-think-dots_i:nth-child(3)]:[animation-delay:0.32s]',
  // 播放中活跃标题与思考标题共享文字扫光（高对比度系统模式回退）
  'playing:motion-safe:[&_:is(.mixed-title,.stream-thinking)[data-active]>span]:[background-image:linear-gradient(105deg,var(--stream-secondary)_0%,var(--stream-secondary)_36%,var(--omp-shimmer-peak)_50%,var(--stream-secondary)_64%,var(--stream-secondary)_100%)]',
  'playing:motion-safe:[&_:is(.mixed-title,.stream-thinking)[data-active]>span]:[background-position:100%_0]',
  'playing:motion-safe:[&_:is(.mixed-title,.stream-thinking)[data-active]>span]:[background-size:260%_100%]',
  'playing:motion-safe:[&_:is(.mixed-title,.stream-thinking)[data-active]>span]:[background-repeat:repeat-x]',
  'playing:motion-safe:[&_:is(.mixed-title,.stream-thinking)[data-active]>span]:[-webkit-background-clip:text]',
  'playing:motion-safe:[&_:is(.mixed-title,.stream-thinking)[data-active]>span]:bg-clip-text',
  'playing:motion-safe:[&_:is(.mixed-title,.stream-thinking)[data-active]>span]:text-transparent',
  'playing:motion-safe:[&_:is(.mixed-title,.stream-thinking)[data-active]>span]:[text-shadow:none]',
  'playing:motion-safe:[&_:is(.mixed-title,.stream-thinking)[data-active]>span]:animate-[omp-title-shimmer_2.1s_linear_infinite]',
  '[@media(forced-colors:active)]:playing:[&_:is(.mixed-title,.stream-thinking)[data-active]>span]:[background-image:none]',
  '[@media(forced-colors:active)]:playing:[&_:is(.mixed-title,.stream-thinking)[data-active]>span]:text-[CanvasText]',
  '[@media(forced-colors:active)]:playing:[&_:is(.mixed-title,.stream-thinking)[data-active]>span]:animate-none',
  // 正式对话区文字对比阴影（深/浅双主题与掌机浅色液晶皮肤）
  'dark:[&_:is(.mixed-title,.mixed-thought,.stream-head,.stream-footer)]:[text-shadow:0_0_2px_#06070b,0_1px_4px_#06070b,0_1px_10px_rgb(6_7_11/72%)]',
  'light:[&_:is(.mixed-title,.mixed-thought,.stream-head,.stream-footer)]:[text-shadow:0_0_1px_rgb(255_255_255/55%)]',
  '[html[data-bg="gameboy"][data-theme="light"]_&]:[&_:is(.mixed-title,.mixed-thought,.stream-head,.stream-footer)]:[text-shadow:0_0_2px_rgb(235_242_220/92%),0_1px_5px_rgb(235_242_220/88%)]',
  // 工具行字号与局部布局对齐（13.5px，单调低于工具组标题 14px）
  '[&_.tool-row]:text-[var(--text-base)] [&_.tool-row]:font-normal',
  '[&_.tool-row_:where(.tool-summary,.tool-file,.desktop-file-result)]:[font-size:inherit]',
  '[&_.desktop-tool-path]:inline-flex [&_.desktop-tool-path]:items-center',
  '[&_.tool-file_svg]:shrink-0 [&_.tool-summary_svg]:shrink-0',
  '[&_.tool-problem]:min-w-0 [&_.tool-problem]:ms-[4px]',
  '[&_.tool-problem>span]:block [&_.tool-problem>span]:overflow-hidden [&_.tool-problem>span]:text-ellipsis [&_.tool-problem>span]:whitespace-nowrap',
  '[@container_(max-width:500px)]:[&_.tool-problem>span]:max-w-[12ch]',
  '[&_.desktop-file-result]:h-[30px] [&_.desktop-file-result]:flex-none [&_.desktop-file-result]:px-[4px]',
  '[&_.tool-toolbar>span]:min-w-0',
  '[&_[data-tool]:not([data-tool=bash])_.tool-input_code]:before:content-none',
  // 工具行内联生图标题兼容
  '[&_.image-caption]:flex [&_.image-caption]:items-center [&_.image-caption]:gap-[8px] [&_.image-caption]:min-h-[25px] [&_.image-caption]:text-[var(--stream-secondary)] [&_.image-caption]:text-[14px]',
  "[&_.image-caption_span]:text-ink-muted [&_.image-caption_span]:text-[var(--text-sm)] [&_.image-caption_span]:before:content-['·'] [&_.image-caption_span]:before:mr-[8px]",
);

/** 对话流根舞台容器（含双主题变量、通用按钮基线、按需滚动条、过程流与动效规则）。 */
export const STREAM_STAGE = cn(
  'stream-stage stream-reader desktop-stream',
  // 对话流核心语义变量
  '[--stream-mono:"JetBrains_Mono","Cascadia_Code",Consolas,"Microsoft_YaHei_UI",monospace]',
  '[--stream-secondary:color-mix(in_srgb,var(--ink-secondary)_72%,var(--ink-muted))]',
  'light:[--stream-secondary:color-mix(in_srgb,var(--ink-secondary)_42%,var(--ink-primary))]',
  '[--stream-accent:color-mix(in_srgb,var(--prism-violet)_73%,var(--ink-primary))]',
  '[--stream-bubble:var(--surface-popover)] dark:[--stream-bubble:var(--surface-control)]',
  '[--stream-shadow:0_1px_2px_rgb(0_0_0/3%),0_9px_26px_-10px_rgb(26_30_49/11%)] dark:[--stream-shadow:0_6px_24px_-8px_rgb(0_0_0/35%)]',
  '[--stream-padding:36px]',
  '[--syntax-keyword:#8241a1] [--syntax-call:#345db5] [--syntax-literal:#9d4c10] [--syntax-string:#087452] [--syntax-note:#636e82]',
  'dark:[--syntax-keyword:#c9a1fc] dark:[--syntax-call:#83c8ff] dark:[--syntax-literal:#f2b878] dark:[--syntax-string:#83d6af] dark:[--syntax-note:#939aaf]',
  '[--omp-tool-ok:#16a34a] dark:[--omp-tool-ok:#4ade80]',
  '[--tool-row-height:34px]',
  '[--omp-shimmer-peak:var(--ink-faint)] dark:[--omp-shimmer-peak:var(--ink-primary)]',
  '[--tool-good:var(--omp-tool-ok)]',
  '[--dk-subtle:color-mix(in_srgb,var(--ink-secondary)_76%,var(--ink-muted))]',
  '[--dk-accent:color-mix(in_srgb,var(--prism-violet)_70%,var(--ink-primary))]',
  // 舞台布局、容器查询与基准排版
  'relative flex-1 min-h-0 min-w-0 h-auto [container-type:size]',
  'font-normal text-[15px] leading-[1.68] font-sans [font-variant-numeric:tabular-nums] [text-rendering:geometricPrecision] antialiased',
  'text-ink bg-canvas [.desktop-chat_&]:dark:bg-transparent [.desktop-chat_&]:light:bg-transparent select-text',
  // 播放态流式光标闪烁变量
  'playing:motion-safe:[--omp-caret:omp-caret-blink_0.9s_steps(2,start)_infinite]',
  // 对话流通用按钮基线（排除已有独立尺寸、内边距与外框的专用按钮）
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:inline-flex',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:justify-center',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:items-center',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:gap-[6px]',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:py-[4px]',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:px-[8px]',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:rounded-[var(--radius-sm)]',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:text-[var(--stream-secondary)]',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:text-[var(--text-sm)]',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:leading-[1.5]',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:[font-variant-numeric:tabular-nums]',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:select-none',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle):hover]:bg-hover',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle):hover]:text-ink',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle):focus-visible]:bg-hover',
  '[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle):focus-visible]:text-ink',
  'motion-safe:[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:transition-[background-color,color]',
  'motion-safe:[&_button:not(.md-file-link,.desktop-visual-zoom,.image-open,.input-record-image,.computer-disclosure,.computer-stop,.computer-shot,.tool-icon,.turn-diff-toggle,.turn-diff-row,.turn-diff-review-btn,.tool-summary,.tool-file,.desktop-file-result,.stream-thinking,.mixed-title,.stream-toggle,.specialized-toggle)]:duration-[140ms]',
  '[&_button[aria-pressed=true]]:bg-[color-mix(in_srgb,var(--prism-violet)_12%,transparent)] [&_button[aria-pressed=true]]:text-[var(--stream-accent)]',
  '[&_button[data-feedback]]:text-status-success',
  // 返回来源按钮存在时的底部留白与窄窗定位
  '[&:has(.stream-parent)_.stream-column]:[--stream-bottom:72px] [&:has(.stream-parent)_.stream-column]:pb-[var(--stream-bottom)]',
  '[@container_(max-width:640px)]:[&:has(.stream-parent)_.stream-bottom]:left-auto',
  '[@container_(max-width:640px)]:[&:has(.stream-parent)_.stream-bottom]:right-[16px]',
  '[@container_(max-width:640px)]:[&:has(.stream-parent)_.stream-bottom]:translate-x-0',
  STREAM_DEMAND_SCROLLBAR,
  STREAM_PROCESS_AND_MOTION,
);

/** 对话主滚动容器。 */
export const STREAM_SCROLL = cn(
  'stream-scroll flex-1 min-w-0 h-full overflow-auto overscroll-contain [overflow-anchor:none] [scrollbar-gutter:stable_both-edges]',
  '[--stream-gutter:10px] [--stream-pad:36px] [@container_workspace_(max-width:640px)]:[--stream-pad:20px]',
);

/** 虚拟列表内容列。 */
export const STREAM_VIRTUAL = cn(
  'stream-column desktop-stream-virtual relative box-content max-w-[var(--cp-width)] py-0 px-[var(--stream-pad)] [overflow-wrap:anywhere]',
  'ml-[min(max(0px,calc(var(--reading-start)_-_var(--stream-pad)_-_var(--stream-gutter))),max(0px,calc(100%_+_2_*_var(--stream-gutter)_-_var(--split-main-min))),var(--reading-gap-cap,100%))]',
);

/** 虚拟列表单项定位容器。 */
export const STREAM_ITEM = 'desktop-stream-item absolute inset-x-[var(--stream-pad)]';

/** 空态或冷读加载占位。 */
export const STREAM_EMPTY = 'desktop-stream-empty my-[44px] mx-[20px] text-center text-ink-muted';

/** 悬浮回到底部按钮。 */
export const STREAM_BOTTOM = cn(
  'stream-bottom absolute left-1/2 bottom-[16px] -translate-x-1/2 z-[1]',
  'py-[6px] px-[13px] bg-popover border border-border-popover text-ink shadow-ui-popover rounded-[99px] whitespace-nowrap',
  'hover:bg-control-hover',
);

/** 悬浮返回来源会话按钮。 */
export const STREAM_PARENT = cn(
  'stream-parent absolute left-[16px] bottom-[16px] translate-x-0',
  'py-[6px] px-[13px] bg-popover border border-border-popover text-ink shadow-ui-popover rounded-[99px] whitespace-nowrap',
  'hover:bg-control-hover',
);

/** 单轮容器（同时承接 `.stream-footer` / `.stream-actions` / `.stream-metrics` 样式以保持精确标记类名）。 */
export const STREAM_TURN = cn(
  'stream-turn',
  '[&:not([data-latest])]:min-h-0 data-[latest]:min-h-[max(0px,calc(100cqh-72px))]',
  '[&+.stream-turn]:mt-[54px]',
  '[&:not([data-stage=work]):has(.stream-head:not(:empty))>.user-message]:mb-0',
  '[&:not([data-stage=work])_.stream-head]:mb-[9px]',
  '[&[data-stage=settling]_.stream-toggle]:opacity-0 [&[data-stage=settling]_.stream-toggle]:pointer-events-none',
  // 底部结算栏（12.5px 指标，单调低于工具明细 13.5px）
  '[&_.stream-footer]:mt-[17px] [&_.stream-footer]:flex [&_.stream-footer]:flex-row [&_.stream-footer]:flex-wrap',
  '[&_.stream-footer]:justify-start [&_.stream-footer]:items-center [&_.stream-footer]:gap-y-[6px] [&_.stream-footer]:gap-x-[14px]',
  '[@container_(max-width:640px)]:[&_.stream-footer]:flex-col [@container_(max-width:640px)]:[&_.stream-footer]:items-start',
  '[&_.stream-actions]:flex [&_.stream-actions]:items-center [&_.stream-actions]:relative [&_.stream-actions]:gap-[2px] [&_.stream-actions]:ml-[-7px]',
  '[&_.stream-actions_button]:h-[32px] [&_.stream-actions_button]:w-[32px] [&_.stream-actions_button]:p-0 [&_.stream-actions_button]:after:content-none',
  '[&_.stream-metrics]:flex [&_.stream-metrics]:items-center [&_.stream-metrics]:flex-wrap [&_.stream-metrics]:min-w-0',
  '[&_.stream-metrics]:gap-y-[4px] [&_.stream-metrics]:gap-x-[15px] [&_.stream-metrics]:text-[var(--stream-secondary)]',
  '[&_.stream-metrics]:text-[12.5px] [&_.stream-metrics]:leading-[1.6]',
  '[@container_(max-width:640px)]:[&_.stream-metrics]:gap-y-[3px] [@container_(max-width:640px)]:[&_.stream-metrics]:gap-x-[10px]',
  '[&_.stream-metrics>span]:whitespace-nowrap',
);

/** 轮次头部用时/过程折展栏（15px/500，同时承接 `.stream-duration` 按钮样式）。 */
export const STREAM_HEAD = cn(
  'stream-head desktop-stream-receipt flex items-center gap-[8px] min-h-[32px] mt-0 mb-[12px]',
  'text-[var(--stream-secondary)] text-[15px] font-medium leading-[1.5] empty:hidden',
  'motion-safe:transition-[margin-bottom] motion-safe:duration-[200ms] motion-safe:ease-out',
  '[@container_(max-width:640px)]:gap-[2px]',
  '[&_time]:text-[var(--stream-secondary)] [&_time]:whitespace-nowrap [&_time]:text-[15px] [&_time]:font-medium [&_time]:leading-[1.5]',
  '[&_.stream-duration]:ml-[-8px] [&_.stream-duration]:text-[15px] [&_.stream-duration]:font-medium [&_.stream-duration]:leading-[1.5]',
  '[&_.stream-duration]:text-left [&_.stream-duration]:justify-start [&_.stream-duration]:gap-[3px]',
  '[&_.stream-duration:hover_time]:text-ink',
  '[&_.stream-duration[aria-expanded=true]_svg]:rotate-90',
  'motion-safe:[&_.stream-duration_svg]:transition-transform motion-safe:[&_.stream-duration_svg]:duration-[180ms] motion-safe:[&_.stream-duration_svg]:ease-out',
  'motion-safe:[&_.stream-duration]:animate-[stream-enter_160ms_ease-out]',
);

/** 混合时间线容器（同时承接问答回执 `.dk-receipt.stream-answers` 与审批回执 `.dk-log.dk-result` 样式）。 */
export const STREAM_MIXED_FLOW = cn(
  'mixed-flow',
  '[--dk-subtle:color-mix(in_srgb,var(--ink-secondary)_76%,var(--ink-muted))]',
  '[--dk-accent:color-mix(in_srgb,var(--prism-violet)_70%,var(--ink-primary))]',
  '[&>:not([hidden])~:not([hidden])]:mt-[14px]',
  '[&_table]:table-fixed [&_th:first-child]:w-1/4',
  '[&>.sent-assets]:mt-[12px]',
  '[&_.sent-assets+.user-message[data-inserted]]:mt-0',
  '[&_time]:text-ink-muted [&_time]:text-[var(--text-sm)]',
  // 审批回执 .dk-log.dk-result
  '[&_.dk-result]:my-[12px] [&_.dk-result]:mx-0',
  '[&_.dk-log_summary]:flex [&_.dk-log_summary]:items-center [&_.dk-log_summary]:w-fit [&_.dk-log_summary]:gap-[7px]',
  '[&_.dk-log_summary]:cursor-pointer [&_.dk-log_summary]:text-[var(--dk-subtle)] [&_.dk-log_summary]:px-[8px] [&_.dk-log_summary]:text-[15px]',
  '[&_.dk-log_summary:hover]:text-ink',
  '[&_.dk-log[open]_summary>svg]:rotate-90',
  '[&_.dk-log_:focus-visible]:outline-2 [&_.dk-log_:focus-visible]:outline-prism-violet [&_.dk-log_:focus-visible]:-outline-offset-2',
  '[&_.dk-result-code]:flex [&_.dk-result-code]:flex-wrap [&_.dk-result-code]:items-baseline [&_.dk-result-code]:gap-[8px]',
  '[&_.dk-result-code]:py-[6px] [&_.dk-result-code]:px-[12px] [&_.dk-result-code]:rounded-[10px] [&_.dk-result-code]:border [&_.dk-result-code]:border-hairline',
  '[&_.dk-result-code]:text-[13.5px] [&_.dk-result-code]:leading-[20px] [&_.dk-result-code]:font-mono [&_.dk-result-code]:mt-[6px]',
  '[&_.dk-result-code]:[box-shadow:0_1px_2px_rgb(0_0_0/4%)] [&_.dk-result-code]:max-h-[180px] [&_.dk-result-code]:overflow-auto',
  '[&_.dk-result-code_code]:[font:inherit] [&_.dk-result-code_code]:whitespace-pre-wrap',
  '[.desktop-chat_&]:dark:[&_.dk-result-code]:bg-[color-mix(in_srgb,var(--surface-popover)_82%,transparent)] [.desktop-chat_&]:dark:[&_.dk-result-code]:backdrop-blur-[16px]',
  '[.desktop-chat_&]:light:[&_.dk-result-code]:bg-[color-mix(in_srgb,var(--surface-popover)_90%,transparent)] [.desktop-chat_&]:light:[&_.dk-result-code]:backdrop-blur-[10px]',
  // 问答回执 .dk-receipt.stream-answers
  '[&_.stream-answers]:my-[12px] [&_.stream-answers]:mx-0 [&_.dk-receipt]:text-[15px] [&_.dk-receipt]:leading-[1.55]',
  '[&_.dk-receipt_section]:border [&_.dk-receipt_section]:border-hairline [&_.dk-receipt_section]:rounded-[14px] [&_.dk-receipt_section]:bg-canvas [&_.dk-receipt_section]:overflow-hidden',
  '[.desktop-chat_&]:dark:[&_.dk-receipt_section]:bg-[color-mix(in_srgb,var(--surface-popover)_82%,transparent)] [.desktop-chat_&]:dark:[&_.dk-receipt_section]:backdrop-blur-[16px]',
  '[.desktop-chat_&]:light:[&_.dk-receipt_section]:bg-[color-mix(in_srgb,var(--surface-popover)_90%,transparent)] [.desktop-chat_&]:light:[&_.dk-receipt_section]:backdrop-blur-[10px]',
  '[&_.dk-receipt_header]:py-[6px] [&_.dk-receipt_header]:px-[11px] [&_.dk-receipt_header]:flex [&_.dk-receipt_header]:items-center [&_.dk-receipt_header]:gap-[7px] [&_.dk-receipt_header]:text-ink-secondary [&_.dk-receipt_header]:text-[13px]',
  '[&_.dk-receipt_header_svg]:text-[var(--dk-subtle)]',
  '[&_.dk-receipt_dl]:m-0 [&_.dk-receipt_dt]:m-0 [&_.dk-receipt_dd]:m-0',
  '[&_.dk-receipt_dl>div]:py-[10px] [&_.dk-receipt_dl>div]:px-[11px] [&_.dk-receipt_dl>div]:border-t [&_.dk-receipt_dl>div]:border-hairline',
  '[&_.dk-receipt_dd]:text-ink-secondary [&_.dk-receipt_dd]:mt-[4px] [&_.dk-receipt_dd]:whitespace-pre-wrap',
  '[&_.dk-receipt_.dk-unanswered]:text-[var(--dk-subtle)]',
);

/** 上下文自动压缩分隔线。 */
export const STREAM_COMPACTION = cn(
  'stream-compaction flex items-center gap-[10px] my-[14px] mx-0 text-ink-muted text-[12px] leading-[1.4] select-none',
  "before:content-[''] before:flex-1 before:h-px before:bg-hairline",
  "after:content-[''] after:flex-1 after:h-px after:bg-hairline",
  '[&>span]:flex-none [&>span]:whitespace-nowrap',
);

/** 轮次或生图错误提示行。 */
export const STREAM_ERROR = cn(
  'stream-error flex gap-[8px] items-baseline my-[8px] mx-0 text-status-error whitespace-pre-wrap [overflow-wrap:anywhere] text-[var(--text-sm)]',
  '[&_svg]:flex-none [&_svg]:self-start [&_svg]:mt-[3px]',
);

/** 用户消息外层包裹容器（预留底部 24px 操作位，编辑态撑满列宽）。 */
export const USER_MESSAGE_WRAP = cn(
  'user-message group/user relative w-fit min-w-[52px] max-w-[80%] mt-0 mr-0 mb-[8px] ml-auto pb-[24px]',
  'data-[inserted]:mt-[12px] data-[inserted]:mb-0',
  'data-[editing]:w-full data-[editing]:max-w-none data-[editing]:pb-0 data-[editing]:[scroll-margin-block:12px]',
  '[@container_(max-width:640px)]:max-w-[92%] [@container_workspace_(max-width:640px)]:mb-[4px]',
);

/** 插话送达胶囊回执（与气泡正文分离）。 */
export const USER_STEER_RECEIPT = cn(
  'stream-steer-receipt flex items-center gap-[4px] w-fit mt-0 mr-[4px] mb-[5px] ml-auto py-px pr-[8px] pl-[6px]',
  'border border-[color-mix(in_srgb,var(--status-success)_20%,var(--border-hairline))] rounded-[999px]',
  'text-ink-secondary bg-[color-mix(in_srgb,var(--status-success)_8%,var(--surface-popover))] backdrop-blur-[8px]',
  'text-[11.5px] font-medium leading-[1.55] tracking-[0.01em] select-none',
  'dark:border-[color-mix(in_srgb,var(--status-success)_24%,rgb(255_255_255/10%))]',
  'dark:bg-[color-mix(in_srgb,var(--status-success)_10%,rgb(26_28_38/58%))]',
  'dark:text-[color-mix(in_srgb,var(--ink-secondary)_90%,var(--ink-primary))]',
  '[&_svg]:flex-none [&_svg]:text-status-success',
);

/** 用户提问气泡：21px 圆角、双主题毛玻璃、6.5 行限高折叠与底部线性渐隐遮罩。 */
export const USER_BUBBLE = cn(
  'user-bubble stream-user relative box-border w-fit max-w-full m-0 ml-auto py-[12px] px-[17px]',
  '[.stream-turn:not([data-stage=work]):has(.stream-head)_&]:mb-[13px]',
  'border border-border-control rounded-[21px] bg-[var(--stream-bubble)] [box-shadow:var(--stream-shadow)]',
  'whitespace-pre-wrap text-[15px] leading-[1.58]',
  'motion-safe:transition-[margin-bottom] motion-safe:duration-[200ms] motion-safe:ease-out',
  '[@container_workspace_(max-width:640px)]:py-[11px] [@container_(max-width:640px)]:px-[14px]',
  '[--user-bubble-max-height:calc(6.5*1.58em+24px)]',
  '[--user-bubble-fade-rgb:236_239_245] dark:[--user-bubble-fade-rgb:22_24_33] light:[--user-bubble-fade-rgb:236_239_245]',
  '[.desktop-chat_&]:dark:bg-[rgb(26_28_38/78%)] [.desktop-chat_&]:dark:border-border-control [.desktop-chat_&]:dark:backdrop-blur-[12px]',
  '[.desktop-chat_&]:light:bg-[rgb(236_239_245/98%)] [.desktop-chat_&]:light:border-[rgb(15_23_42/16%)] [.desktop-chat_&]:light:backdrop-blur-[2px]',
  '[.desktop-chat_&]:light:text-ink [.desktop-chat_&]:z-[1]',
  '[html[data-bg="gameboy"][data-theme="light"]_.desktop-chat_&]:bg-[rgb(212_226_188/97%)] [html[data-bg="gameboy"][data-theme="light"]_.desktop-chat_&]:border-[rgb(25_60_32/22%)]',
  '[&:not([data-expanded="true"])]:max-h-[var(--user-bubble-max-height)] [&:not([data-expanded="true"])]:overflow-hidden',
  'data-[collapsed=true]:cursor-pointer',
  'data-[collapsed=true]:focus-visible:outline-2 data-[collapsed=true]:focus-visible:outline-[var(--stream-accent)] data-[collapsed=true]:focus-visible:outline-offset-2',
  "data-[collapsed=true]:after:content-[''] data-[collapsed=true]:after:absolute data-[collapsed=true]:after:inset-x-0 data-[collapsed=true]:after:bottom-0",
  'data-[collapsed=true]:after:h-[54px] data-[collapsed=true]:after:pointer-events-none data-[collapsed=true]:after:rounded-b-[20px]',
  'data-[collapsed=true]:after:[background:linear-gradient(to_bottom,rgb(var(--user-bubble-fade-rgb)/0%)_0%,rgb(var(--user-bubble-fade-rgb)/52%)_38%,rgb(var(--user-bubble-fade-rgb)/88%)_72%,rgb(var(--user-bubble-fade-rgb)/98%)_94%,rgb(var(--user-bubble-fade-rgb)/100%)_100%)]',
  'data-[expanded=true]:max-h-none data-[expanded=true]:overflow-visible',
);

/** 用户气泡悬浮操作栏（复制 / 编辑）。 */
export const USER_MESSAGE_ACTIONS = cn(
  'user-message-actions absolute right-0 bottom-0 flex gap-[4px] opacity-0 pointer-events-none',
  'group-hover/user:opacity-100 group-hover/user:pointer-events-auto',
  'group-focus-within/user:opacity-100 group-focus-within/user:pointer-events-auto',
  '[@media(hover:none)]:opacity-100 [@media(hover:none)]:pointer-events-auto',
  '[&_button]:w-[24px] [&_button]:h-[24px] [&_button]:p-0 [&_button[data-feedback=ok]]:text-status-success',
);

/** 原位消息编辑框（共享 21px 圆角与双主题毛玻璃）。 */
export const USER_MESSAGE_EDITOR = cn(
  'user-message-editor pt-[12px] px-[16px] pb-[8px] border border-border-control rounded-[21px]',
  'bg-[var(--stream-bubble)] [box-shadow:var(--stream-shadow)]',
  'focus-within:outline-1 focus-within:outline-[var(--stream-accent)]',
  '[@container_(max-width:640px)]:px-[12px]',
  '[.desktop-chat_&]:dark:bg-[rgb(26_28_38/78%)] [.desktop-chat_&]:dark:border-border-control [.desktop-chat_&]:dark:backdrop-blur-[12px]',
  '[.desktop-chat_&]:light:bg-[rgb(236_239_245/98%)] [.desktop-chat_&]:light:border-[rgb(15_23_42/16%)] [.desktop-chat_&]:light:backdrop-blur-[2px]',
  '[html[data-bg="gameboy"][data-theme="light"]_.desktop-chat_&]:bg-[rgb(212_226_188/97%)] [html[data-bg="gameboy"][data-theme="light"]_.desktop-chat_&]:border-[rgb(25_60_32/22%)]',
  '[&_textarea]:block [&_textarea]:w-full [&_textarea]:min-h-[3lh] [&_textarea]:max-h-[min(16lh,max(3lh,40cqh))]',
  '[&_textarea]:[field-sizing:content] [&_textarea]:p-0 [&_textarea]:border-0 [&_textarea]:bg-transparent [&_textarea]:outline-none',
  '[&_textarea]:leading-[1.58] [&_textarea]:resize-none [&_textarea]:overflow-auto [&_textarea]:overscroll-contain',
);

/** 原位编辑框底部操作条。 */
export const USER_EDIT_ACTIONS = cn(
  'user-edit-actions flex items-center gap-[4px] mt-[8px] min-h-[32px]',
  '[&_.user-message-actions]:relative [&_.user-message-actions]:mr-auto [&_.user-message-actions]:opacity-100 [&_.user-message-actions]:pointer-events-auto',
  '[&_.user-message-actions]:flex [&_.user-message-actions]:gap-[4px] [&_.user-message-actions_button]:w-[24px] [&_.user-message-actions_button]:h-[24px] [&_.user-message-actions_button]:p-0',
  '[&>button]:px-[12px] [&>button[type=submit]]:bg-control [&>button[type=submit]]:text-ink',
  '[&>button[type=submit]:enabled:hover]:bg-control-hover [&>button[type=submit]:enabled:focus-visible]:bg-control-hover',
  '[&>button:disabled]:opacity-[0.55] [&>button:disabled]:cursor-default',
);
