/** 工作区文件抽屉的 Tailwind 样式。 */
import { cn } from '../lib/cn';

/** 文件抽屉外壳，尺寸与其他右栏一致。 */
export const FILE_DRAWER_CLASS = cn(
  'sa-workspace-drawer flex flex-col flex-[0_0_clamp(400px,46%,640px)] min-h-0 min-w-0 bg-canvas text-ink',
  'border-l border-hairline z-[3]',
  '[.sa-workspace[data-workspace-layout="narrow"]>&]:absolute [.sa-workspace[data-workspace-layout="narrow"]>&]:inset-0',
  'data-[expanded=true]:absolute data-[expanded=true]:inset-0 data-[expanded=true]:w-auto data-[expanded=true]:border-l-0',
);

/** 文件抽屉顶栏。 */
export const FILE_HEADER_CLASS = 'flex items-center gap-2 h-10 px-3 border-b border-hairline [&_h2]:m-0 [&_h2]:text-[14px] [&_h2]:font-semibold [&_h2]:flex-1';

/** 顶栏图标按钮。 */
export const FILE_ICON_CLASS = 'inline-grid place-items-center w-7 h-7 rounded-md text-ink-secondary hover:bg-hover';

/** 树与预览并排。 */
export const FILE_BODY_CLASS = 'flex flex-1 min-h-0';

/** 右侧目录树。 */
export const FILE_TREE_CLASS = 'order-2 flex flex-col w-[42%] min-w-0 overflow-auto border-l border-hairline p-2 text-[13px] [&_p]:m-0 [&_p]:truncate [&_p]:text-ink-secondary [&_p]:mb-2';

/** 目录或文件行。 */
export const FILE_ROW_CLASS = 'flex items-center gap-1.5 w-full min-h-8 px-1.5 rounded-md text-left hover:bg-hover [&_span]:truncate [&_span]:flex-1';

/** 文本预览区。 */
export const FILE_TEXT_CLASS = 'order-1 flex flex-1 min-w-0 items-center justify-center overflow-auto p-3 text-[12.5px] [&_pre]:m-0 [&_pre]:w-full [&_pre]:self-start [&_pre]:whitespace-pre-wrap [&_pre]:break-words';

/** 未选择文件时的中部提示。 */
export const FILE_EMPTY_CLASS = 'm-0 px-4 py-2 rounded-full border border-hairline text-ink-secondary';