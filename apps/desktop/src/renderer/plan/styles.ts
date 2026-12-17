/** 右侧计划审阅抽屉、极简双行底栏、浮层菜单与概览/对话流入口的 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';

/** 右侧计划审阅抽屉外壳（对齐 ReviewDrawer 几何与双主题底色）。 */
export const PL_DRAWER_CLASS = cn(
  'pl-drawer sa-workspace-drawer',
  'flex flex-col flex-[0_0_clamp(344px,36%,520px)] min-w-0 min-h-0 overflow-hidden',
  'border-l border-[var(--sa-line,var(--border-hairline))] text-ink bg-[var(--sa-panel,var(--surface-canvas))]',
  '[html[data-bg]_&]:bg-[color-mix(in_srgb,var(--surface-chrome)_58%,transparent)] [html[data-bg]_&]:backdrop-blur-[9px] [html[data-bg]_&]:backdrop-saturate-[126%]',
  'font-sans text-[13px] leading-[1.5] z-[3]',
  'animate-[sa-enter_180ms_ease-out_both] motion-reduce:animate-none!',
  '[.sa-workspace[data-workspace-layout="narrow"]>&]:absolute [.sa-workspace[data-workspace-layout="narrow"]>&]:inset-0',
  '[.sa-workspace[data-workspace-layout="narrow"]>&]:w-auto [.sa-workspace[data-workspace-layout="narrow"]>&]:border-l-0',
  'data-[expanded=true]:absolute data-[expanded=true]:inset-0 data-[expanded=true]:w-auto data-[expanded=true]:border-l-0',
);

/** 单行 44px 顶栏。 */
export const PL_HEADER_CLASS = 'pl-header flex items-center flex-none gap-[7px] min-w-0 min-h-[44px] pr-[10px] pl-[14px] border-b border-border-control';

/** 顶栏左侧图标。 */
export const PL_HEAD_ICON_CLASS = 'pl-head-icon flex-none text-ink-secondary';

/** 顶栏标题文本。 */
export const PL_HEADER_TITLE_CLASS = 'flex-1 min-w-0 m-0 text-[length:var(--text-md)] font-semibold overflow-hidden text-ellipsis whitespace-nowrap';

/** 计划状态语义胶囊（待审阅/规划中/已批准）。 */
export const PL_BADGE_CLASS = cn(
  'pl-badge flex-none py-[2px] px-[7px] rounded-full text-[10.5px] font-semibold leading-[1.4] whitespace-nowrap',
  'bg-[color-mix(in_srgb,var(--status-active)_14%,transparent)] text-status-active',
  'data-[tone=approved]:bg-[color-mix(in_srgb,var(--status-success)_14%,transparent)] data-[tone=approved]:text-status-success',
);

/** 顶栏预览/源码切换标签组。 */
export const PL_TABS_CLASS = 'pl-tabs inline-flex items-center gap-[2px] ms-[4px] flex-none';

/** 预览/源码标签按钮基础样式。 */
export const PL_TAB_BTN_BASE = 'min-h-[26px] px-[8px] rounded-sm text-[length:var(--text-xs)] font-[550] whitespace-nowrap';

/** 未选中的视图标签按钮态。 */
export const PL_TAB_BTN_IDLE = 'text-ink-secondary hover:bg-hover hover:text-ink';

/** 当前选中的视图标签按钮态。 */
export const PL_TAB_BTN_ACTIVE = 'bg-selected text-ink';

/** 顶栏图标按钮（放大/还原/收起）。 */
export const PL_ICON_BTN_CLASS = 'pl-icon w-[28px] h-[28px] p-0 flex-none grid place-items-center rounded-sm text-ink-secondary hover:bg-hover hover:text-ink';

/** 30px 路径与目录副栏。 */
export const PL_SUBBAR_CLASS = 'pl-subbar flex items-center gap-[8px] flex-none min-h-[30px] pr-[10px] pl-[16px] border-b border-hairline';

/** 副栏计划路径。 */
export const PL_PATH_CLASS = cn(
  'pl-path font-normal text-[11.5px] leading-[1.2] [font-family:var(--stream-mono,var(--font-mono))]',
  'text-ink-secondary opacity-[0.82] overflow-hidden text-ellipsis whitespace-nowrap',
);

/** 草案同步中状态文案。 */
export const PL_SYNC_CLASS = 'pl-sync flex-none text-[11px] text-ink-secondary';

/** 草案已同步成功态文案。 */
export const PL_SYNC_OK_CLASS = 'pl-sync is-ok flex-none text-[11px] text-status-success';

/** 副栏目录触发按钮。 */
export const PL_SUBBAR_BTN_CLASS = cn(
  'pl-subbar-btn ms-auto flex-none inline-flex items-center gap-[4px] min-h-[22px] px-[7px] rounded-sm',
  'text-[11.5px] text-ink-secondary whitespace-nowrap',
  'hover:bg-hover hover:text-ink aria-expanded:bg-hover aria-expanded:text-ink',
);

/** 抽屉正文弹性容器。 */
export const PL_BODY_CLASS = 'pl-body flex-1 min-h-0 flex flex-col overflow-hidden';

/** Markdown 预览滚动区域（章节标题带细分割线，首元素豁免）。 */
export const PL_PREVIEW_CLASS = cn(
  'pl-preview flex-1 min-h-0 overflow-y-auto overscroll-contain pt-[20px] px-[24px] pb-[28px]',
  '[&_.desktop-markdown_:is(h1,h2,h3)]:mt-[20px] [&_.desktop-markdown_:is(h1,h2,h3)]:pt-[14px]',
  '[&_.desktop-markdown_:is(h1,h2,h3)]:border-t [&_.desktop-markdown_:is(h1,h2,h3)]:border-hairline',
  '[&_.desktop-markdown>:first-child]:mt-0 [&_.desktop-markdown>:first-child]:pt-0 [&_.desktop-markdown>:first-child]:border-t-0',
);

/** 源码模式等宽文本编辑框。 */
export const PL_EDITOR_CLASS = cn(
  'pl-editor flex-1 w-full border-0 outline-0 resize-none py-[20px] px-[24px] bg-canvas text-ink',
  'font-normal text-[12.5px] leading-[1.7] [font-family:var(--stream-mono,var(--font-mono))]',
);

/** 空态占位视图。 */
export const PL_EMPTY_CLASS = cn(
  'pl-empty flex-1 flex flex-col items-center justify-center gap-[10px] py-[32px] px-[28px]',
  'text-center text-ink-secondary text-[length:var(--text-sm)] [&_p]:m-0 [&_p]:max-w-[300px] [&_p]:leading-[1.6]',
);

/** 极简双行底栏。 */
export const PL_FOOTER_CLASS = cn(
  'pl-footer flex-none pt-[10px] px-[18px] pb-[14px] flex flex-col gap-[10px]',
  'border-t border-border-control bg-[var(--sa-panel,var(--surface-canvas))]',
);

/** 批注打回输入卡片容器。 */
export const PL_REFINE_BOX_CLASS = 'pl-refine-box flex flex-col gap-[8px] py-[10px] px-[12px] rounded-md border border-border-control bg-canvas';

/** 批注打回多行输入框。 */
export const PL_REFINE_TEXTAREA_CLASS = 'w-full border-0 outline-0 resize-none bg-transparent text-ink font-sans font-normal text-[length:var(--text-sm)] leading-[1.55]';

/** 批注打回操作栏。 */
export const PL_REFINE_ACTIONS_CLASS = 'pl-refine-actions flex items-center gap-[8px]';

/** 批注打回快捷键提示。 */
export const PL_REFINE_HINT_CLASS = 'pl-refine-hint me-auto min-w-0 text-[11.5px] text-ink-secondary overflow-hidden text-ellipsis whitespace-nowrap';

/** 底栏上行元信息栏（模型档位 + 另存）。 */
export const PL_FOOTER_META_CLASS = 'pl-footer-meta flex items-center justify-between gap-[8px] min-h-[26px]';

/** 执行模型档位容器。 */
export const PL_TIER_WRAP_CLASS = 'pl-tier-wrap inline-flex items-center gap-[6px] min-w-0';

/** 单档位时的占位弹性区。 */
export const PL_TIER_SPACER_CLASS = 'pl-tier-spacer flex-1';

/** 执行模型前置标签。 */
export const PL_TIER_LABEL_CLASS = 'pl-tier-label flex-none text-[length:var(--text-xs)] text-ink-secondary whitespace-nowrap';

/** 内联执行模型下拉触发按钮。 */
export const PL_INLINE_SELECT_CLASS = cn(
  'pl-inline-select inline-flex items-center gap-[5px] min-h-[26px] px-[8px] rounded-sm',
  'text-[length:var(--text-xs)] font-[550] text-ink max-w-[240px]',
  'hover:bg-hover aria-expanded:bg-hover',
  '[&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap',
);

/** 弱化另存动作按钮。 */
export const PL_GHOST_ACTION_CLASS = cn(
  'pl-ghost-action inline-flex items-center gap-[5px] min-h-[26px] px-[8px] rounded-sm',
  'text-[length:var(--text-xs)] text-ink-secondary flex-none whitespace-nowrap hover:bg-hover hover:text-ink',
);

/** 底栏下行主操作行。 */
export const PL_FOOTER_ACTIONS_CLASS = 'pl-footer-actions flex items-center justify-between gap-[10px]';

/** 轻量纯文本按钮（如取消）。 */
export const PL_BTN_TEXT_CLASS = cn(
  'pl-btn-text min-h-[28px] px-[8px] rounded-sm text-[length:var(--text-xs)] text-ink-secondary',
  'flex-none whitespace-nowrap hover:bg-hover hover:text-ink',
);

/** 柔和胶囊按钮（批注打回 / 发送修订意见）。 */
export const PL_BTN_SOFT_CLASS = cn(
  'pl-btn-soft min-h-[32px] px-[14px] rounded-full flex-none whitespace-nowrap',
  'bg-hover text-ink text-[length:var(--text-sm)] font-[550]',
  'enabled:hover:bg-selected disabled:opacity-45 disabled:cursor-not-allowed',
);

/** 分裂主执行按钮组容器。 */
export const PL_SPLIT_CTA_CLASS = 'pl-split-cta inline-flex items-stretch flex-none';

/** 分裂主执行按钮左侧主触发器。 */
export const PL_CTA_MAIN_CLASS = cn(
  'pl-cta-main min-h-[32px] pr-[14px] pl-[16px] rounded-l-full rounded-r-none whitespace-nowrap',
  'bg-[var(--submit-bg,var(--prism-violet))] text-white text-[length:var(--text-sm)] font-[550]',
  'enabled:hover:brightness-[1.08] disabled:opacity-50 disabled:cursor-not-allowed',
);

/** 分裂主执行按钮右侧下拉箭头触发器。 */
export const PL_CTA_CARET_CLASS = cn(
  'pl-cta-caret w-[30px] min-h-[32px] rounded-l-none rounded-r-full grid place-items-center',
  'bg-[var(--submit-bg,var(--prism-violet))] text-white border-s border-[rgb(255_255_255/22%)]',
  'enabled:hover:brightness-[1.08] disabled:opacity-50 disabled:cursor-not-allowed',
);

/** Radix 浮层菜单通用面板样式。 */
const PL_FLOAT_MENU_BASE = cn(
  'pl-float-menu z-40 p-[5px] rounded-md border border-border-popover bg-popover shadow-ui-popover',
  'flex flex-col gap-[2px] text-ink font-sans font-normal text-[length:var(--text-sm)] leading-[1.45]',
);

/** 章节目录浮层菜单。 */
export const PL_TOC_MENU_CLASS = cn(PL_FLOAT_MENU_BASE, 'pl-toc-menu min-w-[210px] max-w-[300px] max-h-[280px] overflow-y-auto');

/** 执行模型档位浮层菜单。 */
export const PL_TIER_MENU_CLASS = cn(PL_FLOAT_MENU_BASE, 'pl-tier-menu w-[272px]');

/** 执行上下文策略浮层菜单。 */
export const PL_STRATEGY_MENU_CLASS = cn(PL_FLOAT_MENU_BASE, 'pl-strategy-menu w-[296px]');

/** 浮层菜单选项行基础样式。 */
export const PL_MENU_ITEM_CLASS = cn(
  'pl-menu-item flex flex-col items-start gap-[2px] w-full py-[7px] px-[10px] rounded-sm text-start',
  'enabled:hover:bg-hover data-[selected=true]:bg-selected data-[selected=true]:enabled:hover:bg-selected',
  'disabled:opacity-45 disabled:cursor-not-allowed [&_small]:text-[11.5px] [&_small]:text-ink-secondary',
);

/** 浮层菜单选项标题行。 */
export const PL_MENU_ROW_CLASS = 'pl-menu-row flex items-center justify-between gap-[8px] w-full [&_strong]:text-[length:var(--text-sm)] [&_strong]:font-[550] [&_strong]:text-ink';

/** 目录项按标题层级的缩进映射。 */
export const PL_TOC_LEVEL_CLASS: Record<number, string> = {
  2: 'ps-[16px]',
  3: 'ps-[24px]',
};

/** 对话流内提案摘要卡容器。 */
export const PL_STREAM_CARD_CLASS = cn(
  'pl-stream-card flex items-center justify-between gap-[12px] mt-[8px] py-[10px] px-[14px] rounded-[13px]',
  'border border-hairline bg-[color-mix(in_srgb,var(--surface-panel)_72%,transparent)]',
);

/** 对话流提案摘要卡左侧信息列。 */
export const PL_STREAM_INFO_CLASS = 'pl-stream-info flex flex-col gap-[2px] min-w-0';

/** 对话流提案摘要卡标题行。 */
export const PL_STREAM_TITLE_CLASS = 'pl-stream-title flex items-center gap-[7px] text-[length:var(--text-sm)] font-[550] text-ink [&_svg]:text-status-active [&_svg]:flex-none';

/** 对话流提案摘要卡路径与状态副行。 */
export const PL_STREAM_SUB_CLASS = cn(
  'pl-stream-sub font-normal text-[11.5px] leading-[1.3] [font-family:var(--stream-mono,var(--font-mono))]',
  'text-ink-secondary overflow-hidden text-ellipsis whitespace-nowrap',
);

/** 对话流提案摘要卡查看按钮。 */
export const PL_STREAM_BTN_CLASS = cn(
  'pl-stream-btn flex-none min-h-[28px] px-[12px] rounded-full bg-selected text-ink',
  'text-[length:var(--text-xs)] font-[550] hover:bg-[color-mix(in_srgb,var(--prism-violet)_22%,var(--surface-selected))]',
);

/** 会话概览内计划入口行。 */
export const PL_SUMMARY_CLASS = cn(
  'pl-summary flex items-center gap-[8px] w-full min-w-0 min-h-[34px] py-[4px] px-[8px] rounded-sm',
  'text-ink [font:inherit] text-start hover:bg-hover [&>svg]:flex-none [&>svg]:text-status-active',
  '[&_small]:text-ink-secondary [&_small]:text-[length:var(--text-xs)] [&_small]:whitespace-nowrap',
);

/** 会话概览计划标题单行截断文本。 */
export const PL_SUMMARY_LABEL_CLASS = 'pl-summary-label flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap';
