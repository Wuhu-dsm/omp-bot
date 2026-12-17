/** 用户气泡超限高度检测与点击外部自动缩回控制逻辑。 */

/** 单次测量得到的气泡溢出状态与折叠高度基准。 */
export interface BubbleOverflowMeasurement {
  /** 正文是否超出最高限高。 */ overflowing: boolean;
  /** 折叠态实测高度基准（像素），供展开后窗口尺寸变化时复核。 */ collapsedHeight: number | null;
}

/** 判定气泡内容是否超过最高高度限制（1px 容差避免亚像素抖动）。 */
export function measureBubbleOverflow(
  el: Pick<HTMLElement, 'scrollHeight' | 'clientHeight'>,
  expanded: boolean,
  collapsedHeight: number | null,
): BubbleOverflowMeasurement {
  if (!expanded) {
    const overflowing = el.scrollHeight > el.clientHeight + 1;
    return { overflowing, collapsedHeight: overflowing ? el.clientHeight : null };
  }
  if (collapsedHeight === null) return { overflowing: false, collapsedHeight: null };
  const overflowing = el.scrollHeight > collapsedHeight + 1;
  return { overflowing, collapsedHeight: overflowing ? collapsedHeight : null };
}

/** 当前窗口是否存在非空文字选区（拖动选中气泡内文字时不触发折叠切换）。 */
export function hasSelectedText(
  win: Pick<Window, 'getSelection'> | undefined = typeof window === 'undefined' ? undefined : window,
): boolean {
  const selection = win?.getSelection?.();
  return Boolean(selection && selection.toString().length > 0);
}

/** 节点包含判定所需的最小接口。 */
interface Containable {
  /** 判断目标节点是否位于当前子树内。 */ contains(node: Node | null): boolean;
}

/** 外部点击自动收起监听器配置。 */
export interface OutsideCollapseOptions {
  /** 绑定全局事件的文档对象。 */ doc: Pick<Document, 'addEventListener' | 'removeEventListener'>;
  /** 返回当前用户气泡节点。 */ bubble: () => Containable | null;
  /** 返回当前气泡下方的操作栏节点（复制/编辑按钮）。 */ actions: () => Containable | null;
  /** 点击外部区域或按 Esc 时触发收起。 */ onCollapse: () => void;
}

/** 展开态监听文档点击与按键：点击气泡及操作栏外部时自动缩回折叠态，保护气泡内拖选文字。 */
export function bindOutsideCollapse({ doc, bubble, actions, onCollapse }: OutsideCollapseOptions): () => void {
  let downInside = false;

  const onMouseDown = (event: Event) => {
    const target = event.target as Node | null;
    downInside = Boolean(bubble()?.contains(target));
  };

  const onClick = (event: Event) => {
    if (downInside) {
      downInside = false;
      return;
    }
    const target = event.target as Node | null;
    if (bubble()?.contains(target) || actions()?.contains(target)) return;
    onCollapse();
  };

  const onKeyDown = (event: Event) => {
    if ((event as KeyboardEvent).key === 'Escape') onCollapse();
  };

  doc.addEventListener('mousedown', onMouseDown, true);
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('keydown', onKeyDown);
  return () => {
    doc.removeEventListener('mousedown', onMouseDown, true);
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('keydown', onKeyDown);
  };
}
