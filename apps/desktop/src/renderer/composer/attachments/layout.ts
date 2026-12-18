/** 单行附件的翻页位置与正文粘贴规则，独立于 DOM。 */

interface AttachmentPage {
  /** 上一页的滚动位置，已在起点时没有。 */ back: number | null;
  /** 下一页的滚动位置，已在终点时没有。 */ next: number | null;
}

export interface SelectionEdit {
  /** 替换选区后的正文。 */ text: string;
  /** 插入后收起到末尾的选区。 */ selection: [number, number, 'none'];
}

/** 仅在还存在可见内容的方向提供下一页；容忍缩放造成的亚像素位置。 */
export function attachmentPage(left: number, width: number, contentWidth: number): AttachmentPage {
  const end = Math.max(0, contentWidth - width);
  return {
    back: left > 0.5 ? Math.max(0, left - width) : null,
    next: end - left > 0.5 ? Math.min(end, left + width) : null,
  };
}

/** 超出任一门槛先折叠；达到原生行数设置再主动提供处理选项。 */
export function pastePresentation(text: string, threshold = 100): 'text' | 'fold' | 'offer' {
  let lines = 1;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit === 10 || (unit === 13 && text.charCodeAt(i + 1) !== 10)) lines++;
    if (lines >= threshold && (lines > 10 || text.length > 1000)) return 'offer';
  }
  return lines > 10 || text.length > 1000 ? 'fold' : 'text';
}

/** 粘贴事件捕获的光标，与异步返回时的当前光标。 */
export interface PastePoint {
  /** 当时的正文。 */ text: string;
  /** 选区起点。 */ start: number;
  /** 选区终点。 */ end: number;
}

/** 迟到的粘贴落在当前光标。正文已变也不中止，图片和文本都继续插入。 */
export function pasteAnchor(captured: PastePoint, live: PastePoint | undefined): PastePoint {
  return live ?? captured;
}

/** 与原生 textarea 一样使用 UTF-16 选区索引，插入后折叠至末尾。 */
export function replaceSelection(text: string, start: number, end: number, insert: string): SelectionEdit {
  const caret = start + insert.length;
  return { text: text.slice(0, start) + insert + text.slice(end), selection: [caret, caret, 'none'] };
}
