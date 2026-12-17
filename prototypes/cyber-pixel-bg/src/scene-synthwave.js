/**
 * 方案二主引擎：《合成波 · 无限光网格》（Synthwave Horizon）
 *
 * 结合预烘烤 Bayer 太阳、双层雄浑锯齿山脉、3D 波浪形变透视发光网格、
 * 地面太阳光路倒影、按住超光速跃迁与点击低音音爆波互动。
 */

import { clamp, drawPixelGlow, hexToRgb, plotPixelLine } from './core.js';
import { PIXEL_GLYPHS, drawPixelGlyph } from './pixel-glyphs.js';
import { buildSynthwaveBackdrop } from './scene-synthwave-sky.js';
import { renderEqualizer, renderHoloPrism, renderOutrunSun } from './scene-synthwave-fx.js';

const RGB_PINK = hexToRgb('#f84fcc');
const RGB_CYAN = hexToRgb('#00dbe4');
const RGB_AMBER = hexToRgb('#ff9e2c');

/** 创建《合成波 · 无限光网格》背景场景实例 */
export function createSynthwaveScene() {
  let bg = null;
  let w = 420;
  let h = 260;

  let gridScroll = 0;
  let steer = 0;
  let warp = 0;
  let sunGlitch = 0;

  const shockwaves = [];
  const sparks = [];
  const racers = [];

  function initRacers() {
    racers.length = 0;
    for (let i = 0; i < 12; i++) {
      racers.push({
        lane: (i % 2 === 0 ? -1 : 1) * (0.28 + (i % 5) * 0.26),
        z: 0.08 + (i / 12) * 0.92,
        speed: 0.35 + (i % 3) * 0.14,
        color: i % 3 === 0 ? '#00dbe4' : i % 3 === 1 ? '#f84fcc' : '#ff9e2c',
      });
    }
  }

  function resize(bw, bh, state) {
    w = bw;
    h = bh;
    bg = buildSynthwaveBackdrop(bw, bh, Boolean(state?.isLight));
    initRacers();
  }

  function onImpact(x, y) {
    if (!bg) return;
    sunGlitch = 1.0;
    const horizonY = bg.horizonY;
    const vanishX = bg.sunX + steer * 22;
    const gy = Math.max(horizonY + 4, y);
    const depth = clamp((gy - horizonY) / Math.max(1, h - horizonY), 0.06, 1.0);
    const wz = 1 / depth;
    const wx = ((x - vanishX) / Math.max(1, w * 0.45)) * wz;
    shockwaves.push({ wx, wz, r: 0.15, maxR: 9.5, amp: 9.5, life: 1.0 });

    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2 + (i % 3) * 0.13;
      const spd = 28 + (i % 5) * 16;
      sparks.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.75 + (i % 3) * 0.15,
        color: i % 2 === 0 ? '#66f7ff' : '#ff4fcc',
      });
    }
  }

  function update(dt, state) {
    if (!bg) return;
    const running = state.runState === 'running';
    warp += ((state.pointer.down ? 1 : 0) - warp) * Math.min(1, dt * 6);
    sunGlitch = Math.max(0, sunGlitch - dt * 2.2);
    steer += (((state.pointer.sx - 0.5) * 2) - steer) * Math.min(1, dt * 5);

    const speed = (running ? 1.85 : 0.92) * (1 + warp * 2.4);
    gridScroll = (gridScroll + dt * speed) % 1;

    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      r.z -= dt * r.speed * (running ? 1.7 : 1) * (1 + warp * 2.1);
      if (r.z <= 0.04) r.z += 0.96;
    }
    for (let i = shockwaves.length - 1; i >= 0; i--) {
      shockwaves[i].r += dt * 7.2;
      shockwaves[i].life -= dt * 0.88;
      if (shockwaves[i].life <= 0 || shockwaves[i].r > shockwaves[i].maxR) shockwaves.splice(i, 1);
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vx *= 0.94;
      sp.vy *= 0.94;
      sp.life -= dt * 1.4;
      if (sp.life <= 0) sparks.splice(i, 1);
    }
  }

  function sampleWaveLift(wx, wz, running, t) {
    let lift = 0;
    for (let i = 0; i < shockwaves.length; i++) {
      const sw = shockwaves[i];
      const delta = Math.hypot(wx - sw.wx, wz - sw.wz) - sw.r;
      lift += Math.exp(-(delta * delta) * 1.45) * sw.amp * sw.life;
    }
    if (running) lift += Math.max(0, Math.sin(wz * 1.6 - t * 6.2) * Math.cos(wx * 0.9)) * 1.6;
    return lift;
  }

  /** 使用 Canvas 原生 1px 折线路径绘制低分透视波动网格（深浅主题自适应） */
  function renderPerspectiveGrid(ctx, t, bloom, running, pending, isLight) {
    const horizonY = bg.horizonY;
    const groundH = h - horizonY;
    const vanishX = bg.sunX + steer * 22;

    const grad = ctx.createLinearGradient(0, horizonY, 0, h);
    if (isLight) {
      grad.addColorStop(0, '#f8e6f5');
      grad.addColorStop(0.32, '#f2f5fc');
      grad.addColorStop(1, '#ffffff');
    } else {
      grad.addColorStop(0, '#240b3e');
      grad.addColorStop(0.28, '#0c0719');
      grad.addColorStop(1, '#05050a');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, horizonY, w, groundH);

    drawPixelGlow(ctx, vanishX, horizonY + groundH * 0.22, Math.round(bg.sunR * 1.8), pending ? RGB_AMBER : RGB_PINK, (isLight ? 0.18 : 0.34) * bloom);

    const cols = 20;
    const rows = 12;
    const curvePower = -steer * 26;
    const pts = [];

    for (let r = 0; r < rows; r++) {
      const wz = 1.05 + (rows - 1 - r) * 0.92 - gridScroll * 0.92;
      const invZ = 1 / Math.max(0.55, wz);
      const baseY = horizonY + invZ * groundH * 1.25;
      const rowPts = [];
      for (let c = 0; c <= cols; c++) {
        const wx = (c - cols * 0.5) * 0.98;
        const bend = curvePower * (1 - invZ) * (1 - invZ);
        const sx = vanishX + wx * (w * 0.42) * invZ + bend;
        const lift = sampleWaveLift(wx, wz, running, t) * invZ * 2.3;
        rowPts.push({ x: Math.round(sx) + 0.5, y: Math.round(Math.min(h + 12, baseY - lift)) + 0.5, lift });
      }
      pts.push(rowPts);
    }

    ctx.lineWidth = 1;
    for (let r = 0; r < rows; r++) {
      const row = pts[r];
      const depthAlpha = clamp(0.24 + (r / rows) * 0.76, 0.2, 0.95);
      let rowPeak = 0;
      for (let c = 0; c <= cols; c++) if (row[c].lift > rowPeak) rowPeak = row[c].lift;

      ctx.beginPath();
      ctx.moveTo(row[0].x, row[0].y);
      for (let c = 1; c <= cols; c++) ctx.lineTo(row[c].x, row[c].y);
      ctx.strokeStyle = rowPeak > 1.8
        ? (isLight ? '#009eb3' : '#9cfaff')
        : pending
          ? `rgba(230,130,28,${(depthAlpha * 0.85).toFixed(2)})`
          : isLight
            ? `rgba(214,48,162,${(depthAlpha * 0.52).toFixed(2)})`
            : `rgba(248,79,204,${(depthAlpha * (0.70 + bloom * 0.22)).toFixed(2)})`;
      ctx.stroke();
    }

    for (let c = 0; c <= cols; c++) {
      const isHighway = Math.abs(c - cols * 0.5) <= 2;
      ctx.beginPath();
      ctx.moveTo(pts[0][c].x, pts[0][c].y);
      for (let r = 1; r < rows; r++) ctx.lineTo(pts[r][c].x, pts[r][c].y);
      ctx.strokeStyle = isHighway
        ? (isLight ? 'rgba(0,158,180,0.72)' : 'rgba(0,219,228,0.88)')
        : (isLight ? 'rgba(124,84,218,0.44)' : 'rgba(147,98,244,0.68)');
      ctx.stroke();
    }

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const pt = pts[r][c];
        if (pt.lift > 1.4) {
          ctx.fillStyle = isLight ? '#d926a9' : '#e8feff';
          ctx.fillRect(Math.round(pt.x) - 1, Math.round(pt.y) - 1, 2, 2);
        }
      }
    }

    for (let i = 0; i < racers.length; i++) {
      const rc = racers[i];
      const invZ = clamp(1 - rc.z, 0.04, 1);
      const py = Math.round(horizonY + invZ * invZ * groundH);
      const bend = curvePower * (1 - invZ) * (1 - invZ);
      const px = Math.round(vanishX + rc.lane * w * 0.36 * invZ * invZ + bend);
      ctx.fillStyle = rc.color;
      ctx.fillRect(px, py, Math.max(1, Math.round(invZ * 2)), Math.max(2, Math.round(invZ * (6 + warp * 10))));
    }

    ctx.fillStyle = isLight ? 'rgba(224,60,176,0.52)' : `rgba(248,79,204,${(0.58 * bloom).toFixed(2)})`;
    ctx.fillRect(0, horizonY - 1, w, 1);
    ctx.fillStyle = isLight ? '#ffffff' : '#e0fdff';
    ctx.fillRect(0, horizonY, w, 1);
    ctx.fillStyle = isLight ? 'rgba(0,158,180,0.58)' : `rgba(0,219,228,${(0.68 * bloom).toFixed(2)})`;
    ctx.fillRect(0, horizonY + 1, w, 1);
  }

  function render(ctx, state) {
    if (!bg) return;
    const t = state.time;
    const bloom = state.bloom;
    const running = state.runState === 'running';
    const pending = state.runState === 'pending';

    ctx.drawImage(bg.skyCanvas, 0, 0);

    for (let i = 0; i < bg.stars.length; i++) {
      const s = bg.stars[i];
      const twinkle = 0.45 + 0.55 * Math.sin(t * 2.8 + s.phase);
      const sx = Math.round(s.x - steer * 4 * s.z);
      const sy = Math.round(s.y);
      ctx.fillStyle = s.color;
      ctx.globalAlpha = clamp(twinkle, 0.2, 1);
      if (warp > 0.08) {
        const dx = sx - bg.sunX;
        const dy = sy - bg.horizonY;
        const norm = Math.max(1, Math.hypot(dx, dy));
        const len = (4 + warp * 18) * s.z;
        plotPixelLine(ctx, sx, sy, sx + (dx / norm) * len, sy + (dy / norm) * len, s.color);
      } else {
        ctx.fillRect(sx, sy, 1, 1);
        if (s.cross && twinkle > 0.78) {
          ctx.fillRect(sx - 1, sy, 3, 1);
          ctx.fillRect(sx, sy - 1, 1, 3);
        }
      }
    }
    ctx.globalAlpha = 1;

    renderOutrunSun(ctx, bg, steer, t, bloom, pending, sunGlitch);
    ctx.drawImage(bg.farMtnCanvas, Math.round(-bg.pad - steer * 6), 0);
    ctx.drawImage(bg.nearMtnCanvas, Math.round(-bg.pad - steer * 13), 0);
    if (running) renderEqualizer(ctx, w, bg, t, bloom);

    const isLight = state.isLight;
    const floatY = Math.sin(t * 1.9) * 3;
    renderHoloPrism(ctx, Math.round(w * 0.87 - steer * 8), Math.round(bg.horizonY * 0.34 + floatY), 10, t, isLight ? '#009eb3' : '#66f7ff', 0.4);
    renderHoloPrism(ctx, Math.round(w * 0.44 - steer * 6), Math.round(bg.horizonY * 0.26 - floatY), 7, t * 1.2, isLight ? '#d926a9' : '#f84fcc', 2.1);
    drawPixelGlyph(ctx, PIXEL_GLYPHS.pi, Math.round(w * 0.87 - steer * 8 - 3), Math.round(bg.horizonY * 0.34 + floatY - 3), isLight ? '#d926a9' : '#f84fcc', '#ffffff', 1);

    renderPerspectiveGrid(ctx, t, bloom, running, pending, isLight);

    for (let i = 0; i < sparks.length; i++) {
      const sp = sparks[i];
      ctx.globalAlpha = clamp(sp.life, 0, 1);
      ctx.fillStyle = sp.color;
      ctx.fillRect(Math.round(sp.x), Math.round(sp.y), 2, 1);
    }
    ctx.globalAlpha = 1;

    if (state.pointer.active) {
      const px = Math.round(state.pointer.x);
      const py = Math.round(state.pointer.y);
      const r = warp > 0.2 ? 7 : 5;
      ctx.fillStyle = warp > 0.2 ? '#ff9e2c' : (isLight ? '#009eb3' : '#66f7ff');
      ctx.fillRect(px - r, py, 2, 1);
      ctx.fillRect(px + r - 1, py, 2, 1);
      ctx.fillRect(px, py - r, 1, 2);
      ctx.fillRect(px, py + r - 1, 1, 2);
      drawPixelGlow(ctx, px, py, 10, warp > 0.2 ? RGB_AMBER : RGB_CYAN, (isLight ? 0.16 : 0.28) * bloom);
    }

    if (state.mode === 'ambient') {
      const grad = ctx.createLinearGradient(0, 0, w * 0.54, 0);
      grad.addColorStop(0, isLight ? 'rgba(255,255,255,0.62)' : 'rgba(7,7,8,0.48)');
      grad.addColorStop(1, isLight ? 'rgba(255,255,255,0)' : 'rgba(7,7,8,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, Math.ceil(w * 0.54), h);
    }
  }

  return { id: 'synthwave', name: '合成波 · 无限光网格', resize, update, render, onImpact };
}
