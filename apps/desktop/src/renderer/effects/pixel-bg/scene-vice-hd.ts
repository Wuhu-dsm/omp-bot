/** PixiJS v8 高清 2D 全景：GTA 6《罪恶海滨 · 迈阿密霓虹》（0%→100% 贯通左右栏的棕榈大道、霓虹酒店与超跑追逐）。 */
import { Container, Graphics, Sprite, type Texture } from 'pixi.js';
import { clamp, makeRng, makeVerticalGradientTexture, type HdFrameContext, type HdScene, type HdSharedTextures } from './hd-kit';

interface PalmSpec {
  /** 归一化 X（覆盖左右栏与中景）。 */ nx: number;
  /** 树干高度比例。 */ height: number;
  /** 树干弯曲偏移。 */ lean: number;
  /** 叶片数量。 */ fronds: number;
  /** 摆动相位。 */ phase: number;
}

interface CarItem {
  /** 当前横坐标。 */ x: number;
  /** 所在车道（0 上行 / 1 下行）。 */ lane: 0 | 1;
  /** 巡航速度。 */ speed: number;
  /** 车身主色。 */ color: number;
  /** 氮气冲刺计时（秒）。 */ boost: number;
  /** 是否为红蓝警车。 */ police: boolean;
}

interface BirdItem {
  /** 位置 X。 */ x: number;
  /** 位置 Y。 */ y: number;
  /** 飞行速度。 */ speed: number;
  /** 振翅相位。 */ phase: number;
  /** 尺寸。 */ size: number;
}

const PALMS: readonly PalmSpec[] = [
  { nx: 0.045, height: 0.27, lean: 24, fronds: 7, phase: 0.2 },
  { nx: 0.145, height: 0.22, lean: -18, fronds: 6, phase: 1.5 },
  { nx: 0.235, height: 0.19, lean: 14, fronds: 6, phase: 2.7 },
  { nx: 0.52, height: 0.21, lean: -16, fronds: 6, phase: 0.9 },
  { nx: 0.67, height: 0.25, lean: 20, fronds: 7, phase: 2.1 },
  { nx: 0.89, height: 0.28, lean: -22, fronds: 7, phase: 3.4 },
  { nx: 0.96, height: 0.20, lean: -14, fronds: 6, phase: 4.1 },
];

const CAR_COLORS = [0xff4fa3, 0x1ae8f6, 0xffc857, 0xffffff, 0xc084fc, 0xff6b57];

function drawPalm(g: Graphics, bx: number, by: number, h: number, lean: number, sway: number, fronds: number, color: number, rim: number): void {
  const tx = bx + lean + sway;
  const ty = by - h;
  const cx = bx + lean * 0.45 + sway * 0.4;
  const cy = by - h * 0.52;
  g.moveTo(bx - 5, by).quadraticCurveTo(cx - 2.5, cy, tx - 1.5, ty)
    .lineTo(tx + 1.5, ty).quadraticCurveTo(cx + 2.5, cy, bx + 5, by).closePath().fill(color);
  for (let i = 0; i < fronds; i++) {
    const t = i / (fronds - 1);
    const angle = -Math.PI * 0.95 + t * Math.PI * 0.9 + sway * 0.008;
    const len = h * (0.28 + (i % 2) * 0.08);
    const ex = tx + Math.cos(angle) * len;
    const ey = ty + Math.sin(angle) * len * 0.72 + len * 0.34;
    const mx = tx + Math.cos(angle) * len * 0.55;
    const my = ty + Math.sin(angle) * len * 0.42 - len * 0.14;
    g.moveTo(tx, ty).quadraticCurveTo(mx, my, ex, ey)
      .quadraticCurveTo(mx, my + 7, tx, ty + 2).closePath().fill(color);
    g.moveTo(tx, ty).quadraticCurveTo(mx, my, ex, ey).stroke({ width: 1.2, color: rim, alpha: 0.45 });
  }
}

function drawHotel(
  g: Graphics, x: number, baseY: number, w: number, h: number,
  body: number, trim: number, accent: number, winColor: number, rng: () => number, viSign: boolean,
): void {
  const top = baseY - h;
  g.roundRect(x, top, w, h, 3).fill(body);
  g.roundRect(x + w * 0.14, top - h * 0.08, w * 0.72, h * 0.09, 2).fill(body);
  // 装饰艺术霓虹竖线与檐口灯带
  g.rect(x - 1, top, w + 2, 3.2).fill(trim);
  g.rect(x - 2, baseY - 4, w + 4, 4).fill(trim);
  g.rect(x + w * 0.47, top + 6, Math.max(3, w * 0.06), h - 12).fill(accent);
  const cols = Math.max(2, Math.floor((w - 16) / 14));
  const rows = Math.max(3, Math.floor((h - 22) / 15));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = x + 9 + c * ((w - 18) / cols);
      if (Math.abs(wx + 4 - (x + w * 0.5)) < w * 0.12) continue;
      if (rng() > 0.34) {
        g.roundRect(wx, top + 12 + r * ((h - 24) / rows), 6.5, 8, 1)
          .fill({ color: rng() > 0.8 ? accent : winColor, alpha: 0.88 });
      }
    }
  }
  if (viSign) {
    const sx = x + w * 0.5;
    const sy = top - h * 0.08 - 26;
    g.roundRect(sx - 22, sy, 44, 24, 4).fill({ color: 0x120822, alpha: 0.9 }).stroke({ width: 2.2, color: accent });
    g.moveTo(sx - 13, sy + 5).lineTo(sx - 5.5, sy + 19).lineTo(sx + 2, sy + 5)
      .stroke({ width: 2.8, color: trim, cap: 'round', join: 'round' });
    g.moveTo(sx + 10, sy + 5).lineTo(sx + 10, sy + 19).stroke({ width: 2.8, color: accent, cap: 'round' });
    g.moveTo(sx + 6, sy + 5).lineTo(sx + 14, sy + 5).moveTo(sx + 6, sy + 19).lineTo(sx + 14, sy + 19)
      .stroke({ width: 2, color: accent, cap: 'round' });
  }
}

/** 创建原生 Retina 高清 GTA 6《罪恶海滨 · 迈阿密霓虹》PixiJS v8 全景场景。 */
export function createViceHdScene(shared: HdSharedTextures): HdScene {
  const container = new Container();
  const skySprite = new Sprite();
  const waterSprite = new Sprite();
  const staticG = new Graphics();
  const dynamicG = new Graphics();
  const palmG = new Graphics();
  const glowLayer = new Container();

  const [sunCorona, leftHotelGlow, rightHotelGlow, chaseGlowRed, chaseGlowBlue] = Array.from({ length: 5 }, () => {
    const s = new Sprite(shared.glow);
    s.anchor.set(0.5);
    s.blendMode = 'add';
    glowLayer.addChild(s);
    return s;
  });

  const starSprites: Sprite[] = [];
  const starSeeds: Array<{ nx: number; ny: number; phase: number; size: number }> = [];
  const starRng = makeRng(6062026);
  for (let i = 0; i < 42; i++) {
    const s = new Sprite(shared.star);
    s.anchor.set(0.5);
    s.blendMode = 'add';
    glowLayer.addChild(s);
    starSprites.push(s);
    starSeeds.push({ nx: starRng(), ny: 0.03 + starRng() * 0.44, phase: starRng() * 6.28, size: 5 + starRng() * 11 });
  }

  container.addChild(skySprite, waterSprite, staticG, glowLayer, dynamicG, palmG);
  let skyTex: Texture | null = null;
  let waterTex: Texture | null = null;
  let texTheme: 'dark' | 'light' | null = null;
  let w = 1280, h = 800, chaseTimer = 0, heliX = 0.35;
  let theme: 'dark' | 'light' = 'dark';

  const cars: CarItem[] = [];
  const birds: BirdItem[] = [];
  const initEntities = (vw: number, vh: number) => {
    cars.length = 0;
    birds.length = 0;
    const rng = makeRng(2026);
    for (let i = 0; i < 9; i++) {
      const lane = (i % 2) as 0 | 1;
      cars.push({ x: rng() * vw, lane, speed: (lane === 0 ? 1 : -1) * (115 + rng() * 95), color: CAR_COLORS[i % CAR_COLORS.length], boost: 0, police: false });
    }
    for (let i = 0; i < 6; i++) {
      birds.push({ x: rng() * vw, y: vh * (0.14 + rng() * 0.22), speed: 24 + rng() * 20, phase: rng() * 6.28, size: 5 + rng() * 4 });
    }
  };

  function rebuild(vw: number, vh: number, nextTheme: 'dark' | 'light'): void {
    w = vw;
    h = vh;
    theme = nextTheme;
    const light = theme === 'light';
    const horizonY = h * 0.60;
    const roadY = h * 0.855;

    // 垂直渐变纹理与分辨率无关，仅在深浅主题切换时重建且先换绑再释放旧纹理，杜绝缩放/最大化黑屏。
    if (texTheme !== nextTheme || !skyTex || !waterTex) {
      const nextSky = makeVerticalGradientTexture(light
        ? [[0, '#3ca2f0'], [0.42, '#88d5fb'], [0.78, '#d4f2ff'], [1, '#ffe6d6']]
        : [[0, '#070516'], [0.34, '#1c0c36'], [0.68, '#69195c'], [0.88, '#c93472'], [1, '#ff7d6b']]);
      const nextWater = makeVerticalGradientTexture(light
        ? [[0, '#43bfd8'], [0.48, '#289ec2'], [1, '#1d7fa5']]
        : [[0, '#3a154d'], [0.42, '#1d1038'], [1, '#0c0820']]);
      const oldSky = skyTex;
      const oldWater = waterTex;
      skyTex = nextSky;
      waterTex = nextWater;
      skySprite.texture = nextSky;
      waterSprite.texture = nextWater;
      oldSky?.destroy(true);
      oldWater?.destroy(true);
      texTheme = nextTheme;
    }
    skySprite.x = 0;
    skySprite.y = 0;
    skySprite.width = w;
    skySprite.height = horizonY + 2;

    waterSprite.x = 0;
    waterSprite.y = horizonY;
    waterSprite.width = w;
    waterSprite.height = roadY - horizonY + 2;

    staticG.clear();
    // 高清夕阳 / 烈日（含经典横向光切条纹）
    const sunX = w * 0.56;
    const sunY = light ? h * 0.28 : horizonY - h * 0.04;
    const sunR = Math.min(w, h) * (light ? 0.085 : 0.125);
    staticG.circle(sunX, sunY, sunR).fill(light ? 0xfff5c2 : 0xffe484);
    if (!light) {
      for (let i = 0; i < 6; i++) {
        const sy = sunY + sunR * (0.14 + i * 0.14);
        staticG.rect(sunX - sunR - 2, sy, sunR * 2 + 4, 2.2 + i * 1.1).fill(0xc93472);
      }
    }

    // 0%→100% 连续远景城市天际线（涵盖左侧栏与右侧抽屉下方）
    const rng = makeRng(8088);
    const farColor = light ? 0xa3c9e0 : 0x160b2e;
    for (let x = -10; x < w + 30; ) {
      const bw = 28 + rng() * 52;
      const bh = h * (0.07 + rng() * 0.14);
      if (Math.abs(x + bw * 0.5 - sunX) > sunR * 0.92 || light) {
        staticG.roundRect(x, horizonY - bh, bw, bh + 2, 2).fill(farColor);
      }
      x += bw - 4;
    }

    // 左侧与右侧标志性 Art Deco 霓虹酒店（左侧 4%–20% 专供左栏透出，右侧 72%–96% 专供右栏与主景）
    const hotelBody = light ? 0xfbf4f0 : 0x110a24;
    const winCol = light ? 0x9cd8eb : 0xffe08a;
    drawHotel(staticG, w * 0.03, roadY - 6, Math.max(66, w * 0.068), h * 0.29, hotelBody, 0xff4fa3, 0x1ae8f6, winCol, rng, false);
    drawHotel(staticG, w * 0.115, roadY - 6, Math.max(58, w * 0.058), h * 0.22, hotelBody, 0xffa94d, 0xff4fa3, winCol, rng, false);
    drawHotel(staticG, w * 0.72, roadY - 6, Math.max(62, w * 0.06), h * 0.23, hotelBody, 0xff4fa3, 0x1ae8f6, winCol, rng, false);
    drawHotel(staticG, w * 0.805, roadY - 6, Math.max(82, w * 0.078), h * 0.34, hotelBody, 0xff4fa3, 0x1ae8f6, winCol, rng, true);
    drawHotel(staticG, w * 0.905, roadY - 6, Math.max(66, w * 0.064), h * 0.25, hotelBody, 0xff9f43, 0xb25cff, winCol, rng, false);

    // 0%→100% 贯通海滨人行道、霓虹护栏与迈阿密双车道公路
    staticG.rect(0, roadY - 12, w, 12).fill(light ? 0xf7dfbd : 0x1a1030);
    staticG.rect(0, roadY - 1.5, w, 3).fill(light ? 0x00b4c6 : 0x1ae8f6);
    staticG.rect(0, roadY + 1.5, w, h - roadY).fill(light ? 0x4b5563 : 0x090713);
    for (let x = 16; x < w; x += 48) {
      staticG.roundRect(x, roadY + (h - roadY) * 0.48, 24, 3, 1.5).fill(light ? 0xfacc15 : 0xff4fa3);
    }

    sunCorona.x = sunX;
    sunCorona.y = sunY;
    sunCorona.width = sunR * 5.2;
    sunCorona.height = sunR * 4.4;
    sunCorona.tint = light ? 0xffe49e : 0xff659c;

    leftHotelGlow.x = w * 0.10;
    leftHotelGlow.y = roadY - h * 0.16;
    leftHotelGlow.width = w * 0.24;
    leftHotelGlow.height = h * 0.36;
    leftHotelGlow.tint = light ? 0x7dd3fc : 0xff4fa3;

    rightHotelGlow.x = w * 0.84;
    rightHotelGlow.y = roadY - h * 0.18;
    rightHotelGlow.width = w * 0.30;
    rightHotelGlow.height = h * 0.42;
    rightHotelGlow.tint = light ? 0x38bdf8 : 0x1ae8f6;

    for (let i = 0; i < starSprites.length; i++) {
      const s = starSprites[i];
      const seed = starSeeds[i];
      s.x = seed.nx * w;
      s.y = seed.ny * h;
      s.visible = !light;
      s.tint = i % 3 === 0 ? 0xff9ad0 : (i % 3 === 1 ? 0x8ef7ff : 0xffffff);
    }

    if (!cars.length) initEntities(w, h);
  }

  function update(ctx: HdFrameContext): void {
    const { dt, elapsed, isLight, mode, runState } = ctx;
    const speedMul = runState === 'running' ? 1.55 : 1;
    const dim = mode === 'ambient' ? 0.72 : 1;
    const horizonY = h * 0.60;
    const roadY = h * 0.855;
    const sunX = w * 0.56;

    sunCorona.alpha = (isLight ? 0.26 : 0.42) * (0.9 + Math.sin(elapsed * 1.4) * 0.1) * dim;
    leftHotelGlow.alpha = (isLight ? 0.12 : 0.28) * (0.88 + Math.sin(elapsed * 2.1) * 0.12) * dim;
    rightHotelGlow.alpha = (isLight ? 0.14 : 0.34) * (0.88 + Math.cos(elapsed * 1.8) * 0.12) * dim;

    if (!isLight) {
      for (let i = 0; i < starSprites.length; i++) {
        const s = starSprites[i];
        const seed = starSeeds[i];
        const tw = 0.45 + 0.55 * Math.sin(elapsed * 2.2 + seed.phase);
        s.width = seed.size * (0.75 + tw * 0.35);
        s.height = s.width;
        s.alpha = (0.28 + tw * 0.55) * dim;
      }
    }

    dynamicG.clear();
    // 丝滑海湾倒影波光（太阳倒影 + 霓虹楼群水波）
    const reflColor = isLight ? 0xfff3c4 : 0xff926b;
    for (let i = 0; i < 24; i++) {
      const k = i / 23;
      const ry = horizonY + 8 + k * (roadY - horizonY - 24);
      const rw = (1 - k * 0.55) * w * 0.14 + Math.sin(elapsed * 2.6 + i * 0.8) * 14;
      const rx = sunX - rw * 0.5 + Math.sin(elapsed * 1.8 + i * 1.1) * 8;
      dynamicG.roundRect(rx, ry, rw, 2.2 + k * 1.8, 1.5).fill({ color: reflColor, alpha: (0.58 - k * 0.34) * dim });
    }
    // 左右霓虹建筑水面反光
    for (const bx of [w * 0.06, w * 0.14, w * 0.75, w * 0.84]) {
      for (let j = 0; j < 7; j++) {
        const ry = horizonY + 14 + j * 22;
        if (ry > roadY - 16) break;
        const rw = 16 + Math.sin(elapsed * 2.2 + j + bx) * 9;
        dynamicG.roundRect(bx - rw * 0.5, ry, rw, 2.4, 1.2)
          .fill({ color: j % 2 === 0 ? 0x1ae8f6 : 0xff4fa3, alpha: (isLight ? 0.18 : 0.32) * dim });
      }
    }

    // 巡航直升机与海鸥
    heliX = (heliX + dt * 0.022 * speedMul) % 1.18;
    const hx = (heliX - 0.09) * w;
    const hy = h * 0.24 + Math.sin(elapsed * 1.6) * 5;
    const heliCol = isLight ? 0x334155 : 0x0b0718;
    dynamicG.roundRect(hx - 14, hy - 5, 22, 9, 4).fill(heliCol);
    dynamicG.rect(hx - 30, hy - 2, 18, 3).fill(heliCol);
    const rotorW = 14 + Math.abs(Math.sin(elapsed * 28)) * 22;
    dynamicG.rect(hx - rotorW * 0.5, hy - 10, rotorW, 2).fill(isLight ? 0x475569 : 0x1ae8f6);
    dynamicG.circle(hx - 30, hy - 1, 2.2).fill({ color: 0xff3b5c, alpha: Math.sin(elapsed * 9) > 0 ? 0.95 : 0.25 });

    for (const b of birds) {
      b.x = (b.x + b.speed * dt) % (w + 60);
      const bx = b.x - 30;
      const wing = Math.sin(elapsed * 6.5 + b.phase) * b.size * 0.55;
      dynamicG.moveTo(bx - b.size, b.y - wing).quadraticCurveTo(bx - b.size * 0.4, b.y - b.size * 0.3, bx, b.y)
        .quadraticCurveTo(bx + b.size * 0.4, b.y - b.size * 0.3, bx + b.size, b.y - wing)
        .stroke({ width: 1.5, color: isLight ? 0xffffff : 0xffb3d9, alpha: 0.72 });
    }

    // 公路超跑与警车追逐
    if (chaseTimer > 0) chaseTimer = Math.max(0, chaseTimer - dt);
    let policeActive = false;
    for (const car of cars) {
      const mul = (car.boost > 0 ? 2.25 : 1) * speedMul;
      car.boost = Math.max(0, car.boost - dt);
      car.x += car.speed * mul * dt;
      if (car.x > w + 70) car.x = -70;
      if (car.x < -70) car.x = w + 70;
      const cy = roadY + (car.lane === 0 ? (h - roadY) * 0.24 : (h - roadY) * 0.72);
      const dir = car.speed >= 0 ? 1 : -1;
      const bodyCol = car.police ? 0xffffff : car.color;
      dynamicG.roundRect(car.x - 16, cy - 5, 32, 9, 3.5).fill(bodyCol);
      dynamicG.roundRect(car.x - 9, cy - 8.5, 16, 5, 2.5).fill(car.police ? 0x111827 : 0x1e1b4b);
      // 车头灯束与尾灯拖影
      dynamicG.poly([car.x + dir * 16, cy - 2, car.x + dir * 64, cy - 9, car.x + dir * 64, cy + 5])
        .fill({ color: 0xfff5c0, alpha: isLight ? 0.14 : 0.24 });
      dynamicG.rect(car.x - dir * (car.boost > 0 ? 46 : 24), cy - 1.5, car.boost > 0 ? 30 : 10, 3)
        .fill({ color: car.boost > 0 ? 0x1ae8f6 : 0xff2e63, alpha: 0.85 });

      if (car.police && chaseTimer > 0) {
        policeActive = true;
        const flash = Math.floor(elapsed * 14) % 2 === 0;
        chaseGlowRed.x = car.x - 5;
        chaseGlowRed.y = cy - 10;
        chaseGlowRed.width = 130;
        chaseGlowRed.height = 90;
        chaseGlowRed.tint = 0xff2a55;
        chaseGlowRed.alpha = flash ? 0.52 : 0.08;
        chaseGlowBlue.x = car.x + 5;
        chaseGlowBlue.y = cy - 10;
        chaseGlowBlue.width = 130;
        chaseGlowBlue.height = 90;
        chaseGlowBlue.tint = 0x2563ff;
        chaseGlowBlue.alpha = flash ? 0.08 : 0.52;
      } else if (car.police && chaseTimer <= 0) {
        car.police = false;
      }
    }
    if (!policeActive) {
      chaseGlowRed.alpha = 0;
      chaseGlowBlue.alpha = 0;
    }

    // 摇曳的前景棕榈林（覆盖左右侧栏与主景）
    palmG.clear();
    const palmColor = isLight ? 0x1e5a3c : 0x0b0618;
    const palmRim = isLight ? 0x4ade80 : 0xff4fa3;
    for (const p of PALMS) {
      const sway = Math.sin(elapsed * 1.15 + p.phase) * 7 + (ctx.px - 0.5) * 8;
      drawPalm(palmG, w * p.nx, roadY - 6, h * p.height, p.lean, sway, p.fronds, palmColor, palmRim);
    }
  }

  function impact(nx: number, _ny: number): void {
    const tx = clamp(nx, 0, 1) * w;
    chaseTimer = 6.5;
    let nearest = cars[0];
    let best = Infinity;
    for (const car of cars) {
      car.boost = Math.max(car.boost, 2.2);
      const d = Math.abs(car.x - tx);
      if (d < best) { best = d; nearest = car; }
    }
    if (nearest) {
      nearest.police = true;
      nearest.boost = 4.5;
    }
  }

  function dispose(): void {
    skyTex?.destroy(true);
    waterTex?.destroy(true);
    container.destroy({ children: true });
  }

  return { id: 'vice', container, rebuild, update, impact, dispose };
}
