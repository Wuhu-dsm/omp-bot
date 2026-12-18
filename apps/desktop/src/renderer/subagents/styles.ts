/** 子代理工作区、树形抽屉、对话时间线、运行态胶囊条与停止确认弹窗的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';

/** 工作区共享 CSS 变量与通用交互按钮基线。 */
const SA_INTERACTIVE_BASE = cn(
  '[font-family:inherit] text-start',
  'enabled:hover:bg-hover',
  'focus-visible:outline-2 focus-visible:outline-[var(--sa-link,var(--accent,#4269d0))] focus-visible:-outline-offset-2',
);

/** 子代理工作区可交互控件（继承父级文字颜色）。 */
const SA_INTERACTIVE = cn('text-inherit', SA_INTERACTIVE_BASE);

/** 状态语义颜色映射（供状态标签、事件行与输入器状态胶囊复用）。 */
export const SA_EVENT_STATUS_TONES = cn(
  'data-[event-status=failed]:text-status-error',
  'data-[event-status=retry-failed]:text-status-error',
  'data-[event-status=retry]:text-status-attention',
  'data-[event-status=approval]:text-status-attention',
  'data-[event-status=stopping]:text-status-attention',
);

/** 活跃子代理行的流光呼吸背景。 */
export const SA_ACTIVE_SHIMMER = cn(
  'bg-[linear-gradient(90deg,color-mix(in_srgb,var(--status-active)_7%,transparent)_0%,color-mix(in_srgb,var(--status-active)_14%,transparent)_50%,color-mix(in_srgb,var(--status-active)_7%,transparent)_100%)]',
  '[background-size:220%_100%] animate-[sa-shimmer_2.6s_ease-in-out_infinite] motion-reduce:!animate-none',
);

/** 活跃运行态圆点指示伪元素。 */
export const SA_ACTIVE_DOT_BEFORE = cn(
  "before:content-[''] before:inline-block before:w-[5px] before:h-[5px]",
  'before:mt-0 before:mr-[5px] before:mb-[2px] before:ml-0 before:rounded-full',
  'before:bg-status-active before:[box-shadow:0_0_0_2px_var(--status-active-halo)]',
  'before:animate-[sa-active_2.7s_ease-in-out_infinite] motion-reduce:before:!animate-none',
);

/** 子代理工作区根容器：注入共享变量、容器查询、右栏抽屉几何与覆盖层级。 */
export const SA_WORKSPACE = cn(
  'desktop-chat sa-workspace flex relative w-full h-full min-h-0 isolate [container-type:inline-size]',
  'dark:[--surface-canvas:var(--stream-canvas)]',
  '[&.pv-dragging]:cursor-col-resize [&.pv-dragging]:select-none',
  '[--sa-panel:var(--surface-canvas)]',
  '[--sa-bubble:var(--surface-selected)]',
  '[--sa-link:color-mix(in_srgb,var(--prism-violet)_66%,var(--ink-primary))]',
  '[--sa-line:var(--border-hairline)]',
  '[--sa-subtle:var(--ink-muted)]',
  '[html[data-bg]_&]:[--sa-panel:color-mix(in_srgb,var(--surface-chrome)_58%,transparent)]',
  '[html[data-bg]_&]:[--sa-line:var(--border-hairline)]',
  '[html[data-bg]_&]:[--sa-link:var(--status-active)]',
  '[html[data-bg]_&]:[&>.sa-workspace-drawer]:backdrop-blur-[9px] [html[data-bg]_&]:[&>.sa-workspace-drawer]:backdrop-saturate-[126%]',
  '[&>.sa-workspace-drawer]:flex [&>.sa-workspace-drawer]:flex-col [&>.sa-workspace-drawer]:flex-[0_0_var(--right-drawer-width,480px)]',
  '[&>.sa-workspace-drawer]:min-h-0 [&>.sa-workspace-drawer]:min-w-0',
  '[&>.sa-workspace-drawer]:border-l [&>.sa-workspace-drawer]:border-l-[var(--sa-line)]',
  '[&>.sa-workspace-drawer]:bg-[var(--sa-panel)] [&>.sa-workspace-drawer]:text-ink',
  '[&>.sa-workspace-drawer]:font-normal [&>.sa-workspace-drawer]:text-[13px] [&>.sa-workspace-drawer]:leading-[1.5] [&>.sa-workspace-drawer]:font-sans',
  '[&>.sa-workspace-drawer]:z-[3] [&>.sa-workspace-drawer]:animate-[sa-enter_180ms_ease-out_both] motion-reduce:[&>.sa-workspace-drawer]:!animate-none',
  "[&[data-workspace-layout='narrow']>.sa-workspace-drawer]:absolute [&[data-workspace-layout='narrow']>.sa-workspace-drawer]:inset-0",
  "[&[data-workspace-layout='narrow']>.sa-workspace-drawer]:w-auto [&[data-workspace-layout='narrow']>.sa-workspace-drawer]:border-l-0",
  "[&>.sa-workspace-drawer[data-expanded='true']]:absolute [&>.sa-workspace-drawer[data-expanded='true']]:inset-0",
  "[&>.sa-workspace-drawer[data-expanded='true']]:w-auto [&>.sa-workspace-drawer[data-expanded='true']]:border-l-0",
  '[&>.pv-panel.is-overlay]:z-[4]',
  '[&_[data-event-status=failed]]:text-status-error [&_[data-event-status=retry-failed]]:text-status-error',
  '[&_[data-event-status=retry]]:text-status-attention [&_[data-event-status=approval]]:text-status-attention [&_[data-event-status=stopping]]:text-status-attention',
);

/** 主对话区容器：侧栏概览展开时切换为两列网格而不挤压主对话；抽屉打开时允许概览作为浮层定位。 */
export const SA_MAIN = cn(
  'sa-main relative flex flex-1 flex-col min-w-0 min-h-0 [&>.m2-chat-layout]:h-auto',
  'data-[overview-side]:grid data-[overview-side]:[grid-template-columns:minmax(0,1fr)_clamp(244px,27cqw,354px)] data-[overview-side]:[grid-template-rows:minmax(0,1fr)]',
  '[&[data-overview-side]>.overview]:col-start-2 [&[data-overview-side]>.overview]:row-start-1',
  '[&[data-overview-side]>.m2-chat-layout]:col-start-1 [&[data-overview-side]>.m2-chat-layout]:row-start-1',
);

/** 未读圆点标记（子代理树与会话概览共用）。 */
export const SA_UNREAD = 'sa-unread flex-[0_0_6px] w-[6px] h-[6px] rounded-full bg-[var(--sa-link)]';

/** 子代理抽屉顶栏。 */
export const SA_PANE_HEADER = 'sa-pane-header flex items-center gap-[7px] py-[6px] px-[14px] flex-none min-h-[48px] border-b border-b-[var(--sa-line)]';
/** 抽屉标题容器。 */
export const SA_PANE_TITLE = 'sa-pane-title flex-1 min-w-0';
/** 抽屉主标题文本。 */
export const SA_PANE_HEADING = 'm-0 text-[14px] font-[620] overflow-hidden text-ellipsis whitespace-nowrap';
/** 抽屉副标题意图文本。 */
export const SA_PANE_INTENT = 'sa-pane-intent mt-[1px] mx-0 mb-0 text-[11px] leading-[1.35] text-[var(--sa-subtle)] overflow-hidden text-ellipsis whitespace-nowrap';

/** 抽屉顶栏 30×30 图标按钮。 */
export const SA_ICON = cn('sa-icon', SA_INTERACTIVE, 'grid place-items-center w-[30px] h-[30px] p-0 flex-none rounded-[7px]');

/** 代理树支路展开/收起按钮（22px 宽，展开时图标旋转 90°）。 */
export const SA_BRANCH_BTN = cn(
  'sa-icon sa-branch', SA_INTERACTIVE,
  'grid place-items-center w-[22px] h-[30px] p-0 flex-none rounded-[7px]',
  '[&>svg]:transition-transform [&>svg]:duration-[160ms] [&>svg]:ease-[ease] motion-reduce:[&>svg]:transition-none',
  '[&[aria-expanded=true]>svg]:rotate-90',
);

/** 子代理抽屉独立滚动区。 */
export const SA_RAIL_SCROLL = cn(
  'sa-rail-scroll flex-1 min-h-0 min-w-0 overflow-auto overscroll-contain',
  '[scrollbar-width:thin] [scrollbar-color:var(--border-control)_transparent]',
  'pt-[15px] px-[clamp(12px,2.1vw,27px)] pb-[23px] [&>*]:max-w-[840px] [&>*]:mx-auto',
  'focus-visible:outline-2 focus-visible:outline-[var(--sa-link,var(--accent,#4269d0))] focus-visible:-outline-offset-2',
);

/** 像素头像（运行态附带上下轻弹动效与外环光晕）。 */
export const SA_AVATAR = cn(
  'agent-avatar flex-none inline-block align-middle rounded-[5px]',
  'data-[avatar-running=true]:animate-[sa-avatar-bob_1.45s_ease-in-out_infinite]',
  'data-[avatar-running=true]:[box-shadow:0_0_0_2px_color-mix(in_srgb,var(--status-active)_28%,transparent)]',
  'motion-reduce:data-[avatar-running=true]:!animate-none',
);

/** 子代理树分组容器。 */
export const SA_TREE_SECTION = 'sa-tree-section [&+.sa-tree-section]:mt-[22px]';
/** 子代理树分组标题。 */
export const SA_TREE_HEADING = 'mt-0 mx-[6px] mb-[6px] text-ink-secondary text-[12px] font-semibold';
/** 子代理树分组计数副标。 */
export const SA_TREE_COUNT = 'text-[var(--sa-subtle)] [font:inherit] font-normal';
/** 子代理树空态文案。 */
export const SA_TREE_EMPTY = 'mt-0 mx-[6px] mb-[6px] text-[var(--sa-subtle)] text-[12px]';
/** 子代理树无序列表。 */
export const SA_TREE_LIST = 'list-none m-0 p-0';
/** 子代理树单行容器。 */
export const SA_TREE_ROW = 'sa-tree-row flex items-center gap-[1px] min-w-0';
/** 子代理树缩进子分支。 */
export const SA_TREE_BRANCH = 'sa-tree-branch list-none m-0 p-0 pl-[clamp(7px,1.45vw,15px)] ml-[clamp(8px,1.3vw,14px)] border-l border-l-[var(--sa-line)] [&[hidden]]:hidden';
/** 子代理树条目按钮。 */
export const SA_TREE_AGENT = cn(
  'sa-tree-agent', SA_INTERACTIVE,
  'flex flex-1 items-center gap-[8px] py-[7px] px-[5px] min-h-[55px] min-w-0 rounded-[7px]',
  '[&>svg:last-of-type]:flex-none [&>svg:last-of-type]:text-[var(--sa-subtle)]',
);
/** 子代理树条目名称列。 */
export const SA_TREE_NAME = 'sa-tree-name flex-1 min-w-0';
/** 子代理树条目主名称。 */
export const SA_TREE_TITLE = 'block overflow-hidden text-ellipsis whitespace-nowrap';
/** 子代理树条目意图与上级线索文字。 */
export const SA_TREE_SUB = 'block overflow-hidden text-ellipsis whitespace-nowrap text-[var(--sa-subtle)] text-[11px]';
/** 子代理树条目右侧状态列。 */
export const SA_TREE_STATUS = cn(
  'sa-tree-status flex-none text-[var(--sa-subtle)] text-[11px] text-end',
  SA_EVENT_STATUS_TONES,
  "data-[event-status=running]:before:content-[''] data-[event-status=running]:before:inline-block data-[event-status=running]:before:w-[5px] data-[event-status=running]:before:h-[5px]",
  'data-[event-status=running]:before:mt-0 data-[event-status=running]:before:mr-[5px] data-[event-status=running]:before:mb-[2px] data-[event-status=running]:before:ml-0',
  'data-[event-status=running]:before:rounded-full data-[event-status=running]:before:bg-status-active',
  'data-[event-status=running]:before:[box-shadow:0_0_0_2px_var(--status-active-halo)]',
  'data-[event-status=running]:before:animate-[sa-active_2.7s_ease-in-out_infinite] motion-reduce:before:!animate-none',
);
/** 子代理树条目用时/完成时间副标。 */
export const SA_TREE_TIME = 'block [font:inherit] tabular-nums';

/** 子代理详情复用主会话对话流容器。 */
export const SA_DETAIL_STREAM = cn(
  'desktop-stream sa-detail-stream min-w-0 [overflow-wrap:anywhere]',
  '[&_.stream-turn]:min-h-0 [&_.stream-turn]:p-0 [&_.user-message]:max-w-[92%] [&_.mixed-flow]:min-w-0',
);

/** 批次汇总卡片外层容器。 */
export const SA_BATCH = 'sa-batch text-ink-secondary mt-[4px] mb-[7px]';
/** 批次头像堆叠组。 */
export const SA_BATCH_AVATARS = 'sa-batch-avatars flex gap-[1px] items-center flex-none [&_.agent-avatar+.agent-avatar]:-ml-[3px]';
/** 批次名称省略文本。 */
export const SA_BATCH_NAME = 'sa-batch-name min-w-0 overflow-hidden text-ellipsis whitespace-nowrap';
/** 批次摘要状态文案。 */
export const SA_BATCH_STATUS = 'sa-batch-status flex-[0_1_auto] text-[var(--sa-subtle)] text-[11px]';
/** 批次成员有序列表。 */
export const SA_BATCH_EVENTS = 'sa-batch-events list-none m-0 p-0';
/** 批次单成员列表项。 */
export const SA_BATCH_ITEM = 'relative min-w-0 mt-0 mx-0 mb-[2px] rounded-[6px]';
/** 批次成员行按钮。 */
export const SA_EVENT_AGENT = cn('sa-event-agent', SA_INTERACTIVE, 'flex items-center w-full py-[4px] px-[6px] gap-[7px] rounded-[6px] max-w-full min-w-0');
/** 批次成员名称。 */
export const SA_EVENT_NAME = 'sa-event-name flex-none font-[540] text-ink whitespace-nowrap';
/** 批次成员状态标签。 */
export const SA_EVENT_STATUS = cn(
  'sa-event-status flex-none whitespace-nowrap text-[var(--sa-subtle)] text-[11px]',
  'data-[event-status=running]:text-status-active data-[event-status=running]:font-[540]',
  SA_EVENT_STATUS_TONES,
);
/** 批次成员单行意图摘要。 */
export const SA_EVENT_INTENT = 'sa-event-intent flex-[1_1_auto] min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[var(--sa-subtle)] text-[11px]';
/** 重试或失败原因补充说明。 */
export const SA_REASON = 'sa-reason block ml-[30px] whitespace-pre-wrap [overflow-wrap:anywhere] text-[var(--sa-subtle)] text-[11px]';
/** 批次内嵌结果折叠外框。 */
export const SA_BATCH_RESULT = 'sa-batch-result ml-[26px]';

/** 可折叠披露按钮基础样式。 */
export const SA_DISCLOSURE = cn(
  'sa-disclosure', SA_INTERACTIVE,
  'flex items-center gap-[7px] py-[4px] px-[7px] max-w-full min-h-[31px] rounded-[7px] text-[12px]',
  '[&>svg]:flex-none [&>svg]:text-[var(--sa-subtle)] [&>span]:min-w-0 [&>span]:[overflow-wrap:anywhere]',
  '[&[aria-expanded=true]>.sa-chevron]:rotate-90',
);
/** 披露箭头图标（展开时旋转 90°）。 */
export const SA_CHEVRON = 'sa-chevron transition-transform duration-[160ms] ease-[ease] motion-reduce:transition-none';
/** 披露展开正文容器（带左侧导引线）。 */
export const SA_DISCLOSURE_BODY = 'sa-disclosure-body mt-[1px] mr-0 mb-[4px] ml-[12px] pt-[3px] pr-0 pb-[4px] pl-[12px] border-l border-l-border-control [&[hidden]]:hidden';
/** 收到方向消息的披露正文导引线着色。 */
export const SA_DISCLOSURE_BODY_IN = 'border-l-[color-mix(in_srgb,var(--sa-link)_44%,var(--border-control))]';
/** 详情内自身消息的无导引线展开正文。 */
export const SA_DISCLOSURE_BODY_OWN = 'sa-disclosure-body border-0 mt-[2px] mx-0 mb-0 p-0 [&[hidden]]:hidden';

/** 时间线时间标签。 */
export const SA_TIME = 'flex-none ms-auto font-normal text-[11px] leading-[1.5] font-sans text-[var(--sa-subtle)] tabular-nums';
/** 双向消息与工具记录外框。 */
export const SA_MESSAGE = 'sa-message min-w-0 text-ink-secondary';
/** 子代理详情自身消息间距修正。 */
export const SA_OWN_MESSAGE = 'sa-own-message mt-[13px] mx-0 mb-[16px] first:mt-0';
/** 工具调用记录外框。 */
export const SA_RECORD = 'sa-record min-w-0 text-ink-secondary';
/** 工具记录标题容器及内部原生态工具名代码样式。 */
export const SA_RECORD_TITLE = 'sa-record-title [&_code]:font-mono [&_code]:text-[var(--sa-subtle)]';
/** 消息气泡容器（详情收件方向右对齐）。 */
export const SA_BUBBLE = 'sa-bubble ml-auto w-fit max-w-[min(93%,640px)] box-border py-[10px] px-[13px] rounded-tl-[14px] rounded-tr-[14px] rounded-br-[4px] rounded-bl-[14px] bg-[var(--sa-bubble)]';
/** 消息正文容器与内置 Markdown 排版约束。 */
export const SA_MESSAGE_BODY = cn(
  'sa-message-body min-w-0 text-ink [overflow-wrap:anywhere]',
  '[&_.stream-prose]:min-w-0 [&_.stream-prose]:m-0 [&_.stream-prose]:text-[14px] [&_.stream-prose]:leading-[1.66]',
  '[&_.stream-prose>:first-child]:mt-0 [&_.stream-prose>:last-child]:mb-0',
);
/** 小窗内长消息独立滚动区域。 */
export const SA_MESSAGE_SCROLL = cn(
  'sa-message-scroll max-h-[clamp(112px,24vh,200px)] overflow-auto overscroll-contain',
  '[scrollbar-width:thin] [scrollbar-color:var(--border-control)_transparent]',
  'focus-visible:outline-2 focus-visible:outline-[var(--sa-link,var(--accent,#4269d0))] focus-visible:-outline-offset-2',
);
/** 纯文本消息段落。 */
export const SA_PLAIN = 'sa-plain m-0 whitespace-pre-wrap';
/** 主题色内联跳转按钮（查看子代理、定位主输入器）。 */
export const SA_LINK = cn('sa-link', SA_INTERACTIVE_BASE, 'flex items-center gap-[6px] w-fit max-w-full rounded-[6px] py-[4px] px-[6px] text-[12px] text-[var(--sa-link)]');
/** 定位主输入器审批入口按钮顶部间距。 */
export const SA_LOCATE = 'sa-locate mt-[13px]';
/** 子代理最终交付 Markdown 正文块。 */
export const SA_FINAL = cn(
  'sa-final min-w-0 text-ink [overflow-wrap:anywhere] mt-[15px] mb-[7px]',
  '[&_.stream-prose]:min-w-0 [&_.stream-prose]:m-0 [&_.stream-prose]:text-[14px] [&_.stream-prose]:leading-[1.66]',
);
/** 阶段事件行（重试、停止、移交、终态提示）。 */
export const SA_EVENT_LINE = cn(
  'sa-event-line flex items-start gap-[7px] my-[7px] mx-0 text-ink-secondary text-[12px]',
  '[&>svg]:flex-none [&>svg]:mt-[2px]',
  '[&_.stream-prose]:min-w-0 [&_.stream-prose]:m-0 [&_.stream-prose]:text-ink-secondary [&_.stream-prose]:text-[12px] [&_.stream-prose]:leading-[1.66]',
  SA_EVENT_STATUS_TONES,
);
/** 审批回执块。 */
export const SA_RECEIPT = cn(
  'sa-receipt my-[5px] mx-0 pl-[8px] border-l border-l-[var(--sa-line)] text-[12px] text-ink-secondary',
  '[&_p]:my-[3px] [&_p]:mx-0 [&_pre]:my-[3px] [&_pre]:mx-0 [&_pre]:whitespace-pre-wrap [&_pre]:[overflow-wrap:anywhere]',
);

/** 定向输入器底部事实信息栏。 */
export const SA_COMPOSER_FACTS = 'sa-composer-facts flex flex-[1_1_auto] items-baseline flex-wrap gap-y-[3px] gap-x-[9px] min-w-0 text-[11px] leading-[1.45] text-ink-secondary py-[2px] px-[4px]';
/** 定向输入器当前模型标识。 */
export const SA_COMPOSER_MODEL = 'sa-model flex-[0_0_100%] min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-ink text-[12px] font-[540]';
/** 定向输入器内联状态胶囊。 */
export const SA_COMPOSER_STATUS = cn('whitespace-nowrap px-[5px] rounded-[4px] bg-selected font-[540]', SA_EVENT_STATUS_TONES);
/** 定向输入器内上级名称线索。 */
export const SA_COMPOSER_PARENT = 'sa-parent-clue min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[var(--sa-subtle)] text-[11px]';

/** 停止代理确认弹窗遮罩层。 */
export const SA_CONFIRM_OVERLAY = 'sa-confirm-overlay fixed z-[210] inset-0 bg-[rgb(0_0_0/45%)]';
/** 停止代理确认弹窗主体。 */
export const SA_CONFIRM = cn(
  'sa-confirm fixed z-[211] top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2',
  'w-[min(400px,calc(100vw-24px))] box-border p-[18px]',
  'border border-border-popover shadow-ui-popover rounded-[13px] bg-popover text-ink',
  'font-normal text-[14px] leading-[1.55] font-sans',
  '[&_button]:focus-visible:outline-2 [&_button]:focus-visible:outline-[var(--sa-link,var(--accent,#4269d0))] [&_button]:focus-visible:-outline-offset-2',
);
/** 停止确认弹窗标题。 */
export const SA_CONFIRM_TITLE = 'text-[16px] mt-0 mx-0 mb-[7px]';
/** 停止确认弹窗说明段落。 */
export const SA_CONFIRM_DESC = 'm-0 text-ink-secondary [overflow-wrap:anywhere]';
/** 停止确认弹窗底部按钮栏。 */
export const SA_CONFIRM_ACTIONS = 'sa-confirm-actions flex flex-wrap justify-end gap-[6px] mt-[14px]';
/** 停止确认弹窗普通按钮。 */
export const SA_CONFIRM_BTN = 'py-[5px] px-[10px] rounded-[7px] text-inherit [font:inherit] enabled:hover:bg-hover disabled:opacity-[0.55]';
/** 停止确认弹窗危险动作按钮。 */
export const SA_CONFIRM_DANGER = 'sa-confirm-danger py-[5px] px-[10px] rounded-[7px] [font:inherit] text-status-error bg-[color-mix(in_srgb,var(--status-error)_10%,transparent)] enabled:hover:bg-hover disabled:opacity-[0.55]';

/** 主输入器上方活跃子代理胶囊条容器。 */
export const SA_RUNNING_BAR = 'sa-running-bar flex items-center gap-[6px] py-0 px-[2px] mb-[6px] min-w-0 font-normal text-[12px] leading-[1.4] font-sans';
/** 运行中子代理数量胶囊。 */
export const SA_RUNNING_COUNT = 'sa-running-count flex-none py-[2px] px-[7px] rounded-full text-[11px] font-[560] text-ink-secondary bg-selected whitespace-nowrap';
/** 运行中子代理横向滚动列表。 */
export const SA_RUNNING_LIST = 'sa-running-list flex items-center gap-[6px] min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';
/** 单个运行中子代理快捷胶囊按钮。 */
export const SA_RUNNING_PILL = cn(
  'sa-running-pill inline-flex items-center gap-[6px] flex-[0_1_auto] max-w-[240px] min-w-0',
  'pt-[3px] pr-[9px] pb-[3px] pl-[6px] rounded-full cursor-pointer [font:inherit] text-ink',
  'border border-[color-mix(in_srgb,var(--status-active)_28%,var(--border-control))]',
  'bg-[color-mix(in_srgb,var(--status-active)_7%,var(--surface-canvas))]',
  'transition-[background-color,border-color] duration-[140ms] ease-[ease] motion-reduce:transition-none',
  'hover:bg-[color-mix(in_srgb,var(--status-active)_13%,var(--surface-hover))]',
  'hover:border-[color-mix(in_srgb,var(--status-active)_48%,var(--border-control))]',
  'focus-visible:outline-2 focus-visible:outline-[var(--prism-violet,var(--accent,#4269d0))] focus-visible:outline-offset-[1px]',
);
/** 运行中子代理胶囊名称。 */
export const SA_RUNNING_NAME = 'sa-running-name flex-none font-[560] whitespace-nowrap';
/** 运行中子代理胶囊单行意图。 */
export const SA_RUNNING_INTENT = 'sa-running-intent min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-ink-secondary text-[11px]';
/** 运行中子代理胶囊非运行态徽标（重试/停止中）。 */
export const SA_RUNNING_BADGE = cn(
  'sa-running-badge flex-none text-[10px] font-[560] py-0 px-[5px] rounded-[4px] whitespace-nowrap',
  'text-status-attention bg-[color-mix(in_srgb,var(--status-attention)_12%,transparent)]',
  SA_EVENT_STATUS_TONES,
);
