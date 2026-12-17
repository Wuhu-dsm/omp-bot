/** 任天堂风《星耀蘑菇王国》动态图层渲染器。 */
import { clamp, drawPixelGlow, hexToRgb } from './core';
import type { PixelRenderState } from './types';
import { KINGDOM_SPRITES, drawColorSprite, type KingdomWorld } from './scene-kingdom-world';

const RGB_GOLD = hexToRgb('#ffd84d');
const RGB_CYAN = hexToRgb('#56e1ff');
const RGB_ORANGE = hexToRgb('#ff7b36');

const HERO_PAL = { R: '#ff4252', B: '#3468ff', F: '#ffd0a8', D: '#6e3f2a' };
const STAR_HERO_PALS = [
  { R: '#ffd84d', B: '#ff52b8', F: '#fff6d6', D: '#56e1ff' },
  { R: '#56e1ff', B: '#ffd84d', F: '#ffffff', D: '#9362f4' },
  { R: '#5bff9a', B: '#ff7b36', F: '#fff3a8', D: '#ff4252' },
] as const;
const Q_PAL = { K: '#211538', Y: '#ffb82e', B: '#b86214', W: '#fff9d6' };
const MUSH_PAL = { R: '#ff3b52', W: '#ffffff', F: '#ffe0b8', K: '#181424' };
const STAR_PAL = { Y: '#ffe44d', K: '#261b08' };
const LUMA_PAL = { Y: '#78f5ff', K: '#112238' };

/** 蘑菇王国每帧模拟实体集合。 */
export interface KingdomSimState {
  /** 巡逻像素小冒险家状态。 */
  hero: {
    /** 横坐标。 */ x: number;
    /** 纵坐标。 */ y: number;
    /** 水平速度。 */ vx: number;
    /** 垂直速度。 */ vy: number;
    /** 朝向 1/-1。 */ dir: 1 | -1;
    /** 是否落地。 */ onGround: boolean;
    /** 无敌星剩余秒数。 */ starPower: number;
    /** 无敌星彩虹残影列表。 */ trail: Array<{ /** X。 */ x: number; /** Y。 */ y: number; /** 方向。 */ dir: 1 | -1; /** 寿命。 */ life: number }>;
  };
  /** 跟随指针的星之子精灵。 */
  luma: {
    /** X。 */ x: number;
    /** Y。 */ y: number;
    /** 星屑尾迹。 */ trail: Array<{ /** X。 */ x: number; /** Y。 */ y: number; /** 寿命。 */ life: number }>;
  };
  /** 顶出的蘑菇、无敌星与弹跳金币。 */
  pickups: Array<{ /** 类型。 */ kind: 'popCoin' | 'mushroom' | 'star'; /** X。 */ x: number; /** Y。 */ y: number; /** 横速。 */ vx: number; /** 纵速。 */ vy: number; /** 寿命。 */ life: number }>;
  /** 弹跳像素火球列表。 */
  fireballs: Array<{ /** X。 */ x: number; /** Y。 */ y: number; /** 横速。 */ vx: number; /** 纵速。 */ vy: number; /** 剩余弹跳。 */ bounces: number; /** 寿命。 */ life: number }>;
  /** 爆发星尘粒子。 */
  particles: Array<{ /** X。 */ x: number; /** Y。 */ y: number; /** 横速。 */ vx: number; /** 纵速。 */ vy: number; /** 寿命。 */ life: number; /** 颜色。 */ color: string }>;
  /** 划过夜空的流星。 */
  meteors: Array<{ /** X。 */ x: number; /** Y。 */ y: number; /** 横速。 */ vx: number; /** 纵速。 */ vy: number; /** 寿命。 */ life: number }>;
}

function drawFluffyCloud(ctx: CanvasRenderingContext2D, x: number, y: number, cw: number, isLight: boolean): void {
  const cx = Math.round(x);
  const cy = Math.round(y);
  ctx.fillStyle = isLight ? '#ffffff' : '#1b2852';
  ctx.fillRect(cx + 2, cy + 5, cw - 4, 6);
  ctx.fillRect(cx, cy + 7, cw, 3);
  ctx.fillRect(cx + 5, cy + 2, cw - 10, 4);
  ctx.fillRect(cx + 9, cy, Math.max(6, cw - 18), 3);
  ctx.fillStyle = isLight ? '#d8ecfc' : '#2f4688';
  ctx.fillRect(cx + 2, cy + 10, cw - 4, 1);
  if (!isLight) {
    ctx.fillRect(cx + 9, cy, Math.max(6, cw - 18), 1);
    ctx.fillRect(cx + 5, cy + 2, 4, 1);
    ctx.fillRect(cx + cw - 9, cy + 2, 4, 1);
  }
  ctx.fillStyle = isLight ? '#385170' : '#7ea2ea';
  ctx.fillRect(cx + Math.floor(cw * 0.42), cy + 5, 1, 2);
  ctx.fillRect(cx + Math.floor(cw * 0.56), cy + 5, 1, 2);
}

/** 绘制星耀蘑菇王国单帧动态图层。 */
export function renderKingdomFrame(ctx: CanvasRenderingContext2D, world: KingdomWorld, sim: KingdomSimState, state: PixelRenderState): void {
  const { time: t, bloom, runState, isLight } = state;
  const running = runState === 'running';
  const pending = runState === 'pending';

  ctx.drawImage(world.staticCanvas, 0, 0);

  if (!isLight) {
    for (let i = 0; i < world.stars.length; i++) {
      const s = world.stars[i];
      const tw = 0.4 + 0.6 * Math.sin(t * 3.1 + s.phase);
      ctx.globalAlpha = clamp(tw, 0.2, 1);
      ctx.fillStyle = s.color;
      const sx = Math.round(s.x);
      const sy = Math.round(s.y);
      ctx.fillRect(sx, sy, 1, 1);
      if (s.cross && tw > 0.78) {
        ctx.fillRect(sx - 1, sy, 3, 1);
        ctx.fillRect(sx, sy - 1, 1, 3);
      }
    }
    ctx.globalAlpha = 1;
  }

  for (let i = 0; i < sim.meteors.length; i++) {
    const m = sim.meteors[i];
    for (let seg = 0; seg < 10; seg++) {
      ctx.fillStyle = isLight ? '#ffb82e' : (seg < 2 ? '#ffffff' : '#78f5ff');
      ctx.globalAlpha = clamp((1 - seg / 10) * m.life, 0, 1);
      ctx.fillRect(Math.round(m.x - m.vx * seg * 0.012), Math.round(m.y - m.vy * seg * 0.012), 2, 1);
    }
    ctx.globalAlpha = 1;
  }

  for (let i = 0; i < world.clouds.length; i++) {
    const cl = world.clouds[i];
    drawFluffyCloud(ctx, cl.x, cl.y, cl.w, isLight);
  }

  const flagX = world.castleX - 12;
  const flagY = world.groundY - 58;
  const wave = Math.round(Math.sin(t * 5.2));
  ctx.fillStyle = pending ? '#ff9e2c' : '#ff4252';
  ctx.fillRect(flagX, flagY, 8, 5);
  ctx.fillRect(flagX + 8, flagY + wave, 4, 4);
  ctx.fillStyle = '#ffe44d';
  ctx.fillRect(flagX + 2, flagY + 2, 2, 2);

  const qPulse = 0.72 + 0.28 * Math.sin(t * 5.5);
  for (let i = 0; i < world.blocks.length; i++) {
    const b = world.blocks[i];
    const by = Math.round(b.y - Math.sin(b.bump * Math.PI) * 5);
    if (b.isQuestion) {
      drawPixelGlow(ctx, b.x + 5, by + 5, 13, RGB_GOLD, 0.28 * qPulse * bloom);
      drawColorSprite(ctx, KINGDOM_SPRITES.qBlock, b.x, by, Q_PAL);
    } else {
      ctx.fillStyle = isLight ? '#c97648' : '#222b52';
      ctx.fillRect(b.x, by, 10, 10);
      ctx.fillStyle = isLight ? '#e8a272' : '#3b4a85';
      ctx.fillRect(b.x + 1, by + 1, 8, 1);
      ctx.fillRect(b.x + 1, by + 5, 8, 1);
      ctx.fillStyle = isLight ? '#874623' : '#11162e';
      ctx.fillRect(b.x, by + 9, 10, 1);
      ctx.fillRect(b.x + 4, by + 1, 1, 4);
      ctx.fillRect(b.x + 7, by + 5, 1, 4);
    }
  }

  const spinPhase = Math.floor(t * 7) % 4;
  const coinW = spinPhase === 0 ? 5 : spinPhase === 2 ? 1 : 3;
  for (let i = 0; i < world.coins.length; i++) {
    const c = world.coins[i];
    if (!c.alive) continue;
    const cy = Math.round(c.y + Math.sin(t * 4 + c.phase) * 1.5);
    drawPixelGlow(ctx, c.x, cy, 8, RGB_GOLD, 0.22 * bloom);
    const ox = Math.round(c.x - coinW * 0.5);
    ctx.fillStyle = '#ffb82e';
    ctx.fillRect(ox, cy - 3, coinW, 7);
    ctx.fillStyle = '#fff7bd';
    ctx.fillRect(ox, cy - 2, Math.max(1, coinW - 1), 5);
  }

  for (let i = 0; i < sim.pickups.length; i++) {
    const pk = sim.pickups[i];
    if (pk.kind === 'popCoin') {
      drawPixelGlow(ctx, pk.x + 2, pk.y + 3, 9, RGB_GOLD, 0.42 * bloom);
      ctx.fillStyle = '#ffe44d';
      ctx.fillRect(Math.round(pk.x), Math.round(pk.y), 4, 6);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(Math.round(pk.x) + 1, Math.round(pk.y) + 1, 2, 4);
    } else if (pk.kind === 'mushroom') {
      drawColorSprite(ctx, KINGDOM_SPRITES.mushroom, pk.x, pk.y, MUSH_PAL);
    } else {
      drawPixelGlow(ctx, pk.x + 3, pk.y + 3, 10, RGB_GOLD, 0.42 * bloom);
      drawColorSprite(ctx, KINGDOM_SPRITES.star, pk.x, pk.y, STAR_PAL);
    }
  }

  const { hero } = sim;
  const starActive = running || hero.starPower > 0;
  for (let i = 0; i < hero.trail.length; i++) {
    const tr = hero.trail[i];
    ctx.globalAlpha = tr.life * 0.65;
    drawColorSprite(ctx, KINGDOM_SPRITES.heroJump, tr.x, tr.y, STAR_HERO_PALS[i % 3], tr.dir < 0);
  }
  ctx.globalAlpha = 1;
  const heroPal = starActive ? STAR_HERO_PALS[Math.floor(t * 14) % 3] : HERO_PAL;
  const heroSpr = !hero.onGround
    ? KINGDOM_SPRITES.heroJump
    : KINGDOM_SPRITES.heroWalk[Math.floor(t * (starActive ? 14 : 7)) & 1];
  if (starActive) drawPixelGlow(ctx, hero.x + 4, hero.y + 5, 13, RGB_GOLD, 0.36 * bloom);
  drawColorSprite(ctx, heroSpr, hero.x, hero.y, heroPal, hero.dir < 0);

  for (let i = 0; i < sim.fireballs.length; i++) {
    const fb = sim.fireballs[i];
    drawPixelGlow(ctx, fb.x, fb.y, 9, RGB_ORANGE, 0.45 * bloom);
    ctx.fillStyle = '#ff6d2e';
    ctx.fillRect(Math.round(fb.x) - 2, Math.round(fb.y) - 2, 4, 4);
    ctx.fillStyle = '#fff59d';
    ctx.fillRect(Math.round(fb.x) - 1, Math.round(fb.y) - 1, 2, 2);
  }
  for (let i = 0; i < sim.particles.length; i++) {
    const p = sim.particles[i];
    ctx.globalAlpha = clamp(p.life, 0, 1);
    ctx.fillStyle = p.color;
    ctx.fillRect(Math.round(p.x), Math.round(p.y), 2, 2);
  }
  ctx.globalAlpha = 1;

  const { luma } = sim;
  for (let i = 0; i < luma.trail.length; i++) {
    const tr = luma.trail[i];
    ctx.globalAlpha = tr.life * 0.7;
    ctx.fillStyle = i % 2 === 0 ? '#78f5ff' : '#ffe44d';
    ctx.fillRect(Math.round(tr.x), Math.round(tr.y), 1, 1);
  }
  ctx.globalAlpha = 1;
  const ly = luma.y + Math.sin(t * 5) * 2;
  drawPixelGlow(ctx, luma.x, ly, 12, pending ? RGB_ORANGE : RGB_CYAN, 0.36 * bloom);
  drawColorSprite(ctx, KINGDOM_SPRITES.luma, luma.x - 3, ly - 3, LUMA_PAL);
}
