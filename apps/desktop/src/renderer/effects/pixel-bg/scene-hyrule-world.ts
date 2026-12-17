/**
 * 任天堂风《海拉鲁静夜》双主题静态世界预烘烤（双子峰、希卡神庙、精灵古树、大师剑）
 */
import { BAYER4, createRng, drawPixelGlow, fillDitheredVerticalGradient, hexToRgb } from './core';

const RGB_SHEIKAH = hexToRgb('#00e5ff');
const RGB_MOON = hexToRgb('#d8f2ff');
const RGB_FIRE = hexToRgb('#ff8a2b');

/** 二维锚点坐标。 */
export interface Point2D {
  /** 横坐标。 */ x: number;
  /** 纵坐标。 */ y: number;
}

/** 夜空星点。 */
export interface HyruleStar {
  /** 横坐标。 */ x: number;
  /** 纵坐标。 */ y: number;
  /** 闪烁相位。 */ phase: number;
  /** 是否十字星芒。 */ cross: boolean;
  /** 星光颜色。 */ color: string;
}

/** 微风草叶节点。 */
export interface HyruleGrass {
  /** 横坐标。 */ x: number;
  /** 纵坐标。 */ y: number;
  /** 草叶高度。 */ h: number;
  /** 摇曳相位。 */ phase: number;
}

/** 预烘烤完成的海拉鲁世界对象。 */
export interface HyruleWorld {
  /** 地平草原线 Y。 */ groundY: number;
  /** 静态预烘烤画布。 */ staticCanvas: HTMLCanvasElement;
  /** 古代希卡神庙位置。 */ shrine: Point2D;
  /** 精灵古树位置。 */ tree: Point2D;
  /** 营地篝火位置。 */ fire: Point2D;
  /** 大师剑石座位置。 */ sword: Point2D;
  /** 夜空星群。 */ stars: HyruleStar[];
  /** 前景草叶列表。 */ grass: HyruleGrass[];
}

function drawAncientTree(ctx: CanvasRenderingContext2D, tx: number, groundY: number, rng: () => number, isLight: boolean): void {
  ctx.fillStyle = isLight ? '#6b4d3e' : '#15121d';
  ctx.fillRect(tx - 4, groundY - 46, 9, 46);
  ctx.fillRect(tx - 8, groundY - 4, 17, 4);
  ctx.fillRect(tx - 16, groundY - 42, 14, 4);
  ctx.fillRect(tx + 4, groundY - 36, 13, 3);
  ctx.fillStyle = isLight ? '#8a6550' : '#382524';
  ctx.fillRect(tx - 4, groundY - 34, 2, 30);

  const clusters: readonly [number, number, number, number][] = [
    [-18, -48, 16, 11], [-4, -56, 20, 14], [14, -46, 16, 11],
    [-26, -38, 12, 8], [22, -37, 11, 8], [2, -44, 18, 10],
  ];
  for (const [ox, oy, rx, ry] of clusters) {
    for (let dy = -ry; dy <= ry; dy++) {
      for (let dx = -rx; dx <= rx; dx++) {
        const d = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
        if (d > 1) continue;
        const px = tx + ox + dx;
        const py = groundY + oy + dy;
        if (d > 0.82 && rng() < 0.35) continue;
        const b = BAYER4[((py & 3) * 4) + (px & 3)];
        if (dy < -ry * 0.35 && d > 0.35 + b * 0.2) ctx.fillStyle = isLight ? '#69c97b' : '#1d5952';
        else if (dy < ry * 0.25 && b < 0.65) ctx.fillStyle = isLight ? '#3fa663' : '#12383a';
        else ctx.fillStyle = isLight ? '#247548' : '#0a2026';
        ctx.fillRect(px, py, 1, 1);
      }
    }
  }
}

function drawMasterSwordPedestal(ctx: CanvasRenderingContext2D, sx: number, groundY: number, isLight: boolean): void {
  ctx.fillStyle = isLight ? '#99a8b8' : '#1c2436';
  ctx.fillRect(sx - 9, groundY - 5, 18, 5);
  ctx.fillStyle = isLight ? '#b4c3d1' : '#2d3b54';
  ctx.fillRect(sx - 7, groundY - 7, 14, 2);
  ctx.fillStyle = isLight ? '#d4e2ed' : '#3f5978';
  ctx.fillRect(sx - 6, groundY - 7, 12, 1);

  ctx.fillStyle = isLight ? '#5eb8d9' : '#9ceeff';
  ctx.fillRect(sx, groundY - 19, 2, 12);
  ctx.fillStyle = '#e8fbff';
  ctx.fillRect(sx, groundY - 18, 1, 10);
  ctx.fillStyle = '#4258d6';
  ctx.fillRect(sx - 4, groundY - 20, 10, 2);
  ctx.fillRect(sx - 5, groundY - 21, 2, 2);
  ctx.fillRect(sx + 5, groundY - 21, 2, 2);
  ctx.fillStyle = '#27388a';
  ctx.fillRect(sx, groundY - 25, 2, 5);
  ctx.fillStyle = '#f2b705';
  ctx.fillRect(sx, groundY - 20, 2, 1);
}

function drawShrineSilhouette(ctx: CanvasRenderingContext2D, sx: number, baseY: number, isLight: boolean): void {
  ctx.fillStyle = isLight ? '#617a8c' : '#0c1624';
  ctx.fillRect(sx - 10, baseY - 10, 20, 10);
  ctx.fillRect(sx - 7, baseY - 22, 14, 12);
  ctx.fillRect(sx - 4, baseY - 32, 8, 10);
  ctx.fillRect(sx - 2, baseY - 38, 4, 6);
  ctx.fillStyle = isLight ? '#89a7ba' : '#22475e';
  ctx.fillRect(sx - 10, baseY - 10, 20, 1);
  ctx.fillRect(sx - 7, baseY - 22, 14, 1);
  ctx.fillRect(sx - 4, baseY - 32, 8, 1);
}

/** 预烘烤海拉鲁双主题地形与营地静物。 */
export function buildHyruleWorld(w: number, h: number, isLight: boolean): HyruleWorld {
  const rng = createRng(20170303);
  const groundY = Math.floor(h * 0.80);

  const staticCanvas = document.createElement('canvas');
  staticCanvas.width = w;
  staticCanvas.height = h;
  const ctx = staticCanvas.getContext('2d', { alpha: false })!;
  ctx.imageSmoothingEnabled = false;

  fillDitheredVerticalGradient(
    ctx,
    w,
    groundY,
    isLight
      ? [
          { at: 0.0, color: [247, 252, 255] },
          { at: 0.42, color: [226, 245, 250] },
          { at: 0.78, color: [212, 242, 236] },
          { at: 1.0, color: [228, 246, 230] },
        ]
      : [
          { at: 0.0, color: [5, 10, 18] },
          { at: 0.40, color: [8, 19, 31] },
          { at: 0.76, color: [13, 34, 48] },
          { at: 1.0, color: [19, 49, 61] },
        ],
  );

  if (!isLight) {
    for (let i = 0; i < Math.floor(w * 1.6); i++) {
      const t = rng();
      const x = Math.floor(t * w);
      const y = Math.floor(groundY * (0.68 - t * 0.56) + (rng() - 0.5) * 34);
      if (y < 2 || y >= groundY - 8) continue;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(90,210,220,0.12)' : 'rgba(180,235,255,0.10)';
      ctx.fillRect(x, y, 1, 1);
    }
  }

  const moonX = Math.round(w * 0.76);
  const moonY = Math.round(groundY * 0.22);
  const moonR = Math.max(9, Math.round(Math.min(w, h) * 0.055));
  drawPixelGlow(ctx, moonX, moonY, moonR * 3.4, isLight ? hexToRgb('#ffe89e') : RGB_MOON, isLight ? 0.30 : 0.22);
  for (let dy = -moonR; dy <= moonR; dy++) {
    for (let dx = -moonR; dx <= moonR; dx++) {
      if (dx * dx + dy * dy <= moonR * moonR) {
        const shade = (dx + moonR) / (moonR * 2);
        const b = BAYER4[(((moonY + dy) & 3) * 4) + ((moonX + dx) & 3)];
        ctx.fillStyle = isLight
          ? (shade > 0.25 + b * 0.16 ? '#fffbe6' : '#ffe699')
          : (shade > 0.22 + b * 0.16 ? '#f4fbff' : '#9cc8db');
        ctx.fillRect(moonX + dx, moonY + dy, 1, 1);
      }
    }
  }

  const twinX = Math.round(w * 0.62);
  for (let x = 0; x < w; x++) {
    let ridge = 14 + Math.sin(x * 0.018) * 7 + Math.cos(x * 0.043) * 4;
    const d1 = Math.abs(x - (twinX - 24));
    if (d1 < 44) ridge = Math.max(ridge, 56 - d1 * 1.15);
    const d2 = Math.abs(x - (twinX + 26));
    if (d2 < 48) ridge = Math.max(ridge, 64 - d2 * 1.18);
    const gap = Math.abs(x - twinX);
    if (gap < 8) ridge = Math.min(ridge, 24 + gap * 1.8);

    const topY = Math.round(groundY - ridge);
    ctx.fillStyle = isLight ? '#b4d6dc' : '#0c1b29';
    ctx.fillRect(x, topY, 1, groundY - topY);
    ctx.fillStyle = isLight ? '#d5edf0' : '#1c3e52';
    ctx.fillRect(x, topY, 1, 1);
  }

  const shrine: Point2D = { x: Math.round(w * 0.64), y: Math.round(groundY - 12) };
  drawPixelGlow(ctx, shrine.x, shrine.y - 16, 36, RGB_SHEIKAH, isLight ? 0.14 : 0.20);
  drawShrineSilhouette(ctx, shrine.x, shrine.y, isLight);

  for (let x = 0; x < w; x++) {
    const hill = Math.round(10 + Math.sin(x * 0.025 + 1.2) * 5 + (x > w * 0.5 ? 6 : 0));
    const topY = groundY - hill;
    ctx.fillStyle = isLight ? '#8ec9a4' : '#09151e';
    ctx.fillRect(x, topY, 1, hill);
    if ((x % 7) === 0 && Math.abs(x - shrine.x) > 18) {
      const th = 4 + Math.floor(rng() * 7);
      ctx.fillStyle = isLight ? '#5ca67c' : '#0b1e24';
      ctx.fillRect(x, topY - th, 1, th);
      ctx.fillRect(x - 1, topY - Math.floor(th * 0.6), 3, Math.floor(th * 0.6));
    }
  }

  ctx.fillStyle = isLight ? '#6db87f' : '#081319';
  ctx.fillRect(0, groundY, w, h - groundY);
  ctx.fillStyle = isLight ? '#88cf8f' : '#122f33';
  ctx.fillRect(0, groundY, w, 3);
  ctx.fillStyle = isLight ? '#ade6a8' : '#1e4f4c';
  ctx.fillRect(0, groundY, w, 1);

  const tree: Point2D = { x: Math.round(w * 0.85), y: groundY };
  const fire: Point2D = { x: Math.round(w * 0.76), y: groundY + 4 };
  const sword: Point2D = { x: Math.round(w * 0.69), y: groundY + 1 };

  drawAncientTree(ctx, tree.x, tree.y + 4, rng, isLight);
  drawMasterSwordPedestal(ctx, sword.x, sword.y, isLight);

  drawPixelGlow(ctx, fire.x, fire.y - 4, 28, RGB_FIRE, isLight ? 0.12 : 0.16);
  ctx.fillStyle = isLight ? '#6e5245' : '#2d2326';
  ctx.fillRect(fire.x - 6, fire.y, 12, 3);
  ctx.fillStyle = isLight ? '#875f48' : '#473026';
  ctx.fillRect(fire.x - 4, fire.y - 2, 8, 2);
  ctx.fillStyle = isLight ? '#8d9cb0' : '#333b4d';
  ctx.fillRect(fire.x - 7, fire.y + 1, 2, 2);
  ctx.fillRect(fire.x + 5, fire.y + 1, 2, 2);
  ctx.fillRect(fire.x - 2, fire.y + 2, 4, 2);

  const stars: HyruleStar[] = [];
  for (let i = 0; i < Math.min(95, Math.floor(w * 0.22)); i++) {
    stars.push({
      x: rng() * w,
      y: rng() * (groundY - 22),
      phase: rng() * 6.28,
      cross: rng() > 0.85,
      color: rng() > 0.65 ? '#aef5ff' : rng() > 0.3 ? '#fff3c4' : '#c2d8f0',
    });
  }

  const grass: HyruleGrass[] = [];
  for (let x = 2; x < w - 2; x += 4) {
    if (Math.abs(x - fire.x) < 10) continue;
    grass.push({ x, y: groundY + Math.floor(rng() * 14), h: 2 + Math.floor(rng() * 3), phase: rng() * 6.28 });
  }

  return { groundY, staticCanvas, shrine, tree, fire, sword, stars, grass };
}
