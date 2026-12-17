/** 任天堂风《海拉鲁静夜 · 篝火与神庙》双主题主引擎。 */
import { clamp, createRng, drawPixelGlow, hexToRgb } from './core';
import type { PixelRenderState, PixelScene } from './types';
import { buildHyruleWorld, type HyruleWorld } from './scene-hyrule-world';

const RGB_SHEIKAH = hexToRgb('#00e5ff');
const RGB_AMBER = hexToRgb('#ff9626');
const RGB_FIRE = hexToRgb('#ff7e26');
const RGB_GOLD = hexToRgb('#ffe26b');
const RGB_FAIRY = hexToRgb('#7af5ff');

interface Firefly {
  /** X。 */ x: number;
  /** Y。 */ y: number;
  /** 横速。 */ vx: number;
  /** 纵速。 */ vy: number;
  /** 闪烁相位。 */ phase: number;
  /** 是否暖色光。 */ warm: boolean;
}

interface Ember {
  /** X。 */ x: number;
  /** Y。 */ y: number;
  /** 横速。 */ vx: number;
  /** 纵速。 */ vy: number;
  /** 寿命。 */ life: number;
  /** 是否一次性添柴烟花火星。 */ burst?: boolean;
}

interface Leaf {
  /** X。 */ x: number;
  /** Y。 */ y: number;
  /** 横速。 */ vx: number;
  /** 纵速。 */ vy: number;
  /** 飘摆相位。 */ phase: number;
  /** 寿命。 */ life: number;
}

interface PulseRing {
  /** 圆心 X。 */ x: number;
  /** 圆心 Y。 */ y: number;
  /** 当前半径。 */ r: number;
  /** 最大半径。 */ maxR: number;
  /** 剩余寿命。 */ life: number;
}

interface Meteor {
  /** X。 */ x: number;
  /** Y。 */ y: number;
  /** 横速。 */ vx: number;
  /** 纵速。 */ vy: number;
  /** 寿命。 */ life: number;
}

/** 创建《海拉鲁静夜》双主题像素背景场景。 */
export function createHyruleScene(): PixelScene {
  const rng = createRng(19860221);
  let world: HyruleWorld | null = null;
  let w = 420;
  let h = 260;

  const fireflies: Firefly[] = [];
  const embers: Ember[] = [];
  const leaves: Leaf[] = [];
  const pulses: PulseRing[] = [];
  const meteors: Meteor[] = [];
  const fairy = { x: 260, y: 110, trail: [] as Array<{ x: number; y: number; life: number }> };

  let fireBoost = 0;
  let shrinePulse = 0;

  function initPools(bw: number, bh: number): void {
    if (!world) return;
    fireflies.length = 0;
    embers.length = 0;
    leaves.length = 0;
    pulses.length = 0;
    meteors.length = 0;

    for (let i = 0; i < 32; i++) {
      fireflies.push({
        x: bw * (0.28 + rng() * 0.70),
        y: world.groundY - 30 + rng() * (bh - world.groundY + 24),
        vx: (rng() - 0.5) * 8,
        vy: (rng() - 0.5) * 6,
        phase: rng() * 6.28,
        warm: rng() > 0.45,
      });
    }
    for (let i = 0; i < 16; i++) {
      embers.push({
        x: world.fire.x + (rng() - 0.5) * 6,
        y: world.fire.y - rng() * 28,
        vx: (rng() - 0.5) * 6,
        vy: -12 - rng() * 18,
        life: rng(),
      });
    }
  }

  function spawnTreeLeaves(count = 5): void {
    if (!world) return;
    for (let i = 0; i < count; i++) {
      if (leaves.length >= 24) return;
      leaves.push({
        x: world.tree.x + (rng() - 0.5) * 36,
        y: world.tree.y - 36 - rng() * 20,
        vx: -8 - rng() * 10,
        vy: 8 + rng() * 8,
        phase: rng() * 6.28,
        life: 3.5 + rng() * 2,
      });
    }
  }

  function resize(bw: number, bh: number, state: PixelRenderState): void {
    w = bw;
    h = bh;
    world = buildHyruleWorld(bw, bh, state.isLight);
    fairy.x = bw * 0.66;
    fairy.y = world.groundY * 0.52;
    fairy.trail.length = 0;
    initPools(bw, bh);
  }

  function onImpact(x: number, y: number): void {
    if (!world) return;
    if (Math.hypot(x - world.fire.x, y - world.fire.y) < 34) {
      fireBoost = 1.0;
      for (let i = 0; i < 22; i++) {
        const a = -Math.PI * (0.15 + rng() * 0.7);
        const s = 20 + rng() * 44;
        embers.push({ x: world.fire.x, y: world.fire.y - 4, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 1.0, burst: true });
      }
      return;
    }
    const nearShrine = Math.hypot(x - world.shrine.x, y - (world.shrine.y - 16)) < 36;
    const nearSword = Math.hypot(x - world.sword.x, y - (world.sword.y - 14)) < 32;
    if (nearShrine || nearSword) {
      shrinePulse = 1.0;
      const cx = nearShrine ? world.shrine.x : world.sword.x;
      const cy = nearShrine ? world.shrine.y - 18 : world.sword.y - 14;
      pulses.push({ x: cx, y: cy, r: 3, maxR: Math.max(w, h) * 0.55, life: 1.0 });
      spawnTreeLeaves(6);
      return;
    }
    meteors.push({ x: clamp(x + 65, 24, w - 8), y: Math.max(6, y - 42), vx: -92, vy: 46, life: 1.15 });
    pulses.push({ x, y, r: 2, maxR: 34, life: 0.85 });
    spawnTreeLeaves(4);
  }

  function update(dt: number, state: PixelRenderState): void {
    if (!world) return;
    const running = state.runState === 'running';
    fireBoost = Math.max(0, fireBoost - dt * 0.9);
    shrinePulse = Math.max(0, shrinePulse - dt * 1.2);

    const tx = state.pointer.active ? state.pointer.x : world.sword.x + Math.sin(state.time * 1.1) * 28;
    const ty = state.pointer.active ? state.pointer.y : world.groundY - 28 + Math.cos(state.time * 1.7) * 12;
    fairy.x += (tx - fairy.x) * Math.min(1, dt * 7);
    fairy.y += (ty - fairy.y) * Math.min(1, dt * 7);
    if (rng() < 0.55) {
      fairy.trail.push({ x: fairy.x, y: fairy.y, life: 0.7 });
      if (fairy.trail.length > 10) fairy.trail.shift();
    }
    for (let i = fairy.trail.length - 1; i >= 0; i--) {
      fairy.trail[i].life -= dt * 1.4;
      if (fairy.trail[i].life <= 0) fairy.trail.splice(i, 1);
    }
    if (state.pointer.active && Math.hypot(fairy.x - world.tree.x, fairy.y - (world.tree.y - 44)) < 26 && rng() < 0.25) {
      spawnTreeLeaves(1);
    }

    for (let i = 0; i < fireflies.length; i++) {
      const f = fireflies[i];
      f.vx += (rng() - 0.5) * 14 * dt;
      f.vy += (rng() - 0.5) * 12 * dt;
      const dx = f.x - fairy.x;
      const dy = f.y - fairy.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 1 && dist < 24) {
        f.vx += (dx / dist) * 22 * dt;
        f.vy += (dy / dist) * 22 * dt;
      }
      f.vx = clamp(f.vx * 0.97, -18, 18);
      f.vy = clamp(f.vy * 0.97, -14, 14);
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      if (f.x < w * 0.16) f.vx += 10 * dt;
      if (f.x > w - 6) f.vx -= 10 * dt;
      if (f.y < world.groundY - 46) f.vy += 8 * dt;
      if (f.y > h - 6) f.vy -= 10 * dt;
    }

    for (let i = embers.length - 1; i >= 0; i--) {
      const e = embers[i];
      e.x += (e.vx + Math.sin(state.time * 4 + i) * 5) * dt;
      e.y += e.vy * dt;
      e.life -= dt * (e.burst ? 0.9 : 0.65);
      if (e.life <= 0) {
        if (e.burst) embers.splice(i, 1);
        else {
          e.x = world.fire.x + (rng() - 0.5) * 5;
          e.y = world.fire.y - 3;
          e.vx = (rng() - 0.5) * 6;
          e.vy = -12 - rng() * 18 * (1 + fireBoost);
          e.life = 0.7 + rng() * 0.5;
        }
      }
    }

    if (rng() < (running ? 0.08 : 0.03)) spawnTreeLeaves(1);
    for (let i = leaves.length - 1; i >= 0; i--) {
      const lv = leaves[i];
      lv.x += (lv.vx + Math.sin(state.time * 3 + lv.phase) * 9) * dt;
      lv.y += lv.vy * dt;
      lv.life -= dt;
      if (lv.life <= 0 || lv.y > h) leaves.splice(i, 1);
    }

    if ((running ? 0.04 : 0.008) > rng() && meteors.length < 2) {
      meteors.push({ x: w * (0.45 + rng() * 0.5), y: 5, vx: -85, vy: 44, life: 1.1 });
    }
    for (let i = pulses.length - 1; i >= 0; i--) {
      pulses[i].r += dt * 110;
      pulses[i].life -= dt * 1.05;
      if (pulses[i].life <= 0 || pulses[i].r > pulses[i].maxR) pulses.splice(i, 1);
    }
    for (let i = meteors.length - 1; i >= 0; i--) {
      meteors[i].x += meteors[i].vx * dt;
      meteors[i].y += meteors[i].vy * dt;
      meteors[i].life -= dt * 1.1;
      if (meteors[i].life <= 0) meteors.splice(i, 1);
    }
  }

  function render(ctx: CanvasRenderingContext2D, state: PixelRenderState): void {
    if (!world) return;
    const t = state.time;
    const bloom = state.bloom;
    const isLight = state.isLight;
    const running = state.runState === 'running';
    const pending = state.runState === 'pending';

    ctx.drawImage(world.staticCanvas, 0, 0);

    if (running) {
      for (let x = Math.floor(w * 0.28); x < w - 12; x += 3) {
        const env = Math.sin(((x - w * 0.28) / (w * 0.7)) * Math.PI);
        const wave = Math.sin(x * 0.032 + t * 1.6) * 9 + Math.cos(x * 0.017 - t * 0.9) * 6;
        const topY = Math.round(world.groundY * 0.14 + wave);
        const curtainH = Math.round((18 + Math.sin(x * 0.07 + t * 2.2) * 8) * env);
        for (let seg = 0; seg < curtainH; seg += 2) {
          const ratio = seg / Math.max(1, curtainH);
          const alpha = Math.sin(ratio * Math.PI) * (isLight ? 0.14 : 0.16) * env * bloom;
          ctx.fillStyle = ratio < 0.55
            ? `rgba(0,190,220,${alpha.toFixed(3)})`
            : `rgba(72,215,155,${(alpha * 0.85).toFixed(3)})`;
          ctx.fillRect(x, topY + seg, 2, 2);
        }
      }
    }

    if (!isLight) {
      for (let i = 0; i < world.stars.length; i++) {
        const s = world.stars[i];
        const tw = 0.4 + 0.6 * Math.sin(t * 2.5 + s.phase);
        ctx.globalAlpha = clamp(tw, 0.18, 1);
        ctx.fillStyle = s.color;
        const sx = Math.round(s.x);
        const sy = Math.round(s.y);
        ctx.fillRect(sx, sy, 1, 1);
        if (s.cross && tw > 0.8) {
          ctx.fillRect(sx - 1, sy, 3, 1);
          ctx.fillRect(sx, sy - 1, 1, 3);
        }
      }
      ctx.globalAlpha = 1;
    }

    for (let i = 0; i < meteors.length; i++) {
      const m = meteors[i];
      for (let seg = 0; seg < 11; seg++) {
        ctx.fillStyle = seg < 2 ? '#ffffff' : seg < 6 ? '#8ff8ff' : '#ffd86b';
        ctx.globalAlpha = clamp((1 - seg / 11) * m.life, 0, 1);
        ctx.fillRect(Math.round(m.x - m.vx * seg * 0.012), Math.round(m.y - m.vy * seg * 0.012), 2, 1);
      }
      ctx.globalAlpha = 1;
    }

    const shrineCol = pending ? '#ff9626' : '#00e5ff';
    const shrineRgb = pending ? RGB_AMBER : RGB_SHEIKAH;
    const sGlow = (0.65 + 0.35 * Math.sin(t * (running ? 6 : 2.2)) + shrinePulse * 0.6) * bloom;
    drawPixelGlow(ctx, world.shrine.x, world.shrine.y - 18, running ? 36 : 24, shrineRgb, 0.34 * sGlow);
    if (running) {
      for (let y = 0; y < world.shrine.y - 34; y += 2) {
        const a = (1 - (world.shrine.y - 34 - y) / Math.max(1, world.shrine.y)) * 0.24 * bloom;
        ctx.fillStyle = `rgba(0,229,255,${a.toFixed(3)})`;
        ctx.fillRect(world.shrine.x - 2, y, 4, 2);
      }
    }
    ctx.fillStyle = shrineCol;
    ctx.fillRect(world.shrine.x - 1, world.shrine.y - 35, 2, 6);
    ctx.fillRect(world.shrine.x - 4, world.shrine.y - 20, 2, 7);
    ctx.fillRect(world.shrine.x + 2, world.shrine.y - 20, 2, 7);
    ctx.fillRect(world.shrine.x - 2, world.shrine.y - 8, 4, 5);

    drawPixelGlow(ctx, world.sword.x + 1, world.sword.y - 14, running ? 20 : 13, RGB_SHEIKAH, (running ? 0.34 : 0.18) * bloom);

    const fx = world.fire.x;
    const fy = world.fire.y;
    const flicker = 0.85 + 0.15 * Math.sin(t * 15) + fireBoost * 0.65;
    drawPixelGlow(ctx, fx, fy - 6, Math.round(34 * flicker), RGB_FIRE, 0.38 * bloom);
    drawPixelGlow(ctx, fx, fy - 4, Math.round(16 * flicker), RGB_GOLD, 0.32 * bloom);

    const flameH = Math.round((8 + Math.sin(t * 12) * 2) * (1 + fireBoost * 0.7));
    const sway = Math.round(Math.sin(t * 9.5));
    ctx.fillStyle = '#ff541f';
    ctx.fillRect(fx - 4, fy - flameH + 3, 8, flameH - 3);
    ctx.fillRect(fx - 2 + sway, fy - flameH, 4, 4);
    ctx.fillStyle = '#ffaa2b';
    ctx.fillRect(fx - 3, fy - Math.floor(flameH * 0.72), 6, Math.floor(flameH * 0.68));
    ctx.fillStyle = '#fff5b8';
    ctx.fillRect(fx - 1, fy - Math.floor(flameH * 0.45), 3, Math.floor(flameH * 0.4));

    for (let i = 0; i < embers.length; i++) {
      const e = embers[i];
      ctx.globalAlpha = clamp(e.life, 0, 1);
      ctx.fillStyle = e.life > 0.5 ? '#ffe26b' : '#ff6a26';
      ctx.fillRect(Math.round(e.x), Math.round(e.y), 1, 1);
    }
    ctx.globalAlpha = 1;

    const windSpeed = running ? 5.2 : 2.4;
    ctx.fillStyle = isLight ? '#489e64' : '#1f544d';
    for (let i = 0; i < world.grass.length; i++) {
      const g = world.grass[i];
      const bend = Math.round(Math.sin(t * windSpeed + g.phase));
      ctx.fillRect(g.x, g.y, 1, 2);
      ctx.fillRect(g.x + bend, g.y - g.h + 1, 1, g.h - 1);
    }
    ctx.fillStyle = isLight ? '#52b86a' : '#2d7a6c';
    for (let i = 0; i < leaves.length; i++) ctx.fillRect(Math.round(leaves[i].x), Math.round(leaves[i].y), 2, 1);

    for (let i = 0; i < fireflies.length; i++) {
      const f = fireflies[i];
      const glow = 0.35 + 0.65 * Math.sin(t * 3.8 + f.phase);
      const col = isLight ? (f.warm ? '#ffffff' : '#d6f8ff') : (f.warm ? '#eaff85' : '#66f7ff');
      if (!isLight && glow > 0.62) drawPixelGlow(ctx, f.x, f.y, 5, f.warm ? RGB_GOLD : RGB_SHEIKAH, glow * 0.28 * bloom);
      ctx.globalAlpha = clamp(glow, 0.28, 1);
      ctx.fillStyle = col;
      ctx.fillRect(Math.round(f.x), Math.round(f.y), 1, 1);
    }
    ctx.globalAlpha = 1;

    for (let i = 0; i < pulses.length; i++) {
      const p = pulses[i];
      const rad = Math.round(p.r);
      ctx.fillStyle = pending
        ? `rgba(255,150,38,${(p.life * 0.85).toFixed(2)})`
        : `rgba(0,229,255,${(p.life * 0.88).toFixed(2)})`;
      const steps = clamp(Math.round(rad * 1.6), 20, 72);
      for (let s = 0; s < steps; s++) {
        const a = (s / steps) * Math.PI * 2;
        ctx.fillRect(Math.round(p.x + Math.cos(a) * rad), Math.round(p.y + Math.sin(a) * rad), 1, 1);
      }
    }

    for (let i = 0; i < fairy.trail.length; i++) {
      const tr = fairy.trail[i];
      ctx.globalAlpha = tr.life * 0.72;
      ctx.fillStyle = '#8efaff';
      ctx.fillRect(Math.round(tr.x), Math.round(tr.y), 1, 1);
    }
    ctx.globalAlpha = 1;
    const fx2 = Math.round(fairy.x);
    const fy2 = Math.round(fairy.y + Math.sin(t * 7) * 1.5);
    const wingY = (Math.floor(t * 16) & 1) ? -1 : 0;
    drawPixelGlow(ctx, fx2, fy2, 12, RGB_FAIRY, 0.42 * bloom);
    ctx.fillStyle = '#bceeff';
    ctx.fillRect(fx2 - 3, fy2 - 1 + wingY, 2, 2);
    ctx.fillRect(fx2 + 2, fy2 - 1 + wingY, 2, 2);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(fx2 - 1, fy2 - 1, 3, 3);
  }

  return { id: 'hyrule', name: '海拉鲁静夜', resize, update, render, onImpact };
}
