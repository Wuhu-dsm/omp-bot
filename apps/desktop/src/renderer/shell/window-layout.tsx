/** 栏宽只影响布局层；拖动时复用上层传入的会话列表、对话和输入器。 */
import { useLayoutEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import {
  SIDEBAR_RESIZE_CLASS,
  WINDOW_ROOT_CLASS,
  WINDOW_SHELL_BASE_CLASS,
  WINDOW_SHELL_COLLAPSED_CLASS,
  WINDOW_SHELL_RESIZING_CLASS,
} from './shell.styles';

const defaultWidth = 268;
const minWidth = 216;
const maxWidth = () => Math.max(minWidth, Math.min(440, window.innerWidth - 512));

interface LayoutProps {
  /** 侧栏是否收起。 */
  collapsed: boolean;
  /** 与分隔线对齐的顶栏。 */
  titlebar: ReactNode;
  /** 项目和会话导航。 */
  sidebar: ReactNode;
  /** 占满剩余空间的主舞台。 */
  children: ReactNode;
  /** 贯穿窗口底部的状态栏。 */
  statusbar: ReactNode;
}

interface Drag {
  /** 捕获指针的分隔线。 */
  handle: HTMLDivElement;
  /** 仅响应按下时的指针。 */
  id: number;
  /** 保留按下点到分隔线的偏移，避免开始拖动时跳动。 */
  offset: number;
}

/** 窗口缩小只约束显示值，拖动放手后才提交新的偏好。 */
export function WindowLayout({ collapsed, titlebar, sidebar, children, statusbar }: LayoutProps) {
  const [preferred, setPreferred] = useState(defaultWidth);
  const [maximum, setMaximum] = useState(maxWidth);
  const [drag, setDrag] = useState<Drag>();
  const [preview, setPreview] = useState(defaultWidth);
  const settled = Math.min(preferred, maximum);
  const width = drag ? preview : settled;
  const clamp = (value: number) => Math.max(minWidth, Math.min(maximum, Math.round(value)));

  useLayoutEffect(() => {
    function resize() {
      setDrag(undefined);
      setMaximum(maxWidth());
    }
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  useLayoutEffect(() => {
    if (!drag) return;
    const { handle, id } = drag;
    return () => {
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    };
  }, [drag]);

  return <div className={WINDOW_ROOT_CLASS} id="m2Window" style={{ '--session-width': `${width}px` } as CSSProperties}>
    {titlebar}
    <div className={cn(WINDOW_SHELL_BASE_CLASS, collapsed && WINDOW_SHELL_COLLAPSED_CLASS, Boolean(drag) && WINDOW_SHELL_RESIZING_CLASS)} id="m2Shell">
      {sidebar}
      <div className={cn(SIDEBAR_RESIZE_CLASS, collapsed && 'hidden')} role="separator" aria-label="调整会话栏宽度" aria-controls="sidebar"
        tabIndex={0} aria-orientation="vertical" aria-valuemin={minWidth} aria-valuemax={maximum}
        aria-valuenow={width} aria-valuetext={`${width} 像素`} title="拖动调整会话栏宽度，双击还原"
        data-measure={drag ? `${width} 像素` : undefined}
        onDoubleClick={() => setPreferred(defaultWidth)}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary || drag) return;
          const handle = event.currentTarget;
          handle.focus({ preventScroll: true });
          handle.setPointerCapture(event.pointerId);
          setPreview(width);
          setDrag({ handle, id: event.pointerId, offset: event.clientX - width });
        }}
        onPointerMove={event => {
          if (drag?.id === event.pointerId) setPreview(clamp(event.clientX - drag.offset));
        }}
        onPointerUp={event => {
          if (drag?.id !== event.pointerId) return;
          const next = clamp(event.clientX - drag.offset);
          if (next !== settled) setPreferred(next);
          setDrag(undefined);
        }}
        onBlur={() => setDrag(undefined)}
        onLostPointerCapture={event => { if (drag?.id === event.pointerId) setDrag(undefined); }}
        onKeyDown={event => {
          if (drag) {
            if (event.key !== 'Escape') return;
            setDrag(undefined);
          } else {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            const step = event.shiftKey ? 32 : 8;
            let next: number;
            switch (event.key) {
              case 'ArrowLeft': next = clamp(width - step); break;
              case 'ArrowRight': next = clamp(width + step); break;
              case 'Home': next = minWidth; break;
              case 'End': next = maximum; break;
              case 'Enter': next = defaultWidth; break;
              default: return;
            }
            if (next !== settled) setPreferred(next);
          }
          event.preventDefault();
          event.stopPropagation();
        }} />
      {children}
    </div>
    {statusbar}
  </div>;
}
