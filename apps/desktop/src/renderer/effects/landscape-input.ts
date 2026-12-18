/** 背景只旁听，不拦截工作台默认事件，也不夺取分隔条或编辑器的指针捕获。 */
import type { PixiHdStageHost } from './pixel-bg';
import type { Box } from './pixel-bg/hd-kit';

/** 一旦拖动超过阈值，就算移回起点也不能触发点击。 */
export class Press {
  private moved = false;
  private lastX: number;
  private lastY: number;
  constructor(readonly pointer: number, private x: number, private y: number,
    readonly target: string | null, readonly exploring: boolean) {
    this.lastX = x; this.lastY = y;
  }

  /** 首段越界时包含阈值内的位移，避免相机丢失起步距离。 */
  move(x: number, y: number) {
    this.moved ||= Math.hypot(x - this.x, y - this.y) > 5;
    if (!this.moved) return;
    const delta = { dx: x - this.lastX, dy: y - this.lastY };
    this.lastX = x; this.lastY = y;
    return delta;
  }

  /** 点击必须落在同一可操作对象上。 */
  finish(x: number, y: number, hit: string | null) {
    return !this.moved && Math.hypot(x - this.x, y - this.y) <= 5 && hit && this.target === hit ? hit : null;
  }
}

function contains(rect: Box | null, x: number, y: number) {
  return rect && x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
}

/** 仅接纳舞台自身的空白表面，不以黑名单推测新增组件是否可点。 */
function free(event: PointerEvent, host: PixiHdStageHost) {
  const { target, clientX: x, clientY: y } = event;
  if (!(target instanceof HTMLElement)) return false;
  if (host.exploring) return target.matches('dialog[open][data-landscape-explore]');
  if (!target.matches('#mainStage,#stageBody,#welcomeStage,.welcome-centered,.m2-chat-layout,.desktop-stream,.stream-scroll,.desktop-stream-virtual,.desktop-stream-item,.stream-turn')) return false;
  const { left, stage, composer, overlays, prose } = host.layout;
  if (!contains(stage, x, y) || contains(composer, x, y) || contains(prose, x, y) || overlays.some(r => contains(r, x, y))) return false;
  if (left && overlays.includes(left)) return false;
  if (target.matches('.stream-scroll') && (event.offsetX < 0 || event.offsetX >= target.clientWidth)) return false;
  return !document.querySelector('dialog[open],#actionMenuLayer:not(:empty),[role=menu],.cp-menu,.wf-mode-pop')
    && window.getSelection()?.isCollapsed !== false;
}

/** 按住时只在探索中横拖；移动和分隔条反馈不合成物件点击。 */
export function listenLandscape(host: PixiHdStageHost) {
  const listeners = new AbortController();
  const options = { signal: listeners.signal, capture: true, passive: true };
  let press: Press | undefined;
  let simmer = 0;
  const cancel = () => { press = undefined; host.leave(); };
  const endEdge = () => { document.documentElement.style.setProperty('--land-edge', '0'); };
  document.addEventListener('pointerdown', event => {
    cancel();
    if (!event.isPrimary || event.button !== 0 || !free(event, host)) return;
    const { clientX: x, clientY: y } = event;
    press = new Press(event.pointerId, x, y, host.hit(x, y), host.exploring);
  }, options);
  document.addEventListener('pointermove', event => {
    if (!event.isPrimary) return;
    const { clientX: x, clientY: y, movementX: dx, movementY: dy } = event;
    if (!host.exploring && event.target instanceof Element && event.target.closest('[role=separator][aria-controls="sidebar"],[data-right-drawer-resize]')) {
      cancel();
      const style = document.documentElement.style;
      style.setProperty('--land-edge-y', `${y}px`);
      style.setProperty('--land-edge', '1');
      clearTimeout(simmer);
      simmer = window.setTimeout(endEdge, 240);
      host.input({ kind: 'edge', x, y, dx, dy });
      return;
    }
    if (press && (press.exploring !== host.exploring || event.pointerId !== press.pointer || !(event.buttons & 1))) cancel();
    if (!free(event, host)) { cancel(); return; }
    if (press) {
      const delta = press.move(x, y);
      if (delta && host.exploring) host.input({ kind: 'drag', x, y, ...delta });
    } else if (!event.buttons) host.input({ kind: 'move', x, y, dx, dy });
  }, options);
  document.addEventListener('pointerup', event => {
    const start = press;
    press = undefined;
    if (!start || start.pointer !== event.pointerId || start.exploring !== host.exploring || event.button !== 0 || !free(event, host)) return;
    const { clientX: x, clientY: y } = event;
    const target = start.finish(x, y, host.hit(x, y));
    if (target) host.input({ kind: 'activate', target, x, y, dx: 0, dy: 0 });
  }, options);
  for (const event of ['pointercancel', 'lostpointercapture', 'wheel', 'scroll', 'visibilitychange']) document.addEventListener(event, cancel, options);
  document.documentElement.addEventListener('pointerleave', cancel, { signal: listeners.signal });
  // 不捕获子控件的 blur：首次点景物时「返回」按钮正常让出焦点，并非窗口失焦。
  window.addEventListener('blur', cancel, { signal: listeners.signal });
  return () => { listeners.abort(); clearTimeout(simmer); };
}
