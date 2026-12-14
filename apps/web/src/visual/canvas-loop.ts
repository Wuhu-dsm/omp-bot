/** 画布时钟暂停隐藏的窗口；减弱动效时仅在场景失效后补一帧。 */
export function startCanvasLoop(
  draw: (seconds: number, moving: boolean) => void,
  animates: () => boolean = () => true,
): CanvasLoop {
  const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
  let frame: number | undefined;
  let previous: number | undefined;
  let seconds = 0;

  const invalidate = () => {
    if (!document.hidden && frame === undefined) frame = requestAnimationFrame(render);
  };
  const pause = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    previous = undefined;
  };
  const refresh = () => {
    pause();
    invalidate();
  };
  const render = (now: number) => {
    frame = undefined;
    if (document.hidden) {
      previous = undefined;
      return;
    }
    const moving = !preference.matches && animates();
    if (moving && previous !== undefined) seconds += Math.min(now - previous, 50) / 1000;
    previous = moving ? now : undefined;
    draw(moving ? seconds : 0, moving);
    if (moving) invalidate();
  };

  document.addEventListener("visibilitychange", refresh);
  preference.addEventListener("change", refresh);
  window.addEventListener("resize", invalidate);
  invalidate();
  return {
    invalidate,
    dispose() {
      pause();
      document.removeEventListener("visibilitychange", refresh);
      preference.removeEventListener("change", refresh);
      window.removeEventListener("resize", invalidate);
    },
  };
}

interface CanvasLoop {
  /** 请求重绘，并合并同一帧内的多次请求。 */
  invalidate(): void;
  /** 停止调度并移除窗口监听。 */
  dispose(): void;
}

/** 限制高分屏缓冲区开销，与原型最多 2 倍像素密度一致。 */
export function canvasPixelRatio(): number {
  return Math.min(window.devicePixelRatio || 1, 2);
}

/** 返回可复现的均匀随机序列，保证切换主题或改变窗口大小时纹理不随机跳变。 */
export function seededRandom(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
