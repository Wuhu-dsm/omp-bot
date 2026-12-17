/** PixiJS v8 高清 2D 全景：任天堂《掌机星海》（高清矢量荧光绿 / 初代 DMG 橄榄液晶宇宙、全窗贯通律动声波与星际战机）。 */
import { Container, Graphics, Sprite, type Texture } from 'pixi.js';
import { clamp, makeRng, makeVerticalGradientTexture, type HdFrameContext, type HdScene, type HdSharedTextures } from './hd-kit';

interface Asteroid {
  /** 位置 X。 */ x: number;
  /** 位置 Y。 */ y: number;
  /** 速度 X。 */ vx: number;
  /** 速度 Y。 */ vy: number;
  /** 半径。 */ r: number;
  /** 旋转角度。 */ rot: number;
  /** 旋转速度。 */ vrot: number;
  /** 顶点偏移。 */ shape: readonly number[];
}

interface Laser {
  /** 位置 X。 */ x: number;
  /** 位置 Y。 */ y: number;
  /** 速度 X。 */ vx: number;
  /** 速度 Y。 */ vy: number;
  /** 剩余生命。 */ life: number;
}

interface Debris {
  /** 位置 X。 */ x: number;
  /** 位置 Y。 */ y: number;
  /** 速度 X。 */ vx: number;
  /** 速度 Y。 */ vy: number;
  /** 生命。 */ life: number;
}

/** 创建原生 Retina 高清任天堂《掌机星海》PixiJS v8 全景场景。 */
export function createGameboyHdScene(shared: HdSharedTextures): HdScene {
  const container = new Container();
  const skySprite = new Sprite();
  const staticG = new Graphics();
  const glowLayer = new Container();
  const dynamicG = new Graphics();

  const planetGlow = new Sprite(shared.glow);
  const leftMoonGlow = new Sprite(shared.glow);
  planetGlow.anchor.set(0.5);
  leftMoonGlow.anchor.set(0.5);
  planetGlow.blendMode = 'add';
  leftMoonGlow.blendMode = 'add';
  glowLayer.addChild(planetGlow, leftMoonGlow);

  const starSprites: Array<{ sprite: Sprite; nx: number; ny: number; phase: number; size: number }> = [];
  const rng = makeRng(19890421);
  for (let i = 0; i < 64; i++) {
    const sprite = new Sprite(shared.star);
    sprite.anchor.set(0.5);
    glowLayer.addChild(sprite);
    starSprites.push({ sprite, nx: rng(), ny: 0.04 + rng() * 0.80, phase: rng() * 6.28, size: 5 + rng() * 10 });
  }

  container.addChild(skySprite, glowLayer, staticG, dynamicG);

  let skyTex: Texture | null = null;
  let texTheme: 'dark' | 'light' | null = null;
  let w = 1280;
  let h = 800;
  let theme: 'dark' | 'light' = 'dark';
  let shipX = 0.56;
  let shipY = 0.48;

  const asteroids: Asteroid[] = [];
  const lasers: Laser[] = [];
  const debris: Debris[] = [];

  const spawnAsteroid = (vw: number, vh: number): Asteroid => {
    const shape: number[] = [];
    for (let i = 0; i < 7; i++) shape.push(0.76 + rng() * 0.36);
    return {
      x: rng() * vw,
      y: vh * (0.14 + rng() * 0.64),
      vx: -18 - rng() * 28,
      vy: (rng() - 0.5) * 14,
      r: 10 + rng() * 14,
      rot: rng() * 6.28,
      vrot: (rng() - 0.5) * 1.4,
      shape,
    };
  };

  function rebuild(vw: number, vh: number, nextTheme: 'dark' | 'light'): void {
    w = vw;
    h = vh;
    theme = nextTheme;
    const light = theme === 'light';

    if (texTheme !== nextTheme || !skyTex) {
      const nextSky = makeVerticalGradientTexture(light
        ? [[0, '#dce8c8'], [0.55, '#e8f1d8'], [1, '#d3e1bc']]
        : [[0, '#040e08'], [0.52, '#071b10'], [1, '#05140c']]);
      const oldSky = skyTex;
      skyTex = nextSky;
      skySprite.texture = nextSky;
      oldSky?.destroy(true);
      texTheme = nextTheme;
    }
    skySprite.width = w;
    skySprite.height = h;

    staticG.clear();
    // 微妙的高清坐标点阵刻度网格（保持极轻透明，绝不发糊）
    const gridCol = light ? 0x26522e : 0x4ade80;
    for (let x = 0; x < w; x += 48) {
      staticG.moveTo(x, 0).lineTo(x, h).stroke({ width: 1, color: gridCol, alpha: light ? 0.045 : 0.04 });
    }
    for (let y = 0; y < h; y += 48) {
      staticG.moveTo(0, y).lineTo(w, y).stroke({ width: 1, color: gridCol, alpha: light ? 0.045 : 0.04 });
    }

    // 左侧伴星与轨道弧（x = 10%，直接从左侧毛玻璃侧栏透出！）
    const lx = w * 0.10;
    const ly = h * 0.44;
    const lr = Math.min(w, h) * 0.055;
    const pDark = light ? 0x1b4223 : 0x0b2e19;
    const pMid = light ? 0x427547 : 0x1f7a44;
    const pHi = light ? 0x8bb883 : 0x6ee7a0;
    const pRim = light ? 0x14331b : 0x86efac;

    staticG.ellipse(lx, ly, lr * 2.1, lr * 0.55).stroke({ width: 1.8, color: pRim, alpha: 0.45 });
    staticG.circle(lx, ly, lr).fill(pDark).stroke({ width: 1.8, color: pRim, alpha: 0.85 });
    staticG.circle(lx - lr * 0.22, ly - lr * 0.18, lr * 0.72).fill({ color: pMid, alpha: 0.75 });
    staticG.circle(lx - lr * 0.35, ly - lr * 0.32, lr * 0.35).fill({ color: pHi, alpha: 0.72 });
    staticG.circle(lx + lr * 0.26, ly + lr * 0.18, lr * 0.16).fill({ color: pDark, alpha: 0.65 });

    // 主带环巨行星（x = 80%, y = 30%，与居中 π 雕塑错开构图，锐利高清层次与双轨道环）
    const px = w * 0.80;
    const py = h * 0.30;
    const pr = Math.min(w, h) * 0.105;
    staticG.ellipse(px, py, pr * 2.05, pr * 0.44).stroke({ width: 2.5, color: pRim, alpha: 0.65 });
    staticG.ellipse(px, py, pr * 1.75, pr * 0.35).stroke({ width: 1.4, color: pHi, alpha: 0.55 });
    staticG.circle(px, py, pr).fill(pDark).stroke({ width: 2.2, color: pRim, alpha: 0.9 });
    staticG.circle(px - pr * 0.2, py - pr * 0.16, pr * 0.76).fill({ color: pMid, alpha: 0.78 });
    staticG.circle(px - pr * 0.34, py - pr * 0.30, pr * 0.38).fill({ color: pHi, alpha: 0.8 });
    // 行星前景环弧
    staticG.arc(px, py, pr * 2.05, 0.12, Math.PI - 0.12).stroke({ width: 0, color: 0 });
    staticG.moveTo(px - pr * 2.02, py + 4).quadraticCurveTo(px, py + pr * 0.88, px + pr * 2.02, py + 4)
      .stroke({ width: 2.8, color: pRim, alpha: 0.9 });

    planetGlow.x = px;
    planetGlow.y = py;
    planetGlow.width = pr * 4.5;
    planetGlow.height = pr * 4.0;
    planetGlow.tint = light ? 0xbef264 : 0x4ade80;

    leftMoonGlow.x = lx;
    leftMoonGlow.y = ly;
    leftMoonGlow.width = lr * 4.2;
    leftMoonGlow.height = lr * 4.2;
    leftMoonGlow.tint = light ? 0xbef264 : 0x4ade80;

    for (const s of starSprites) {
      s.sprite.x = s.nx * w;
      s.sprite.y = s.ny * h;
      s.sprite.tint = light ? 0x26542e : 0x86efac;
      s.sprite.blendMode = light ? 'normal' : 'add';
    }

    if (!asteroids.length) {
      for (let i = 0; i < 8; i++) asteroids.push(spawnAsteroid(w, h));
    }
  }

  function update(ctx: HdFrameContext): void {
    const { dt, elapsed, isLight, mode, runState, px, py } = ctx;
    const dim = mode === 'ambient' ? 0.72 : 1;
    const ink = isLight ? 0x173a1e : 0x86efac;
    const fill = isLight ? 0x4d8252 : 0x166534;
    const accent = isLight ? 0x24562c : 0x4ade80;

    planetGlow.alpha = (isLight ? 0.14 : 0.28) * (0.9 + Math.sin(elapsed * 1.1) * 0.1) * dim;
    leftMoonGlow.alpha = (isLight ? 0.10 : 0.22) * dim;

    for (const s of starSprites) {
      const tw = 0.4 + 0.6 * Math.sin(elapsed * 2.2 + s.phase);
      s.sprite.width = s.size * (0.75 + tw * 0.35);
      s.sprite.height = s.sprite.width;
      s.sprite.alpha = (isLight ? 0.32 : 0.62) * tw * dim;
    }

    dynamicG.clear();
    // 0%→100% 贯通底部的实时律动芯片声波（穿越左侧栏、主舞台与右侧抽屉！）
    const barCount = Math.max(48, Math.floor(w / 14));
    const step = w / barCount;
    const ampScale = runState === 'running' ? 1.55 : 1;
    for (let i = 0; i < barCount; i++) {
      const k = i / barCount;
      const wave = (Math.sin(elapsed * 3.8 + k * 14) * 0.5 + 0.5) * 0.65
        + (Math.cos(elapsed * 6.2 - k * 23) * 0.5 + 0.5) * 0.35;
      const bh = (8 + wave * 34 * ampScale) * (mode === 'ambient' ? 0.68 : 1);
      dynamicG.roundRect(i * step + 2, h - bh - 4, Math.max(4, step - 5), bh, 2)
        .fill({ color: accent, alpha: (isLight ? 0.36 : 0.44) * dim });
    }

    // 高清矢量星际战机平滑跟踪指针
    const tx = ctx.pointerActive ? px : 0.42 + Math.sin(elapsed * 0.7) * 0.10;
    const ty = ctx.pointerActive ? py : 0.52 + Math.cos(elapsed * 1.1) * 0.07;
    shipX += (tx - shipX) * Math.min(1, dt * 5);
    shipY += (ty - shipY) * Math.min(1, dt * 5);
    const sx = shipX * w;
    const sy = shipY * h;
    dynamicG.moveTo(sx + 18, sy).lineTo(sx - 12, sy - 11).lineTo(sx - 7, sy).lineTo(sx - 12, sy + 11).closePath()
      .fill(fill).stroke({ width: 1.8, color: ink });
    dynamicG.rect(sx - 18 - Math.sin(elapsed * 26) * 4, sy - 2, 7, 4).fill(accent);

    // 旋转切面小行星
    for (const a of asteroids) {
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      a.rot += a.vrot * dt;
      if (a.x < -30) { a.x = w + 30; a.y = h * (0.14 + Math.random() * 0.64); }
      const pts: number[] = [];
      for (let i = 0; i < a.shape.length; i++) {
        const ang = a.rot + (Math.PI * 2 * i) / a.shape.length;
        const rad = a.r * a.shape[i];
        pts.push(a.x + Math.cos(ang) * rad, a.y + Math.sin(ang) * rad);
      }
      dynamicG.poly(pts).fill({ color: fill, alpha: 0.82 }).stroke({ width: 1.6, color: ink });
    }

    // 激光束与碎石粒子
    for (let i = lasers.length - 1; i >= 0; i--) {
      const l = lasers[i];
      l.life -= dt;
      l.x += l.vx * dt;
      l.y += l.vy * dt;
      if (l.life <= 0 || l.x > w + 40 || l.x < -40) { lasers.splice(i, 1); continue; }
      dynamicG.moveTo(l.x, l.y).lineTo(l.x - l.vx * 0.04, l.y - l.vy * 0.04)
        .stroke({ width: 2.6, color: ink, cap: 'round' });
      for (const a of asteroids) {
        if (Math.hypot(a.x - l.x, a.y - l.y) < a.r + 8) {
          for (let j = 0; j < 8; j++) {
            const ang = (Math.PI * 2 * j) / 8;
            debris.push({ x: a.x, y: a.y, vx: Math.cos(ang) * 90, vy: Math.sin(ang) * 90, life: 0.7 });
          }
          a.x = w + 40;
          a.y = h * (0.15 + Math.random() * 0.62);
          lasers.splice(i, 1);
          break;
        }
      }
    }
    for (let i = debris.length - 1; i >= 0; i--) {
      const d = debris[i];
      d.life -= dt;
      if (d.life <= 0) { debris.splice(i, 1); continue; }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      dynamicG.rect(d.x - 2, d.y - 2, 4, 4).fill({ color: ink, alpha: d.life });
    }
  }

  function impact(nx: number, ny: number): void {
    const sx = shipX * w;
    const sy = shipY * h;
    const tx = clamp(nx, 0, 1) * w;
    const ty = clamp(ny, 0, 1) * h;
    const dx = tx - sx;
    const dy = ty - sy;
    const len = Math.max(1, Math.hypot(dx, dy));
    lasers.push({ x: sx + 14, y: sy, vx: (dx / len) * 680, vy: (dy / len) * 680, life: 1.6 });
  }

  function dispose(): void {
    skyTex?.destroy(true);
    container.destroy({ children: true });
  }

  return { id: 'gameboy', container, rebuild, update, impact, dispose };
}
