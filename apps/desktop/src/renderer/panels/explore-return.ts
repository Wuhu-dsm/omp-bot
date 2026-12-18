/** 捕获未贴底的阅读锚点，贴底则由对话流继续跟随真实末项。 */
function preserveScroll() {
  const area = document.querySelector<HTMLElement>('#mainStage .stream-scroll');
  if (!area || area.scrollHeight - area.scrollTop - area.clientHeight <= 5) return;
  const offset = area.scrollTop;
  const top = area.getBoundingClientRect().top;
  let anchor = '';
  let delta = 0;
  for (const turn of area.querySelectorAll<HTMLElement>('[data-turn]')) {
    const rect = turn.getBoundingClientRect();
    if (rect.bottom <= top) continue;
    anchor = turn.dataset.turn!;
    delta = rect.top - top;
    break;
  }
  return () => {
    if (!area.isConnected) return;
    const turn = anchor && area.querySelector(`[data-turn="${CSS.escape(anchor)}"]`);
    const next = turn ? area.scrollTop + turn.getBoundingClientRect().top - area.getBoundingClientRect().top - delta : offset;
    if (Math.abs(area.scrollTop - next) > 0.5) area.scrollTop = next;
  };
}

/** 保留光标方向与正文选区；原节点未卸载时可在原生对话框关闭后归还。 */
export function preserveReadingView(origin: HTMLElement | null): () => void {
  const restoreScroll = preserveScroll();
  const field = origin instanceof HTMLTextAreaElement || origin instanceof HTMLInputElement ? origin : null;
  const start = field?.selectionStart;
  const end = field?.selectionEnd;
  const direction = field?.selectionDirection;
  const selection = document.getSelection();
  const range = selection?.isCollapsed === false ? selection : undefined;
  const anchorNode = range?.anchorNode, focusNode = range?.focusNode;
  const anchorOffset = range?.anchorOffset ?? 0, focusOffset = range?.focusOffset ?? 0;
  return () => {
    if (field?.isConnected && field === document.activeElement && start != null && end != null) {
      field.setSelectionRange(start, end, direction ?? undefined);
    } else if (anchorNode?.isConnected && focusNode?.isConnected) {
      // 流式正文可能延长或缩短同一文本节点，但选区不得越过该节点边界。
      const limit = (node: Node, offset: number) => Math.min(offset, node instanceof CharacterData ? node.length : node.childNodes.length);
      selection?.setBaseAndExtent(anchorNode, limit(anchorNode, anchorOffset), focusNode, limit(focusNode, focusOffset));
    }
    restoreScroll?.();
  };
}
