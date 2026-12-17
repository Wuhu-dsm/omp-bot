/**
 * GTA 6《罪恶海滨 · 迈阿密霓虹》主背景引擎（桌面端默认主题）
 *
 * 支持深色霓虹晚霞夜 × 浅色烈日碧海午后双态，含摇曳棕榈树、Art Deco 霓虹酒店、
 * 复古超跑氮气冲刺、海岸直升机巡航与 GTA 红蓝警灯追逐通缉星彩蛋。
 */
import { clamp, createRng, drawPixelGlow, drawPixelGlyph, hexToRgb } from './core';
import type { PixelRenderState, PixelScene } from './types';
import {
  CHOPPER_SPRITE,
  POLICE_CAR_SPRITE,
  SPORTS_CAR_SPRITE,
  VICE_VI_GLYPH,
  WANTED_STAR,
  buildViceWorld,
  type VicePalm,
  type ViceWorld,
} from './scene-vice-world';

const RGB_PINK = hexToRgb('#ff4fb8');
const RGB_RED = hexToRgb('#ff2e4c');
const RGB_BLUE = hexToRgb('#2d7dff');

interface ViceCar {
  /** 当前横坐标。 */ x: number;
  /** 车道纵坐标。 */ y: number;
  /** 行驶方向 1/-1。 */ dir: 1 | -1;
  /** 基础车速。 */ speed: number;
  /** 车身主题色。 */ body: string;
  /** 是否为警车。 */ isPolice: boolean;
  /** 氮气冲刺剩余强度。 */ boost: number;
}

interface ViceBird {
  /** 横坐标。 */ x: number;
  /** 纵坐标。 */ y: number;
  /** 水平飞行速度。 */ vx: number;
  /** 振翅相位。 */ phase: number;
}

interface ViceFirework {
  /** 横坐标。 */ x: number;
  /** 纵坐标。 */ y: number;
  /** 横向速度。 */ vx: number;
  /** 纵向速度。 */ vy: number;
  /** 剩余寿命。 */ life: number;
  /** 烟花颜色。 */ color: string;
}

function drawVehicle(
  ctx: CanvasRenderingContext2D,
  sprite: readonly string[],
  x: number,
  y: number,
  palette: Record<string, string>,
  flipX: boolean,
): void {
  const ox = Math.round(x);
  const oy = Math.round(y);
  const sw = sprite[0].length;
  for (let r = 0; r < sprite.length; r++) {
    const row = sprite[r];
    for (let c = 0; c < sw; c++) {
      const col = palette[row[c]];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(ox + (flipX ? sw - 1 - c : c), oy + r, 1, 1);
    }
  }
}

function drawSwayingPalm(ctx: CanvasRenderingContext2D, palm: VicePalm, t: number, isLight: boolean): void {
  const sway = Math.sin(t * 1.9 + palm.x * 0.05) * 2.5;
  const trunkCol = isLight ? '#4f3a36' : '#0b0816';
  const leafCol = isLight ? '#1f8a5b' : '#120d26';
  const leafRim = isLight ? '#48c784' : '#ff4fb8';

  const topX = palm.x + palm.lean + sway;
  const topY = palm.y - palm.h;
  const steps = Math.max(10, Math.floor(palm.h * 0.5));
  for (let i = 0; i <= steps; i++) {
    const k = i / steps;
    const x = Math.round(palm.x + (palm.lean + sway) * k * k);
    const y = Math.round(palm.y - palm.h * k);
    ctx.fillStyle = trunkCol;
    ctx.fillRect(x, y, k < 0.35 ? 3 : 2, 2);
  }

  const frondAngles = [-2.55, -2.0, -1.35, -0.7, -0.2, 0.35];
  for (let f = 0; f < frondAngles.length; f++) {
    const ang = frondAngles[f] + sway * 0.025;
    const len = Math.round((13 + (f % 2) * 4) * palm.scale);
    for (let d = 1; d <= len; d++) {
      const k = d / len;
      const fx = Math.round(topX + Math.cos(ang) * d);
      const fy = Math.round(topY + Math.sin(ang) * d * 0.65 + k * k * 8);
      ctx.fillStyle = (k < 0.4 && f < 3) ? leafRim : leafCol;
      ctx.fillRect(fx, fy, 2, 1);
      if (d % 2 === 0 && d > 3) ctx.fillRect(fx, fy + 1, 1, 2);
    }
  }
}

/** 创建 GTA 6《罪恶海滨 · 迈阿密霓虹》像素背景场景。 */
export function createViceScene(): PixelScene {
  const rng = createRng(20260606);
  let world: ViceWorld | null = null;
  let w = 420;
  let h = 260;

  const cars: ViceCar[] = [];
  const birds: ViceBird[] = [];
  const fireworks: ViceFirework[] = [];
  const chopper = { x: 240, y: 76, dir: 1 as 1 | -1 };

  let chaseTimer = 0;
  let wantedStars = 0;

  function initEntities(bw: number): void {
    if (!world) return;
    cars.length = 0;
    birds.length = 0;
    fireworks.length = 0;
    const roadTop = world.roadY + 2;
    const roadBot = Math.min(h - 7, world.roadY + Math.floor((h - world.roadY) * 0.55));
    const carColors = ['#ff4fb8', '#00e0e8', '#ffe156', '#ff6e42', '#9d6bff'];

    for (let i = 0; i < 6; i++) {
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      cars.push({
        x: rng() * bw,
        y: dir > 0 ? roadBot : roadTop,
        dir,
        speed: (34 + rng() * 28) * dir,
        body: carColors[i % carColors.length],
        isPolice: i === 5,
        boost: 0,
      });
    }
    for (let i = 0; i < 6; i++) {
      birds.push({ x: rng() * bw, y: 16 + rng() * (world.seaY * 0.6), vx: 10 + rng() * 14, phase: rng() * 6.28 });
    }
  }

  function spawnFirework(x: number, y: number): void {
    const colors = ['#ff4fb8', '#00e0e8', '#ffe26b', '#ff7b54'];
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + rng() * 0.25;
      const spd = 18 + rng() * 34;
      fireworks.push({ x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd - 8, life: 0.85 + rng() * 0.35, color: colors[i % colors.length] });
    }
  }

  function resize(bw: number, bh: number, state: PixelRenderState): void {
    w = bw;
    h = bh;
    world = buildViceWorld(bw, bh, state.isLight);
    chopper.x = bw * 0.56;
    chopper.y = world.seaY * 0.38;
    initEntities(bw);
  }

  function onImpact(x: number, y: number): void {
    if (!world) return;
    if (y >= world.roadY - 18) {
      chaseTimer = 5.5;
      wantedStars = Math.min(3, wantedStars + 1);
      for (let i = 0; i < cars.length; i++) cars[i].boost = 1.0;
      return;
    }
    spawnFirework(x, Math.min(world.seaY - 6, y));
    for (let i = 0; i < birds.length; i++) birds[i].vx = Math.min(48, birds[i].vx + 16);
  }

  function update(dt: number, state: PixelRenderState): void {
    if (!world) return;
    const running = state.runState === 'running';
    if (chaseTimer > 0) {
      chaseTimer = Math.max(0, chaseTimer - dt);
      if (chaseTimer === 0) wantedStars = 0;
    }

    const tx = state.pointer.active ? state.pointer.x : w * (0.52 + Math.sin(state.time * 0.5) * 0.14);
    const ty = state.pointer.active
      ? clamp(state.pointer.y, 12, world.seaY - 10)
      : world.seaY * (0.34 + Math.cos(state.time * 0.8) * 0.1);
    const dx = tx - chopper.x;
    if (Math.abs(dx) > 2) chopper.dir = dx > 0 ? 1 : -1;
    chopper.x += dx * Math.min(1, dt * 6);
    chopper.y += (ty - chopper.y) * Math.min(1, dt * 6);

    for (let i = 0; i < world.clouds.length; i++) {
      const cl = world.clouds[i];
      cl.x -= cl.speed * dt * (running ? 2 : 1);
      if (cl.x < -cl.w - 8) cl.x = w + 10;
    }
    for (let i = 0; i < birds.length; i++) {
      const b = birds[i];
      b.x += b.vx * dt;
      b.vx = Math.max(12, b.vx - dt * 4);
      if (b.x > w + 10) { b.x = -8; b.y = 14 + rng() * (world.seaY * 0.55); }
    }

    const speedMul = (running ? 1.85 : 1) * (chaseTimer > 0 ? 1.55 : 1);
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      c.boost = Math.max(0, c.boost - dt * 0.7);
      c.x += c.speed * dt * speedMul * (1 + c.boost * 1.1);
      if (c.dir > 0 && c.x > w + 18) c.x = -18;
      if (c.dir < 0 && c.x < -18) c.x = w + 18;
    }

    for (let i = fireworks.length - 1; i >= 0; i--) {
      const f = fireworks[i];
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.vy += 42 * dt;
      f.life -= dt * 1.1;
      if (f.life <= 0) fireworks.splice(i, 1);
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

    for (let i = 0; i < world.clouds.length; i++) {
      const cl = world.clouds[i];
      const cx = Math.round(cl.x);
      const cy = Math.round(cl.y);
      ctx.fillStyle = isLight ? 'rgba(255,255,255,0.82)' : 'rgba(130,45,112,0.34)';
      ctx.fillRect(cx + 4, cy, cl.w - 8, 4);
      ctx.fillRect(cx, cy + 2, cl.w, 3);
    }

    const seaH = world.roadY - world.seaY - 5;
    for (let row = 0; row < seaH; row += 2) {
      const k = row / Math.max(1, seaH);
      const sway = Math.round(Math.sin(t * 2.8 + row * 0.45) * (2 + k * 4));
      const span = Math.max(6, Math.round(world.sunR * (1.5 - k * 0.7)));
      ctx.fillStyle = isLight ? 'rgba(255,250,210,0.68)' : 'rgba(255,155,110,0.52)';
      ctx.fillRect(world.sunX - Math.floor(span * 0.5) + sway, world.seaY + 1 + row, span, 1);
      const wx = (Math.floor(row * 37 + t * 14) % Math.max(20, w - 20)) + 4;
      ctx.fillStyle = isLight ? 'rgba(255,255,255,0.55)' : 'rgba(0,224,232,0.32)';
      ctx.fillRect(wx, world.seaY + 2 + row, 5, 1);
    }

    for (let i = 0; i < world.signs.length; i++) {
      const s = world.signs[i];
      const pulse = 0.8 + 0.2 * Math.sin(t * (running ? 9 : 3.4));
      if (!isLight) drawPixelGlow(ctx, s.x + s.w * 0.5, s.y + s.h * 0.5, 16, RGB_PINK, 0.42 * pulse * bloom);
      ctx.fillStyle = isLight ? '#fff8fa' : '#0f0a1d';
      ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.fillStyle = pending ? '#ff9e2c' : s.cyan;
      ctx.fillRect(s.x, s.y, s.w, 1);
      ctx.fillRect(s.x, s.y + s.h - 1, s.w, 1);
      ctx.fillRect(s.x, s.y, 1, s.h);
      ctx.fillRect(s.x + s.w - 1, s.y, 1, s.h);
      drawPixelGlyph(ctx, VICE_VI_GLYPH, s.x + 2, s.y + 1, pending ? '#ff9e2c' : s.pink, '#ffffff', 1);
    }

    ctx.fillStyle = isLight ? '#ffffff' : '#ffd2e8';
    for (let i = 0; i < birds.length; i++) {
      const b = birds[i];
      const bx = Math.round(b.x);
      const by = Math.round(b.y + Math.sin(t * 4 + b.phase) * 1.5);
      const flap = (Math.floor(t * 8 + b.phase) & 1) ? -1 : 1;
      ctx.fillRect(bx, by, 1, 1);
      ctx.fillRect(bx - 2, by + flap, 2, 1);
      ctx.fillRect(bx + 1, by + flap, 2, 1);
    }

    const hx = Math.round(chopper.x);
    const hy = Math.round(chopper.y + Math.sin(t * 5) * 1.2);
    if (!isLight) {
      for (let r = 0; r < 42; r += 2) {
        const ratio = r / 42;
        const half = Math.round(2 + ratio * 12);
        const col = chaseTimer > 0 && ((Math.floor(t * 14) & 1) === 0) ? '255,60,90' : '0,224,232';
        ctx.fillStyle = `rgba(${col},${((1 - ratio) * 0.16 * bloom).toFixed(3)})`;
        ctx.fillRect(hx + chopper.dir * Math.round(r * 0.3) - half, hy + 5 + r, half * 2, 2);
      }
    }
    const rotorW = (Math.floor(t * 28) & 1) ? 15 : 9;
    ctx.fillStyle = isLight ? '#45546b' : '#b8e8ff';
    ctx.fillRect(hx - Math.floor(rotorW * 0.5), hy - 3, rotorW, 1);
    drawVehicle(
      ctx,
      CHOPPER_SPRITE,
      hx - 6,
      hy - 2,
      { B: isLight ? '#2a3950' : '#2c2548', W: isLight ? '#8eeeff' : '#00f0ff', K: isLight ? '#5c6b82' : '#ff4fb8' },
      chopper.dir < 0,
    );

    for (let i = 0; i < world.palms.length; i++) drawSwayingPalm(ctx, world.palms[i], t, isLight);

    const sirenRed = (Math.floor(t * 14) & 1) === 0;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const pal: Record<string, string> = c.isPolice
        ? { W: '#f0f4ff', B: '#1c243b', C: '#9ed8ff', R: chaseTimer > 0 ? (sirenRed ? '#ff2442' : '#2b7bff') : '#6f85a8', H: '#fff8b8', T: '#ff3b5c', K: '#0c0c12' }
        : { B: c.body, C: isLight ? '#2c364d' : '#1b142d', W: isLight ? '#d8f6ff' : '#80f5ff', H: '#fff9c4', T: '#ff2b55', K: '#0c0c12' };
      const tailX = c.dir > 0 ? Math.round(c.x) - 5 : Math.round(c.x) + 13;
      if (c.boost > 0.1) {
        ctx.fillStyle = '#66f7ff';
        ctx.fillRect(tailX, Math.round(c.y) + 2, 5, 2);
      } else if (!isLight) {
        ctx.fillStyle = 'rgba(255,60,120,0.45)';
        ctx.fillRect(tailX, Math.round(c.y) + 3, 5, 1);
      }
      if (c.isPolice && chaseTimer > 0) drawPixelGlow(ctx, c.x + 6, c.y, 18, sirenRed ? RGB_RED : RGB_BLUE, 0.55 * bloom);
      drawVehicle(ctx, c.isPolice ? POLICE_CAR_SPRITE : SPORTS_CAR_SPRITE, c.x, c.y, pal, c.dir < 0);
    }

    for (let i = 0; i < fireworks.length; i++) {
      const f = fireworks[i];
      ctx.globalAlpha = clamp(f.life, 0, 1);
      ctx.fillStyle = f.color;
      ctx.fillRect(Math.round(f.x), Math.round(f.y), 2, 2);
    }
    ctx.globalAlpha = 1;

    if (wantedStars > 0 && Math.sin(t * 16) > -0.3) {
      for (let s = 0; s < wantedStars; s++) {
        drawPixelGlyph(ctx, WANTED_STAR, w - 16 - s * 8, world.seaY - 42, '#ffe156', '#ffffff', 1);
      }
    }
  }

  return { id: 'vice', name: '罪恶海滨 · 迈阿密霓虹', resize, update, render, onImpact };
}
