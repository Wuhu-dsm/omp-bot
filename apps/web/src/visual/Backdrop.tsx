import { useLayoutEffect, useRef } from "react";
import { canvasPixelRatio, startCanvasLoop } from "./canvas-loop.js";
import { createCanvasPrism } from "./prism-fallback.js";
import { PrismArc } from "./prism-scene.js";
import { createWebglPrism } from "./prism-webgl.js";
import "./visual.css";

interface BackdropProps {
  /** 浅色仅显示静态光晕，不创建画布或请求动画帧。 */
  readonly light: boolean;
  /** 欢迎页构图的弧脊跨过偏左下方，对话页保持右侧文字留白。 */
  readonly welcome?: boolean;
}

function mountPrism(host: HTMLDivElement, readWelcome: () => boolean) {
  const restX = 0.68;
  const restY = 0.55;
  let pointerX = restX;
  let pointerY = restY;
  let targetX = restX;
  let targetY = restY;
  let canvas = document.createElement("canvas");
  let renderer = createWebglPrism(canvas);
  const arc = new PrismArc();
  let changedSize = true;
  let width = 1;
  let height = 1;
  let dpr = 1;

  const move = (event: PointerEvent) => {
    targetX = event.clientX / Math.max(1, window.innerWidth);
    targetY = event.clientY / Math.max(1, window.innerHeight);
  };
  const resize = () => {
    changedSize = true;
  };
  const loop = startCanvasLoop(
    (time, moving) => {
      if (!renderer) return;
      if (changedSize) {
        dpr = canvasPixelRatio();
        width = Math.max(1, Math.floor(host.clientWidth * dpr));
        height = Math.max(1, Math.floor(host.clientHeight * dpr));
        changedSize = false;
      }
      pointerX = moving ? pointerX + (targetX - pointerX) * 0.05 : restX;
      pointerY = moving ? pointerY + (targetY - pointerY) * 0.05 : restY;
      const welcome = readWelcome();
      arc.update(width, height, welcome, pointerX, pointerY);
      renderer.draw(width, height, arc, time, dpr, welcome);
    },
    () => renderer?.animated === true,
  );

  function switchToCanvas() {
    canvas.removeEventListener("webglcontextlost", switchToCanvas);
    window.removeEventListener("pointermove", move);
    renderer?.dispose();
    // 设置过 WebGL 上下文的画布不能切换为 2D，须替换实际节点。
    canvas = document.createElement("canvas");
    renderer = createCanvasPrism(canvas);
    host.replaceChildren(canvas);
    loop.invalidate();
  }

  if (renderer) {
    host.replaceChildren(canvas);
    canvas.addEventListener("webglcontextlost", switchToCanvas);
    window.addEventListener("pointermove", move);
  } else {
    switchToCanvas();
  }
  window.addEventListener("resize", resize);
  return {
    invalidate: loop.invalidate,
    dispose() {
      loop.dispose();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", move);
      canvas.removeEventListener("webglcontextlost", switchToCanvas);
      renderer?.dispose();
      canvas.remove();
    },
  };
}

/** 全窗装饰底层，供工作台内容在其上独立叠放。 */
export function Backdrop({ light, welcome = false }: BackdropProps) {
  const host = useRef<HTMLDivElement>(null);
  const layout = useRef(welcome);
  const invalidate = useRef<() => void>(null);
  useLayoutEffect(() => {
    layout.current = welcome;
    invalidate.current?.();
  }, [welcome]);
  useLayoutEffect(() => {
    if (light || !host.current) return;
    const prism = mountPrism(host.current, () => layout.current);
    invalidate.current = prism.invalidate;
    return () => {
      prism.dispose();
      invalidate.current = null;
    };
  }, [light]);
  return <div aria-hidden="true" className="omp-backdrop" data-light={light} ref={host} />;
}
