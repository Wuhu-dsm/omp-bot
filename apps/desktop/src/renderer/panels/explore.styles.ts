/** 全景操作贴边布置，避开画面中央及可命中的分岔。 */
import { cn } from '../lib/cn';

/** 透明原生模态覆盖整窗，场景留白由它接收指针。 */
export const EXPLORE_DIALOG_CLASS = cn(
  'fixed inset-0 m-0 size-full max-h-none max-w-none overflow-hidden border-0 bg-transparent p-0',
  'touch-none select-none backdrop:bg-transparent',
);

/** 深色底板在任一昼夜场景上都保持可辨识。 */
const CONTROL_SURFACE = 'rounded-md border border-white/30 bg-black/80 text-white';

/** 返回键和场景动作共用画面上的轻量控制表面。 */
export const EXPLORE_BUTTON_CLASS = cn(
  CONTROL_SURFACE,
  'pointer-events-auto inline-flex min-h-9 items-center justify-center gap-1.5 whitespace-nowrap px-3.5 text-sm font-medium sm:min-h-10',
  'hover:bg-black/95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white',
);

/** 左上角始终有明确的返回入口。 */
export const EXPLORE_RETURN_CLASS = 'absolute left-3 top-3 sm:left-5 sm:top-4';

/** 右上角保留原生窗口按钮，不占场景热区。 */
export const EXPLORE_WINDOWS_CLASS = cn(
  CONTROL_SURFACE,
  'absolute right-3 top-3 h-9 overflow-hidden [&_button]:text-white [&_button:not(.close):hover]:bg-white/15',
  '[&_button:focus-visible]:outline-2 [&_button:focus-visible]:-outline-offset-2',
);

/** 窄窗允许按钮换行，但行间空白仍可操作地景。 */
export const EXPLORE_ACTIONS_CLASS = 'pointer-events-none absolute inset-x-3 bottom-3 flex flex-wrap justify-center gap-2 sm:bottom-5';
