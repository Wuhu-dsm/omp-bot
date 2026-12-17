import { useRef, type ReactNode } from 'react';
import { Maximize2, X } from 'lucide-react';
import type { ExtraProps } from 'streamdown';
import { Dialog } from '../ui';
import {
  MATH_BLOCK,
  MATH_INLINE,
  MATH_SCROLL,
  VISUAL_CLOSE_BTN,
  VISUAL_DIALOG,
  VISUAL_SCRIM,
  VISUAL_SHEET,
  VISUAL_VIEWPORT,
  VISUAL_ZOOM_BTN,
} from './styles';

type Visual = '公式' | '图表';

/** 借用原有弹层焦点陷阱；关闭不会把虚拟对话流滚到其他位置。 */
export function VisualZoom({ kind, children }: {
  /** 显示及读屏使用的内容名称。 */ kind: Visual;
  /** 放大后的只读画布内容。 */ children: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const label = `放大${kind}`;
  return <Dialog.Root>
    <Dialog.Trigger asChild>
      <button ref={trigger} type="button" className={VISUAL_ZOOM_BTN} aria-label={label} title={label}>
        <Maximize2 size={13} aria-hidden="true" />
      </button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className={VISUAL_SCRIM} />
      <Dialog.Content className={VISUAL_DIALOG} onCloseAutoFocus={event => {
        event.preventDefault();
        trigger.current?.focus({ preventScroll: true });
      }}>
        <header>
          <div><Dialog.Title>{kind}预览</Dialog.Title>
            <Dialog.Description>只读浏览 · 内容过宽时可左右平移</Dialog.Description></div>
          <Dialog.Close type="button" className={VISUAL_CLOSE_BTN} aria-label={`关闭${kind}预览`}><X size={18} /></Dialog.Close>
        </header>
        <div className={VISUAL_VIEWPORT} tabIndex={0} role="region" aria-label={`${kind}画布`}>
          <div className={VISUAL_SHEET}>{children}</div>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

/** 仅由共享 Markdown 数学插件生成，不改变其余段落及行内节点。 */
export function FormulaElement({ node, children }: ExtraProps & {
  /** 已由 KaTeX 转换的数学内容。 */ children?: ReactNode;
}) {
  const mode = node?.properties.dataMdFormula === 'block' ? 'block' : 'inline';
  const Tag = mode === 'block' ? 'div' : 'span';
  return <Tag className={mode === 'block' ? MATH_BLOCK : MATH_INLINE} data-md-formula={mode}>
    {mode === 'block' ? <div className={MATH_SCROLL} tabIndex={0} role="region" aria-label="块级公式">{children}</div> : children}
    <VisualZoom kind="公式">{children}</VisualZoom>
  </Tag>;
}
