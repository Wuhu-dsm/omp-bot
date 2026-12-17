/** 任天堂风《星耀蘑菇王国》主背景引擎。 */
import { createRng } from './core';
import type { PixelRenderState, PixelScene } from './types';
import { buildKingdomWorld, type KingdomBlock, type KingdomWorld } from './scene-kingdom-world';
import { renderKingdomFrame, type KingdomSimState } from './scene-kingdom-render';

/** 创建《星耀蘑菇王国》双主题像素背景场景。 */
export function createKingdomScene(): PixelScene {
  const rng = createRng(19960623);
  let world: KingdomWorld | null = null;
  let w = 420;

  const sim: KingdomSimState = {
    hero: { x: 180, y: 180, vx: 26, vy: 0, dir: 1, onGround: true, starPower: 0, trail: [] },
    luma: { x: 260, y: 90, trail: [] },
    pickups: [],
    fireballs: [],
    particles: [],
    meteors: [],
  };

  function spawnSparkles(x: number, y: number, color: string, count = 8): void {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rng() * 0.4;
      const spd = 16 + rng() * 34;
      sim.particles.push({ x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd - 12, life: 0.65 + rng() * 0.35, color });
    }
  }

  function bumpBlock(blk: KingdomBlock): void {
    blk.bump = 1.0;
    if (!blk.isQuestion) {
      spawnSparkles(blk.x + 5, blk.y, '#7b8bd4', 4);
      return;
    }
    if (blk.reward === 'coin') {
      sim.pickups.push({ kind: 'popCoin', x: blk.x + 3, y: blk.y - 6, vx: 0, vy: -58, life: 0.85 });
      spawnSparkles(blk.x + 5, blk.y - 4, '#ffe44d', 8);
    } else if (blk.reward === 'mushroom') {
      sim.pickups.push({ kind: 'mushroom', x: blk.x + 2, y: blk.y - 8, vx: 24, vy: -32, life: 9 });
      spawnSparkles(blk.x + 5, blk.y - 4, '#ff4d6a', 9);
    } else {
      sim.pickups.push({ kind: 'star', x: blk.x + 2, y: blk.y - 8, vx: -28, vy: -75, life: 9 });
      spawnSparkles(blk.x + 5, blk.y - 4, '#78f5ff', 11);
    }
  }

  function resize(bw: number, bh: number, state: PixelRenderState): void {
    w = bw;
    world = buildKingdomWorld(bw, bh, state.isLight);
    sim.hero.x = bw * 0.52;
    sim.hero.y = world.groundY - 10;
    sim.hero.vx = 26;
    sim.hero.vy = 0;
    sim.hero.onGround = true;
    sim.hero.trail.length = 0;
    sim.luma.x = bw * 0.65;
    sim.luma.y = world.groundY * 0.45;
    sim.luma.trail.length = 0;
    sim.pickups.length = 0;
    sim.fireballs.length = 0;
    sim.particles.length = 0;
    sim.meteors.length = 0;
  }

  function onImpact(x: number, y: number): void {
    if (!world) return;
    for (let i = 0; i < world.blocks.length; i++) {
      const b = world.blocks[i];
      if (Math.abs(x - (b.x + 5)) < 14 && Math.abs(y - (b.y + 5)) < 14) {
        bumpBlock(b);
        return;
      }
    }
    const dir = x >= sim.hero.x ? 1 : -1;
    sim.fireballs.push({ x, y, vx: dir * 74, vy: -32, bounces: 4, life: 3.2 });
    spawnSparkles(x, y, '#ff8e3c', 10);
    sim.meteors.push({ x: Math.min(w - 10, x + 70), y: 6, vx: -95, vy: 58, life: 1.1 });
  }

  function update(dt: number, state: PixelRenderState): void {
    if (!world) return;
    const running = state.runState === 'running';
    const groundY = world.groundY;
    const { hero, luma } = sim;

    for (let i = 0; i < world.clouds.length; i++) {
      const cl = world.clouds[i];
      cl.x -= cl.speed * dt * (running ? 2.1 : 1);
      if (cl.x < -cl.w - 8) cl.x = w + 12;
    }

    const ltx = state.pointer.active ? state.pointer.x : w * (0.64 + Math.sin(state.time * 0.9) * 0.14);
    const lty = state.pointer.active ? state.pointer.y : groundY * (0.42 + Math.cos(state.time * 1.3) * 0.14);
    luma.x += (ltx - luma.x) * Math.min(1, dt * 8);
    luma.y += (lty - luma.y) * Math.min(1, dt * 8);
    if (rng() < 0.55) {
      luma.trail.push({ x: luma.x, y: luma.y, life: 0.6 });
      if (luma.trail.length > 10) luma.trail.shift();
    }
    for (let i = luma.trail.length - 1; i >= 0; i--) {
      luma.trail[i].life -= dt * 1.6;
      if (luma.trail[i].life <= 0) luma.trail.splice(i, 1);
    }

    for (let i = 0; i < world.blocks.length; i++) {
      if (world.blocks[i].bump > 0) world.blocks[i].bump = Math.max(0, world.blocks[i].bump - dt * 5.2);
    }

    for (let i = 0; i < world.coins.length; i++) {
      const c = world.coins[i];
      if (!c.alive) {
        c.respawn -= dt;
        if (c.respawn <= 0) c.alive = true;
        continue;
      }
      if (Math.hypot(luma.x - c.x, luma.y - c.y) < 11) {
        c.alive = false;
        c.respawn = 5.5;
        spawnSparkles(c.x, c.y, '#ffe44d', 8);
      }
    }

    const starActive = running || hero.starPower > 0;
    if (hero.starPower > 0) hero.starPower = Math.max(0, hero.starPower - dt);
    hero.vx = hero.dir * (starActive ? 54 : 26);
    hero.x += hero.vx * dt;

    const minX = w * 0.24;
    const maxX = world.castleX - 18;
    if (hero.x < minX) { hero.x = minX; hero.dir = 1; }
    if (hero.x > maxX) { hero.x = maxX; hero.dir = -1; }

    if (hero.onGround) {
      for (let i = 0; i < world.pipes.length; i++) {
        const ahead = (world.pipes[i].x + 8 - hero.x) * hero.dir;
        if (ahead > 4 && ahead < 18) { hero.vy = -126; hero.onGround = false; }
      }
      if (hero.onGround && rng() < (running ? 0.035 : 0.012)) {
        hero.vy = -112;
        hero.onGround = false;
      }
    }

    hero.vy += 280 * dt;
    hero.y += hero.vy * dt;

    if (hero.vy < 0) {
      for (let i = 0; i < world.blocks.length; i++) {
        const b = world.blocks[i];
        if (Math.abs((hero.x + 4) - (b.x + 5)) < 8 && hero.y <= b.y + 10 && hero.y >= b.y) {
          hero.vy = 18;
          bumpBlock(b);
        }
      }
    }

    if (hero.y >= groundY - 10) {
      hero.y = groundY - 10;
      hero.vy = 0;
      hero.onGround = true;
    }

    if (starActive && rng() < 0.6) {
      hero.trail.push({ x: hero.x, y: hero.y, dir: hero.dir, life: 0.45 });
      if (hero.trail.length > 6) hero.trail.shift();
    }
    for (let i = hero.trail.length - 1; i >= 0; i--) {
      hero.trail[i].life -= dt * 2.2;
      if (hero.trail[i].life <= 0) hero.trail.splice(i, 1);
    }

    for (let i = sim.pickups.length - 1; i >= 0; i--) {
      const pk = sim.pickups[i];
      pk.life -= dt;
      pk.vy += 220 * dt;
      pk.x += pk.vx * dt;
      pk.y += pk.vy * dt;
      if (pk.kind !== 'popCoin' && pk.y >= groundY - 7) {
        pk.y = groundY - 7;
        pk.vy = pk.kind === 'star' ? -105 : 0;
      }
      if (pk.kind !== 'popCoin' && Math.hypot(hero.x - pk.x, hero.y - pk.y) < 12) {
        if (pk.kind === 'star') hero.starPower = 4.5;
        spawnSparkles(pk.x + 3, pk.y + 3, '#ffe44d', 12);
        sim.pickups.splice(i, 1);
        continue;
      }
      if (pk.life <= 0 || pk.x < -12 || pk.x > w + 12) sim.pickups.splice(i, 1);
    }

    for (let i = sim.fireballs.length - 1; i >= 0; i--) {
      const fb = sim.fireballs[i];
      fb.life -= dt;
      fb.vy += 260 * dt;
      fb.x += fb.vx * dt;
      fb.y += fb.vy * dt;
      if (fb.y >= groundY - 3) {
        fb.y = groundY - 3;
        fb.vy = -82;
        fb.bounces--;
        spawnSparkles(fb.x, fb.y, '#ff8e3c', 4);
      }
      for (let c = 0; c < world.coins.length; c++) {
        const coin = world.coins[c];
        if (coin.alive && Math.hypot(fb.x - coin.x, fb.y - coin.y) < 10) {
          coin.alive = false;
          coin.respawn = 5;
          spawnSparkles(coin.x, coin.y, '#ffe44d', 9);
        }
      }
      if (fb.life <= 0 || fb.bounces < 0 || fb.x < -8 || fb.x > w + 8) sim.fireballs.splice(i, 1);
    }

    if (running && sim.meteors.length < 3 && rng() < 0.06) {
      sim.meteors.push({ x: w * (0.45 + rng() * 0.55), y: 4, vx: -110, vy: 62, life: 1.0 });
    }
    for (let i = sim.meteors.length - 1; i >= 0; i--) {
      sim.meteors[i].x += sim.meteors[i].vx * dt;
      sim.meteors[i].y += sim.meteors[i].vy * dt;
      sim.meteors[i].life -= dt * 1.1;
      if (sim.meteors[i].life <= 0) sim.meteors.splice(i, 1);
    }
    for (let i = sim.particles.length - 1; i >= 0; i--) {
      const p = sim.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 70 * dt;
      p.life -= dt * 1.4;
      if (p.life <= 0) sim.particles.splice(i, 1);
    }
  }

  function render(ctx: CanvasRenderingContext2D, state: PixelRenderState): void {
    if (!world) return;
    renderKingdomFrame(ctx, world, sim, state);
  }

  return { id: 'kingdom', name: '星耀蘑菇王国', resize, update, render, onImpact };
}
