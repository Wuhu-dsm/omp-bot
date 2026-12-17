/**
 * 方案一主引擎：《九龙雨夜 · 霓虹天际线》（Kowloon Rainline）
 *
 * 结合预烘烤三层赛博建筑视差、汉字点阵霓虹招牌、双向悬浮车流、
 * 实时逐行像素湿地波纹倒影、巡逻无人机与点击像素雷暴互动。
 */

import { clamp, createRng, hexToRgb } from './core.js';
import { DRONE_SPRITE, drawPixelGlyph } from './pixel-glyphs.js';
import { buildKowloonCity } from './scene-kowloon-city.js';
import {
  createLightningBolt,
  renderKowloonSigns,
  renderKowloonWater,
  renderStormFx,
} from './scene-kowloon-fx.js';

const RGB_PINK = hexToRgb('#f84fcc');
const RGB_CYAN = hexToRgb('#00dbe4');

/** 创建《九龙雨夜 · 霓虹天际线》背景场景实例 */
export function createKowloonScene() {
  const rng = createRng(90902077);
  let city = null;
  let w = 420;
  let h = 260;

  const rain = [];
  const traffic = [];
  const ripples = [];
  const bursts = [];
  const bolts = [];

  let overload = 0;
  let droneX = 260;
  let droneY = 95;
  let parallaxX = 0;

  function seedDynamicPools(bw, bh) {
    rain.length = 0;
    traffic.length = 0;
    const horizonY = city.horizonY;
    const rainCount = clamp(Math.floor(bw * 0.34), 90, 180);
    for (let i = 0; i < rainCount; i++) {
      rain.push({
        x: rng() * bw,
        y: rng() * bh,
        len: 4 + Math.floor(rng() * 7),
        speed: 95 + rng() * 115,
        depth: rng(),
      });
    }

    const carCount = clamp(Math.floor(bw * 0.052), 16, 30);
    for (let i = 0; i < carCount; i++) {
      const dir = rng() > 0.5 ? 1 : -1;
      const lane = rng();
      traffic.push({
        x: rng() * bw,
        y: Math.round(horizonY * (0.34 + lane * 0.54)),
        dir,
        speed: (22 + lane * 44) * dir,
        tail: 5 + Math.floor(lane * 11),
        color: dir > 0 ? '#00dbe4' : '#f84fcc',
        bright: lane > 0.52,
      });
    }
  }

  function resize(bw, bh, state) {
    w = bw;
    h = bh;
    city = buildKowloonCity(bw, bh, Boolean(state?.isLight));
    droneX = bw * 0.64;
    droneY = city.horizonY * 0.46;
    seedDynamicPools(bw, bh);
  }

  function onImpact(x, y) {
    const horizonY = city.horizonY;
    if (y >= horizonY - 4) {
      ripples.push({ x, y: clamp(y, horizonY + 2, h - 2), r: 1, maxR: 40, color: RGB_CYAN, life: 1 });
      ripples.push({ x, y: clamp(y, horizonY + 2, h - 2), r: 1, maxR: 28, color: RGB_PINK, life: 0.85, delay: 0.12 });
      return;
    }

    overload = 1.0;
    bolts.push({
      segments: createLightningBolt(x, Math.max(0, y - 55), Math.min(horizonY, y + 36), rng),
      life: 1.0,
      color: rng() > 0.4 ? '#8efaff' : '#ff7ae2',
    });
    bursts.push({ x, y, r: 2, maxR: 46, life: 1.0 });
    ripples.push({ x, y: horizonY + 8, r: 2, maxR: 54, color: RGB_PINK, life: 1.0 });
  }

  function update(dt, state) {
    if (!city) return;
    const running = state.runState === 'running';
    const speedMul = running ? 1.85 : 1.0;
    const horizonY = city.horizonY;

    overload = Math.max(0, overload - dt * 1.4);

    const targetParallax = (state.pointer.sx - 0.5) * 16;
    parallaxX += (targetParallax - parallaxX) * Math.min(1, dt * 6);
    const tx = state.pointer.active ? state.pointer.x : w * (0.62 + Math.sin(state.time * 0.45) * 0.08);
    const ty = state.pointer.active
      ? Math.min(horizonY - 12, Math.max(12, state.pointer.y))
      : horizonY * (0.44 + Math.cos(state.time * 0.65) * 0.08);
    droneX += (tx - droneX) * Math.min(1, dt * 7);
    droneY += (ty - droneY) * Math.min(1, dt * 7);

    for (let i = 0; i < rain.length; i++) {
      const drop = rain[i];
      drop.x -= drop.speed * 0.22 * dt * speedMul;
      drop.y += drop.speed * dt * speedMul;
      if (drop.y > horizonY + drop.depth * (h - horizonY)) {
        if (drop.depth > 0.72 && ripples.length < 18 && rng() < 0.08) {
          ripples.push({
            x: drop.x,
            y: clamp(drop.y, horizonY + 3, h - 3),
            r: 0.5,
            maxR: 7 + rng() * 6,
            color: drop.x > w * 0.55 ? RGB_PINK : RGB_CYAN,
            life: 0.7,
          });
        }
        drop.y = -drop.len - rng() * 14;
        drop.x = rng() * (w + 40);
      }
      if (drop.x < -8) drop.x += w + 16;
    }

    for (let i = 0; i < traffic.length; i++) {
      const car = traffic[i];
      car.x += car.speed * dt * (running ? 2.15 : 1.0);
      if (car.dir > 0 && car.x > w + car.tail + 6) car.x = -car.tail - 6;
      if (car.dir < 0 && car.x < -car.tail - 6) car.x = w + car.tail + 6;
    }

    for (let i = bursts.length - 1; i >= 0; i--) {
      bursts[i].r += dt * 110;
      bursts[i].life -= dt * 2.1;
      if (bursts[i].life <= 0) bursts.splice(i, 1);
    }
    for (let i = bolts.length - 1; i >= 0; i--) {
      bolts[i].life -= dt * 3.8;
      if (bolts[i].life <= 0) bolts.splice(i, 1);
    }
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      if (rp.delay && rp.delay > 0) { rp.delay -= dt; continue; }
      rp.r += dt * 26;
      rp.life -= dt * 0.95;
      if (rp.life <= 0 || rp.r > rp.maxR) ripples.splice(i, 1);
    }
  }

  function render(ctx, state) {
    if (!city) return;
    const t = state.time;
    const bloom = state.bloom;
    const running = state.runState === 'running';
    const pending = state.runState === 'pending';
    const horizonY = city.horizonY;
    const pad = city.pad;

    ctx.drawImage(city.skyCanvas, 0, 0);

    // 摩天楼顶棱镜探照光柱
    for (let i = 0; i < city.roofBeams.length; i++) {
      const bm = city.roofBeams[i];
      if (!running && !(i === 0 && bloom > 0.7)) continue;
      const sway = Math.sin(t * (running ? 1.9 : 0.65) + bm.phase) * 14;
      const bx = Math.round(bm.x - parallaxX * 0.55);
      const beamAlpha = (running ? 0.24 : 0.11) * bloom;
      for (let step = 0; step < bm.y; step += 2) {
        const ratio = step / Math.max(1, bm.y);
        const halfW = Math.round(1 + ratio * (running ? 9 : 5));
        const cx = Math.round(bx + sway * ratio);
        ctx.fillStyle = `rgba(${bm.color[0]},${bm.color[1]},${bm.color[2]},${(beamAlpha * (1 - ratio * 0.75)).toFixed(3)})`;
        ctx.fillRect(cx - halfW, bm.y - step, halfW * 2, 2);
      }
    }

    const farX = Math.round(-pad - parallaxX * 0.22);
    const midX = Math.round(-pad - parallaxX * 0.55);
    const nearX = Math.round(-pad - parallaxX * 1.0);
    ctx.drawImage(city.farCanvas, farX, 0);

    ctx.fillStyle = pending ? 'rgba(255,158,44,0.09)' : `rgba(147,98,244,${(0.08 * bloom).toFixed(3)})`;
    ctx.fillRect(0, horizonY - 26, w, 26);

    ctx.drawImage(city.midCanvas, midX, 0);

    // 空中双向悬浮车流
    for (let i = 0; i < traffic.length; i++) {
      const car = traffic[i];
      const cx = Math.round(car.x);
      ctx.fillStyle = car.bright ? '#ffffff' : car.color;
      ctx.fillRect(cx, car.y, 2, 1);
      for (let seg = 1; seg <= car.tail; seg++) {
        ctx.fillStyle = car.color;
        ctx.globalAlpha = (1 - seg / (car.tail + 1)) * (running ? 0.88 : 0.62);
        ctx.fillRect(cx - car.dir * seg, car.y, 1, 1);
      }
      ctx.globalAlpha = 1;
    }

    ctx.drawImage(city.nearCanvas, nearX, 0);

    // 屋顶闪烁航空警示灯
    for (let i = 0; i < city.beacons.length; i++) {
      const b = city.beacons[i];
      if (Math.sin(t * (pending ? 7 : 3.2) + b.phase) <= 0.15) continue;
      const bx = Math.round(b.x + midX);
      ctx.fillStyle = pending ? '#ff9e2c' : b.color;
      ctx.fillRect(bx, b.y, 1, 1);
      ctx.fillStyle = pending ? 'rgba(255,158,44,0.35)' : 'rgba(255,59,127,0.28)';
      ctx.fillRect(bx - 1, b.y, 3, 1);
      ctx.fillRect(bx, b.y - 1, 1, 3);
    }

    const isLight = state.isLight;
    renderKowloonSigns(ctx, city.signs, t, nearX, bloom, running, overload, isLight);
    renderStormFx(ctx, bolts, bursts);

    // 巡逻无人机与体积扫描光锥
    const dx = Math.round(droneX);
    const dy = Math.round(droneY + Math.sin(t * 4.5) * 1.5);
    const coneH = Math.min(54, horizonY - dy);
    if (coneH > 4) {
      for (let row = 0; row < coneH; row += 2) {
        const ratio = row / coneH;
        const half = Math.round(2 + ratio * 15);
        ctx.fillStyle = pending
          ? `rgba(255,158,44,${((1 - ratio) * 0.16).toFixed(3)})`
          : `rgba(0,185,205,${((1 - ratio) * (isLight ? 0.12 : 0.16) * bloom).toFixed(3)})`;
        ctx.fillRect(dx - half, dy + 4 + row, half * 2, 2);
      }
    }
    drawPixelGlyph(ctx, DRONE_SPRITE, dx - 4, dy - 2, isLight ? '#2a344a' : '#d8f9ff', pending ? '#ff9e2c' : '#f84fcc', 1);

    renderKowloonWater(ctx, w, h, horizonY, city.signs, nearX, ripples, t, bloom, overload, isLight);

    // 前景霓虹雨丝
    for (let i = 0; i < rain.length; i++) {
      const drop = rain[i];
      const rx = Math.round(drop.x);
      const ry = Math.round(drop.y);
      const nearDrone = Math.abs(rx - dx) < 22 && ry > dy && ry < dy + 56;
      ctx.fillStyle = nearDrone
        ? (isLight ? 'rgba(0,158,180,0.72)' : 'rgba(140,252,255,0.82)')
        : rx > w * 0.54
          ? ((i & 1) ? 'rgba(220,52,175,0.38)' : 'rgba(0,175,195,0.36)')
          : isLight ? 'rgba(100,130,175,0.22)' : 'rgba(130,175,235,0.26)';
      for (let seg = 0; seg < drop.len; seg += 2) ctx.fillRect(rx - Math.floor(seg * 0.22), ry + seg, 1, 2);
    }

    if (state.mode === 'ambient') {
      const grad = ctx.createLinearGradient(0, 0, w * 0.55, 0);
      grad.addColorStop(0, isLight ? 'rgba(255,255,255,0.62)' : 'rgba(7,7,8,0.46)');
      grad.addColorStop(1, isLight ? 'rgba(255,255,255,0)' : 'rgba(7,7,8,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, Math.ceil(w * 0.55), h);
    }
  }

  return { id: 'kowloon', name: '九龙雨夜 · 霓虹天际线', resize, update, render, onImpact };
}
