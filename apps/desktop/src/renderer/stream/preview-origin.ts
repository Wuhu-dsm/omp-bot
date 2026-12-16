import type { Preview } from '../model';
import { useWorkbench } from '../store';

let origin: { snapshot: Preview['snapshot']; anchor: HTMLButtonElement; turn: HTMLElement | null } | undefined;

/** 记录打开预览的行，关闭后优先回到原控件而非窗口顶部。 */
export function openToolPreview(preview: Preview, anchor: HTMLButtonElement) {
  origin = { snapshot: preview.snapshot, anchor, turn: anchor.closest('.stream-turn') };
  useWorkbench.getState().inspect(preview);
}

/** 搜索进入预览时没有原始工具按钮，允许预览接管焦点。 */
export function hasPreviewOrigin(snapshot: Preview['snapshot']) {
  return origin?.snapshot === snapshot && origin.anchor.isConnected;
}

/** 会话切换或搜索接管预览时，释放旧工具行。 */
export function forgetPreviewOrigin(snapshot: Preview['snapshot']) {
  if (origin?.snapshot === snapshot) origin = undefined;
}

/** 工具已被折叠时回到整轮用时；会话仍在原位时才恢复对话焦点。 */
export function restorePreviewFocus(snapshot: Preview['snapshot'], panel: HTMLElement) {
  const previous = origin;
  origin = undefined;
  const reader = panel.parentElement?.querySelector<HTMLElement>('.stream-scroll');
  const target = previous?.snapshot === snapshot && previous.anchor.isConnected
    ? (!previous.anchor.closest('[inert]') && !previous.anchor.disabled ? previous.anchor
      : previous.turn?.querySelector<HTMLElement>('.stream-duration, .stream-toggle')) : undefined;
  if (target) {
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } else reader?.focus({ preventScroll: true });
}
