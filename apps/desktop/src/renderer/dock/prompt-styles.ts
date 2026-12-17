/** 编号审批、补充提问与模型额度回退停驻卡片（`.qa-card`）的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';
import { DK_BTN_BASE, DK_CHAT_GLASS, DK_VARS } from './styles';

/** 编号审批与问卷卡片基础样式（不含折叠态圆角与内边距）。 */
export const QA_CARD_BASE = cn(
  'qa-card group/qa',
  DK_VARS,
  '[--row-h:33px] [--row-inset:8px] [--key-size:18px]',
  '[--qa-active:color-mix(in_srgb,var(--ink-primary)_6.3%,var(--dk-panel))] [--qa-submit:#6544cf]',
  'dark:[--qa-active:color-mix(in_srgb,var(--ink-primary)_8.5%,var(--dk-panel))] dark:[--qa-submit:#7953dc]',
  'relative min-w-0 min-h-0 max-h-[min(460px,57dvh)] flex flex-col',
  'border border-[var(--border-control)] text-[var(--ink-primary)] bg-[var(--dk-panel)] shadow-[var(--dk-shadow)]',
  '[font-family:var(--dk-face)] font-normal text-[15px] leading-[1.52] tabular-nums',
  'animate-[dk-enter_0.19s_cubic-bezier(0.2,0.76,0.25,1)] focus:outline-none focus-visible:outline-none',
  '[@media(max-height:660px)]:[--row-h:29px] [@media(max-height:660px)]:text-[14px]',
  '[@container_dock_(max-width:560px)]:[--row-inset:6px] [@container_dock_(max-width:560px)]:text-[14px]',
  DK_CHAT_GLASS,
);

/** 问卷卡片展开态内边距与圆角（22px 正常，18px 矮屏/窄容器）。 */
export const QA_CARD_EXPANDED = cn(
  'pt-[6px] px-[7px] pb-[7px] rounded-[22px]',
  '[@media(max-height:660px)]:py-[4px] [@media(max-height:660px)]:rounded-[18px]',
  '[@container_dock_(max-width:560px)]:rounded-[18px]',
);

/** 问卷卡片收起态内边距与圆角（固定 16px）。 */
export const QA_CARD_FOLDED = 'is-folded py-[4px] px-[7px] rounded-[16px]';

/** 问卷头部基础样式。 */
export const QA_HEAD_BASE = 'qa-head flex flex-none items-center min-w-0 gap-[8px] [@container_dock_(max-width:560px)]:gap-[6px] [@container_dock_(max-width:560px)]:pr-0';
/** 问卷头部展开态高度与内边距。 */
export const QA_HEAD_EXPANDED = 'min-h-[38px] pt-[2px] pr-[2px] pb-[6px] pl-[var(--row-inset)] [@media(max-height:660px)]:min-h-[32px] [@media(max-height:660px)]:pt-0 [@media(max-height:660px)]:pb-[3px]';
/** 问卷头部收起态高度与内边距。 */
export const QA_HEAD_FOLDED = 'min-h-[32px] py-0 pr-[2px] pl-[var(--row-inset)]';
/** 多题展开态在窄容器下允许头部换行。 */
export const QA_HEAD_MULTI_WRAP = '[@container_dock_(max-width:560px)]:flex-wrap [@container_dock_(max-width:560px)]:gap-y-[1px]';

/** 问卷头部左侧图标徽记基础样式。 */
export const QA_SYMBOL_BASE = cn(
  'qa-symbol flex-none relative grid',
  'after:content-[""] after:absolute after:top-[-1px] after:right-0',
  'after:w-[5px] after:h-[5px] after:rounded-full after:shadow-[0_0_0_2px_var(--dk-panel)]',
);

/** 问卷标题容器基础样式。 */
export const QA_HEADING_BASE = 'qa-heading flex items-center min-w-0 flex-1 gap-[9px] [@media(max-height:660px)]:min-h-[24px] [@container_dock_(max-width:560px)]:gap-[4px]';
/** 多题展开态窄容器标题占位。 */
export const QA_HEADING_MULTI = '[@container_dock_(max-width:560px)]:basis-[calc(100%-26px)] [@container_dock_(max-width:360px)]:min-h-[43px]';
/** 问卷标题文字样式。 */
export const QA_TITLE = 'm-0 [font:inherit] font-medium tracking-[0.005em] text-balance text-[var(--ink-primary)] [overflow-wrap:anywhere]';
/** 问卷标题收起态单行省略。 */
export const QA_TITLE_FOLDED = 'whitespace-nowrap overflow-hidden text-ellipsis';
/** 问卷状态标签（多选、已跳过）。 */
export const QA_TAG = 'qa-tag text-[12px] py-[1px] px-[7px] text-[var(--ink-secondary)] rounded-[20px] bg-[var(--surface-selected)] flex-none';

/** 问卷头部右侧工具栏。 */
export const QA_TOOLS = 'qa-tools flex items-center min-w-0 flex-none gap-[2px] [@container_dock_(max-width:560px)]:gap-0';
/** 多题翻页容器。 */
export const QA_PAGER = 'qa-pager flex items-center min-w-0 flex-none gap-[2px] mr-[10px] [@container_dock_(max-width:560px)]:mr-[2px]';
/** 多题翻页计数。 */
export const QA_PAGER_TEXT = 'text-[13px] min-w-[28px] text-center text-[var(--ink-secondary)]';
/** 折叠按钮图标旋转动画。 */
export const QA_FOLD_BTN = '[&>svg]:transition-transform [&>svg]:duration-[160ms] [&>svg]:ease-[ease] [&[aria-expanded=false]>svg]:rotate-180';
/** 审批卡片在桌面悬停设备上未悬停且未获焦时隐藏折叠按钮。 */
export const QA_FOLD_AUTO_HIDE = cn(
  '[@media(hover:hover)_and_(min-height:661px)]:opacity-0',
  '[@media(hover:hover)_and_(min-height:661px)]:group-hover/qa:opacity-100',
  '[@media(hover:hover)_and_(min-height:661px)]:group-has-[:focus-visible]/qa:opacity-100',
);

/** 选项滚动视窗与自定义滚动指示条。 */
export const QA_WINDOW = cn(
  'qa-window group/qawin min-h-0 relative flex flex-col [--above:0px] [--below:0px]',
  'data-[above]:[--above:12px] data-[below]:[--below:14px]',
  'data-[rail]:after:content-[""] data-[rail]:after:absolute data-[rail]:after:top-[var(--qa-top)]',
  'data-[rail]:after:right-0 data-[rail]:after:w-[3px] data-[rail]:after:h-[var(--qa-height)]',
  'data-[rail]:after:bg-[color-mix(in_srgb,var(--ink-secondary)_36%,transparent)]',
  'data-[rail]:after:rounded-[6px] data-[rail]:after:pointer-events-none',
);
/** 选项滚动区域与边缘渐隐遮罩。 */
export const QA_SCROLL = cn(
  'qa-scroll min-h-0 overflow-x-clip overflow-y-auto overscroll-contain [scrollbar-width:thin] scroll-py-[4px]',
  '[mask-image:linear-gradient(transparent,black_var(--above),black_calc(100%-var(--below)),transparent)]',
  'group-data-[rail]/qawin:mr-[6px]',
);
/** 审批命令或代码提示块。 */
export const QA_CODE = cn(
  'qa-code block rounded-[11px] mx-[4px] mt-0 mb-[12px] py-[6px] px-[11px]',
  'bg-[color-mix(in_srgb,var(--surface-control)_72%,var(--dk-panel))] dark:bg-[var(--surface-canvas)]',
  'whitespace-pre-wrap [overflow-wrap:anywhere] font-mono font-normal text-[13.5px] leading-[20px] select-text',
  '[@media(max-height:660px)]:mb-[7px] [@media(max-height:660px)]:py-[4px] [@container_dock_(max-width:360px)]:text-[12.5px]',
);
/** 非代码类的普通提示正文。 */
export const QA_MESSAGE = 'qa-message text-[var(--ink-secondary)] mx-[8px] mt-0 mb-[6px] whitespace-pre-wrap [overflow-wrap:anywhere] select-text';

/** 模型额度回退结构化信息框。 */
export const QA_INFO_BOX = cn(
  'qa-info-box mx-[4px] mt-0 mb-[10px] py-[9px] px-[12px] rounded-[12px] border border-[var(--border-hairline)]',
  'bg-[color-mix(in_srgb,var(--surface-control)_65%,var(--dk-panel))] dark:bg-[color-mix(in_srgb,var(--surface-canvas)_82%,var(--dk-panel))]',
  'text-[13px] leading-[1.55]',
);
/** 模型额度回退原因说明。 */
export const QA_INFO_REASON = 'qa-info-reason m-0 mb-[6px] text-[var(--ink-secondary)]';
/** 模型对比网格列表。 */
export const QA_INFO_MODELS = cn(
  'qa-info-models m-0 grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-y-[4px] gap-x-[12px]',
  '[&>div]:flex [&>div]:items-baseline [&>div]:gap-[6px] [&>div]:min-w-0',
  '[&_dt]:flex-none [&_dt]:text-[var(--ink-muted)] [&_dt]:text-[12px]',
  '[&_dd]:m-0 [&_dd]:min-w-0 [&_dd]:overflow-hidden [&_dd]:text-ellipsis [&_dd]:whitespace-nowrap',
  '[&_code]:font-mono [&_code]:font-normal [&_code]:text-[12.5px] [&_code]:leading-[1.4] [&_code]:text-[var(--ink-primary)]',
);

/** 选项列表容器。 */
export const QA_LIST = 'qa-list grid gap-[2px] [@media(max-height:660px)]:gap-[1px]';
/** 下一题切入动画。 */
export const QA_NEXT = 'qa-next animate-[qa-next_0.16s_ease-out]';
/** 上一题切入动画。 */
export const QA_PREV = 'qa-prev animate-[qa-prev_0.16s_ease-out]';

/** 单条选项按钮基础样式。 */
export const QA_ROW_BASE = cn(
  'qa-row flex items-center min-w-0 flex-1 w-full min-h-[var(--row-h)] text-left',
  'rounded-[13px] gap-[8px] [font-size:inherit] py-[4px] px-[var(--row-inset)]',
  'transition-[background-color,box-shadow,color,opacity] duration-[140ms]',
  'focus-visible:outline-2 focus-visible:outline-[var(--prism-violet)] focus-visible:-outline-offset-2',
  'disabled:cursor-default disabled:opacity-[0.46]',
  '[@media(max-height:660px)]:py-[3px] [@container_dock_(max-width:360px)]:gap-[6px]',
);
/** 选项行未选中态。 */
export const QA_ROW_IDLE = 'text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]';
/** 选项行选中态。 */
export const QA_ROW_PRESSED = 'text-[var(--ink-primary)] bg-[var(--qa-active)] shadow-[inset_0_0_0_1px_var(--border-hairline)]';
/** 选项数字编号角标基础样式。 */
export const QA_KEY_BASE = 'qa-key flex-none w-[var(--key-size)] h-[var(--key-size)] inline-grid place-items-center rounded-[5px] [font-family:var(--dk-face)] font-medium text-[12.5px] leading-none bg-[color-mix(in_srgb,var(--ink-primary)_7%,transparent)]';
/** 选项文案。 */
export const QA_LABEL = 'qa-label [overflow-wrap:anywhere] [&_b]:font-semibold [&_b]:text-[var(--ink-primary)] [@container_dock_(max-width:560px)_and_(min-width:361px)]:text-[13.5px] [@container_dock_(max-width:360px)]:text-[13px]';
/** 推荐标记前缀。 */
export const QA_RECOMMEND = 'qa-recommend ml-[-0.45em] mr-[0.16em] [@container_dock_(max-width:360px)]:text-[12px]';
/** 多选勾选图标。 */
export const QA_CHECK_ICON = 'flex-none ml-auto mr-[3px] text-[var(--dk-accent)] [@container_dock_(max-width:360px)]:mr-0 [@container_dock_(max-width:360px)]:w-[13px]';

/** 单题底部提交区。 */
export const QA_BOTTOM_SINGLE = 'qa-bottom flex items-center min-w-0 gap-[8px] flex-none mt-[2px] [@container_dock_(max-width:560px)]:flex-col [@container_dock_(max-width:560px)]:items-stretch [@container_dock_(max-width:560px)]:gap-[5px]';
/** 多题底部提交区。 */
export const QA_BOTTOM_MULTI = 'qa-bottom flex flex-col items-stretch min-w-0 gap-[8px] flex-none mt-[2px]';
/** 自定义输入/拒绝说明行容器。 */
export const QA_WRITE_BASE = cn(
  'qa-write flex items-center min-w-0 flex-1 w-full min-h-[var(--row-h)] text-left rounded-[13px] gap-0 pr-[3px] [font-size:inherit]',
  'transition-[background-color,box-shadow] duration-[140ms]',
  'has-[textarea:focus]:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--prism-violet)_55%,transparent)]',
);
/** 自定义输入行左侧点击触发按钮。 */
export const QA_CUSTOM_BASE = cn('qa-custom', DK_BTN_BASE, 'flex items-center min-w-0 flex-none gap-[8px] self-stretch pl-[var(--row-inset)] rounded-[10px] text-[var(--ink-primary)] disabled:cursor-default disabled:opacity-[0.46]');
/** 自定义输入多行文本框。 */
export const QA_WRITE_TEXTAREA_BASE = cn(
  'flex-1 min-w-0 bg-transparent m-0 py-0 pr-[4px] max-h-[min(88px,12vh)] min-h-[22px] resize-none border-none',
  '[font:inherit] leading-[22px] text-[var(--ink-primary)] [scrollbar-width:thin] [field-sizing:content]',
  'placeholder:text-[var(--cp-muted)] placeholder:opacity-[0.92] focus:outline-none focus-visible:outline-none [@media(max-height:660px)]:max-h-[44px]',
);
/** 问卷提交操作栏。 */
export const QA_ACTIONS = 'qa-actions flex items-center min-w-0 gap-[6px] justify-end flex-none';

const QA_ACTION_BTN = cn(
  DK_BTN_BASE,
  'min-h-[32px] rounded-[50px] py-[3px] text-[15px] [@media(max-height:660px)]:min-h-[29px]',
  '[@media(max-height:660px)]:[@container_dock_(min-width:561px)]:text-[14px] [@container_dock_(max-width:560px)]:text-[13px]',
);
/** 跳过按钮。 */
export const QA_SKIP_BTN = cn(QA_ACTION_BTN, 'px-[11px] text-[var(--dk-subtle)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] disabled:cursor-default disabled:opacity-[0.46]');
/** 提交/下一题主按钮。 */
export const QA_COMMIT_BTN = cn(
  'qa-commit', QA_ACTION_BTN,
  'flex items-center justify-center min-w-[84px] gap-[6px] pl-[16px] pr-[12px] font-medium',
  'text-white bg-[var(--qa-submit)] shadow-[0_1px_3px_rgb(0_0_0/12%)]',
  'enabled:hover:brightness-[1.09] enabled:active:brightness-[0.92]',
  'disabled:cursor-default disabled:opacity-100 disabled:shadow-none',
  'disabled:bg-[color-mix(in_srgb,var(--qa-submit)_62%,var(--dk-panel))]',
  'dark:disabled:bg-[color-mix(in_srgb,var(--qa-submit)_46%,var(--dk-panel))] dark:disabled:text-[#d9cff9]',
  '[&>svg]:opacity-[0.64] [@media(max-height:660px)]:min-w-[74px]',
);
