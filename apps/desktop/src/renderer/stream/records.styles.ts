/** 本机运行记录、已发送附件芯片与预览弹层、生图卡片与电脑操作时间线的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';
import { GLASS_POPOVER_CLASS } from '../lib/glass.styles';

/** 本机手动命令运行记录卡片（支持公开/私密双色调）。 */
export const LOCAL_RUN_CARD = cn(
  'local-run min-w-0 overflow-clip rounded-[15px] text-[var(--text-sm)] text-ink',
  '[--local-tone:color-mix(in_srgb,#17b6ae_71%,var(--ink-primary))]',
  'data-[local-shell=private]:[--local-tone:color-mix(in_srgb,#a38afe_70%,var(--ink-primary))]',
  'border border-[color-mix(in_srgb,var(--ink-secondary)_19%,transparent)]',
  'bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)] backdrop-blur-[18px]',
  '[&_header]:flex [&_header]:items-center [&_header]:min-w-0 [&_header]:gap-[7px] [&_header]:flex-wrap',
  '[&_header]:text-[var(--stream-secondary)] [&_header]:py-[10px] [&_header]:px-[14px]',
  '[&_header]:[background:linear-gradient(103deg,color-mix(in_srgb,var(--local-tone)_9%,transparent),transparent)]',
  '[&_header>svg]:text-[var(--local-tone)] [&_header_strong]:font-[550] [&_header_strong]:text-ink',
  '[&_header>span]:flex-1 [&_header>span]:min-w-0 [&_header>span]:overflow-hidden [&_header>span]:whitespace-nowrap [&_header>span]:text-ellipsis',
  '[&_header>span]:[direction:rtl] [&_header>span]:text-left [&_header>span]:[unicode-bidi:plaintext]',
  '[&_small]:flex [&_small]:items-center [&_small]:min-w-0 [&_small]:gap-[7px] [&_small]:ml-auto [&_small]:[font-size:inherit]',
  '[&_.local-command]:flex [&_.local-command]:items-start [&_.local-command]:min-w-0 [&_.local-command]:gap-[7px] [&_.local-command]:py-[10px] [&_.local-command]:px-[14px]',
  '[&_.local-command>svg]:flex-none [&_.local-command>svg]:mt-[3px] [&_.local-command>svg]:text-[var(--local-tone)]',
  '[&_:is(code,pre)]:text-[13px] [&_:is(code,pre)]:leading-[1.65] [&_:is(code,pre)]:font-mono [&_:is(code,pre)]:whitespace-pre-wrap [&_:is(code,pre)]:[overflow-wrap:anywhere]',
  '[&_button]:ml-auto [&_button]:text-ink-secondary',
  '[&_pre]:my-0 [&_pre]:mx-[12px] [&_pre]:py-[10px] [&_pre]:px-[14px] [&_pre]:rounded-[8px]',
  '[&_pre]:bg-[color-mix(in_srgb,var(--ink-muted)_9%,transparent)] [&_pre]:max-h-[min(40vh,350px)] [&_pre]:overflow-auto',
  '[&_p]:py-0 [&_p]:px-[14px] [&_p]:text-[var(--tool-bad,var(--status-error))]',
  '[&_footer]:flex [&_footer]:items-center [&_footer]:min-w-0 [&_footer]:flex-wrap [&_footer]:gap-[12px]',
  '[&_footer]:text-[var(--stream-secondary)] [&_footer]:py-[10px] [&_footer]:px-[14px] [&_footer]:[font-variant-numeric:tabular-nums]',
  '[&_footer>span]:flex [&_footer>span]:items-center [&_footer>span]:min-w-0 [&_footer>span]:gap-[7px]',
  '[&_footer>span:first-child]:text-[var(--local-tone)]',
  'motion-safe:data-[status=running]:[&_footer_svg:first-child]:animate-[localPulse_1.6s_ease-in-out_infinite]',
  'data-[status=failed]:[&_footer>span:first-child]:text-[var(--tool-bad,var(--status-error))]',
);

/** 已发送附件容器（右对齐；通过子选择器承接 `.input-record-item` 与 `.input-record-image` 以保持精确标记类名）。 */
export const SENT_ASSETS = cn(
  'sent-assets flex items-center min-w-0 flex-wrap justify-end gap-[6px] mb-[6px]',
  '[&>.input-record-item]:flex [&>.input-record-item]:items-center [&>.input-record-item]:min-w-0 [&>.input-record-item]:gap-[7px]',
  '[&>.input-record-item]:max-w-full [&>.input-record-item]:py-[6px] [&>.input-record-item]:px-[10px] [&>.input-record-item]:rounded-[10px]',
  '[&>.input-record-item]:text-[var(--text-sm)] [&>.input-record-item]:bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)]',
  '[&>.input-record-item]:text-ink [&>.input-record-item]:border [&>.input-record-item]:border-[color-mix(in_srgb,var(--ink-muted)_20%,transparent)]',
  'dark:[&>.input-record-item]:bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)] dark:[&>.input-record-item]:border-border-control dark:[&>.input-record-item]:backdrop-blur-[12px]',
  'light:[&>.input-record-item]:bg-[color-mix(in_srgb,#ffffff_34%,transparent)] light:[&>.input-record-item]:border-[rgb(15_23_42/8.5%)]',
  '[&>.input-record-image]:py-[4px] [&>.input-record-image]:pr-[10px] [&>.input-record-image]:pl-[4px] [&>.input-record-image]:rounded-[12px]',
  '[&>.input-record-image]:text-left [&>.input-record-image]:cursor-pointer',
  'motion-safe:[&>.input-record-image]:transition-[background-color,border-color,transform] motion-safe:[&>.input-record-image]:duration-[140ms] motion-safe:[&>.input-record-image]:ease-out',
  '[&>.input-record-image:hover]:bg-control-hover [&>.input-record-image:hover]:border-[color-mix(in_srgb,var(--prism-violet)_46%,var(--border-control))] [&>.input-record-image:hover]:text-ink',
  '[&>.input-record-image:focus-visible]:bg-control-hover [&>.input-record-image:focus-visible]:border-[color-mix(in_srgb,var(--prism-violet)_46%,var(--border-control))] [&>.input-record-image:focus-visible]:text-ink',
  '[&>.input-record-image:focus-visible]:outline-2 [&>.input-record-image:focus-visible]:outline-prism-violet [&>.input-record-image:focus-visible]:outline-offset-[1px]',
  '[&_span]:min-w-0 [&_span]:overflow-hidden [&_span]:whitespace-nowrap [&_span]:text-ellipsis',
  '[&_small]:text-[var(--stream-secondary)] [&_small]:flex-none [&_svg]:text-[var(--stream-secondary)] [&_svg]:flex-none',
);

/** 已发送图片缩略图外框。 */
export const INPUT_THUMB_WRAP =
  'input-record-thumb-wrap flex-none w-[44px] h-[44px] rounded-[8px] overflow-hidden bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] border border-hairline';

/** 已发送图片缩略图本身。 */
export const INPUT_THUMB_IMG = 'input-record-thumb block w-full h-full object-cover';

/** 已发送图片名称与投递方式元信息。 */
export const INPUT_META = 'input-record-meta flex flex-col min-w-0 max-w-[180px] gap-px leading-[1.3] [&>span]:font-medium [&>small]:text-[var(--text-xs)]';

/** 已发送图片预览弹层遮罩。 */
export const INPUT_DIALOG_SCRIM =
  'input-record-scrim fixed inset-0 z-[64] bg-scrim animate-[input-record-fade_140ms_ease_both] motion-reduce:animate-none';

/** 已发送图片预览弹层主卡片。 */
export const INPUT_DIALOG_CONTENT = cn(
  'input-record-dialog fixed top-1/2 left-1/2 z-[65] -translate-x-1/2 -translate-y-1/2 flex flex-col',
  'w-[min(920px,calc(100vw-36px))] max-h-[calc(100vh-36px)] min-w-0',
  'rounded-[18px] text-ink',
  GLASS_POPOVER_CLASS,
  'animate-[input-record-appear_170ms_cubic-bezier(0.2,0.75,0.25,1)_both] motion-reduce:animate-none',
);

/** 已发送图片预览弹层头部。 */
export const INPUT_DIALOG_HEAD = 'input-record-dialog-head flex items-start justify-between gap-[14px] py-[14px] px-[16px] border-b border-hairline';

/** 已发送图片预览弹层标题区。 */
export const INPUT_DIALOG_TITLE = cn(
  'input-record-dialog-title min-w-0',
  '[&_h2]:m-0 [&_h2]:text-[var(--text-md)] [&_h2]:font-semibold [&_h2]:[overflow-wrap:anywhere]',
  '[&_p]:mt-[2px] [&_p]:mx-0 [&_p]:mb-0 [&_p]:text-ink-secondary [&_p]:text-[var(--text-xs)]',
);

/** 已发送图片预览弹层右上角操作区。 */
export const INPUT_DIALOG_ACTIONS = 'input-record-dialog-actions flex items-center gap-[4px] flex-none';

/** 已发送图片预览弹层图标按钮。 */
export const INPUT_DIALOG_BTN = cn(
  'input-record-dialog-btn inline-grid place-items-center w-[30px] h-[30px] rounded-[9px] text-ink-secondary',
  'transition-[background-color,color] duration-[120ms] ease-out motion-reduce:transition-none',
  'hover:bg-control-hover hover:text-ink focus-visible:bg-control-hover focus-visible:text-ink',
  'focus-visible:outline-2 focus-visible:outline-prism-violet focus-visible:-outline-offset-2',
);

/** 已发送图片预览画布主体。 */
export const INPUT_DIALOG_BODY = cn(
  'input-record-dialog-body grid place-items-center min-h-[160px] overflow-auto',
  'p-[clamp(12px,2.5vw,24px)] rounded-b-[18px] bg-transparent',
  '[&>img]:block [&>img]:max-w-full [&>img]:max-h-[min(74dvh,780px)] [&>img]:object-contain [&>img]:rounded-[8px] [&>img]:cursor-zoom-in',
  '[&>p]:m-0 [&>p]:text-ink-secondary [&>p]:text-[var(--text-sm)]',
);

/** 已发送图片预览画布放大态覆盖。 */
export const INPUT_DIALOG_BODY_ZOOMED = 'is-zoomed place-items-start [&>img]:max-w-none [&>img]:max-h-none [&>img]:m-auto [&>img]:cursor-zoom-out';

/** 生图结果整体容器。 */
export const GENERATED_IMAGE_WRAP = 'generated-image my-[14px]';

/** 生图状态标题行。 */
export const IMAGE_CAPTION = cn(
  'image-caption flex items-center gap-[8px] min-h-[25px] text-[var(--stream-secondary)] text-[14px]',
  "[&_span]:text-ink-muted [&_span]:text-[var(--text-sm)] [&_span]:before:content-['·'] [&_span]:before:mr-[8px]",
);

/** 生图点阵波纹等待占位与真实耗时胶囊。 */
export const IMAGE_PROGRESS = cn(
  'image-progress relative overflow-hidden mt-[12px] rounded-[18px] w-[min(204px,100%)] aspect-square',
  'bg-[#f4f4f5] [--dot:#535a6c80] [--badge:#fff] [--label:#076be3]',
  'dark:bg-[#191a22] dark:[--dot:#b4beee94] dark:[--badge:#30323d] dark:[--label:#b8caff]',
  "before:content-[''] before:absolute before:inset-0",
  'before:[background:radial-gradient(ellipse_30%_64%_at_57%_8%,var(--dot),transparent),radial-gradient(ellipse_31%_52%_at_71%_95%,var(--dot),transparent)]',
  'before:[background-size:160%_108%] before:[background-position:64%_0,55%_100%] before:bg-no-repeat',
  'before:[mask:radial-gradient(circle,#000_0.55px,transparent_1px)_center/9.2px_9.2px]',
  'motion-safe:before:animate-[image-wave_3s_ease-in-out_infinite_alternate]',
  '[&_time]:absolute [&_time]:right-[15px] [&_time]:bottom-[15px] [&_time]:h-[32px] [&_time]:min-w-[64px] [&_time]:px-[13px]',
  '[&_time]:flex [&_time]:items-center [&_time]:justify-center [&_time]:gap-[5px] [&_time]:rounded-[20px]',
  '[&_time]:bg-[var(--badge)] [&_time]:text-[var(--label)] [&_time]:text-[15px] [&_time]:font-medium [&_time]:[font-variant-numeric:tabular-nums]',
  '[&_time]:[box-shadow:0_3px_8px_#20233010,0_1px_2px_#20233009,0_0_0_0.65px_#13294812]',
);

/** 成图展示容器与首次淡入揭示动效。 */
export const IMAGE_RESULT = cn(
  'image-result group/img relative overflow-hidden mt-[12px] w-[min(336px,100%)] rounded-[17px]',
  'motion-safe:data-[reveal]:animate-[image-reveal_240ms_ease-out] motion-safe:data-[reveal]:origin-top-left',
);

/** 成图点击放大按钮。 */
export const IMAGE_OPEN_BTN =
  'image-open block p-0 w-full rounded-[inherit] bg-transparent hover:bg-transparent focus-visible:bg-transparent cursor-zoom-in [&_img]:block [&_img]:w-full [&_img]:h-auto';

/** 图片快照不可用或加载中提示。 */
export const IMAGE_UNAVAILABLE = 'image-unavailable my-[12px] text-ink-muted text-[var(--text-sm)]';

/** 成图右上角悬浮操作胶囊（放大预览 / 保存图片）。 */
export const IMAGE_ACTIONS = cn(
  'image-actions absolute right-[11px] top-[11px] flex gap-px rounded-[19px] py-[3px] px-[4px]',
  'bg-[#15171fc9] border border-[#ffffff36] [box-shadow:0_2px_5px_#131b271c]',
  'motion-safe:transition-opacity motion-safe:duration-[140ms]',
  '[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:pointer-events-none',
  '[@media(hover:hover)]:group-hover/img:opacity-100 [@media(hover:hover)]:group-hover/img:pointer-events-auto',
  '[@media(hover:hover)]:group-focus-within/img:opacity-100 [@media(hover:hover)]:group-focus-within/img:pointer-events-auto',
  '[&_.tool-icon]:inline-flex [&_.tool-icon]:items-center [&_.tool-icon]:justify-center',
  '[&_.tool-icon]:w-[30px] [&_.tool-icon]:h-[28px] [&_.tool-icon]:p-0 [&_.tool-icon]:rounded-[14px] [&_.tool-icon]:text-white',
  '[&_.tool-icon:hover]:text-white [&_.tool-icon:hover]:bg-[#ffffff26]',
  '[&_.tool-icon:focus-visible]:text-white [&_.tool-icon:focus-visible]:bg-[#ffffff26]',
);

/** 电脑操作记录窄轨容器。 */
export const COMPUTER_RECORD = cn(
  'computer-record mt-[2px] mr-[8px] mb-[8px] ml-[21px] ps-[11px]',
  'border-s border-[color-mix(in_srgb,var(--stream-secondary)_28%,transparent)]',
  'text-[var(--stream-secondary)] text-[var(--text-sm)] min-w-0',
  '[&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-[var(--tool-blue,var(--status-active))] [&_button:focus-visible]:outline-offset-2',
);

/** 电脑操作头部栏（同时承接 `.computer-disclosure` 展开按钮样式以保持精确标记类名）。 */
export const COMPUTER_HEAD = cn(
  'computer-head flex items-center gap-[6px] flex-wrap justify-between min-h-[26px]',
  '[&_.computer-disclosure]:flex [&_.computer-disclosure]:items-center [&_.computer-disclosure]:gap-[6px]',
  '[&_.computer-disclosure]:text-inherit [&_.computer-disclosure]:bg-transparent [&_.computer-disclosure]:border-0',
  '[&_.computer-disclosure]:py-[3px] [&_.computer-disclosure]:px-[5px] [&_.computer-disclosure]:[font:inherit]',
  '[&_.computer-disclosure]:cursor-pointer [&_.computer-disclosure]:rounded-[9px]',
  '[&_.computer-disclosure:hover]:text-ink [&_.computer-disclosure:hover]:bg-[color-mix(in_srgb,currentColor_8%,transparent)]',
  '[&_.computer-disclosure[aria-expanded=true]>svg:last-child]:rotate-90',
);

/** 电脑操作单项标题。 */
export const COMPUTER_HEADING = 'computer-heading flex items-center gap-[6px]';

/** 电脑操作项数计数。 */
export const COMPUTER_COUNT = 'computer-count text-ink-muted';

/** 电脑操作停止按钮。 */
export const COMPUTER_STOP = cn(
  'computer-stop flex items-center gap-[6px] text-[var(--tool-bad,var(--status-error))] bg-transparent border-0',
  'py-[3px] px-[5px] [font:inherit] cursor-pointer rounded-[9px]',
  'hover:text-ink hover:bg-[color-mix(in_srgb,currentColor_8%,transparent)]',
);

/** 电脑操作记录列表。 */
export const COMPUTER_ENTRIES = 'computer-entries list-none m-0 p-0';

/** 电脑操作单条记录（按运行/失败状态着色）。 */
export const COMPUTER_ENTRY = cn(
  'computer-entry mt-[2px] mx-0 mb-[4px]',
  'data-[computer-status=failed]:[&_strong]:text-[var(--tool-bad,var(--status-error))]',
  'data-[computer-status=denied]:[&_strong]:text-[var(--tool-bad,var(--status-error))]',
  'data-[computer-status=running]:[&_strong]:text-[var(--tool-blue,var(--status-active))]',
  'data-[computer-status=awaiting]:[&_strong]:text-[var(--tool-blue,var(--status-active))]',
);

/** 电脑操作动作名、状态与时间戳行。 */
export const COMPUTER_TIMESTAMP = cn(
  'computer-timestamp flex items-center flex-wrap gap-y-[3px] gap-x-[9px]',
  '[&_strong]:font-semibold [&_time]:text-[0.85em] [&_time]:[font-variant-numeric:tabular-nums] [&_time]:whitespace-nowrap [&_time]:text-ink-muted',
);

/** 电脑操作补充事实说明。 */
export const COMPUTER_FACT = 'computer-fact text-[0.91em]';

/** 电脑操作与 Eval 图片列表。 */
export const COMPUTER_PICTURES = 'computer-pictures list-none m-0 p-0 flex flex-wrap gap-[5px] mt-[4px]';

/** 电脑截图单项容器。 */
export const COMPUTER_PICTURE = 'computer-picture min-w-0';

/** 电脑截图缩略图预览按钮。 */
export const COMPUTER_SHOT = cn(
  'computer-shot relative block p-0 cursor-zoom-in text-white',
  'border border-[color-mix(in_srgb,var(--stream-secondary)_26%,transparent)] rounded-[9px] overflow-hidden',
  'bg-[color-mix(in_srgb,var(--stream-secondary)_10%,transparent)] w-[min(6.5rem,100%)] h-[3.5rem]',
  '[&_img]:block [&_img]:w-full [&_img]:h-full [&_img]:object-contain',
  '[&_svg]:absolute [&_svg]:right-[2px] [&_svg]:bottom-[2px] [&_svg]:bg-[#0009] [&_svg]:p-[2px] [&_svg]:rounded-[3px]',
);

/** 电脑截图不可用或加载中占位。 */
export const COMPUTER_PHOTO_PLACEHOLDER = 'computer-photo-placeholder flex items-center gap-[6px] text-[0.9em] min-h-[2rem]';
