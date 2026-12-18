/** 原生 textarea 持有输入、选区、焦点和滚动；镜像仅在安全时替它绘制字形。 */
import { useLayoutEffect, useRef, type ComponentPropsWithoutRef, type ReactNode, type RefObject } from 'react';
import { cn } from '../lib/cn';
import { MAGIC_PREVIEW, MAGIC_PREVIEW_MIRROR, MAGIC_TEXTAREA } from './styles';

type TextareaProps = Omit<ComponentPropsWithoutRef<'textarea'>, 'defaultValue' | 'value'> & {
  /** 调用方继续操作同一个原生输入节点。 */ ref: RefObject<HTMLTextAreaElement | null>;
  /** 原生受控文本，色彩不会写回。 */ value: string;
};

const typography = [
  'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch', 'font-variant', 'font-kerning',
  'font-feature-settings', 'font-variation-settings', 'line-height', 'letter-spacing', 'word-spacing', 'tab-size',
  'text-transform', 'text-rendering', 'text-indent', 'text-align', 'direction', 'white-space', 'overflow-wrap',
  'word-break', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
];

function syncOffset(field: HTMLTextAreaElement, mirror: HTMLDivElement) {
  mirror.style.setProperty('transform', `translate(${-field.scrollLeft}px, ${-field.scrollTop}px)`);
}

function showPreview(field: HTMLTextAreaElement, pane: HTMLDivElement, composing: boolean, keepPreviewOnSelection: boolean) {
  pane.hidden = !pane.style.getPropertyValue('width') || composing ||
    (!keepPreviewOnSelection && field.ownerDocument.activeElement === field && field.selectionStart !== field.selectionEnd);
}

/** 不替换输入节点，也不拦截任何原生编辑、键盘或复制操作。 */
export function PaintedTextarea({ ref, value, ink, keepPreviewOnSelection = false, onCompositionStart, onCompositionEnd, ...props }: TextareaProps & {
  /** 命中的原文字形，空值时只显示原生文本。 */ ink: ReactNode[] | null;
  /** 图文输入选中时保留真实标记的样式。 */ keepPreviewOnSelection?: boolean;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const painted = ink !== null;

  useLayoutEffect(() => {
    if (!painted) return;
    const field = ref.current!;
    const preview = pane.current!;
    const mirror = copy.current!;
    const scroll = () => syncOffset(field, mirror);
    const syncSelection = () => showPreview(field, preview, composing.current, keepPreviewOnSelection);
    const resize = new ResizeObserver(([{ contentRect }]) => {
      const style = field.ownerDocument.defaultView!.getComputedStyle(field);
      const pixels = (property: string) => parseFloat(style.getPropertyValue(property));
      for (const property of typography) mirror.style.setProperty(property, style.getPropertyValue(property));
      // 内容盒已扣除原生滚动条，并保留分数像素，避免整型 clientWidth 在折行边界跳行。
      preview.style.setProperty('width', `${contentRect.width + pixels('padding-left') + pixels('padding-right')}px`);
      preview.style.setProperty('height', `${contentRect.height + pixels('padding-top') + pixels('padding-bottom')}px`);
      preview.style.setProperty('inset', `${pixels('border-top-width')}px auto auto ${pixels('border-left-width')}px`);
      scroll();
      syncSelection();
    });
    resize.observe(field);
    field.addEventListener('scroll', scroll, { passive: true });
    const selectionEvents = ['focus', 'blur', 'select', 'selectionchange'] as const;
    for (const event of selectionEvents) field.addEventListener(event, syncSelection);
    return () => {
      resize.disconnect();
      field.removeEventListener('scroll', scroll);
      for (const event of selectionEvents) field.removeEventListener(event, syncSelection);
    };
  }, [painted, ref, keepPreviewOnSelection]);

  useLayoutEffect(() => {
    if (copy.current) syncOffset(ref.current!, copy.current);
  }, [ref, value]);

  return <div className={cn('magic-textarea', MAGIC_TEXTAREA)}>
    <textarea {...props} value={value} ref={ref} onCompositionStart={event => {
      composing.current = true;
      if (pane.current) pane.current.hidden = true;
      onCompositionStart?.(event);
    }} onCompositionEnd={event => {
      composing.current = false;
      if (pane.current) showPreview(event.currentTarget, pane.current, false, keepPreviewOnSelection);
      onCompositionEnd?.(event);
    }} />
    {ink && <div ref={pane} className={MAGIC_PREVIEW} data-magic-preview aria-hidden="true" inert hidden>
      <div ref={copy} className={MAGIC_PREVIEW_MIRROR}>{ink}</div>
    </div>}
  </div>;
}
