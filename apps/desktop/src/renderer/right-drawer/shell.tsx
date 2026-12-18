/** 统一右侧多标签抽屉外壳：提供左侧拖拽调宽分隔条、统一 TabBar 与无障碍焦点管理。 */
import { useLayoutEffect, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import {
  clampRightDrawerWidth,
  maxRightDrawerWidth,
  RIGHT_DRAWER_DEFAULT_WIDTH,
  RIGHT_DRAWER_MIN_WIDTH,
  type RightDrawerTab,
} from './model';
import { withViewTransition } from '../lib/view-transition';
import { RD_CONTENT_CLASS, RD_DRAWER_CLASS, RD_RESIZE_CLASS } from './styles';
import { RightDrawerTabBar, type QuickAddKind } from './tab-bar';

interface DragState {
  /** 捕获指针的分隔条节点。 */ handle: HTMLDivElement;
  /** 活跃指针标识。 */ id: number;
  /** 按下时的客户区 X 坐标。 */ startX: number;
  /** 按下时的初始抽屉宽度。 */ startWidth: number;
}

interface RightDrawerShellProps {
  /** 所属工作区根容器引用，用于测量可用总宽。 */ workspaceRef: RefObject<HTMLDivElement | null>;
  /** 已打开标签列表。 */ tabs: readonly RightDrawerTab[];
  /** 当前激活标签。 */ activeTab?: RightDrawerTab;
  /** 是否通栏放大。 */ expanded: boolean;
  /** 窗口级偏好宽度（像素）。 */ preferredWidth: number;
  /** 提交拖拽调整后的偏好宽度。 */ onCommitWidth(width: number): void;
  /** 通知外层当前是否处于拖拽宽度状态（用于平滑协调原生 WebContentsView）。 */ onDraggingChange?(dragging: boolean): void;
  /** 标签可关闭判定。 */ canCloseTab?: (tab: RightDrawerTab) => boolean;
  /** 切换标签。 */ onSelectTab(tabId: string): void;
  /** 关闭标签。 */ onCloseTab(tab: RightDrawerTab): void;
  /** 快捷新增标签。 */ onQuickAdd(kind: QuickAddKind): void;
  /** 切换通栏放大。 */ onExpand(value: boolean): void;
  /** 收起抽屉。 */ onCloseDrawer(): void;
  /** 当前激活标签的渲染内容。 */ children: ReactNode;
}

/** 所有右侧业务面板的唯一统一抽屉外壳。 */
export function RightDrawerShell({
  workspaceRef,
  tabs,
  activeTab,
  expanded,
  preferredWidth,
  onCommitWidth,
  onDraggingChange,
  canCloseTab,
  onSelectTab,
  onCloseTab,
  onQuickAdd,
  onExpand,
  onCloseDrawer,
  children,
}: RightDrawerShellProps) {
  const [workspaceWidth, setWorkspaceWidth] = useState(1100);
  const [drag, setDrag] = useState<DragState>();
  const [previewWidth, setPreviewWidth] = useState(preferredWidth);

  useLayoutEffect(() => {
    const el = workspaceRef.current;
    if (!el) return;
    setWorkspaceWidth(el.clientWidth || window.innerWidth);
    const observer = new ResizeObserver(([entry]) => {
      setWorkspaceWidth(entry.contentRect.width || window.innerWidth);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [workspaceRef]);

  useLayoutEffect(() => {
    onDraggingChange?.(Boolean(drag));
    if (!drag) return;
    const { handle, id } = drag;
    return () => {
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
      onDraggingChange?.(false);
    };
  }, [drag, onDraggingChange]);

  const maxWidth = maxRightDrawerWidth(workspaceWidth);
  const settled = clampRightDrawerWidth(preferredWidth, workspaceWidth);
  const width = drag ? previewWidth : settled;
  const clamp = (value: number) => clampRightDrawerWidth(value, workspaceWidth);

  return <aside
    id="rightDrawer"
    className={RD_DRAWER_CLASS}
    aria-label="右侧抽屉"
    data-right-drawer=""
    data-right-active-kind={activeTab?.kind}
    data-expanded={expanded ? 'true' : undefined}
    style={{ '--right-drawer-width': `${width}px` } as CSSProperties}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
      // 终端画布聚焦时透传 Escape 给交互式 Shell/CLI。
      if ((event.target as Element | null)?.closest('.term-xterm-host')) return;
      // 内部控件（如输入框、计划源码编辑）已自行处理时不抢占。
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return;
      event.preventDefault();
      event.stopPropagation();
      if (expanded) onExpand(false);
      else withViewTransition(() => onCloseDrawer());
    }}
  >
    <div
      className={RD_RESIZE_CLASS}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="调整右侧抽屉宽度"
      aria-controls="rightDrawer"
      aria-valuemin={RIGHT_DRAWER_MIN_WIDTH}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      aria-valuetext={`${width} 像素`}
      title="拖动调整右侧抽屉宽度，双击还原"
      data-right-drawer-resize=""
      data-measure={drag ? `${width} 像素` : undefined}
      onDoubleClick={() => onCommitWidth(RIGHT_DRAWER_DEFAULT_WIDTH)}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary || drag) return;
        const handle = event.currentTarget;
        handle.focus({ preventScroll: true });
        handle.setPointerCapture(event.pointerId);
        setPreviewWidth(width);
        setDrag({ handle, id: event.pointerId, startX: event.clientX, startWidth: width });
      }}
      onPointerMove={event => {
        if (drag?.id !== event.pointerId) return;
        const delta = drag.startX - event.clientX;
        setPreviewWidth(clamp(drag.startWidth + delta));
      }}
      onPointerUp={event => {
        if (drag?.id !== event.pointerId) return;
        const next = clamp(drag.startWidth + (drag.startX - event.clientX));
        if (next !== settled) onCommitWidth(next);
        setDrag(undefined);
      }}
      onBlur={() => setDrag(undefined)}
      onLostPointerCapture={event => {
        if (drag?.id === event.pointerId) setDrag(undefined);
      }}
      onKeyDown={event => {
        if (drag) {
          if (event.key !== 'Escape') return;
          setDrag(undefined);
        } else {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          const step = event.shiftKey ? 32 : 12;
          let next: number;
          switch (event.key) {
            case 'ArrowLeft': next = clamp(width + step); break;
            case 'ArrowRight': next = clamp(width - step); break;
            case 'Home': next = maxWidth; break;
            case 'End': next = RIGHT_DRAWER_MIN_WIDTH; break;
            case 'Enter': next = RIGHT_DRAWER_DEFAULT_WIDTH; break;
            default: return;
          }
          if (next !== settled) onCommitWidth(next);
        }
        event.preventDefault();
        event.stopPropagation();
      }}
    />

    <RightDrawerTabBar
      tabs={tabs}
      activeTabId={activeTab?.id}
      expanded={expanded}
      canCloseTab={canCloseTab}
      onSelect={tabId => withViewTransition(() => onSelectTab(tabId))}
      onCloseTab={onCloseTab}
      onQuickAdd={onQuickAdd}
      onExpand={onExpand}
      onCloseDrawer={() => withViewTransition(() => onCloseDrawer())}
    />

    <div className={RD_CONTENT_CLASS} role="tabpanel" tabIndex={-1} aria-label={activeTab?.title ?? '右侧抽屉内容'}>
      {children}
    </div>
  </aside>;
}
