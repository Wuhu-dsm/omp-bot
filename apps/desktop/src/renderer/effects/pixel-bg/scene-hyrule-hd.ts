/** PixiJS v8 高清 2D 全景：任天堂《海拉鲁静夜》（左栏远景希卡高塔、中景双子峰神庙光柱、右景古树篝火与萤火原野）。 */
import { Container, Graphics, Sprite, type Texture } from 'pixi.js';
import { clamp, makeRng, makeVerticalGradientTexture, type HdFrameContext, type HdScene, type HdSharedTextures } from './hd-kit';

interface Firefly {
  /** GPU 萤火精灵。 */ sprite: Sprite;
  /** 归一化 X。 */ nx: number;
  /** 归一化 Y。 */ ny: number;
  /** 水平漂移速度。 */ vx: number;
  /** 垂直漂移速度。 */ vy: number;
  /** 闪烁相位。 */ phase: number;
  /** 基础尺寸。 */ size: number;
}

interface Ember {
  /** 位置 X。 */ x: number;
  /** 位置 Y。 */ y: number;
  /** 速度 X。 */ vx: number;
  /** 速度 Y。 */ vy: number;
  /** 剩余生命。 */ life: number;
  /** 最大生命。 */ maxLife: number;
}

interface PulseRing {
  /** 圆心 X。 */ x: number;
  /** 圆心 Y。 */ y: number;
  /** 进度 0..1。 */ t: number;
  /** 颜色。 */ color: number;
}

function drawTree(g: Graphics, cx: number, groundY: number, scale: number, light: boolean): void {
  const trunk = light ? 0x6b4630 : 0x261a18;
  const darkLeaf = light ? 0x246b44 : 0x0d2b2b;
  const midLeaf = light ? 0x358d58 : 0x154542;
  const hiLeaf = light ? 0x5ab879 : 0x22665c;
  const th = 105 * scale;
  const tw = 22 * scale;
  g.moveTo(cx - tw * 0.75, groundY).quadraticCurveTo(cx - tw * 0.3, groundY - th * 0.5, cx - tw * 0.35, groundY - th)
    .lineTo(cx + tw * 0.35, groundY - th).quadraticCurveTo(cx + tw * 0.3, groundY - th * 0.5, cx + tw * 0.75, groundY)
    .closePath().fill(trunk);
  const cy = groundY - th;
  const blobs = [
    [-46, 8, 42], [44, 10, 40], [0, -28, 52], [-30, -16, 44], [32, -14, 42],
  ];
  for (const [ox, oy, r] of blobs) g.circle(cx + ox * scale, cy + oy * scale, r * scale).fill(darkLeaf);
  for (const [ox, oy, r] of blobs) g.circle(cx + ox * scale, cy + (oy - 7) * scale, r * 0.84 * scale).fill(midLeaf);
  g.circle(cx - 8 * scale, cy - 36 * scale, 30 * scale).circle(cx + 22 * scale, cy - 22 * scale, 24 * scale).fill(hiLeaf);
}

function drawShrine(g: Graphics, cx: number, groundY: number, scale: number, light: boolean): void {
  const stone = light ? 0x516878 : 0x162936;
  const dark = light ? 0x364a59 : 0x0b161f;
  const rune = light ? 0x0ea5e9 : 0x38e8ff;
  const baseW = 54 * scale;
  const h1 = 44 * scale;
  const h2 = 34 * scale;
  g.moveTo(cx - baseW * 0.5, groundY).lineTo(cx - baseW * 0.36, groundY - h1)
    .lineTo(cx + baseW * 0.36, groundY - h1).lineTo(cx + baseW * 0.5, groundY).closePath().fill(stone).stroke({ width: 1.5, color: dark });
  g.moveTo(cx - baseW * 0.32, groundY - h1).lineTo(cx - baseW * 0.18, groundY - h1 - h2)
    .lineTo(cx + baseW * 0.18, groundY - h1 - h2).lineTo(cx + baseW * 0.32, groundY - h1).closePath().fill(stone).stroke({ width: 1.5, color: dark });
  g.roundRect(cx - 5 * scale, groundY - h1 - h2 - 14 * scale, 10 * scale, 14 * scale, 2).fill(stone);
  // 希卡青蓝符文纹路
  g.roundRect(cx - 7 * scale, groundY - 22 * scale, 14 * scale, 22 * scale, 7 * scale).fill(rune);
  g.rect(cx - 14 * scale, groundY - h1 + 8 * scale, 5 * scale, 14 * scale).fill(rune);
  g.rect(cx + 9 * scale, groundY - h1 + 8 * scale, 5 * scale, 14 * scale).fill(rune);
  g.rect(cx - 2.5 * scale, groundY - h1 - h2 + 6 * scale, 5 * scale, 16 * scale).fill(rune);
}

/** 创建原生 Retina 高清任天堂《海拉鲁静夜》PixiJS v8 全景场景。 */
export function createHyruleHdScene(shared: HdSharedTextures): HdScene {
  const container = new Container();
  const skySprite = new Sprite();
  const staticG = new Graphics();
  const glowLayer = new Container();
  const dynamicG = new Graphics();

  const moonGlow = new Sprite(shared.glow);
  const shrineBeam = new Sprite(shared.glow);
  const towerGlow = new Sprite(shared.glow);
  const fireGlow = new Sprite(shared.glow);
  for (const s of [moonGlow, shrineBeam, towerGlow, fireGlow]) {
    s.anchor.set(0.5);
    s.blendMode = 'add';
    glowLayer.addChild(s);
  }

  const fireflies: Firefly[] = [];
  const rng = makeRng(20170303);
  for (let i = 0; i < 56; i++) {
    const sprite = new Sprite(i % 4 === 0 ? shared.star : shared.glow);
    sprite.anchor.set(0.5);
    sprite.blendMode = 'add';
    glowLayer.addChild(sprite);
    fireflies.push({
      sprite,
      nx: rng(),
      ny: 0.10 + rng() * 0.80,
      vx: (rng() - 0.5) * 0.015,
      vy: (rng() - 0.5) * 0.010,
      phase: rng() * 6.28,
      size: i % 4 === 0 ? 8 + rng() * 6 : 12 + rng() * 12,
    });
  }

  container.addChild(skySprite, staticG, glowLayer, dynamicG);

  let skyTex: Texture | null = null;
  let texTheme: 'dark' | 'light' | null = null;
  let w = 1280;
  let h = 800;
  let theme: 'dark' | 'light' = 'dark';
  const embers: Ember[] = [];
  const rings: PulseRing[] = [];
  const grassBlades: Array<{ nx: number; h: number; phase: number }> = [];
  for (let i = 0; i < 120; i++) {
    grassBlades.push({ nx: i / 119 + (rng() - 0.5) * 0.008, h: 10 + rng() * 14, phase: rng() * 6.28 });
  }

  function rebuild(vw: number, vh: number, nextTheme: 'dark' | 'light'): void {
    w = vw;
    h = vh;
    theme = nextTheme;
    const light = theme === 'light';
    const groundY = h * 0.84;

    if (texTheme !== nextTheme || !skyTex) {
      const nextSky = makeVerticalGradientTexture(light
        ? [[0, '#5bb9e8'], [0.44, '#9ee0f4'], [0.78, '#d5f3ed'], [1, '#edf8f2']]
        : [[0, '#040b14'], [0.38, '#0a1d2d'], [0.74, '#113344'], [1, '#194554']]);
      const oldSky = skyTex;
      skyTex = nextSky;
      skySprite.texture = nextSky;
      oldSky?.destroy(true);
      texTheme = nextTheme;
    }
    skySprite.width = w;
    skySprite.height = h;

    staticG.clear();
    // 皎月 / 晨阳
    const mx = w * 0.77;
    const my = h * 0.19;
    staticG.circle(mx, my, light ? 36 : 30).fill(light ? 0xfff5c0 : 0xeef6ff);

    // 0%→100% 远景层叠山脉 + 双子峰（含左侧栏下方松林山脊与远景希卡高塔）
    const farPeak = light ? 0xb4d7df : 0x0d2433;
    const midPeak = light ? 0x8bc2be : 0x102d3b;
    staticG.moveTo(0, groundY)
      .lineTo(w * 0.09, h * 0.56).lineTo(w * 0.22, h * 0.68).lineTo(w * 0.36, h * 0.58)
      .lineTo(w * 0.51, h * 0.67).lineTo(w * 0.595, h * 0.43).lineTo(w * 0.64, h * 0.59)
      .lineTo(w * 0.695, h * 0.41).lineTo(w * 0.80, h * 0.65).lineTo(w * 0.93, h * 0.54)
      .lineTo(w, h * 0.64).lineTo(w, groundY).closePath().fill(farPeak);

    // 左侧希卡瞭望塔（x = 9.5%，直接从左侧毛玻璃侧栏透出！）
    const tx = w * 0.095;
    const ty = h * 0.56;
    staticG.moveTo(tx - 10, ty + 40).lineTo(tx - 5, ty - 48).lineTo(tx + 5, ty - 48).lineTo(tx + 10, ty + 40).closePath()
      .fill(light ? 0x4c6878 : 0x142c38);
    staticG.roundRect(tx - 11, ty - 58, 22, 12, 3).fill(light ? 0x3b5463 : 0x0d1f29);
    staticG.circle(tx, ty - 52, 3.5).fill(light ? 0x0ea5e9 : 0x38e8ff);

    // 绵延缓坡草丘（0%→100%）
    staticG.moveTo(0, groundY - h * 0.06)
      .bezierCurveTo(w * 0.24, groundY - h * 0.14, w * 0.42, groundY - h * 0.03, w * 0.66, groundY - h * 0.10)
      .bezierCurveTo(w * 0.84, groundY - h * 0.14, w * 0.94, groundY - h * 0.06, w, groundY - h * 0.09)
      .lineTo(w, groundY).lineTo(0, groundY).closePath().fill(midPeak);

    // 0%→100% 前景翠绿草地
    staticG.rect(0, groundY, w, h - groundY).fill(light ? 0x6cb87a : 0x0c2426);
    staticG.rect(0, groundY, w, 3).fill({ color: light ? 0x9ce0a4 : 0x205752, alpha: 0.72 });

    // 左岸与右岸精灵古树（左侧 x = 6% 专供左栏透出，右侧 x = 86% 陪伴篝火）
    drawTree(staticG, w * 0.06, groundY + 4, 0.82, light);
    drawTree(staticG, w * 0.865, groundY + 4, 1.08, light);

    // 希卡神庙与大师之剑石台
    drawShrine(staticG, w * 0.635, groundY + 2, 1.05, light);
    const swordX = w * 0.715;
    staticG.roundRect(swordX - 24, groundY - 12, 48, 15, 3).fill(light ? 0x94a3b8 : 0x243b4a);
    staticG.moveTo(swordX, groundY - 62).lineTo(swordX + 3.5, groundY - 12).lineTo(swordX - 3.5, groundY - 12)
      .closePath().fill(light ? 0xe2e8f0 : 0xcbe8ff);
    staticG.rect(swordX - 13, groundY - 46, 26, 4.5).fill(light ? 0x2563eb : 0x3b82f6);
    staticG.rect(swordX - 2, groundY - 58, 4, 14).fill(light ? 0x1d4ed8 : 0x60a5fa);

    // 篝火石圈与木柴
    const fx = w * 0.78;
    staticG.roundRect(fx - 15, groundY - 4, 30, 8, 4).fill(light ? 0x6b4226 : 0x3b2316);

    moonGlow.x = mx;
    moonGlow.y = my;
    moonGlow.width = 240;
    moonGlow.height = 240;
    moonGlow.tint = light ? 0xfff3b0 : 0xdbeafe;

    shrineBeam.x = w * 0.635;
    shrineBeam.y = groundY - h * 0.30;
    shrineBeam.width = 110;
    shrineBeam.height = h * 0.72;
    shrineBeam.tint = light ? 0x38bdf8 : 0x38e8ff;

    towerGlow.x = tx;
    towerGlow.y = ty - 52;
    towerGlow.width = 120;
    towerGlow.height = 120;
    towerGlow.tint = 0x38e8ff;

    fireGlow.x = fx;
    fireGlow.y = groundY - 12;
    fireGlow.width = 230;
    fireGlow.height = 180;
    fireGlow.tint = 0xff8a2b;

    for (let i = 0; i < fireflies.length; i++) {
      fireflies[i].sprite.tint = light
        ? (i % 2 === 0 ? 0xfbbf24 : 0x38bdf8)
        : (i % 3 === 0 ? 0x38e8ff : (i % 3 === 1 ? 0xfdba74 : 0x86efac));
    }
  }

  function update(ctx: HdFrameContext): void {
    const { dt, elapsed, isLight, mode, px, py } = ctx;
    const dim = mode === 'ambient' ? 0.74 : 1;
    const groundY = h * 0.84;
    const fx = w * 0.78;

    moonGlow.alpha = (isLight ? 0.28 : 0.30) * dim;
    shrineBeam.alpha = (isLight ? 0.16 : 0.32) * (0.86 + Math.sin(elapsed * 1.4) * 0.14) * dim;
    towerGlow.alpha = (isLight ? 0.14 : 0.28) * (0.82 + Math.cos(elapsed * 1.8) * 0.18) * dim;
    const flicker = 0.82 + Math.sin(elapsed * 9.5) * 0.10 + Math.sin(elapsed * 16.3) * 0.08;
    fireGlow.alpha = (isLight ? 0.22 : 0.44) * flicker * dim;

    for (const ff of fireflies) {
      ff.nx = (ff.nx + (ff.vx + Math.sin(elapsed * 0.8 + ff.phase) * 0.008) * dt + 1) % 1;
      ff.ny = (ff.ny + (ff.vy + Math.cos(elapsed * 0.7 + ff.phase) * 0.005) * dt + 1) % 1;
      const dx = ff.nx - px;
      const dy = ff.ny - py;
      if (dx * dx + dy * dy < 0.02) { ff.nx += dx * dt * 0.4; ff.ny += dy * dt * 0.4; }
      const tw = 0.42 + 0.58 * Math.sin(elapsed * 2.5 + ff.phase);
      ff.sprite.x = ff.nx * w;
      ff.sprite.y = ff.ny * h;
      ff.sprite.width = ff.size * (0.8 + tw * 0.35);
      ff.sprite.height = ff.sprite.width;
      ff.sprite.alpha = (isLight ? 0.35 : 0.65) * tw * dim;
    }

    dynamicG.clear();
    // 摇曳的 0%→100% 高清草叶
    const bladeCol = isLight ? 0x4ca361 : 0x1e5c55;
    for (const b of grassBlades) {
      const gx = b.nx * w;
      const sway = Math.sin(elapsed * 2.1 + b.phase + gx * 0.01) * 5 + (px - 0.5) * 4;
      dynamicG.moveTo(gx, groundY + 4).quadraticCurveTo(gx + sway * 0.5, groundY - b.h * 0.5, gx + sway, groundY - b.h)
        .stroke({ width: 1.4, color: bladeCol, alpha: 0.75 });
    }

    // 摇曳多层篝火火焰
    const fh = 24 * flicker;
    dynamicG.moveTo(fx - 10, groundY - 2).quadraticCurveTo(fx - 4, groundY - fh * 0.7, fx + Math.sin(elapsed * 12) * 3, groundY - fh)
      .quadraticCurveTo(fx + 6, groundY - fh * 0.65, fx + 10, groundY - 2).closePath().fill(0xff6b1a);
    dynamicG.moveTo(fx - 5, groundY - 2).quadraticCurveTo(fx, groundY - fh * 0.6, fx + Math.cos(elapsed * 14) * 2, groundY - fh * 0.68)
      .quadraticCurveTo(fx + 4, groundY - fh * 0.5, fx + 5, groundY - 2).closePath().fill(0xffe066);

    // 篝火自然飘升火星
    if (Math.random() < dt * 8) {
      embers.push({ x: fx + (Math.random() - 0.5) * 10, y: groundY - 12, vx: (Math.random() - 0.5) * 24, vy: -35 - Math.random() * 45, life: 1.2, maxLife: 1.2 });
    }
    for (let i = embers.length - 1; i >= 0; i--) {
      const e = embers[i];
      e.life -= dt;
      if (e.life <= 0) { embers.splice(i, 1); continue; }
      e.x += (e.vx + Math.sin(elapsed * 4 + i) * 14) * dt;
      e.y += e.vy * dt;
      dynamicG.circle(e.x, e.y, 2.2 * (e.life / e.maxLife)).fill({ color: 0xffc857, alpha: e.life / e.maxLife });
    }

    // 希卡青蓝符文扩散波
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.t += dt * 1.1;
      if (r.t >= 1) { rings.splice(i, 1); continue; }
      dynamicG.circle(r.x, r.y, 18 + r.t * 210).stroke({ width: 2.5 * (1 - r.t), color: r.color, alpha: (1 - r.t) * 0.85 });
    }
  }

  function impact(nx: number, ny: number): void {
    const tx = clamp(nx, 0, 1) * w;
    const ty = clamp(ny, 0, 1) * h;
    const fx = w * 0.78;
    const groundY = h * 0.84;
    if (Math.hypot(tx - fx, ty - groundY) < w * 0.16) {
      for (let i = 0; i < 20; i++) {
        embers.push({
          x: fx + (Math.random() - 0.5) * 12,
          y: groundY - 10,
          vx: (Math.random() - 0.5) * 90,
          vy: -60 - Math.random() * 120,
          life: 1.5,
          maxLife: 1.5,
        });
      }
      rings.push({ x: fx, y: groundY - 12, t: 0, color: 0xffa94d });
    } else {
      rings.push({ x: tx, y: ty, t: 0, color: 0x38e8ff });
      rings.push({ x: w * 0.635, y: groundY - 36, t: 0, color: 0x38e8ff });
    }
  }

  function dispose(): void {
    skyTex?.destroy(true);
    container.destroy({ children: true });
  }

  return { id: 'hyrule', container, rebuild, update, impact, dispose };
}
