import { seededRandom } from "./canvas-loop.js";
import type { PrismArc, PrismRenderer } from "./prism-scene.js";

function rasterize(image: ImageData, arc: PrismArc, ratio: number, opacity: number) {
  const { width, height, data } = image;
  const random = seededRandom(19601);
  const centerX = arc.x * ratio;
  const centerY = arc.y * ratio;
  const radius = arc.radius * ratio;
  const scale = arc.scale * ratio * 2;
  for (let y = 0; y < height; y++) {
    const dySquared = (y - centerY) ** 2;
    for (let x = 0; x < width; x++) {
      const d = (radius - Math.sqrt((x - centerX) ** 2 + dySquared)) / scale;
      if (d < 0) continue;
      const cyan = Math.exp(-d / 8);
      const pink = Math.exp(-d / 65) * Math.min(1, d / 5) * 0.85;
      const plum = Math.exp(-d / 280) * Math.min(1, d / 14) * 0.65;
      const grain = random();
      if (grain >= cyan + pink + plum) continue;
      const index = (y * width + x) * 4;
      const rim = d < 3 || grain < cyan;
      const mid = !rim && grain < cyan + pink;
      data[index] = rim ? 15 : mid ? 248 : 118;
      data[index + 1] = rim ? 224 : mid ? 79 : 20;
      data[index + 2] = rim ? 244 : mid ? 204 : 88;
      data[index + 3] = (rim ? 235 : mid ? 215 : 185) * opacity;
    }
  }
}

/** 缺少 WebGL2 时只在窗口尺寸或构图变化后重画 2D 像素弧。 */
export function createCanvasPrism(canvas: HTMLCanvasElement): PrismRenderer | undefined {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  let previousWidth = 0;
  let previousHeight = 0;
  let previousWelcome: boolean | undefined;
  let image: ImageData | undefined;
  return {
    animated: false,
    draw(width, height, arc, _time, dpr, welcome) {
      if (width === previousWidth && height === previousHeight && welcome === previousWelcome)
        return;
      previousWidth = width;
      previousHeight = height;
      previousWelcome = welcome;
      const ratio = Math.min(0.5 / dpr, 960 / width, 540 / height);
      const rasterWidth = Math.max(1, Math.round(width * ratio));
      const rasterHeight = Math.max(1, Math.round(height * ratio));
      if (!image || image.width !== rasterWidth || image.height !== rasterHeight) {
        canvas.width = rasterWidth;
        canvas.height = rasterHeight;
        image = ctx.createImageData(rasterWidth, rasterHeight);
      } else {
        image.data.fill(0);
      }
      rasterize(image, arc, ratio, welcome ? 1 : 0.86);
      ctx.putImageData(image, 0, 0);
    },
    dispose() {
      image = undefined;
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}
