/**
 * 方案二特效子模块：条纹切割太阳、自转 3D 像素全息八面体与运行态频谱均衡器
 */

import { clamp, drawPixelGlow, hexToRgb, plotPixelLine } from './core.js';

const RGB_PINK = hexToRgb('#f84fcc');
const RGB_AMBER = hexToRgb('#ff9e2c');

const OCTA_VERTS = [
  [0, -1.25, 0], [0, 1.25, 0], [-1, 0, 0],
  [1, 0, 0], [0, 0, -1], [0, 0, 1],
];
const OCTA_EDGES = [
  [0, 2], [0, 3], [0, 4], [0, 5],
  [1, 2], [1, 3], [1, 4], [1, 5],
  [2, 4], [4, 3], [3, 5], [5, 2],
];

/** 从预烘烤太阳缓存按扫描切口与 Glitch 错行高速拷贝太阳 */
export function renderOutrunSun(ctx, bg, steer, t, bloom, pending, sunGlitch) {
  const cx = Math.round(bg.sunX - steer * 5);
  const cy = bg.sunY;
  const r = bg.sunR;
  const src = pending ? bg.sunPendingCanvas : bg.sunCanvas;
  const srcW = src.width;

  drawPixelGlow(ctx, cx, cy, Math.round(r * 1.85), pending ? RGB_AMBER : RGB_PINK, 0.40 * bloom);

  const scanPhase = (t * 0.55) % 1;
  const topY = cy - r;
  for (let row = 0; row < srcW; row++) {
    const py = topY + row - 1;
    if (py >= bg.horizonY) break;
    const ny = row / srcW;
    if (ny > 0.44) {
      const bandLocal = ((ny - 0.44) * 11 + scanPhase) % 1;
      const gapWidth = clamp((ny - 0.42) * 0.85, 0.08, 0.52);
      if (bandLocal < gapWidth) continue;
    }

    let shift = 0;
    if (sunGlitch > 0.05 && ((py + Math.floor(t * 40)) % 7 === 0)) {
      shift = Math.round(Math.sin(py * 1.7 + t * 50) * 6 * sunGlitch);
    }
    if (shift !== 0) {
      ctx.globalAlpha = 0.55;
      ctx.drawImage(src, 0, row, srcW, 1, cx - r - 1 + shift - 2, py, srcW, 1);
      ctx.globalAlpha = 1;
    }
    ctx.drawImage(src, 0, row, srcW, 1, cx - r - 1 + shift, py, srcW, 1);
  }
}

/** 绘制空中自转 3D 像素全息八面体 */
export function renderHoloPrism(ctx, cx, cy, scale, t, color, phase) {
  const ay = t * 0.9 + phase;
  const ax = 0.38 + Math.sin(t * 0.7 + phase) * 0.22;
  const cosY = Math.cos(ay);
  const sinY = Math.sin(ay);
  const cosX = Math.cos(ax);
  const sinX = Math.sin(ax);
  const proj = [];
  for (let i = 0; i < OCTA_VERTS.length; i++) {
    const [vx, vy, vz] = OCTA_VERTS[i];
    const rx = vx * cosY - vz * sinY;
    const rz1 = vx * sinY + vz * cosY;
    const ry = vy * cosX - rz1 * sinX;
    const rz = vy * sinX + rz1 * cosX;
    const persp = 3.2 / (3.2 + rz);
    proj.push([cx + rx * scale * persp, cy + ry * scale * persp]);
  }
  for (let i = 0; i < OCTA_EDGES.length; i++) {
    const [a, b] = OCTA_EDGES[i];
    plotPixelLine(ctx, proj[a][0], proj[a][1], proj[b][0], proj[b][1], color);
  }
}

/** 运行中状态：地平线跳动的赛博像素频谱均衡器 */
export function renderEqualizer(ctx, w, bg, t, bloom) {
  const barCount = 34;
  const barW = Math.max(2, Math.floor((w * 0.58) / barCount) - 1);
  const startX = Math.round(bg.sunX - (barCount * (barW + 1)) * 0.5);
  const baseY = bg.horizonY - 1;
  for (let i = 0; i < barCount; i++) {
    const norm = Math.abs((i / (barCount - 1)) * 2 - 1);
    const env = 1 - norm * 0.68;
    const val = (0.28 + 0.72 * Math.abs(Math.sin(t * 7.5 + i * 0.72) * Math.cos(t * 3.1 - i * 0.41))) * env;
    const barH = Math.max(2, Math.round(val * 22 * bloom));
    const bx = startX + i * (barW + 1);
    for (let seg = 0; seg < barH; seg += 2) {
      const ratio = seg / 22;
      ctx.fillStyle = ratio > 0.65 ? '#66f7ff' : ratio > 0.3 ? '#f84fcc' : '#9362f4';
      ctx.fillRect(bx, baseY - seg - 1, barW, 1);
    }
  }
}
