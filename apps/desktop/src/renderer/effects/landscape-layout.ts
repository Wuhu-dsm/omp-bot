/** 复用壳层和工作区已有的语义边界，按需合并挂载、尺寸与过渡变化。 */
import type { Box, Landscape } from './pixel-bg/hd-kit';
import type { PixiHdStageHost } from './pixel-bg';

const latest = '[data-turn][data-latest]';
const landmarks = `#sidebar,#mainStage,#rightDrawer,#draftSlot,[data-session-overview],[data-workspace-layout],.m2-chat-layout,.stream-scroll,.desktop-stream-virtual,${latest} > *`;

function bounds(node: Element | null): Box | null {
  if (!node) return null;
  const r = node.getBoundingClientRect();
  const x = Math.max(0, r.left), y = Math.max(0, r.top);
  const w = Math.min(innerWidth, r.right) - x, h = Math.min(innerHeight, r.bottom) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** 仅真实并排列占用舞台宽度，覆盖式抽屉和概览不改变相机。 */
function measure(): Landscape {
  const byId = (id: string) => document.getElementById(id);
  const main = bounds(byId('mainStage')) ?? { x: 0, y: 0, w: innerWidth, h: innerHeight };
  const sidebar = byId('sidebar');
  const left = sidebar?.inert ? null : bounds(sidebar);
  const drawer = byId('rightDrawer');
  const right = bounds(drawer);
  const overlay = bounds(document.querySelector('[data-session-overview]'));
  const overlays = overlay ? [overlay] : [];
  if (left && innerWidth <= 850) overlays.push(left);
  if (right && (drawer?.closest('[data-workspace-covered]') || drawer?.dataset.expanded === 'true')) overlays.push(right);
  else if (right) main.w = Math.max(0, right.x - main.x);
  const stage = bounds(document.querySelector('.m2-chat-layout')) ?? main;
  const scroll = bounds(document.querySelector('.stream-scroll'));
  const column = document.querySelector('.desktop-stream-virtual');
  let prose: Box | null = null;
  if (scroll && column) {
    const rect = column.getBoundingClientRect();
    const inset = parseFloat(getComputedStyle(column).paddingLeft);
    const top = Math.max(scroll.y, rect.top);
    // 最新一轮有整屏最小高度；底下的占位留白不是正文，也不应遮住可玩的水面。
    const footer = column.querySelector(`${latest} > .stream-footer:last-child`);
    const bottom = footer?.getBoundingClientRect().bottom ?? rect.bottom;
    prose = { x: rect.x + inset, y: top, w: Math.max(0, rect.width - 2 * inset),
      h: Math.max(0, Math.min(scroll.y + scroll.h, bottom) - top) };
  }
  return { left, right, stage: right && overlays.includes(right) ? main : stage, prose, composer: bounds(byId('draftSlot')), overlays };
}

/** 场景和正文遮光共享一次测量，空闲动画帧不读 DOM。 */
export function observeLandscape(host: PixiHdStageHost) {
  const root = document.getElementById('m2Window')!;
  const style = document.documentElement.style;
  let raf = 0;
  let pending = true;
  const transitioning = new Set<Element>();
  const resize = new ResizeObserver(schedule);
  function flush() {
    raf = 0;
    if (pending) {
      resize.disconnect();
      root.querySelectorAll(landmarks).forEach(node => resize.observe(node));
      pending = false;
    }
    const layout = measure();
    const { stage, prose } = layout;
    style.setProperty('--land-stage-x', `${stage.x}px`);
    style.setProperty('--land-stage-y', `${stage.y}px`);
    for (const key of ['x', 'y', 'w', 'h'] as const) {
      if (prose) style.setProperty(`--land-text-${key}`, `${prose[key]}px`);
      else style.removeProperty(`--land-text-${key}`);
    }
    host.arrange(layout);
    for (const element of transitioning) if (!element.isConnected) transitioning.delete(element);
    if (transitioning.size) schedule();
  }
  function schedule() { if (!raf) raf = requestAnimationFrame(flush); }
  function change(event: TransitionEvent) {
    const node = event.target;
    if (!(node instanceof Element) || !node.matches('#m2Shell,#sidebar,#mainStage,#rightDrawer,[data-session-overview]')) return;
    if (event.type === 'transitionrun') transitioning.add(node);
    else transitioning.delete(node);
    schedule();
  }
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') { schedule(); continue; }
      for (const nodes of [record.removedNodes, record.addedNodes]) for (const node of nodes) {
        if (!(node instanceof Element) || !node.matches(landmarks) && !node.querySelector(landmarks)) continue;
        pending = true;
        schedule();
        return;
      }
    }
  });
  observer.observe(root, { subtree: true, childList: true, attributeFilter: ['inert', 'data-expanded', 'data-workspace-covered', 'data-workspace-layout'] });
  const windowResize = () => { host.resize(); schedule(); };
  const scroll = (event: Event) => {
    if (event.target instanceof Element && event.target.matches('.stream-scroll')) schedule();
  };
  root.addEventListener('scroll', scroll, true);
  window.addEventListener('resize', windowResize);
  root.addEventListener('transitionrun', change);
  root.addEventListener('transitionend', change);
  root.addEventListener('transitioncancel', change);
  flush();
  return () => {
    if (raf) cancelAnimationFrame(raf);
    resize.disconnect();
    observer.disconnect();
    window.removeEventListener('resize', windowResize);
    root.removeEventListener('scroll', scroll, true);
    root.removeEventListener('transitionrun', change);
    root.removeEventListener('transitionend', change);
    root.removeEventListener('transitioncancel', change);
  };
}
