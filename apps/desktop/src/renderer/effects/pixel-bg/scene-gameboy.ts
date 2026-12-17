/** 任天堂风《掌机星海 · 翠绿点阵宇宙》双主题主引擎。 */
import { clamp, createRng, drawPixelGlow } from './core';
import type { PixelRenderState, PixelScene } from './types';
import {
  GB_SPRITES,
  buildGameboyCosmos,
  drawGbSprite,
  getGbThemePalette,
  type GameboyCosmos,
  type GbPalette,
} from './scene-gameboy-cosmos';

interface GbStar {
  /** X。 */ x: number;
  /** Y。 */ y: number;
  /** 滚动速度。 */ speed: number;
  /** 深度层 0/1/2。 */ layer: number;
}

interface GbAsteroid {
  /** X。 */ x: number;
  /** Y。 */ y: number;
  /** 横速。 */ vx: number;
  /** 纵速。 */ vy: number;
  /** 漂浮相位。 */ phase: number;
}

interface GbLaser {
  /** X。 */ x: number;
  /** Y。 */ y: number;
  /** 水平速度。 */ vx: number;
  /** 寿命。 */ life: number;
}

interface GbExplosion {
  /** X。 */ x: number;
  /** Y。 */ y: number;
  /** 当前半径。 */ r: number;
  /** 剩余寿命。 */ life: number;
  /** 飞溅碎片。 */ shards: Array<{ /** X。 */ x: number; /** Y。 */ y: number; /** 横速。 */ vx: number; /** 纵速。 */ vy: number }>;
}

interface GbStarPuff {
  /** X。 */ x: number;
  /** Y。 */ y: number;
  /** 横速。 */ vx: number;
  /** 漂浮相位。 */ phase: number;
}

/** 创建《掌机星海》双主题像素背景场景。 */
export function createGameboyScene(): PixelScene {
  const rng = createRng(19920427);
  let cosmos: GameboyCosmos | null = null;
  let w = 420;
  let h = 260;

  const stars: GbStar[] = [];
  const asteroids: GbAsteroid[] = [];
  const lasers: GbLaser[] = [];
  const explosions: GbExplosion[] = [];
  const puffs: GbStarPuff[] = [];
  const ship = { x: 180, y: 120, recoil: 0, beamPower: 0 };

  function spawnAsteroid(startX: number): GbAsteroid {
    return { x: startX, y: 16 + rng() * (h - 54), vx: -(12 + rng() * 18), vy: (rng() - 0.5) * 6, phase: rng() * 6.28 };
  }

  function spawnExplosion(x: number, y: number, big: boolean): void {
    const shards: GbExplosion['shards'] = [];
    const count = big ? 12 : 7;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rng() * 0.4;
      const spd = 18 + rng() * (big ? 42 : 26);
      shards.push({ x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd });
    }
    explosions.push({ x, y, r: 2, life: 1.0, shards });
  }

  function initPools(bw: number, bh: number): void {
    stars.length = 0;
    asteroids.length = 0;
    lasers.length = 0;
    explosions.length = 0;
    puffs.length = 0;

    for (let i = 0; i < Math.min(95, Math.floor(bw * 0.22)); i++) {
      const layer = i % 3;
      stars.push({ x: rng() * bw, y: rng() * (bh - 24), speed: layer === 0 ? 7 : layer === 1 ? 16 : 30, layer });
    }
    for (let i = 0; i < 8; i++) asteroids.push(spawnAsteroid(bw * (0.35 + rng() * 0.65)));
    for (let i = 0; i < 2; i++) puffs.push({ x: bw * (0.4 + i * 0.42), y: bh * (0.28 + i * 0.34), vx: 11 + i * 5, phase: i * 2.3 });
  }

  function resize(bw: number, bh: number, state: PixelRenderState): void {
    w = bw;
    h = bh;
    cosmos = buildGameboyCosmos(bw, bh, state.isLight);
    ship.x = bw * 0.48;
    ship.y = bh * 0.48;
    initPools(bw, bh);
  }

  function onImpact(x: number, y: number): void {
    if (!cosmos) return;
    ship.recoil = 3.5;
    lasers.push({ x: ship.x + 11, y: ship.y + 1, vx: 210, life: 1.8 });
    lasers.push({ x: ship.x + 11, y: ship.y + 5, vx: 210, life: 1.8 });
    for (let i = 0; i < asteroids.length; i++) {
      const a = asteroids[i];
      if (Math.hypot(a.x + 4 - x, a.y + 4 - y) < 16) {
        spawnExplosion(a.x + 4, a.y + 4, true);
        Object.assign(a, spawnAsteroid(w + 14 + rng() * 40));
        return;
      }
    }
    spawnExplosion(x, y, false);
  }

  function update(dt: number, state: PixelRenderState): void {
    if (!cosmos) return;
    const running = state.runState === 'running';
    const speedMul = running ? 2.1 : 1.0;

    const tx = state.pointer.active ? clamp(state.pointer.x - 10, 12, w - 24) : w * (0.44 + Math.sin(state.time * 0.7) * 0.08);
    const ty = state.pointer.active ? clamp(state.pointer.y - 3, 12, cosmos.radarY - 12) : h * (0.46 + Math.cos(state.time * 1.1) * 0.14);
    ship.x += (tx - ship.x) * Math.min(1, dt * 10);
    ship.y += (ty - ship.y) * Math.min(1, dt * 10);
    ship.recoil = Math.max(0, ship.recoil - dt * 16);
    ship.beamPower += ((state.pointer.down ? 1 : 0) - ship.beamPower) * Math.min(1, dt * 7);

    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      s.x -= s.speed * dt * speedMul;
      if (s.x < 0) { s.x += w; s.y = rng() * (cosmos.radarY - 6); }
    }
    for (let i = 0; i < puffs.length; i++) {
      const pf = puffs[i];
      pf.x += pf.vx * dt * (running ? 1.5 : 1);
      if (pf.x > w + 18) { pf.x = -16; pf.y = 22 + rng() * (cosmos.radarY - 46); }
    }
    for (let i = 0; i < asteroids.length; i++) {
      const a = asteroids[i];
      a.x += a.vx * dt * speedMul;
      a.y += a.vy * dt;
      if (a.x < -14) Object.assign(a, spawnAsteroid(w + 10 + rng() * 32));
      if (a.y < 10 || a.y > cosmos.radarY - 14) a.vy *= -1;

      if (ship.beamPower > 0.45 && a.x > ship.x + 10 && Math.abs(a.y + 4 - (ship.y + 3)) < 9) {
        spawnExplosion(a.x + 4, a.y + 4, true);
        Object.assign(a, spawnAsteroid(w + 18 + rng() * 50));
      }
    }
    for (let i = lasers.length - 1; i >= 0; i--) {
      const l = lasers[i];
      l.x += l.vx * dt;
      l.life -= dt;
      let hit = false;
      for (let j = 0; j < asteroids.length; j++) {
        const a = asteroids[j];
        if (l.x >= a.x && l.x <= a.x + 10 && l.y >= a.y - 1 && l.y <= a.y + 9) {
          spawnExplosion(a.x + 4, a.y + 4, true);
          Object.assign(a, spawnAsteroid(w + 16 + rng() * 44));
          hit = true;
          break;
        }
      }
      if (hit || l.life <= 0 || l.x > w + 10) lasers.splice(i, 1);
    }
    for (let i = explosions.length - 1; i >= 0; i--) {
      const ex = explosions[i];
      ex.r += dt * 42;
      ex.life -= dt * 1.9;
      for (let s = 0; s < ex.shards.length; s++) {
        ex.shards[s].x += ex.shards[s].vx * dt;
        ex.shards[s].y += ex.shards[s].vy * dt;
      }
      if (ex.life <= 0) explosions.splice(i, 1);
    }
  }

  function renderSonarRadar(ctx: CanvasRenderingContext2D, t: number, running: boolean, pending: boolean, pal: GbPalette, isLight: boolean): void {
    if (!cosmos) return;
    const baseY = cosmos.radarY;
    const lineCol = pending ? (isLight ? '#d99e4c' : '#e3962e') : pal.mid;
    const hiCol = pending ? (isLight ? '#7a3e08' : '#ffefc2') : pal.bright;

    ctx.fillStyle = pending ? 'rgba(217,119,6,0.28)' : (isLight ? 'rgba(61,115,82,0.22)' : 'rgba(35,102,71,0.34)');
    ctx.fillRect(0, baseY - 2, w, 1);

    const freq = running ? 6.5 : 2.1;
    for (let x = 0; x < w; x += 2) {
      const wave = Math.sin(x * 0.045 + t * freq) * 4 + Math.cos(x * 0.11 - t * freq * 1.3) * 2.5;
      const peak = Math.round(baseY + 8 - Math.abs(wave));
      ctx.fillStyle = lineCol;
      ctx.fillRect(x, peak, 1, h - peak);
      ctx.fillStyle = hiCol;
      ctx.fillRect(x, peak, 1, 1);
    }
  }

  function render(ctx: CanvasRenderingContext2D, state: PixelRenderState): void {
    if (!cosmos) return;
    const t = state.time;
    const bloom = state.bloom;
    const isLight = state.isLight;
    const running = state.runState === 'running';
    const pending = state.runState === 'pending';
    const pal = getGbThemePalette(isLight);

    ctx.drawImage(cosmos.staticCanvas, 0, 0);

    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      ctx.fillStyle = pending
        ? (isLight ? (s.layer === 2 ? '#7a3e08' : '#c98834') : (s.layer === 2 ? '#ffefc2' : s.layer === 1 ? '#e3962e' : '#7d4b16'))
        : (s.layer === 2 ? pal.hi : s.layer === 1 ? pal.bright : pal.mid);
      ctx.fillRect(Math.round(s.x), Math.round(s.y), running && s.layer === 2 ? 3 : 1, 1);
    }

    for (let i = 0; i < puffs.length; i++) {
      const pf = puffs[i];
      drawGbSprite(ctx, GB_SPRITES.starPuff, pf.x, Math.round(pf.y + Math.sin(t * 3.4 + pf.phase) * 3), pending, isLight);
    }
    for (let i = 0; i < asteroids.length; i++) {
      const a = asteroids[i];
      drawGbSprite(ctx, GB_SPRITES.asteroid, a.x, a.y + Math.sin(t * 2 + a.phase), pending, isLight);
    }

    const glowRgb = pending ? pal.rgbAmber : pal.rgbBright;
    if (ship.beamPower > 0.12) {
      const bx = Math.round(ship.x + 11);
      const by = Math.round(ship.y + 3);
      const half = Math.max(1, Math.round(ship.beamPower * 3));
      ctx.fillStyle = pending ? 'rgba(227,150,46,0.45)' : (isLight ? 'rgba(61,115,82,0.38)' : 'rgba(98,217,149,0.42)');
      ctx.fillRect(bx, by - half - 1, w - bx, (half + 1) * 2);
      ctx.fillStyle = pending ? (isLight ? '#7a3e08' : '#ffefc2') : pal.hi;
      ctx.fillRect(bx, by - half + 1, w - bx, Math.max(1, half * 2 - 1));
      if (!isLight) drawPixelGlow(ctx, bx + 2, by, 12, glowRgb, 0.45 * bloom);
    }

    for (let i = 0; i < lasers.length; i++) {
      const l = lasers[i];
      ctx.fillStyle = pending ? (isLight ? '#7a3e08' : '#ffefc2') : pal.hi;
      ctx.fillRect(Math.round(l.x), Math.round(l.y), 6, 1);
      ctx.fillStyle = pending ? '#d97706' : pal.bright;
      ctx.fillRect(Math.round(l.x) - 3, Math.round(l.y), 3, 1);
    }

    const sx = Math.round(ship.x - ship.recoil);
    const sy = Math.round(ship.y);
    if (!isLight) drawPixelGlow(ctx, sx + 5, sy + 3, 13, glowRgb, 0.28 * bloom);
    const flameLen = (running ? 6 : 3) + (Math.floor(t * 24) % 3);
    ctx.fillStyle = pending ? '#d97706' : pal.bright;
    ctx.fillRect(sx - flameLen, sy + 3, flameLen, 1);
    ctx.fillStyle = pending ? (isLight ? '#7a3e08' : '#ffefc2') : pal.hi;
    ctx.fillRect(sx - Math.max(1, flameLen - 2), sy + 3, Math.max(1, flameLen - 2), 1);
    drawGbSprite(ctx, GB_SPRITES.ship, sx, sy, pending, isLight);

    for (let i = 0; i < explosions.length; i++) {
      const ex = explosions[i];
      ctx.globalAlpha = clamp(ex.life, 0, 1);
      ctx.fillStyle = pending ? (isLight ? '#7a3e08' : '#ffefc2') : pal.hi;
      for (let s = 0; s < ex.shards.length; s++) ctx.fillRect(Math.round(ex.shards[s].x), Math.round(ex.shards[s].y), 2, 2);
      const rad = Math.round(ex.r);
      ctx.fillStyle = pending ? '#d97706' : pal.bright;
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        ctx.fillRect(Math.round(ex.x + Math.cos(a) * rad), Math.round(ex.y + Math.sin(a) * rad), 1, 1);
      }
      ctx.globalAlpha = 1;
    }

    renderSonarRadar(ctx, t, running, pending, pal, isLight);
  }

  return { id: 'gameboy', name: '掌机星海', resize, update, render, onImpact };
}
