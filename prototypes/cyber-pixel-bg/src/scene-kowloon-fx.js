/**
 * 方案一特效子模块：九龙雨夜汉字招牌、像素分叉雷暴与逐行湿地波纹倒影
 */

import { clamp, drawPixelGlow, hexToRgb, plotPixelLine } from './core.js';
import { PIXEL_GLYPHS, drawPixelGlyph } from './pixel-glyphs.js';

const RGB_CYAN = hexToRgb('#00dbe4');

/** 生成分叉像素闪电折线节点 */
export function createLightningBolt(x0, y0, targetY, rng) {
  const segments = [];
  let cx = x0;
  let cy = y0;
  const steps = 10;
  const dy = (targetY - y0) / steps;
  for (let i = 0; i < steps; i++) {
    const nx = cx + (rng() - 0.5) * 20;
    const ny = cy + dy;
    segments.push([cx, cy, nx, ny, 1]);
    if (rng() > 0.52) {
      const bx = nx + (rng() - 0.5) * 26;
      const by = ny + dy * (0.8 + rng() * 1.1);
      segments.push([nx, ny, bx, by, 0.55]);
    }
    cx = nx;
    cy = ny;
  }
  return segments;
}

/** 渲染近景汉字点阵霓虹悬挑招牌（支持灯管接触不良微闪与 EMP 超载高亮） */
export function renderKowloonSigns(ctx, signs, t, nearOffsetX, bloom, running, overload, isLight = false) {
  for (let i = 0; i < signs.length; i++) {
    const s = signs[i];
    const sx = Math.round(s.x + nearOffsetX);
    const sy = s.y;
    const flickerWave = Math.sin(t * 9.5 + s.flickerSeed) * Math.sin(t * 23.1 + s.phase);
    const dimmed = !running && overload < 0.1 && flickerWave > 0.89;
    const alpha = dimmed ? 0.34 : clamp(0.90 + Math.sin(t * 3 + s.phase) * 0.08 + overload * 0.25, 0.34, 1);

    drawPixelGlow(
      ctx,
      sx + s.w * 0.5,
      sy + s.h * 0.5,
      Math.round(s.h * 0.82),
      s.glow,
      (dimmed ? 0.10 : isLight ? 0.26 : 0.48) * bloom * (1 + overload * 0.6),
    );

    ctx.fillStyle = isLight ? 'rgba(255,255,255,0.92)' : 'rgba(7,6,14,0.94)';
    ctx.fillRect(sx, sy, s.w, s.h);
    ctx.fillStyle = s.color;
    ctx.globalAlpha = alpha;
    ctx.fillRect(sx, sy, s.w, 1);
    ctx.fillRect(sx, sy + s.h - 1, s.w, 1);
    ctx.fillRect(sx, sy, 1, s.h);
    ctx.fillRect(sx + s.w - 1, sy, 1, s.h);

    for (let g = 0; g < s.glyphs.length; g++) {
      const glyph = PIXEL_GLYPHS[s.glyphs[g]];
      if (!glyph) continue;
      const gx = sx + Math.floor((s.w - glyph[0].length) * 0.5);
      const gy = sy + 3 + g * 10;
      drawPixelGlyph(
        ctx,
        glyph,
        gx,
        gy,
        overload > 0.3 ? (isLight ? '#111827' : '#ffffff') : s.color,
        isLight ? '#182032' : '#ffffff',
        1,
      );
    }
    ctx.globalAlpha = 1;
  }
}

/** 渲染像素雷暴折线与 EMP 扩散环 */
export function renderStormFx(ctx, bolts, bursts) {
  for (let i = 0; i < bolts.length; i++) {
    const bolt = bolts[i];
    ctx.globalAlpha = clamp(bolt.life, 0, 1);
    for (let s = 0; s < bolt.segments.length; s++) {
      const [x0, y0, x1, y1, weight] = bolt.segments[s];
      plotPixelLine(ctx, x0, y0, x1, y1, weight > 0.8 ? '#ffffff' : bolt.color);
    }
    ctx.globalAlpha = 1;
  }
  for (let i = 0; i < bursts.length; i++) {
    const b = bursts[i];
    const rad = Math.round(b.r);
    drawPixelGlow(ctx, b.x, b.y, Math.round(rad * 0.9), RGB_CYAN, b.life * 0.45);
    ctx.fillStyle = `rgba(248,79,204,${(b.life * 0.9).toFixed(2)})`;
    for (let a = 0; a < 32; a++) {
      const theta = (a / 32) * Math.PI * 2;
      ctx.fillRect(Math.round(b.x + Math.cos(theta) * rad), Math.round(b.y + Math.sin(theta) * rad), 1, 1);
    }
  }
}

/** 将地平线以上实时画面倒影至湿润运河水面，叠加逐行像素水波错位与霓虹水光 */
export function renderKowloonWater(ctx, w, h, horizonY, signs, nearX, ripples, t, bloom, overload, isLight = false) {
  const waterH = h - horizonY;
  if (waterH <= 2) return;

  ctx.fillStyle = isLight ? '#d5e4f5' : '#07060f';
  ctx.fillRect(0, horizonY, w, waterH);

  // 先在湿地底面铺一层来自近景招牌的纵向漫射霓虹光柱
  for (let i = 0; i < signs.length; i++) {
    const s = signs[i];
    const cx = Math.round(s.x + nearX + s.w * 0.5);
    drawPixelGlow(ctx, cx, horizonY + waterH * 0.42, Math.round(waterH * 0.85), s.glow, (isLight ? 0.16 : 0.30) * bloom);
  }

  // 逐行倒影采样 + 像素水平正弦错行波纹
  const srcCanvas = ctx.canvas;
  for (let row = 0; row < waterH; row++) {
    const progress = row / waterH;
    const srcY = Math.max(0, horizonY - 1 - Math.floor(row * 1.15));
    const amp = 0.9 + progress * 3.0 + overload * 1.8;
    const shift = Math.round(Math.sin(row * 0.42 + t * 3.1 + Math.sin(row * 0.13) * 1.4) * amp);
    ctx.globalAlpha = clamp((0.76 - progress * 0.42) * (0.88 + bloom * 0.16), 0.20, 0.88);
    ctx.drawImage(srcCanvas, 0, srcY, w, 1, shift, horizonY + row, w, 1);
    if ((row & 1) === 1) {
      ctx.globalAlpha = (isLight ? 0.12 : 0.22) + progress * 0.18;
      ctx.fillStyle = isLight ? '#eaf3ff' : '#05040b';
      ctx.fillRect(0, horizonY + row, w, 1);
    }
  }
  ctx.globalAlpha = 1;

  // 河堤水际发丝霓虹反光线
  ctx.fillStyle = 'rgba(0,219,228,0.52)';
  ctx.fillRect(0, horizonY, w, 1);

  for (let i = 0; i < ripples.length; i++) {
    const rp = ripples[i];
    if (rp.delay && rp.delay > 0) continue;
    const rx = Math.max(2, Math.round(rp.r));
    const ry = Math.max(1, Math.round(rp.r * 0.28));
    ctx.fillStyle = `rgba(${rp.color[0]},${rp.color[1]},${rp.color[2]},${(rp.life * 0.88).toFixed(2)})`;
    for (let a = 0; a < 24; a++) {
      const theta = (a / 24) * Math.PI * 2;
      const px = Math.round(rp.x + Math.cos(theta) * rx);
      const py = Math.round(rp.y + Math.sin(theta) * ry);
      if (py >= horizonY) ctx.fillRect(px, py, 1, 1);
    }
  }
}
