/** 历史改发与队列改文只改正文位置，不允许改变已经绑定的原件。 */
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { Image } from 'lucide-react';
import { atomicSelection, inputReplacement, projectDraft, textOffset, type DraftSelection, type DraftView } from '../composer/image-editor';
import { MagicText, MagicTextarea } from '../magic/text';
import { BubbleSlashToken, parseLeadingSlashToken } from '../workflow/slash-token';

/** 正文只按真实偏移分段，手写的编号和标签保持为原文。 */
export function PositionedText({ text, offsets, queue }: {
  /** 不含图片占位符的正文。 */ text: string;
  /** 已授权图片出现的顺序和位置。 */ offsets?: readonly number[];
  /** 队列沿用纯文本预览，不折叠快捷指令。 */ queue?: boolean;
}) {
  const prefix = queue ? undefined : parseLeadingSlashToken(text, 'bubble');
  const slash = prefix && (offsets?.[0] ?? Infinity) >= prefix.prefixLength ? prefix : undefined;
  if (!offsets?.length && !slash) return <MagicText text={text} />;
  let start = slash?.prefixLength ?? 0;
  const images = offsets?.map((offset, i) => {
    const end = Math.min(offset, text.length);
    const part = text.slice(start, end);
    start = end;
    const number = i + 1;
    return <Fragment key={i}>{part && <MagicText text={part} />}<span
      className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-[6px] bg-selected px-0.5 align-baseline text-ink"
      data-queue-image-anchor={queue ? number : undefined} data-sent-image-anchor={queue ? undefined : number}
      aria-label={`图片 #${number}`}><Image size={12} aria-hidden="true" />#{number}</span></Fragment>;
  });
  const tail = text.slice(start);
  return <>{slash && <BubbleSlashToken command={slash.command} label={slash.label} />}{images}{tail && <MagicText text={tail} />}</>;
}

/** 选区覆盖图片时仍按原顺序保留图片，把其中的图片停在替换位置。 */
export function replaceFixedImages(text: string, view: DraftView, value: string, caret: number, before?: DraftSelection) {
  const { start, end, insert } = inputReplacement(view.value, value, caret, before);
  const [left, right] = atomicSelection(view, start, end);
  const from = textOffset(view, left), to = textOffset(view, right);
  const added = insert.replace(/\r\n?/gu, '\n');
  let nextCaret = left + added.length;
  const offsets = view.tokens.map(token => {
    if (token.to <= left) return token.offset;
    if (token.from >= right) return token.offset + added.length - (to - from);
    nextCaret += token.to - token.from;
    return from;
  });
  return { text: text.slice(0, from) + added + text.slice(to), offsets, caret: nextCaret };
}

function selection(field: HTMLTextAreaElement): DraftSelection {
  return [field.selectionStart, field.selectionEnd, field.selectionDirection];
}

/** 保留原生 textarea 的表单与焦点行为，只有真实标记占用原子选区。 */
export function FixedImageTextarea({ value, offsets, ref, onText, onKeyDown, ...props }:
  Omit<ComponentProps<typeof MagicTextarea>, 'images' | 'imagePrefix' | 'onChange' | 'onSelect'> & {
    /** 原件绑定的有序偏移。 */ offsets?: readonly number[];
    /** 只提交正文与原件的新位置，不能注入本地文件。 */ onText(text: string, offsets?: number[]): void;
  }) {
  const view = useMemo(() => offsets?.length
    ? projectDraft({ text: value, imageAnchors: offsets.map((offset, i) => ({ offset, assetId: String(i) })) })
    : undefined, [value, offsets]);
  const before = useRef<DraftSelection>(null);
  const composing = useRef(false);
  const nextCaret = useRef<number>(undefined);
  const [composition, setComposition] = useState<string>();

  useLayoutEffect(() => {
    const field = ref.current;
    if (!field || !view) return;
    if (nextCaret.current !== undefined) {
      field.setSelectionRange(nextCaret.current, nextCaret.current);
      nextCaret.current = undefined;
    }
    const capture = () => { if (!composing.current) before.current = selection(field); };
    field.addEventListener('beforeinput', capture);
    return () => field.removeEventListener('beforeinput', capture);
  });

  function commit(field: HTMLTextAreaElement) {
    if (!view) return onText(field.value);
    if (view.value !== field.value) {
      const next = replaceFixedImages(value, view, field.value, field.selectionStart, before.current ?? undefined);
      nextCaret.current = next.caret;
      onText(next.text, next.offsets);
    }
    before.current = null;
  }

  return <MagicTextarea {...props} ref={ref} value={composition ?? view?.value ?? value} images={view?.tokens}
    onCompositionStart={event => {
      composing.current = true;
      if (view) before.current = selection(event.currentTarget);
      props.onCompositionStart?.(event);
    }} onCompositionEnd={event => {
      composing.current = false;
      if (view) {
        setComposition(undefined);
        commit(event.currentTarget);
      }
      props.onCompositionEnd?.(event);
    }} onChange={event => {
      if (view && composing.current) setComposition(event.currentTarget.value);
      else commit(event.currentTarget);
    }} onSelect={event => {
      if (!view || composing.current) return;
      const field = event.currentTarget, raw = selection(field), fixed = atomicSelection(view, ...raw);
      if (fixed.some((position, index) => position !== raw[index])) field.setSelectionRange(...fixed);
    }} onKeyDown={event => {
      const field = event.currentTarget;
      if (!event.defaultPrevented && !field.readOnly && !composing.current && !event.nativeEvent.isComposing &&
          view && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const left = event.key === 'ArrowLeft' || event.key === 'Backspace';
        const arrow = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
        const [start, end, direction] = selection(field), active = direction === 'backward' ? start : end;
        if ((start === end || (arrow && event.shiftKey)) && (left || event.key === 'ArrowRight' || event.key === 'Delete')) {
          const token = view.tokens.find(token => left ? token.to === active : token.from === active);
          if (token) {
            event.preventDefault();
            const target = left ? token.from : token.to;
            const fixed = arrow && event.shiftKey ? (direction === 'backward' ? end : start) : target;
            field.setSelectionRange(Math.min(fixed, target), Math.max(fixed, target), target < fixed ? 'backward' : target > fixed ? 'forward' : 'none');
          }
        }
      }
      onKeyDown?.(event);
    }} />;
}
