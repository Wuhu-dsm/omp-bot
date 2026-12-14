import { useLayoutEffect, useRef } from "react";
import { canvasPixelRatio, startCanvasLoop } from "./canvas-loop.js";
import { MoonController } from "./moon-scene.js";
import { createCanvasPrism } from "./prism-fallback.js";
import { PrismArc } from "./prism-scene.js";
import { createWebglPrism } from "./prism-webgl.js";
import "./visual.css";

interface BackdropProps {
  /** 浅色仅显示静态光晕，不创建画布或请求动画帧。 */
  readonly light: boolean;
  /** 欢迎页与对话页构图及亮度微调；深色模式均展示月面与交互。 */
  readonly welcome?: boolean;
  /** 当前处于运行中任务时，月面切为测绘扫描脉冲态；空闲时展示探照灯与点击震荡。 */
  readonly running?: boolean;
}

function bindMoonEvents(moon: MoonController, invalidate: () => void) {
  const move = (event: PointerEvent) => {
    moon.move(event.target, event.clientX, event.clientY, window.innerWidth, window.innerHeight);
  };
  const leave = () => moon.leave();
  const down = (event: PointerEvent) => {
    if (event.button !== 0) return;
    if (
      moon.impact(event.target, event.clientX, event.clientY, window.innerWidth, window.innerHeight)
    ) {
      invalidate();
    }
  };
  const up = (event: PointerEvent) => {
    if (event.pointerType === "touch") moon.leave();
  };
  const focusChange = () => {
    moon.setEditing(Boolean(document.activeElement?.closest(".composer textarea")));
  };
  window.addEventListener("pointermove", move);
  document.documentElement.addEventListener("pointerleave", leave);
  document.addEventListener("pointerdown", down);
  document.addEventListener("pointerup", up);
  document.addEventListener("pointercancel", leave);
  document.addEventListener("focusin", focusChange);
  document.addEventListener("focusout", focusChange);
  return () => {
    window.removeEventListener("pointermove", move);
    document.documentElement.removeEventListener("pointerleave", leave);
    document.removeEventListener("pointerdown", down);
    document.removeEventListener("pointerup", up);
    document.removeEventListener("pointercancel", leave);
    document.removeEventListener("focusin", focusChange);
    document.removeEventListener("focusout", focusChange);
  };
}

function mountPrism(host: HTMLDivElement, readWelcome: () => boolean, readRunning: () => boolean) {
  const arc = new PrismArc();
  const moon = new MoonController();
  let canvas = document.createElement("canvas");
  let invalidate = () => {};
  let renderer = createWebglPrism(canvas, () => {
    moon.markReady();
    invalidate();
  });
  let changedSize = true;
  let width = 1;
  let height = 1;
  let dpr = 1;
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
        moon.resize(host.clientWidth, host.clientHeight, dpr);
        changedSize = false;
      }
      const welcome = readWelcome();
      moon.setRunning(readRunning());
      const moonState = moon.step(moving);
      arc.update(width, height, welcome, moonState.mouseX, moonState.mouseY, moonState.ready);
      renderer.draw(width, height, arc, time, dpr, welcome, moonState);
    },
    () => renderer?.animated === true,
  );
  invalidate = loop.invalidate;
  let unbindMoon = () => {};

  function switchToCanvas() {
    canvas.removeEventListener("webglcontextlost", switchToCanvas);
    unbindMoon();
    unbindMoon = () => {};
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
    unbindMoon = bindMoonEvents(moon, loop.invalidate);
  } else {
    switchToCanvas();
  }
  window.addEventListener("resize", resize);
  return {
    invalidate: loop.invalidate,
    dispose() {
      loop.dispose();
      window.removeEventListener("resize", resize);
      unbindMoon();
      canvas.removeEventListener("webglcontextlost", switchToCanvas);
      renderer?.dispose();
      canvas.remove();
    },
  };
}

/** 全窗装饰底层，供工作台内容在其上独立叠放。 */
export function Backdrop({ light, welcome = false, running = false }: BackdropProps) {
  const host = useRef<HTMLDivElement>(null);
  const layout = useRef(welcome);
  const activeRun = useRef(running);
  const invalidate = useRef<() => void>(null);
  useLayoutEffect(() => {
    layout.current = welcome;
    invalidate.current?.();
  }, [welcome]);
  useLayoutEffect(() => {
    activeRun.current = running;
    invalidate.current?.();
  }, [running]);
  useLayoutEffect(() => {
    if (light || !host.current) return;
    const prism = mountPrism(
      host.current,
      () => layout.current,
      () => activeRun.current,
    );
    invalidate.current = prism.invalidate;
    return () => {
      prism.dispose();
      invalidate.current = null;
    };
  }, [light]);
  return <div aria-hidden="true" className="omp-backdrop" data-light={light} ref={host} />;
}
