/** 审阅与文件预览共用抽屉的 Esc；关闭生效、主区解除 inert 后才归焦。 */
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { forgetPreviewOrigin, restorePreviewFocus } from '../stream/preview-origin';
import type { RightDrawerTab } from './model';

/** 返回本轮审阅的发起控件引用；预览沿用工具行记录的原始位置。 */
export function useDrawerFocus(root: RefObject<HTMLElement | null>, chatId: string, tab?: RightDrawerTab) {
  const reviewOpener = useRef<HTMLElement | undefined>(undefined);
  const previous = useRef<RightDrawerTab | undefined>(undefined);
  const owner = useRef(chatId);
  useLayoutEffect(() => {
    const last = previous.current;
    const sameChat = owner.current === chatId;
    previous.current = tab;
    owner.current = chatId;
    const workspace = root.current;
    if (!workspace) return;
    if (last?.kind === 'preview') {
      const snapshot = last.preview.snapshot;
      if (!tab && sameChat) restorePreviewFocus(snapshot, workspace);
      else if (!sameChat || tab?.kind !== 'preview' || tab.preview.snapshot !== snapshot) forgetPreviewOrigin(snapshot);
    }
    if (last?.kind === 'review' && (!sameChat || tab?.kind !== 'review')) {
      const source = reviewOpener.current;
      reviewOpener.current = undefined;
      if (!tab && sameChat && source && workspace.contains(source)) source.focus({ preventScroll: true });
    }
    if (!sameChat || (tab?.kind !== 'review' && tab?.kind !== 'preview')) return;
    const panel = workspace.querySelector<HTMLElement>('[data-right-drawer] [role=tabpanel]');
    if (!panel || panel.contains(document.activeElement)) return;
    (panel.querySelector<HTMLElement>('.pv-code, .pv-result[tabindex]') ?? panel).focus({ preventScroll: true });
  }, [root, chatId, tab]);
  return reviewOpener;
}
