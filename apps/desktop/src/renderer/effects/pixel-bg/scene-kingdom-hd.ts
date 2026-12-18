/** PixiJS v8 高清 2D 全景：任天堂《星耀蘑菇王国》（0%→100% 贯通左右栏的晴空/星夜山丘、翠绿水管、问号砖与星之子）。 */
import { Container, Graphics, Sprite, type Texture } from 'pixi.js';
import { clamp, makeRng, makeVerticalGradientTexture, type HdFrameContext, type HdScene, type HdSharedTextures } from './hd-kit';

interface QBlock {
  /** 归一化 X。 */ nx: number;
  /** 归一化 Y。 */ ny: number;
  /** 顶起弹跳偏移。 */ bounce: number;
}

interface Cloud {
  /** 位置 X。 */ x: number;
  /** 归一化 Y。 */ ny: number;
  /** 宽缩放。 */ scale: number;
  /** 漂移速度。 */ speed: number;
}

interface Coin {
  /** 归一化 X。 */ nx: number;
  /** 归一化 Y。 */ ny: number;
  /** 旋转相位。 */ phase: number;
  /** 吃掉冷却。 */ cooldown: number;
}

interface PopItem {
  /** 位置 X。 */ x: number;
  /** 位置 Y。 */ y: number;
  /** 水平速度。 */ vx: number;
  /** 垂直速度。 */ vy: number;
  /** 是否为无敌星（否则蘑菇）。 */ star: boolean;
  /** 剩余生命（秒）。 */ life: number;
}

function drawHill(g: Graphics, cx: number, baseY: number, rx: number, ry: number, fill: number, rim: number, spot: number): void {
  g.moveTo(cx - rx, baseY).bezierCurveTo(cx - rx * 0.85, baseY - ry * 1.18, cx + rx * 0.85, baseY - ry * 1.18, cx + rx, baseY)
    .closePath().fill(fill).stroke({ width: 2, color: rim, alpha: 0.72 });
  g.ellipse(cx - rx * 0.24, baseY - ry * 0.42, rx * 0.08, ry * 0.14).fill({ color: spot, alpha: 0.45 });
  g.ellipse(cx + rx * 0.18, baseY - ry * 0.28, rx * 0.065, ry * 0.11).fill({ color: spot, alpha: 0.42 });
}

function drawPipe(g: Graphics, cx: number, groundY: number, pipeW: number, pipeH: number, light: boolean): void {
  const body = light ? 0x22a655 : 0x16804b;
  const hi = light ? 0x6ee79c : 0x34d399;
  const shade = light ? 0x146c38 : 0x0b4228;
  const lipH = 18;
  const lipW = pipeW + 12;
  g.roundRect(cx - pipeW * 0.5, groundY - pipeH, pipeW, pipeH, 2).fill(body).stroke({ width: 2, color: shade });
  g.rect(cx - pipeW * 0.34, groundY - pipeH + 2, pipeW * 0.16, pipeH - 4).fill({ color: hi, alpha: 0.72 });
  g.rect(cx + pipeW * 0.22, groundY - pipeH + 2, pipeW * 0.22, pipeH - 4).fill({ color: shade, alpha: 0.35 });
  g.roundRect(cx - lipW * 0.5, groundY - pipeH - lipH + 2, lipW, lipH, 4).fill(body).stroke({ width: 2, color: shade });
  g.rect(cx - lipW * 0.36, groundY - pipeH - lipH + 4, lipW * 0.16, lipH - 4).fill({ color: hi, alpha: 0.78 });
}

function drawCastle(g: Graphics, x: number, groundY: number, cw: number, ch: number, light: boolean): void {
  const stone = light ? 0xc29e86 : 0x3b4269;
  const dark = light ? 0x8e6b54 : 0x1e2440;
  const door = light ? 0x3d2a22 : 0x0d1022;
  g.roundRect(x, groundY - ch * 0.62, cw, ch * 0.62, 2).fill(stone).stroke({ width: 2, color: dark });
  g.roundRect(x + cw * 0.18, groundY - ch, cw * 0.64, ch * 0.42, 2).fill(stone).stroke({ width: 2, color: dark });
  for (let i = 0; i < 5; i++) {
    g.rect(x + i * (cw / 5) + 3, groundY - ch * 0.62 - 11, cw / 5 - 6, 11).fill(stone).stroke({ width: 1.5, color: dark });
  }
  for (let i = 0; i < 3; i++) {
    g.rect(x + cw * 0.18 + i * (cw * 0.64 / 3) + 3, groundY - ch - 10, cw * 0.64 / 3 - 6, 10).fill(stone).stroke({ width: 1.5, color: dark });
  }
  // 拱门与窗洞
  const dw = cw * 0.24;
  const dh = ch * 0.3;
  g.roundRect(x + cw * 0.5 - dw * 0.5, groundY - dh, dw, dh, dw * 0.5).fill(door);
  g.roundRect(x + cw * 0.33, groundY - ch * 0.84, 10, 16, 4).fill(light ? 0x4b3328 : 0xffd447);
  g.roundRect(x + cw * 0.58, groundY - ch * 0.84, 10, 16, 4).fill(light ? 0x4b3328 : 0xffd447);
}

/** 创建原生 Retina 高清任天堂《星耀蘑菇王国》PixiJS v8 全景场景。 */
export function createKingdomHdScene(shared: HdSharedTextures): HdScene {
  const container = new Container();
  const skySprite = new Sprite();
  const staticG = new Graphics();
  const glowLayer = new Container();
  const dynamicG = new Graphics();

  const orbGlow = new Sprite(shared.glow);
  const starChildGlow = new Sprite(shared.glow);
  orbGlow.anchor.set(0.5);
  starChildGlow.anchor.set(0.5);
  orbGlow.blendMode = 'add';
  starChildGlow.blendMode = 'add';
  glowLayer.addChild(orbGlow, starChildGlow);

  const stars: Array<{ sprite: Sprite; nx: number; ny: number; phase: number; size: number }> = [];
  const starRng = makeRng(1985);
  for (let i = 0; i < 46; i++) {
    const sprite = new Sprite(shared.star);
    sprite.anchor.set(0.5);
    sprite.blendMode = 'add';
    glowLayer.addChild(sprite);
    stars.push({ sprite, nx: starRng(), ny: 0.04 + starRng() * 0.54, phase: starRng() * 6.28, size: 6 + starRng() * 11 });
  }

  container.addChild(skySprite, glowLayer, staticG, dynamicG);

  let skyTex: Texture | null = null;
  let texTheme: 'dark' | 'light' | null = null;
  let w = 1280;
  let h = 800;
  let theme: 'dark' | 'light' = 'dark';
  let childX = 0.55;
  let childY = 0.42;

  const qBlocks: QBlock[] = [
    { nx: 0.145, ny: 0.61, bounce: 0 },
    { nx: 0.46, ny: 0.67, bounce: 0 },
    { nx: 0.525, ny: 0.67, bounce: 0 },
    { nx: 0.72, ny: 0.57, bounce: 0 },
  ];
  const coins: Coin[] = [
    { nx: 0.08, ny: 0.54, phase: 0.2, cooldown: 0 },
    { nx: 0.19, ny: 0.52, phase: 1.1, cooldown: 0 },
    { nx: 0.44, ny: 0.58, phase: 0.4, cooldown: 0 },
    { nx: 0.49, ny: 0.55, phase: 1.0, cooldown: 0 },
    { nx: 0.54, ny: 0.55, phase: 1.6, cooldown: 0 },
    { nx: 0.59, ny: 0.58, phase: 2.2, cooldown: 0 },
  ];
  const clouds: Cloud[] = [
    { x: 90, ny: 0.18, scale: 1.05, speed: 12 },
    { x: 420, ny: 0.13, scale: 1.3, speed: 9 },
    { x: 860, ny: 0.21, scale: 1.15, speed: 14 },
    { x: 1180, ny: 0.15, scale: 0.95, speed: 10 },
  ];
  const pops: PopItem[] = [];

  function rebuild(vw: number, vh: number, nextTheme: 'dark' | 'light'): void {
    w = vw;
    h = vh;
    theme = nextTheme;
    const light = theme === 'light';
    const groundY = h * 0.875;

    if (texTheme !== nextTheme || !skyTex) {
      const nextSky = makeVerticalGradientTexture(light
        ? [[0, '#3ca8ff'], [0.46, '#84d0ff'], [0.82, '#c8edff'], [1, '#e8f8ff']]
        : [[0, '#070b22'], [0.42, '#111e4a'], [0.78, '#1b356e'], [1, '#234682']]);
      const oldSky = skyTex;
      skyTex = nextSky;
      skySprite.texture = nextSky;
      oldSky?.destroy(true);
      texTheme = nextTheme;
    }
    skySprite.width = w;
    skySprite.height = h;

    staticG.clear();
    // 太阳 / 弯月
    const ox = w * 0.79;
    const oy = h * 0.20;
    if (light) {
      staticG.circle(ox, oy, 38).fill(0xfff1a8).stroke({ width: 5, color: 0xfde047, alpha: 0.55 });
    } else {
      staticG.circle(ox, oy, 34).fill(0xffe999);
      staticG.circle(ox + 12, oy - 7, 29).fill(0x111e4a);
    }

    // 0%→100% 连续多层山丘（左侧栏下方 0%–24% 呈现明快绿山丘）
    const hillBack = light ? 0x67cb85 : 0x163858;
    const hillFront = light ? 0x45b86b : 0x1b4c68;
    const hillRim = light ? 0x26894c : 0x2c6e8e;
    const hillSpot = light ? 0x2a9453 : 0x0f2e42;
    drawHill(staticG, w * 0.08, groundY, w * 0.18, h * 0.24, hillFront, hillRim, hillSpot);
    drawHill(staticG, w * 0.27, groundY, w * 0.16, h * 0.16, hillBack, hillRim, hillSpot);
    drawHill(staticG, w * 0.45, groundY, w * 0.18, h * 0.21, hillBack, hillRim, hillSpot);
    drawHill(staticG, w * 0.70, groundY, w * 0.21, h * 0.27, hillFront, hillRim, hillSpot);
    drawHill(staticG, w * 0.94, groundY, w * 0.16, h * 0.19, hillBack, hillRim, hillSpot);

    // 标志性翠绿水管（左侧 8% 专供左栏透出，中右 34% / 67%）
    drawPipe(staticG, w * 0.085, groundY, 44, h * 0.13, light);
    drawPipe(staticG, w * 0.34, groundY, 46, h * 0.10, light);
    drawPipe(staticG, w * 0.67, groundY, 50, h * 0.145, light);

    // 旗杆与城堡
    const flagX = w * 0.805;
    staticG.rect(flagX - 2.5, groundY - h * 0.28, 5, h * 0.28).fill(light ? 0x94a3b8 : 0x64748b);
    staticG.circle(flagX, groundY - h * 0.28 - 4, 7).fill(0xfbbf24);
    drawCastle(staticG, w * 0.84, groundY, Math.max(92, w * 0.095), h * 0.22, light);

    // 0%→100% 贯通砖地与草皮边
    staticG.rect(0, groundY, w, 9).fill(light ? 0x22c55e : 0x10b981);
    staticG.rect(0, groundY + 9, w, h - groundY).fill(light ? 0xc87a4b : 0x1a2647);
    const brickW = 40;
    const brickH = 22;
    const mortar = light ? 0x96532c : 0x0f172a;
    for (let row = 0; row < 5; row++) {
      const y = groundY + 9 + row * brickH;
      const off = (row % 2) * (brickW * 0.5);
      for (let x = -brickW; x < w + brickW; x += brickW) {
        staticG.roundRect(x + off + 1, y + 1, brickW - 2, brickH - 2, 2)
          .stroke({ width: 1.5, color: mortar, alpha: 0.72 });
      }
    }

    orbGlow.x = ox;
    orbGlow.y = oy;
    orbGlow.width = 260;
    orbGlow.height = 260;
    orbGlow.tint = light ? 0xfff0a0 : 0xffe484;

    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      s.sprite.x = s.nx * w;
      s.sprite.y = s.ny * h;
      s.sprite.visible = !light;
      s.sprite.tint = i % 3 === 0 ? 0xffe066 : (i % 3 === 1 ? 0x93c5fd : 0xffffff);
    }
  }

  function update(ctx: HdFrameContext): void {
    const { dt, elapsed, isLight, mode, px, py } = ctx;
    const dim = mode === 'ambient' ? 0.74 : 1;
    const groundY = h * 0.875;
    orbGlow.alpha = (isLight ? 0.34 : 0.28) * (0.9 + Math.sin(elapsed * 1.2) * 0.1) * dim;

    if (!isLight) {
      for (const s of stars) {
        const tw = 0.4 + 0.6 * Math.sin(elapsed * 2.1 + s.phase);
        s.sprite.width = s.size * (0.75 + tw * 0.35);
        s.sprite.height = s.sprite.width;
        s.sprite.alpha = (0.25 + tw * 0.6) * dim;
      }
    }

    dynamicG.clear();
    // 柔和漂移的云朵
    for (const c of clouds) {
      c.x = (c.x + c.speed * dt) % (w + 180);
      const cx = c.x - 90;
      const cy = c.ny * h;
      const r = 20 * c.scale;
      const cloudCol = isLight ? 0xffffff : 0x264378;
      dynamicG.circle(cx - r * 0.9, cy + 4, r * 0.75).circle(cx, cy - 4, r).circle(cx + r * 0.9, cy + 4, r * 0.75)
        .roundRect(cx - r * 1.45, cy, r * 2.9, r * 0.78, r * 0.4)
        .fill({ color: cloudCol, alpha: isLight ? 0.92 : 0.62 });
    }

    // 旗帜迎风飘动
    const flagX = w * 0.805;
    const flagY = groundY - h * 0.26;
    const wave = Math.sin(elapsed * 4.5) * 4;
    dynamicG.moveTo(flagX + 2, flagY).lineTo(flagX + 38, flagY + 10 + wave).lineTo(flagX + 2, flagY + 22)
      .closePath().fill(0xef4444);

    // 问号砖块与普通砖
    for (const qb of qBlocks) {
      qb.bounce = Math.max(0, qb.bounce - dt * 55);
      const bx = qb.nx * w;
      const by = qb.ny * h - Math.sin(clamp(qb.bounce / 16, 0, 1) * Math.PI) * 14;
      const sz = 30;
      dynamicG.roundRect(bx - sz * 0.5, by - sz * 0.5, sz, sz, 4)
        .fill(0xfbbf24).stroke({ width: 2, color: 0x92400e });
      dynamicG.roundRect(bx - sz * 0.5 + 3, by - sz * 0.5 + 3, sz - 6, 4, 2).fill({ color: 0xfef3c7, alpha: 0.7 });
      // 问号核心符号（先 moveTo 到圆弧起点，避免从原点拉出连线）
      dynamicG.moveTo(bx - 5, by - 3).arc(bx, by - 3, 5, Math.PI, Math.PI * 0.25).lineTo(bx, by + 4)
        .stroke({ width: 2.8, color: 0x78350f, cap: 'round' });
      dynamicG.circle(bx, by + 9, 1.8).fill(0x78350f);
    }

    // 星之子平滑追随指针，自动收集金币
    const targetX = ctx.pointerActive ? px : 0.52 + Math.sin(elapsed * 0.65) * 0.14;
    const targetY = ctx.pointerActive ? py : 0.52 + Math.cos(elapsed * 1.1) * 0.06;
    childX += (targetX - childX) * Math.min(1, dt * 4.5);
    childY += (targetY - childY) * Math.min(1, dt * 4.5);
    const sx = childX * w;
    const sy = childY * h;
    starChildGlow.x = sx;
    starChildGlow.y = sy;
    starChildGlow.width = 96;
    starChildGlow.height = 96;
    starChildGlow.tint = isLight ? 0x38bdf8 : 0xffe066;
    starChildGlow.alpha = (isLight ? 0.35 : 0.52) * dim;
    dynamicG.star(sx, sy, 5, 11, 5, elapsed * 0.7).fill(isLight ? 0x38bdf8 : 0xffe484);

    // 旋转金币
    for (const coin of coins) {
      if (coin.cooldown > 0) { coin.cooldown -= dt; continue; }
      const cx = coin.nx * w;
      const cy = coin.ny * h + Math.sin(elapsed * 3 + coin.phase) * 4;
      if (Math.hypot(cx - sx, cy - sy) < 34) { coin.cooldown = 4.5; continue; }
      const rx = Math.max(3, Math.abs(Math.cos(elapsed * 3.8 + coin.phase)) * 9);
      dynamicG.ellipse(cx, cy, rx, 11).fill(0xfacc15).stroke({ width: 1.6, color: 0xb45309 });
    }

    // 顶出的蘑菇与无敌星
    for (let i = pops.length - 1; i >= 0; i--) {
      const p = pops[i];
      p.life -= dt;
      if (p.life <= 0) { pops.splice(i, 1); continue; }
      p.vy += 320 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y > groundY - 12) { p.y = groundY - 12; p.vy = p.star ? -220 : 0; }
      if (p.star) {
        dynamicG.star(p.x, p.y, 5, 13, 6, elapsed * 5).fill(0xfde047).stroke({ width: 1.5, color: 0xd97706 });
      } else {
        dynamicG.roundRect(p.x - 8, p.y - 2, 16, 12, 4).fill(0xfef3c7);
        // 先 moveTo 到圆弧左端点，避免 PixiJS v8 从原点 (0,0) 拉出红色斜角连线。
        dynamicG.moveTo(p.x - 12, p.y).arc(p.x, p.y, 12, Math.PI, 0).closePath().fill(0xef4444);
        dynamicG.circle(p.x - 5, p.y - 5, 3).circle(p.x + 5, p.y - 5, 3).fill(0xffffff);
      }
    }
  }

  function impact(nx: number, ny: number): void {
    const tx = clamp(nx, 0, 1) * w;
    const ty = clamp(ny, 0, 1) * h;
    let best = qBlocks[0];
    let bestD = Infinity;
    for (const qb of qBlocks) {
      const d = Math.hypot(qb.nx * w - tx, qb.ny * h - ty);
      if (d < bestD) { bestD = d; best = qb; }
    }
    best.bounce = 16;
    pops.push({
      x: best.nx * w,
      y: best.ny * h - 22,
      vx: (Math.random() > 0.5 ? 1 : -1) * 58,
      vy: -210,
      star: pops.length % 2 === 1,
      life: 6,
    });
  }

  function dispose(): void {
    skyTex?.destroy(true);
    container.destroy({ children: true });
  }

  return { id: 'kingdom', container, rebuild, update, impact, dispose };
}
