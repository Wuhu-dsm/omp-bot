/** 对话流与内部可滚区域的按需滚动条控制器：仅响应用户手动滚动或悬停拖曳，忽略程序化滚底与内容撑高。 */
import { useEffect, useRef } from 'react';
import type { KeyboardEvent, PointerEvent, TouchEvent, UIEvent, WheelEvent } from 'react';

/** 用户停止手动滚动后自动淡出滚动条的空闲时长（毫秒）。 */
export const SCROLLBAR_IDLE_MS = 900;
/** 认定指针位于右侧滚动条热区的边缘宽度（像素）。 */
export const SCROLLBAR_EDGE_PX = 18;
/** 用户滚轮/触控/键盘滚动意图向后覆盖原生 scroll 事件回执的时间窗口（毫秒）。 */
export const USER_SCROLL_INTENT_MS = 300;

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** 按需滚动条所需的最小容器几何接口，便于在无浏览器环境下直接单测。 */
export interface ScrollbarTarget {
  /** 纵向滚动偏移。 */ scrollTop: number;
  /** 横向滚动偏移。 */ scrollLeft: number;
  /** 内容总高度。 */ readonly scrollHeight: number;
  /** 可视区域高度。 */ readonly clientHeight: number;
  /** 内容总宽度。 */ readonly scrollWidth: number;
  /** 可视区域宽度。 */ readonly clientWidth: number;
  /** 容器自定义数据属性。 */ dataset: Record<string, string | undefined>;
  /** 获取容器视口边界。 */ getBoundingClientRect(): { /** 右边界像素坐标。 */ right: number };
}

/** 时钟与定时器依赖，便于测试精确控制时间推进。 */
export interface ScrollbarClock {
  /** 读取当前毫秒时间戳。 */ now(): number;
  /** 注册一次性延时回调。 */ setTimeout(callback: () => void, ms: number): number;
  /** 取消一次性延时回调。 */ clearTimeout(timerId: number): void;
}

/** 滚轮事件所需的最小字段。 */
export interface WheelLike {
  /** 纵向滚轮增量。 */ deltaY: number;
  /** 横向滚轮增量。 */ deltaX?: number;
}

/** 键盘事件所需的最小字段。 */
export interface KeyLike {
  /** 按键名。 */ key: string;
  /** 事件是否已被阻止默认行为。 */ defaultPrevented?: boolean;
  /** 是否按下 Alt 键。 */ altKey?: boolean;
  /** 是否处于输入法组合态。 */ isComposing?: boolean;
  /** 传统键码（用于兼容 229 输入法态）。 */ keyCode?: number;
  /** 事件目标节点。 */ target?: EventTarget | null;
}

/** 指针按下事件所需的最小字段。 */
export interface PointerDownLike {
  /** 指针视口横坐标。 */ clientX: number;
  /** 按下的鼠标按键索引。 */ button?: number;
}

/** 按需滚动条控制器的公开操作集合。 */
export interface DemandScrollbarController {
  /** 处理滚轮事件，仅在对应方向存在可滚动空间时记录用户滚动意图。 */
  onWheel(area: ScrollbarTarget, event: WheelLike): void;
  /** 处理触控拖动事件，在容器存在溢出时记录用户滚动意图。 */
  onTouchMove(area: ScrollbarTarget): void;
  /** 处理键盘滚动按键，忽略输入框内的按键操作。 */
  onKeyDown(area: ScrollbarTarget, event: KeyLike): void;
  /** 处理指针移动，在靠近滚动条右侧热区时亮起悬停态。 */
  onPointerMove(area: ScrollbarTarget, clientX: number): void;
  /** 处理指针按下，支持拖曳滚动条与中键自动滚动。 */
  onPointerDown(area: ScrollbarTarget, event: PointerDownLike, bindRelease: (onEnd: () => void) => () => void): void;
  /** 处理指针离开容器。 */
  onPointerLeave(area: ScrollbarTarget): void;
  /** 处理原生 scroll 事件：仅在用户意图或拖曳期间点亮滚动条，程序化滚动直接忽略。 */
  onScroll(area: ScrollbarTarget): boolean;
  /** 清理定时器和全局释放监听。 */
  dispose(): void;
}

const defaultClock: ScrollbarClock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: timerId => window.clearTimeout(timerId),
};

function hasOverflow(area: ScrollbarTarget): boolean {
  return area.scrollHeight > area.clientHeight || area.scrollWidth > area.clientWidth;
}

function canWheelScroll(area: ScrollbarTarget, deltaY: number, deltaX: number): boolean {
  if (deltaY < 0 && area.scrollTop > 0) return true;
  if (deltaY > 0 && area.scrollTop + area.clientHeight < area.scrollHeight - 1) return true;
  if (deltaX < 0 && area.scrollLeft > 0) return true;
  if (deltaX > 0 && area.scrollLeft + area.clientWidth < area.scrollWidth - 1) return true;
  return false;
}

function isEditableTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== 'object') return false;
  const node = target as { tagName?: string; isContentEditable?: boolean };
  if (node.isContentEditable) return true;
  return typeof node.tagName === 'string' && EDITABLE_TAGS.has(node.tagName.toUpperCase());
}

/** 创建按需滚动条状态机：默认隐藏，仅在用户手动滚动/拖曳/悬停热区时显示，空闲后自动淡出。 */
export function createDemandScrollbarController(options?: {
  /** 空闲隐藏延迟（毫秒）。 */ idleMs?: number;
  /** 右侧热区宽度（像素）。 */ edgePx?: number;
  /** 用户滚动意图窗口（毫秒）。 */ intentMs?: number;
  /** 时钟与定时器实现。 */ clock?: ScrollbarClock;
}): DemandScrollbarController {
  const idleMs = options?.idleMs ?? SCROLLBAR_IDLE_MS;
  const edgePx = options?.edgePx ?? SCROLLBAR_EDGE_PX;
  const intentMs = options?.intentMs ?? USER_SCROLL_INTENT_MS;
  const clock = options?.clock ?? defaultClock;

  let hideTimer: number | undefined;
  let dragging = false;
  let userIntentUntil = Number.NEGATIVE_INFINITY;
  let releaseDrag: (() => void) | undefined;

  const nearScrollbar = (area: ScrollbarTarget, clientX: number) =>
    area.scrollHeight > area.clientHeight && area.getBoundingClientRect().right - clientX <= edgePx;

  const scheduleHide = (area: ScrollbarTarget) => {
    if (hideTimer !== undefined) clock.clearTimeout(hideTimer);
    hideTimer = clock.setTimeout(() => {
      hideTimer = undefined;
      if (!dragging) delete area.dataset.scrolling;
    }, idleMs);
  };

  const reveal = (area: ScrollbarTarget) => {
    if (!hasOverflow(area)) return false;
    area.dataset.scrolling = 'true';
    scheduleHide(area);
    return true;
  };

  const markIntent = () => {
    userIntentUntil = clock.now() + intentMs;
  };

  return {
    onWheel(area, event) {
      if (canWheelScroll(area, event.deltaY, event.deltaX ?? 0)) markIntent();
    },
    onTouchMove(area) {
      if (hasOverflow(area)) markIntent();
    },
    onKeyDown(area, event) {
      if (event.defaultPrevented || event.altKey || event.isComposing || event.keyCode === 229) return;
      if (isEditableTarget(event.target)) return;
      if (SCROLL_KEYS.has(event.key) && hasOverflow(area)) markIntent();
    },
    onPointerMove(area, clientX) {
      if (nearScrollbar(area, clientX)) area.dataset.scrollbarHover = 'true';
      else if (!dragging) delete area.dataset.scrollbarHover;
    },
    onPointerDown(area, event, bindRelease) {
      if (event.button === 1) {
        if (hasOverflow(area)) markIntent();
        return;
      }
      if ((event.button !== undefined && event.button !== 0) || !nearScrollbar(area, event.clientX)) return;
      dragging = true;
      area.dataset.scrollbarHover = 'true';
      reveal(area);
      releaseDrag?.();
      const endDrag = () => {
        dragging = false;
        releaseDrag = undefined;
        delete area.dataset.scrollbarHover;
        scheduleHide(area);
      };
      releaseDrag = bindRelease(endDrag);
    },
    onPointerLeave(area) {
      if (!dragging) delete area.dataset.scrollbarHover;
    },
    onScroll(area) {
      if (!dragging && clock.now() > userIntentUntil) return false;
      return reveal(area);
    },
    dispose() {
      if (hideTimer !== undefined) {
        clock.clearTimeout(hideTimer);
        hideTimer = undefined;
      }
      releaseDrag?.();
      releaseDrag = undefined;
      dragging = false;
    },
  };
}

function bindWindowPointerRelease(onEnd: () => void): () => void {
  const finish = () => {
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    onEnd();
  };
  window.addEventListener('pointerup', finish, { once: true });
  window.addEventListener('pointercancel', finish, { once: true });
  return () => {
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
  };
}

/** 为可滚动 React 容器绑定按需滚动条事件，避免代码自动滚底时误显滚动条。 */
export function useDemandScrollbar<T extends HTMLElement>(edgePx = SCROLLBAR_EDGE_PX) {
  const controllerRef = useRef<DemandScrollbarController | null>(null);
  if (!controllerRef.current) controllerRef.current = createDemandScrollbarController({ edgePx });

  useEffect(() => {
    const controller = controllerRef.current;
    return () => controller?.dispose();
  }, []);

  return {
    onWheel: (event: WheelEvent<T>) => controllerRef.current?.onWheel(event.currentTarget, event),
    onTouchMove: (event: TouchEvent<T>) => controllerRef.current?.onTouchMove(event.currentTarget),
    onKeyDown: (event: KeyboardEvent<T>) => controllerRef.current?.onKeyDown(event.currentTarget, {
      key: event.key,
      defaultPrevented: event.defaultPrevented,
      altKey: event.altKey,
      isComposing: event.nativeEvent.isComposing,
      keyCode: event.keyCode,
      target: event.target,
    }),
    onPointerMove: (event: PointerEvent<T>) => controllerRef.current?.onPointerMove(event.currentTarget, event.clientX),
    onPointerDown: (event: PointerEvent<T>) => controllerRef.current?.onPointerDown(
      event.currentTarget,
      { clientX: event.clientX, button: event.button },
      bindWindowPointerRelease,
    ),
    onPointerLeave: (event: PointerEvent<T>) => controllerRef.current?.onPointerLeave(event.currentTarget),
    onScroll: (event: UIEvent<T>) => { controllerRef.current?.onScroll(event.currentTarget); },
  };
}
