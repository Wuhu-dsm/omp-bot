/**
 * 方案三渲染子模块：电路余晖、数据包、π 量子核心、次级芯片 LED、拖拽电弧与纳米虫渲染
 */

import { clamp, drawPixelGlow, hexToRgb, plotPixelLine } from './core.js';
import { NANOBOT_FRAMES, PIXEL_GLYPHS, drawPixelGlyph } from './pixel-glyphs.js';

export const MATRIX_NEON = [
  { hex: '#00dbe4', rgb: hexToRgb('#00dbe4') },
  { hex: '#f84fcc', rgb: hexToRgb('#f84fcc') },
  { hex: '#9362f4', rgb: hexToRgb('#9362f4') },
  { hex: '#39ff88', rgb: hexToRgb('#39ff88') },
];
const RGB_AMBER = hexToRgb('#ff9e2c');

const MATRIX_LIGHT = [
  { hex: '#0284c7', rgb: hexToRgb('#0284c7') },
  { hex: '#d926a9', rgb: hexToRgb('#d926a9') },
  { hex: '#7c3aed', rgb: hexToRgb('#7c3aed') },
  { hex: '#059669', rgb: hexToRgb('#059669') },
];

/** 渲染右侧 π 量子核心处理器（支持深浅双主题光学配色） */
function renderQuantumCore(ctx, core, t, bloom, running, pending, isLight) {
  const { x, y, size } = core;
  const half = Math.floor(size * 0.5);
  const x0 = x - half;
  const y0 = y - half;
  const pulse = 0.65 + 0.35 * Math.sin(t * (running ? 8 : 2.6));
  const pal = isLight ? MATRIX_LIGHT : MATRIX_NEON;
  const coreRgb = pending ? RGB_AMBER : running ? pal[0].rgb : pal[1].rgb;

  drawPixelGlow(ctx, x, y, Math.round(size * (running ? 1.65 : 1.25)), coreRgb, (isLight ? 0.22 : 0.38) * pulse * bloom);

  ctx.fillStyle = pending ? '#d97706' : running ? pal[0].hex : pal[2].hex;
  ctx.globalAlpha = 0.48 + pulse * 0.48;
  ctx.fillRect(x0, y0, size, 1);
  ctx.fillRect(x0, y0 + size - 1, size, 1);
  ctx.fillRect(x0, y0, 1, size);
  ctx.fillRect(x0 + size - 1, y0, 1, size);
  ctx.globalAlpha = 1;

  for (let dy = 3; dy < size - 3; dy += 2) {
    for (let dx = 3; dx < size - 3; dx += 2) {
      const wave = Math.sin((dx + dy) * 0.45 - t * (running ? 9 : 3.2));
      if (wave > 0.55) {
        ctx.fillStyle = pending
          ? 'rgba(217,119,6,0.28)'
          : wave > 0.85 ? 'rgba(2,132,199,0.28)' : 'rgba(124,58,237,0.22)';
        ctx.fillRect(x0 + dx, y0 + dy, 1, 1);
      }
    }
  }

  const scale = size >= 30 ? 2 : 1;
  drawPixelGlyph(
    ctx,
    PIXEL_GLYPHS.pi,
    x - Math.floor(3.5 * scale),
    y - Math.floor(3.5 * scale),
    pending ? '#d97706' : running ? pal[0].hex : pal[1].hex,
    isLight ? '#182032' : '#ffffff',
    scale,
  );
}

/** 渲染方案三全帧动态霓虹电路、纳米虫生态与交互特效 */
export function renderMatrixFrame(ctx, pcb, sim, state) {
  const { w, h, time: t, bloom, runState, mode, pointer, isLight } = state;
  const running = runState === 'running';
  const pending = runState === 'pending';
  const pal = isLight ? MATRIX_LIGHT : MATRIX_NEON;

  ctx.drawImage(pcb.staticCanvas, 0, 0);

  for (let i = 0; i < pcb.chips.length; i++) {
    const ch = pcb.chips[i];
    const blink = Math.sin(t * (running ? 7.5 : 2.4) + i * 1.9);
    if (blink > -0.1) {
      const col = pending ? '#d97706' : isLight ? pal[i % 3].hex : ch.accent;
      ctx.fillStyle = col;
      ctx.fillRect(ch.x + ch.w - 4, ch.y + ch.h - 4, 2, 2);
      drawPixelGlow(ctx, ch.x + ch.w - 3, ch.y + ch.h - 3, 6, hexToRgb(col), (isLight ? 0.14 : 0.22) * bloom);
    }
  }

  for (let i = 0; i < pcb.edges.length; i++) {
    const e = pcb.edges[i];
    if (e.glow <= 0.04) continue;
    const na = pcb.nodes[e.a];
    const nb = pcb.nodes[e.b];
    const rgb = pending ? RGB_AMBER : pal[e.tint % pal.length].rgb;
    const alpha = clamp(e.glow * (isLight ? 0.72 : (0.68 + bloom * 0.25)), 0, 0.96);
    plotPixelLine(ctx, na.x, na.y, nb.x, nb.y, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha.toFixed(2)})`);
  }

  for (let i = 0; i < pcb.nodes.length; i++) {
    const nd = pcb.nodes[i];
    if (nd.energy <= 0.08) continue;
    const col = pending ? { hex: '#d97706', rgb: RGB_AMBER } : pal[nd.hue % pal.length];
    if (nd.energy > 0.30) {
      drawPixelGlow(ctx, nd.x, nd.y, Math.round(5 + nd.energy * 8), col.rgb, nd.energy * (isLight ? 0.22 : 0.42) * bloom);
    }
    ctx.fillStyle = !isLight && nd.energy > 0.85 ? '#ffffff' : col.hex;
    ctx.fillRect(nd.x - 1, nd.y - 1, 3, 3);
  }

  for (let i = 0; i < sim.packets.length; i++) {
    const pk = sim.packets[i];
    const a = pcb.nodes[pk.from];
    const b = pcb.nodes[pk.to];
    const x = a.x + (b.x - a.x) * pk.progress;
    const y = a.y + (b.y - a.y) * pk.progress;
    const col = pending ? { hex: '#d97706', rgb: RGB_AMBER } : pal[pk.colorIdx % pal.length];
    drawPixelGlow(ctx, x, y, 7, col.rgb, (isLight ? 0.24 : 0.46) * bloom);
    ctx.fillStyle = isLight ? col.hex : '#ffffff';
    ctx.fillRect(Math.round(x), Math.round(y), 2, 2);
    const backX = a.x + (b.x - a.x) * Math.max(0, pk.progress - 0.14);
    const backY = a.y + (b.y - a.y) * Math.max(0, pk.progress - 0.14);
    ctx.fillStyle = col.hex;
    ctx.fillRect(Math.round(backX), Math.round(backY), 1, 1);
  }

  renderQuantumCore(ctx, pcb.core, t, bloom, running, pending, isLight);

  for (let i = 0; i < sim.waves.length; i++) {
    const wv = sim.waves[i];
    const rad = Math.round(wv.r);
    const rgb = isLight ? pal[0].rgb : wv.rgb;
    ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${clamp(wv.life * (isLight ? 0.65 : 0.88), 0, 1).toFixed(2)})`;
    const steps = clamp(Math.round(rad * 1.8), 20, 72);
    for (let s = 0; s < steps; s++) {
      const ang = (s / steps) * Math.PI * 2;
      ctx.fillRect(Math.round(wv.x + Math.cos(ang) * rad), Math.round(wv.y + Math.sin(ang) * rad), 1, 1);
    }
  }

  if (sim.dragAnchor) {
    const { x: ax, y: ay } = sim.dragAnchor;
    let prevX = ax;
    let prevY = ay;
    for (let s = 1; s <= 7; s++) {
      const k = s / 7;
      const jitter = s === 7 ? 0 : Math.sin(t * 48 + s * 4.7) * 5;
      const nx = ax + (pointer.x - ax) * k + jitter;
      const ny = ay + (pointer.y - ay) * k - jitter * 0.7;
      plotPixelLine(ctx, prevX, prevY, nx, ny, s % 2 === 0 ? pal[0].hex : pal[1].hex);
      prevX = nx;
      prevY = ny;
    }
    drawPixelGlow(ctx, pointer.x, pointer.y, 11, pal[1].rgb, (isLight ? 0.25 : 0.52) * bloom);
  }

  for (let i = 0; i < sim.nanobots.length; i++) {
    const bot = sim.nanobots[i];
    const botCol = isLight ? pal[i % 4].hex : bot.color;
    for (let tr = 0; tr < bot.trail.length; tr++) {
      const pt = bot.trail[tr];
      ctx.fillStyle = botCol;
      ctx.globalAlpha = ((tr + 1) / (bot.trail.length + 1)) * 0.45;
      ctx.fillRect(Math.round(pt[0]), Math.round(pt[1]), 1, 1);
    }
    ctx.globalAlpha = 1;

    const frame = NANOBOT_FRAMES[Math.floor(t * (bot.excited > 0.2 ? 12 : 6) + bot.phase) & 1];
    const bx = Math.round(bot.x) - 2;
    const by = Math.round(bot.y - bot.hop) - 2;
    drawPixelGlow(ctx, bot.x, bot.y, 8, hexToRgb(botCol), (isLight ? 0.18 : 0.32 + bot.excited * 0.36) * bloom);
    drawPixelGlyph(ctx, frame, bx, by, botCol, isLight ? '#182032' : '#ffffff', 1);
    if (bot.excited > 0.5) {
      ctx.fillStyle = isLight ? '#d926a9' : '#ffffff';
      ctx.fillRect(Math.round(bot.x), by - 3, 1, 2);
    }
  }

  for (let i = 0; i < sim.sparks.length; i++) {
    const sp = sim.sparks[i];
    ctx.globalAlpha = clamp(sp.life, 0, 1);
    ctx.fillStyle = isLight ? pal[i % 4].hex : sp.color;
    ctx.fillRect(Math.round(sp.x), Math.round(sp.y), 1, 1);
  }
  ctx.globalAlpha = 1;

  if (pointer.active) {
    drawPixelGlow(ctx, pointer.x, pointer.y, 15, pal[0].rgb, (isLight ? 0.14 : 0.22) * bloom);
  }

  if (mode === 'ambient') {
    const grad = ctx.createLinearGradient(0, 0, w * 0.52, 0);
    grad.addColorStop(0, isLight ? 'rgba(255,255,255,0.62)' : 'rgba(7,7,8,0.44)');
    grad.addColorStop(1, isLight ? 'rgba(255,255,255,0)' : 'rgba(7,7,8,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, Math.ceil(w * 0.52), h);
  }
}
