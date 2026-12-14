import { useLayoutEffect, useRef } from "react";
import { canvasPixelRatio, startCanvasLoop } from "./canvas-loop.js";
import { createPiPath, piHeight, piWidth } from "./pi-geometry.js";
import { composePi, createPiMaterial, drawPiBody } from "./pi-material.js";
import { createPiPalette, createPiParticles, drawPiParticles } from "./pi-particles.js";
import "./visual.css";

interface PiSculptureProps {
  /** 浅色光学晶体或深色霓虹材质。 */
  readonly light: boolean;
}

function mountSculpture(canvas: HTMLCanvasElement, readLight: () => boolean) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const off = document.createElement("canvas");
  const buffer = off.getContext("2d");
  if (!buffer) return;

  const particles = createPiParticles();
  const path = createPiPath();
  let light = readLight();
  let palette = createPiPalette(light);
  let material = createPiMaterial(buffer, ctx, light);
  let dpr = 0;
  let mouseX = -999;
  let mouseY = -999;
  const move = (event: PointerEvent) => {
    const bounds = canvas.getBoundingClientRect();
    mouseX = ((event.clientX - bounds.left) / bounds.width) * piWidth;
    mouseY = ((event.clientY - bounds.top) / bounds.height) * piHeight;
  };
  const leave = () => {
    mouseX = -999;
    mouseY = -999;
  };
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerleave", leave);

  const loop = startCanvasLoop((time, moving) => {
    const ratio = canvasPixelRatio();
    const nextLight = readLight();
    if (ratio !== dpr) {
      dpr = ratio;
      canvas.width = off.width = Math.floor(piWidth * dpr);
      canvas.height = off.height = Math.floor(piHeight * dpr);
      const x = canvas.width / piWidth;
      const y = canvas.height / piHeight;
      ctx.setTransform(x, 0, 0, y, 0, 0);
      buffer.setTransform(x, 0, 0, y, 0, 0);
    }
    if (nextLight !== light) {
      light = nextLight;
      palette = createPiPalette(light);
      material = createPiMaterial(buffer, ctx, light);
    }
    const rise = moving ? Math.sin(time * 1.45) * 2.4 : 0;
    const shine = moving ? ((time * 0.34) % 1.8) - 0.35 : 0.45;
    buffer.clearRect(0, 0, piWidth, piHeight);
    buffer.save();
    buffer.translate(0, rise);
    drawPiBody(buffer, path, material, light, shine);
    if (!light) buffer.globalCompositeOperation = "lighter";
    drawPiParticles(buffer, particles, palette, time, moving, shine, mouseX, mouseY - rise);
    buffer.restore();
    composePi(ctx, off, material, time, light);
  });

  return {
    invalidate: loop.invalidate,
    dispose() {
      loop.dispose();
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", leave);
      // 组件卸载时收回主、离屏两张像素缓冲。
      canvas.width = off.width = 0;
      canvas.height = off.height = 0;
    },
  };
}

/** 欢迎页的湿镜 π 雕塑和定稿字标。 */
export function PiSculpture({ light }: PiSculptureProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useRef(light);
  const invalidate = useRef<() => void>(null);
  useLayoutEffect(() => {
    theme.current = light;
    invalidate.current?.();
  }, [light]);
  useLayoutEffect(() => {
    if (!canvas.current) return;
    const sculpture = mountSculpture(canvas.current, () => theme.current);
    if (!sculpture) return;
    invalidate.current = sculpture.invalidate;
    return () => {
      sculpture.dispose();
      invalidate.current = null;
    };
  }, []);
  return (
    <div className="omp-pi-stage">
      <canvas aria-label="omp-bot 湿镜 π 雕塑" ref={canvas} width={piWidth} height={piHeight} />
      <span className="omp-pi-wordmark">omp-bot</span>
    </div>
  );
}
