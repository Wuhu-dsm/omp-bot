/** 供应商设置与模型目录面板共用 Tailwind CSS v4 样式常量。 */
import { cn } from '../lib/cn';

/** 供应商与模型目录页根容器（命名容器 `provider-settings`）。 */
export const PROVIDER_SETTINGS = cn(
  'provider-settings @container/provider-settings flex-1 min-w-0 min-h-0 flex flex-col',
  '[&_code]:text-[var(--ink-secondary)] [&_code]:font-mono [&_code]:font-normal',
  '[&_code]:text-[length:var(--text-xs)] [&_code]:leading-[1.4] [&_code]:select-text',
);

/** 面板页头。 */
export const PROVIDER_HEADER = cn(
  'provider-header flex justify-between items-center gap-y-[8px] gap-x-[16px] flex-wrap',
  'pt-[20px] pr-[60px] pb-[14px] pl-[24px]',
  '[@container_provider-settings_(max-width:590px)]:py-[12px] [@container_provider-settings_(max-width:590px)]:ps-[12px]',
  '[@media(max-width:720px)]:px-[12px]',
);

/** 面板主标题。 */
export const PROVIDER_HEADER_TITLE = 'text-[22px] leading-[1.4] font-semibold [@media(max-width:720px)]:text-[19px]';

/** 页头或表单底部按钮组。 */
export const PROVIDER_ACTIONS = 'provider-actions flex items-center flex-wrap gap-[8px]';

const PROVIDER_BUTTON_CORE = cn(
  'provider-button inline-flex items-center justify-center gap-[6px] flex-none min-h-[30px]',
  'border rounded-md leading-[1.35] whitespace-nowrap',
  'enabled:hover:bg-[var(--surface-hover)]',
  'data-[primary=true]:text-[var(--settings-accent)]',
  'data-[primary=true]:bg-[color-mix(in_srgb,var(--settings-accent)_8%,var(--surface-popover))]',
  'data-[primary=true]:enabled:hover:bg-[color-mix(in_srgb,var(--settings-accent)_14%,var(--surface-popover))]',
  'data-[danger=true]:text-[var(--status-error)]',
  '[&:is(:disabled,[aria-disabled=true])]:opacity-60 [&:is(:disabled,[aria-disabled=true])]:cursor-default',
);

/** 标准操作按钮。 */
export const PROVIDER_BUTTON = cn(
  PROVIDER_BUTTON_CORE,
  'py-[4px] px-[9px] border-[var(--border-control)] text-[var(--ink-primary)] text-[length:var(--text-sm)]',
);

/** 弱化次级按钮（如“恢复自动”）。 */
export const PROVIDER_BUTTON_SUBTLE = cn(
  PROVIDER_BUTTON_CORE,
  'provider-button-subtle py-[4px] px-[9px] text-[var(--ink-secondary)] border-[var(--border-hairline)] text-[length:var(--text-xs)]',
);

/** 子页返回按钮。 */
export const PROVIDER_BACK_BUTTON = cn(
  PROVIDER_BUTTON_CORE,
  'provider-back py-[4px] ps-[6px] pe-[9px] border-[var(--border-control)] text-[var(--ink-primary)] text-[length:var(--text-sm)]',
);

/** 顶部状态/错误提示框。 */
export const PROVIDER_NOTICES = cn(
  'provider-notices max-h-[25%] overflow-auto mt-0 mx-[24px] mb-[12px] py-[8px] px-[12px]',
  'border border-[var(--border-control)] rounded-md text-[length:var(--text-sm)] [overflow-wrap:anywhere]',
  '[&_p+p]:mt-[4px] [&_[data-error=true]]:text-[var(--status-error)]',
  '[@container_provider-settings_(max-width:590px)]:mx-[12px]',
);

/** 可滚动内容主体。 */
export const PROVIDER_BODY = cn(
  'provider-body flex-1 min-h-0 min-w-0 pt-0 px-[24px] pb-[20px] overflow-auto overscroll-contain [scroll-padding-block:4px]',
  '[@container_provider-settings_(max-width:590px)]:px-[12px]',
);

/** 分区容器。 */
export const PROVIDER_SECTION = 'provider-section grid gap-[8px]';

/** 分区标题栏。 */
export const PROVIDER_SECTION_HEADING = 'provider-section-heading flex items-center justify-between gap-[8px]';

/** 子页面标题栏。 */
export const PROVIDER_PAGE_HEADING = 'provider-page-heading flex items-center gap-[8px] mb-[12px]';

/** 分区标题文本。 */
export const PROVIDER_SECTION_TITLE = 'text-[length:var(--text-md)] font-semibold';

/** 子页面单行省略标题。 */
export const PROVIDER_PAGE_TITLE = cn(
  PROVIDER_SECTION_TITLE,
  'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap',
);

/** 说明性辅助文案。 */
export const PROVIDER_NOTE = 'provider-note text-[var(--settings-note)] text-[length:var(--text-sm)] [overflow-wrap:anywhere]';

/** 读取/空态状态栏。 */
export const PROVIDER_READ_STATUS = cn(
  'provider-read-status text-[var(--settings-note)] text-[length:var(--text-sm)] [overflow-wrap:anywhere] my-[10px] mx-0',
  '[&_button]:ms-[8px]',
);

/** 模型可用性状态标记。 */
export const PROVIDER_MODEL_STATUS = cn(
  'provider-model-status flex-none text-[var(--settings-note)] text-[length:var(--text-xs)] whitespace-nowrap',
  'data-[stale=true]:italic',
);

/** 搜索输入框外壳。 */
export const PROVIDER_SEARCH = cn(
  'provider-search flex items-center gap-[8px] min-w-0 min-h-[34px] pt-0 pr-[8px] pb-0 pl-[10px]',
  'border border-[var(--border-hairline)] rounded-[8px] text-[var(--settings-note)] bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)]',
  'focus-within:border-[var(--settings-accent)] focus-within:bg-[color-mix(in_srgb,var(--surface-popover)_48%,transparent)]',
);

/** 搜索框内输入元素。 */
export const PROVIDER_SEARCH_INPUT = cn(
  'flex-1 min-w-0 min-h-[32px] text-[var(--ink-primary)] text-[length:var(--text-sm)]',
  'focus:outline-none placeholder:text-[var(--ink-muted)]',
);

/** 搜索框清除按钮。 */
export const PROVIDER_SEARCH_CLEAR = 'grid place-items-center w-[24px] h-[24px] rounded-[8px] hover:bg-[var(--surface-hover)]';

/** 供应商/登录方式菜单列表。 */
export const PROVIDER_MENU = 'provider-menu m-0 p-0 list-none mt-[8px] [&>li+li]:border-t [&>li+li]:border-[var(--border-hairline)]';

/** 供应商/登录方式单行按钮。 */
export const PROVIDER_OPTION = cn(
  'provider-option flex items-center gap-[8px] min-h-[36px] w-full py-[5px] px-[8px] rounded-md text-start',
  '[&:not([aria-disabled=true])]:hover:bg-[var(--surface-hover)]',
  'focus-visible:outline-1 focus-visible:outline-[var(--settings-accent)] focus-visible:-outline-offset-1 focus-visible:bg-[var(--surface-selected)]',
  'aria-disabled:text-[var(--settings-note)] aria-disabled:cursor-default',
  '[&>strong]:flex-1 [&>strong]:text-[length:var(--text-sm)] [&>strong]:font-medium [&>strong]:min-w-0 [&>strong]:overflow-hidden [&>strong]:text-ellipsis [&>strong]:whitespace-nowrap',
  '[&>svg]:flex-none [&>svg]:text-[var(--settings-note)]',
);

/** 供应商行的登录方式摘要。 */
export const PROVIDER_OPTION_METHOD = cn(
  'provider-option-method max-w-[40%] text-[var(--settings-note)] text-[length:var(--text-xs)]',
  'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap',
);

/** 已登录状态标签。 */
export const PROVIDER_SIGNED_IN = 'provider-signed-in flex-none text-[var(--settings-accent)] text-[length:var(--text-xs)] whitespace-nowrap';

/** 供应商头像容器。 */
export const PROVIDER_AVATAR = cn(
  'provider-avatar grid place-items-center flex-none w-[18px] h-[18px] text-[var(--ink-secondary)]',
  '[&>svg]:w-full [&>svg]:h-full [&>svg]:object-contain [&>svg]:[color-scheme:light]',
);

/** 供应商头像图片。 */
export const PROVIDER_AVATAR_IMG = 'w-full h-full object-contain [color-scheme:light] dark:[color-scheme:dark]';

/** 边框卡片外壳。 */
export const PROVIDER_BOX = 'provider-box border border-[var(--border-control)] rounded-md bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)]';

/** 卡片行列表容器。 */
export const PROVIDER_ROWS = cn(
  PROVIDER_BOX,
  'provider-rows m-0 p-0 list-none [&>li+li]:border-t [&>li+li]:border-[var(--border-hairline)]',
);

/** 卡片标准单行项。 */
export const PROVIDER_ROW_ITEM = 'flex gap-[8px] items-center py-[6px] px-[8px]';

/** 账号卡片行项（支持展开退出确认区）。 */
export const PROVIDER_ACCOUNT_ITEM = 'provider-account grid gap-[8px] items-center py-[6px] px-[8px]';

/** 行内双行文本区（主标题 + 代码标识）。 */
export const PROVIDER_ROW_TEXT = cn(
  'provider-row-text grid min-w-0 flex-1',
  '[&>strong]:text-[length:var(--text-sm)] [&>strong]:font-medium',
  '[&>strong]:min-w-0 [&>strong]:overflow-hidden [&>strong]:text-ellipsis [&>strong]:whitespace-nowrap',
  '[&>code]:min-w-0 [&>code]:overflow-hidden [&>code]:text-ellipsis [&>code]:whitespace-nowrap',
);

/** 账号行主体布局。 */
export const PROVIDER_ACCOUNT_ROW = cn(
  'provider-account-row flex items-center gap-[8px] min-w-0',
  '[&>span]:min-w-0 [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap',
);

/** 账号标识与徽标区域。 */
export const PROVIDER_ACCOUNT_MAIN = 'provider-account-main flex items-center gap-[6px] flex-1 min-w-0 [&>svg]:flex-none [&>svg]:text-[var(--ink-secondary)]';

/** 账号脱敏标签。 */
export const PROVIDER_ACCOUNT_LABEL = 'provider-account-label min-w-0 overflow-hidden text-ellipsis whitespace-nowrap';

/** 账号操作按钮组。 */
export const PROVIDER_ACCOUNT_ACTIONS = 'provider-account-actions flex items-center gap-[6px] flex-none';

const PROVIDER_BADGE_BASE = 'provider-badge inline-flex items-center flex-none py-[1px] px-[7px] rounded-full text-[length:var(--text-2xs)] font-medium leading-[1.5] whitespace-nowrap';

/** 套餐档位徽标。 */
export const PROVIDER_BADGE_PLAN = cn(PROVIDER_BADGE_BASE, 'provider-badge-plan text-[var(--ink-secondary)] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)]');

/** 当前优先账号徽标。 */
export const PROVIDER_BADGE_PREFERRED = cn(
  PROVIDER_BADGE_BASE,
  'provider-badge-preferred text-[var(--settings-accent)]',
  'bg-[color-mix(in_srgb,var(--settings-accent)_12%,transparent)]',
  'border border-[color-mix(in_srgb,var(--settings-accent)_26%,transparent)]',
);

/** 退出账号二次确认框。 */
export const PROVIDER_LOGOUT_CONFIRM = 'provider-logout-confirm grid gap-[8px] p-[10px] rounded-[10px] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] [overflow-wrap:anywhere]';

/** 原生登录流程卡片。 */
export const PROVIDER_LOGIN = cn(PROVIDER_BOX, 'provider-login grid gap-[8px] p-[12px] justify-items-start');

/** 登录步骤提示消息。 */
export const PROVIDER_MESSAGE = 'provider-message whitespace-pre-line [overflow-wrap:anywhere]';

/** 设备授权码展示行。 */
export const PROVIDER_CODE = cn(
  'provider-code flex items-baseline flex-wrap gap-[8px] text-[var(--ink-secondary)]',
  '[&_code]:py-[2px] [&_code]:px-[6px] [&_code]:rounded-[6px] [&_code]:bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)]',
);

/** 登录交互问答表单。 */
export const PROVIDER_QUESTION = 'provider-question grid w-full gap-[8px] justify-items-start';

/** 登录问答选项组。 */
export const PROVIDER_QUESTION_FIELDSET = 'grid gap-[4px] min-w-0 w-full border-0 m-0 p-0';

/** 登录问答标题。 */
export const PROVIDER_QUESTION_LEGEND = 'mb-[6px]';

/** 登录问答单选项。 */
export const PROVIDER_CHOICE = cn(
  'provider-choice flex gap-[8px] min-w-0 [overflow-wrap:anywhere] items-center',
  'py-[5px] px-[8px] rounded-[9px] border border-[var(--border-hairline)]',
  'bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)]',
  'has-[input:checked]:bg-[var(--surface-selected)]',
);

/** 登录问答单选框。 */
export const PROVIDER_CHOICE_INPUT = 'accent-[var(--settings-accent)]';

/** 登录问答文本输入容器。 */
export const PROVIDER_FIELD = 'provider-field flex flex-col gap-[8px] min-w-0 [overflow-wrap:anywhere] w-full';

/** 登录问答文本输入框。 */
export const PROVIDER_FIELD_INPUT = 'w-full py-[5px] px-[8px] border border-[var(--border-control)] rounded-[8px] bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)]';

/** 模型目录筛选栏。 */
export const MODEL_CATALOG_FILTERS = cn(
  'model-catalog-filters grid grid-cols-[minmax(0,1fr)_repeat(2,minmax(0,auto))] gap-[8px]',
  '[@container_provider-settings_(max-width:480px)]:grid-cols-[repeat(2,minmax(0,1fr))]',
  '[@container_provider-settings_(max-width:480px)]:[&_.provider-search]:col-span-full',
);

/** 模型目录筛选下拉框。 */
export const MODEL_CATALOG_SELECT = cn(
  PROVIDER_BUTTON,
  'max-w-[164px] bg-[color-mix(in_srgb,var(--surface-popover)_36%,transparent)] [color-scheme:light] dark:[color-scheme:dark]',
  '[@container_provider-settings_(max-width:480px)]:max-w-none [@container_provider-settings_(max-width:480px)]:min-w-0',
);

/** 单个供应商的模型分区。 */
export const MODEL_CATALOG_SECTION = 'model-catalog-section mt-[10px]';

/** 供应商模型分组标题栏。 */
export const MODEL_CATALOG_HEADING = cn(
  'model-catalog-heading flex items-center gap-[6px] py-[5px] px-0 border-b border-[var(--border-hairline)]',
  '[&:has(+ul)]:border-b-0',
);

/** 供应商模型分组标题。 */
export const MODEL_CATALOG_HEADING_TITLE = cn(PROVIDER_PAGE_TITLE, 'flex-1');

/** 供应商状态或模型类型标签。 */
export const PROVIDER_TAG = cn(
  'provider-tag flex-none text-[var(--ink-secondary)] text-[length:var(--text-xs)] whitespace-nowrap',
  'data-[provider-state=failed]:text-[var(--status-error)]',
);

/** 扩展插件列表容器。 */
export const PROVIDER_PLUGINS = cn(PROVIDER_ROWS, 'provider-plugins mt-[8px]');
