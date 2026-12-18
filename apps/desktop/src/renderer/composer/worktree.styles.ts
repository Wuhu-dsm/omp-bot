/** 分支与工作树选择器及其清理确认面板的 Tailwind v4 静态样式集合。 */
import { cpHeadingClass, cpIconClass, cpMenuButtonClass } from './composer.styles';

/** 分支触发器内「· 新工作树」状态附加文案。 */
export const wtTriggerNoteClass = 'worktree-trigger-note flex-none -ms-[3px] text-ink-secondary text-sm';

/** 工作树选择浮层容器扩展样式（入场动画与滚动隔离）。 */
export const wtPickerPanelClass = [
  'cp-worktree-picker box-border w-[min(318px,calc(100vw_-_20px))] max-h-[min(72vh,480px)] overflow-auto overscroll-contain [scrollbar-width:thin]',
  '[transform-origin:var(--radix-popover-content-transform-origin)]',
  'data-[state=open]:animate-[worktree-picker-in_.15s_cubic-bezier(.2,.75,.35,1)_both] motion-reduce:data-[state=open]:animate-none',
  'data-[side=bottom]:[--worktree-entry-offset:-4px]',
].join(' ');

/** 菜单主体包裹容器，在分支浮层中保持非压缩。 */
export const wtMenuBodyClass = 'worktree-menu-body flex-none';

/** 工作树浮层内 32px 最小高度分组标题。 */
export const wtHeadingClass = `${cpHeadingClass} min-h-[32px]`;

/** 工作树浮层内紫色勾选图标。 */
export const wtTickIconClass = 'cp-icon cp-tick flex-none w-[16px] h-[16px] align-middle text-prism-violet';

/** 分支引用列表（窄高视口时合并为单层滚动）。 */
export const wtRefsListClass = [
  'cp-list cp-refs min-h-0 overflow-y-auto overflow-x-hidden overscroll-auto [scrollbar-width:thin] max-h-[272px]',
  '[@media(max-height:520px)]:min-h-[68px]',
  '[@media(max-height:620px)]:min-h-0 [@media(max-height:620px)]:max-h-none [@media(max-height:620px)]:overflow-visible',
].join(' ');

/** 已有工作树列表（窄高视口时合并为单层滚动）。 */
export const wtTreesListClass = [
  'cp-list cp-trees min-h-0 overflow-y-auto overflow-x-hidden overscroll-auto [scrollbar-width:thin] max-h-[170px]',
  '[@media(max-height:520px)]:min-h-[68px]',
  '[@media(max-height:620px)]:min-h-0 [@media(max-height:620px)]:max-h-none [@media(max-height:620px)]:overflow-visible',
].join(' ');

/** 工作树浮层内分支选择行按钮。 */
export const wtBranchBtnClass = `${cpMenuButtonClass} enabled:focus-visible:outline-prism-violet`;

/** 「使用新工作树」复选行按钮。 */
export const wtNewOptionBtnClass = `${cpMenuButtonClass} worktree-new-option group/wt-new py-[7px] enabled:focus-visible:outline-prism-violet aria-checked:text-ink`;

/** 「使用新工作树」多行说明文案。 */
export const wtNewOptionNoteClass = 'block text-sm text-[var(--cp-muted)] whitespace-normal [overflow-wrap:anywhere]';

/** 新工作树 15x15 自定义复选框。 */
export const wtCheckboxClass = [
  'worktree-checkbox grid flex-none place-items-center w-[15px] h-[15px]',
  'border border-[color-mix(in_srgb,var(--ink-secondary)_62%,transparent)] rounded-[4px]',
  'transition-[color,border-color,background-color] duration-[120ms]',
  'group-aria-checked/wt-new:border-prism-violet group-aria-checked/wt-new:bg-[color-mix(in_srgb,var(--prism-violet)_17%,transparent)] group-aria-checked/wt-new:text-prism-violet',
  '[&_svg]:w-[12px] [&_svg]:h-[12px] [&_svg]:[stroke-width:2.6]',
].join(' ');

/** 已有工作树单行包装容器，悬停或获焦时显露清理键。 */
export const wtRowClass = 'worktree-row group/wt-row relative rounded-[9px] hover:bg-hover focus-within:bg-hover';

/** 打开已有工作树主按钮，存在清理键时右侧预留 42px。 */
export const wtOpenBtnClass = `${cpMenuButtonClass} worktree-open enabled:focus-visible:outline-prism-violet group-has-[.worktree-clean]/wt-row:pe-[42px]`;

/** 已有工作树路径单行省略说明。 */
export const wtOpenPathClass = 'block text-sm text-[var(--cp-muted)] overflow-hidden text-ellipsis';

/** 受管工作树行尾清理按钮（精准指针设备默认隐藏，悬停/聚焦显露）。 */
export const wtCleanBtnClass = [
  'worktree-clean absolute top-1/2 right-[6px] -translate-y-1/2 grid place-items-center',
  'w-[30px] min-h-[30px] p-0 rounded-[8px] text-ink-secondary',
  'transition-[opacity,background-color,color] duration-[120ms]',
  'hover:text-status-error hover:bg-control focus-visible:text-status-error focus-visible:bg-control',
  'focus-visible:outline-1 focus-visible:outline-prism-violet focus-visible:-outline-offset-1',
  'disabled:opacity-[0.57] disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-ink-secondary',
  'group-[:not(:hover):not(:focus-within)]/wt-row:[@media(hover:hover)_and_(pointer:fine)]:opacity-0',
].join(' ');

/** 清理工作树确认视图容器。 */
export const wtRemoveClass =
  'worktree-remove pt-[8px] px-[8px] pb-[6px] animate-[worktree-picker-in_.13s_ease-out_both] motion-reduce:animate-none';

/** 清理确认顶部图标与标题区。 */
export const wtRemoveHeadingClass = 'worktree-remove-heading flex gap-[10px] items-center';

/** 清理确认 34x34 警示图标底块。 */
export const wtRemoveMarkClass =
  'worktree-remove-mark grid flex-none place-items-center w-[34px] h-[34px] text-status-error bg-[color-mix(in_srgb,var(--status-error)_11%,var(--surface-popover))] rounded-[8px]';

/** 清理确认标题。 */
export const wtRemoveTitleClass = 'm-0 [font-size:var(--cp-font)] font-semibold';

/** 清理确认说明段落。 */
export const wtRemoveDescClass = 'm-0 text-ink-secondary text-sm';

/** 清理目标分支与目录键值列表（子元素样式托管于父级以保持 `<dd>` 纯净标签）。 */
export const wtRemoveTargetClass = [
  'worktree-remove-target grid grid-cols-[max-content_minmax(0,1fr)] gap-y-[4px] gap-x-[10px]',
  'my-[12px] py-[8px] px-[10px] border border-hairline rounded-[10px] bg-[color-mix(in_srgb,var(--surface-chrome)_32%,transparent)] text-sm',
  '[&_dt]:text-ink-secondary [&_dd]:m-0 [&_dd]:font-mono [&_dd]:[overflow-wrap:anywhere]',
].join(' ');

/** 清理确认操作按钮行（托管禁用态样式，保持按钮属性干净）。 */
export const wtRemoveActionsClass =
  'worktree-remove-actions flex flex-wrap justify-end gap-[8px] [&_button:disabled]:opacity-[0.57] [&_button:disabled]:cursor-default';

/** 取消清理按钮。 */
export const wtRemoveCancelBtnClass = [
  'flex items-center justify-center gap-[9px] w-auto min-h-[32px] py-[6px] px-[10px] rounded-[9px]',
  'border border-border-control text-ink bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] transition-[color,background-color] duration-[100ms]',
  'enabled:hover:bg-control-hover enabled:focus-visible:outline-1 enabled:focus-visible:outline-prism-violet enabled:focus-visible:-outline-offset-1',
].join(' ');

/** 确认清理危险操作按钮。 */
export const wtRemoveConfirmBtnClass = [
  'flex items-center justify-center gap-[9px] w-auto min-h-[32px] py-[6px] px-[10px] rounded-[9px]',
  'border border-[color-mix(in_srgb,var(--status-error)_38%,var(--border-control))]',
  'text-status-error bg-[color-mix(in_srgb,var(--status-error)_9%,var(--surface-popover))]',
  'transition-[color,background-color] duration-[100ms]',
  'enabled:hover:bg-[color-mix(in_srgb,var(--status-error)_17%,var(--surface-popover))]',
  'enabled:focus-visible:outline-1 enabled:focus-visible:outline-prism-violet enabled:focus-visible:-outline-offset-1',
].join(' ');

/** 清理确认图标复用标准 16px 图标尺寸。 */
export const wtIconClass = cpIconClass;
