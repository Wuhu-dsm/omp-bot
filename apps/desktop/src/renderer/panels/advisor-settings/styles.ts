/** 顾问设置沿用协作弹窗的排版，事实与草稿用发丝分隔。 */
import { cn } from '../../lib/cn';
import { AGENT_CATALOG_ROW, AGENT_SETTINGS_SURFACE, AGENT_TAB_GROUP } from '../agent-settings/styles';

export const ROOT = cn(AGENT_SETTINGS_SURFACE, 'flex flex-col');
export const SCOPE_TABS = cn(AGENT_TAB_GROUP, 'shrink-0');
export const HEADER = 'flex-none grid gap-3 border-b border-hairline px-5 py-4 max-[540px]:gap-2 max-[540px]:px-3 max-[540px]:py-3';
export const HEADER_TITLE = 'flex items-center gap-2 pr-9 text-xl font-semibold';
export const SWITCH_ROW = 'flex items-start justify-between gap-3 rounded-xl border border-hairline bg-[color-mix(in_srgb,var(--surface-chrome)_28%,transparent)] px-3 py-2.5';
export const SWITCH_STATUS = 'mt-1 flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums';
export const BODY = cn(
  'grid min-h-0 flex-1 grid-cols-[clamp(224px,28%,288px)_minmax(0,1fr)]',
  'max-[680px]:block max-[680px]:overflow-auto max-[680px]:overscroll-contain',
);
export const RAIL = cn(
  'flex min-h-0 min-w-0 flex-col gap-2 border-r border-hairline bg-transparent p-3',
  'max-[680px]:border-r-0 max-[680px]:border-b',
);
export const DIRECTORY_TOOLS = 'flex gap-2';
export const ROSTER = cn('min-h-0 flex-1 space-y-0.5 overflow-auto overscroll-contain', 'max-[680px]:max-h-36');
export const ROSTER_ROW = cn(AGENT_CATALOG_ROW, 'pl-2.5');
export const DETAILS = cn(
  'min-w-0 overflow-auto overscroll-contain px-[clamp(16px,3vw,36px)] py-4 [overflow-wrap:anywhere]',
  'max-[680px]:overflow-visible',
);
export const FORM_FIELDS = 'grid min-w-0 content-start gap-4 p-0 disabled:opacity-65';
export const SECTION_HEADER = 'flex min-w-0 flex-wrap items-center justify-between gap-2';
export const CONTROL_PAIR = 'grid grid-cols-2 items-start gap-3 max-[460px]:grid-cols-1';
export const CONTROL_HINT = 'agent-setting-note col-span-full';
export const TOOL_GROUP = 'grid gap-2 border-0 p-0';
export const TOOL_LIST = 'grid max-h-40 grid-cols-2 gap-x-2 gap-y-1 overflow-auto overscroll-contain max-[440px]:grid-cols-1';
export const TOOL_OPTION = 'flex min-w-0 items-start gap-2 py-1 text-sm [overflow-wrap:anywhere] [&>input]:mt-1';
export const FACTS = 'mt-5 space-y-2 border-t border-hairline pt-3 text-sm';
export const FACT_ROW = 'flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5';
export const FOOTER = cn(
  'flex flex-none flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-hairline bg-transparent px-5 py-2.5',
  'max-[540px]:px-3',
);
export const FEEDBACK = 'min-w-0 flex-1 text-sm [overflow-wrap:anywhere] [&_[role=alert]]:text-status-error';
export const DIALOG_FORM = 'grid min-h-0 grid-rows-[minmax(0,1fr)_auto] max-h-[min(540px,calc(100dvh-145px))]';
