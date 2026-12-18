/** 单行附件的翻页位置与正文粘贴规则，独立于 DOM。 */

interface AttachmentPage {
  /** 上一页的滚动位置，已在起点时没有。 */ back: number | null;
  /** 下一页的滚动位置，已在终点时没有。 */ next: number | null;
}

/** 仅在还存在可见内容的方向提供下一页；容忍缩放造成的亚像素位置。 */
export function attachmentPage(left: number, width: number, contentWidth: number): AttachmentPage {
  const end = Math.max(0, contentWidth - width);
  return {
    back: left > 0.5 ? Math.max(0, left - width) : null,
    next: end - left > 0.5 ? Math.min(end, left + width) : null,
  };
}

/** 超出任一门槛先折叠；仅在达到原生正行数阈值时自动打开处理菜单。 */
export function pastePresentation(text: string, threshold = 100): 'text' | 'fold' | 'offer' {
  const opensMenu = threshold > 0;
  const long = text.length > 1000;
  let lines = 1;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit === 10 || (unit === 13 && text.charCodeAt(i + 1) !== 10)) lines++;
    if (lines > 10 || long) {
      if (!opensMenu) return 'fold';
      if (lines >= threshold) return 'offer';
    }
  }
  return lines > 10 || long ? 'fold' : 'text';
}

