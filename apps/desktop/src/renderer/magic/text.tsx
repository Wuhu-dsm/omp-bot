/** 当前工作区的公开目录是所有原文装饰的唯一来源。 */
import { Fragment, useMemo, type ComponentProps, type ReactNode } from 'react';
import { useWorkbench } from '../store';
import { magicInk } from './ink';
import { PaintedTextarea } from './textarea';

/** 选区和焦点变化不会重新扫描同一份草稿。 */
function useMagicInk(text: string) {
  const catalog = useWorkbench(state => state.magicKeywords);
  return useMemo(() => magicInk(text, catalog), [text, catalog]);
}

/** 在消息中原位绘制命中的原词，不另建隐藏副本。 */
export function MagicText({ text }: { /** 可选择、复制和搜索的原文。 */ text: string }) {
  return useMagicInk(text) ?? text;
}

/** 为已有输入控件应用当前工作区的字形色谱。 */
export function MagicTextarea({ images, imagePrefix = 0, ...props }: Omit<ComponentProps<typeof PaintedTextarea>, 'ink' | 'keepPreviewOnSelection'> & {
  /** Real image intervals in the draft projection, never inferred from the displayed characters. */
  images?: readonly { from: number; to: number }[];
  imagePrefix?: number;
}) {
  const catalog = useWorkbench(state => state.magicKeywords);
  const { value } = props;
  const ink = useMemo(() => {
    if (!images?.length) return magicInk(value, catalog);
    const contents: ReactNode[] = [];
    let cursor = 0;
    for (const [index, { from, to }] of images.entries()) {
      const start = from - imagePrefix, end = to - imagePrefix;
      const text = value.slice(cursor, start);
      if (text) contents.push(<Fragment key={cursor}>{magicInk(text, catalog) ?? text}</Fragment>);
      contents.push(<span key={`image-${index}`} data-input-image-anchor={index + 1} aria-label={`图片 #${index + 1}`}
        className="rounded-[6px] bg-selected text-ink">{value.slice(start, end)}</span>);
      cursor = end;
    }
    const text = value.slice(cursor);
    if (text) contents.push(<Fragment key={cursor}>{magicInk(text, catalog) ?? text}</Fragment>);
    return contents;
  }, [value, images, imagePrefix, catalog]);
  return <PaintedTextarea {...props} ink={ink} keepPreviewOnSelection={Boolean(images?.length)} />;
}
