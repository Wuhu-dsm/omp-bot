/** 任天堂 Game Boy 暗夜背光 / 初代 DMG 浅色液晶宇宙预烘烤与 8-bit 太空精灵。 */
import { BAYER4, createRng, drawPixelGlow, hexToRgb } from './core';
import type { RgbColor } from './types';

/** 掌机 5 阶液晶色盘接口。 */
export interface GbPalette {
  /** 液晶底色。 */ bg: string;
  /** 暗阶色。 */ dark: string;
  /** 中阶色。 */ mid: string;
  /** 亮阶色。 */ bright: string;
  /** 高光阶色。 */ hi: string;
  /** 亮阶 RGB。 */ rgbBright: RgbColor;
  /** 中阶 RGB。 */ rgbMid: RgbColor;
  /** 待定琥珀 RGB。 */ rgbAmber: RgbColor;
}

const GB_DARK: GbPalette = {
  bg: '#060e0a', dark: '#0f261c', mid: '#236647', bright: '#62d995', hi: '#d4ffe6',
  rgbBright: hexToRgb('#62d995'), rgbMid: hexToRgb('#236647'), rgbAmber: hexToRgb('#ffad3b'),
};

const GB_LIGHT: GbPalette = {
  bg: '#f2f7ee', dark: '#d3e3cb', mid: '#87b085', bright: '#3d7352', hi: '#173827',
  rgbBright: hexToRgb('#3d7352'), rgbMid: hexToRgb('#87b085'), rgbAmber: hexToRgb('#d97706'),
};

/** 按当前深浅主题返回对应 5 阶液晶色盘。 */
export function getGbThemePalette(isLight: boolean): GbPalette {
  return isLight ? GB_LIGHT : GB_DARK;
}

/** 8-bit 掌机太空精灵集。 */
export const GB_SPRITES = {
  ship: ['..33.......', '..233......', '22334433...', '33444444332', '22334433...', '..233......', '..33.......'],
  asteroid: ['..2332...', '.234322..', '23432212.', '233212212', '222221212', '.2212212.', '..21122..', '...222...'],
  starPuff: ['..3443...', '.341413..', '.344443..', '..3333...', '....4....', '..44444..', '...444...', '..4...4..'],
  satellite: ['2.333.2', '2334332', '2.343.2', '..232..', '2.343.2', '2334332', '2.333.2'],
} as const;

/** 预烘烤完成的掌机星海数据结构。 */
export interface GameboyCosmos {
  /** 静态星云与土星环行星画布。 */ staticCanvas: HTMLCanvasElement;
  /** 底部声纳基线 Y。 */ radarY: number;
}

/** 绘制 4 阶掌机点阵精灵。 */
export function drawGbSprite(ctx: CanvasRenderingContext2D, sprite: readonly string[], x: number, y: number, pending: boolean, isLight: boolean): void {
  const ox = Math.round(x);
  const oy = Math.round(y);
  const pal = getGbThemePalette(isLight);
  const map: Record<string, string> = pending
    ? (isLight
      ? { '1': '#f5e1bd', '2': '#d99e4c', '3': '#a65d17', '4': '#4a2505' }
      : { '1': '#2d1c09', '2': '#7d4b16', '3': '#e3962e', '4': '#ffefc2' })
    : { '1': pal.dark, '2': pal.mid, '3': pal.bright, '4': pal.hi };
  for (let r = 0; r < sprite.length; r++) {
    const row = sprite[r];
    for (let c = 0; c < row.length; c++) {
      const col = map[row[c]];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(ox + c, oy + r, 1, 1);
    }
  }
}

function drawRingedPlanet(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, pal: GbPalette, isLight: boolean): void {
  drawPixelGlow(ctx, cx, cy, Math.round(r * 2.1), pal.rgbMid, isLight ? 0.18 : 0.34);

  for (let a = Math.PI; a <= Math.PI * 2; a += 0.015) {
    for (let band = 0; band < 2; band++) {
      const x = Math.cos(a) * r * (1.72 + band * 0.24);
      const y = Math.sin(a) * r * (0.40 + band * 0.07);
      ctx.fillStyle = band === 0 ? pal.mid : pal.dark;
      ctx.fillRect(Math.round(cx + x * 0.94 - y * 0.34), Math.round(cy + x * 0.34 + y * 0.94), 1, 1);
    }
  }

  const r2 = r * r;
  for (let dy = -r; dy <= r; dy++) {
    const span = Math.floor(Math.sqrt(Math.max(0, r2 - dy * dy)));
    const py = cy + dy;
    const stripe = Math.sin(dy * 0.28) * 0.12;
    for (let dx = -span; dx <= span; dx++) {
      const px = cx + dx;
      const light = ((dx / r) * 0.65 - (dy / r) * 0.55 + 0.52) + stripe;
      const b = BAYER4[((py & 3) * 4) + (px & 3)];
      const level = light + (b - 0.5) * 0.28;
      ctx.fillStyle = isLight
        ? (level > 0.86 ? pal.bg : level > 0.56 ? pal.dark : level > 0.28 ? pal.mid : pal.bright)
        : (level > 0.88 ? pal.hi : level > 0.58 ? pal.bright : level > 0.26 ? pal.mid : pal.dark);
      ctx.fillRect(px, py, 1, 1);
    }
  }

  for (let a = 0; a <= Math.PI; a += 0.012) {
    for (let band = 0; band < 3; band++) {
      const x = Math.cos(a) * r * (1.58 + band * 0.18);
      const y = Math.sin(a) * r * (0.36 + band * 0.06);
      ctx.fillStyle = band === 1 ? pal.hi : band === 0 ? pal.bright : pal.mid;
      ctx.fillRect(Math.round(cx + x * 0.94 - y * 0.34), Math.round(cy + x * 0.34 + y * 0.94), 1, 1);
    }
  }
}

/** 预烘烤掌机星海双主题底图。 */
export function buildGameboyCosmos(w: number, h: number, isLight: boolean): GameboyCosmos {
  const rng = createRng(19890421);
  const pal = getGbThemePalette(isLight);
  const staticCanvas = document.createElement('canvas');
  staticCanvas.width = w;
  staticCanvas.height = h;
  const ctx = staticCanvas.getContext('2d', { alpha: false })!;
  ctx.imageSmoothingEnabled = false;

  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      ctx.fillStyle = isLight ? 'rgba(61,115,82,0.08)' : 'rgba(35,102,71,0.10)';
      ctx.fillRect(x, y, 1, 1);
    }
  }

  for (let i = 0; i < Math.floor(w * 2.1); i++) {
    const t = rng();
    const x = Math.floor(t * w);
    const y = Math.floor(h * (0.72 - t * 0.46) + (rng() - 0.5) * 48);
    if (y < 4 || y > h - 26) continue;
    const b = BAYER4[((y & 3) * 4) + (x & 3)];
    if (t < 0.35 && b > 0.45) continue;
    ctx.fillStyle = isLight
      ? (b > 0.65 ? 'rgba(61,115,82,0.16)' : 'rgba(135,176,133,0.22)')
      : (b > 0.65 ? 'rgba(98,217,149,0.16)' : 'rgba(35,102,71,0.22)');
    ctx.fillRect(x, y, 1, 1);
  }

  const planetR = Math.max(22, Math.round(Math.min(w, h) * 0.165));
  const planetX = Math.round(w * 0.74);
  const planetY = Math.round(h * 0.42);
  drawRingedPlanet(ctx, planetX, planetY, planetR, pal, isLight);

  const moonX = planetX - Math.round(planetR * 1.45);
  const moonY = planetY - Math.round(planetR * 0.78);
  for (let dy = -6; dy <= 6; dy++) {
    for (let dx = -6; dx <= 6; dx++) {
      if (dx * dx + dy * dy <= 36) {
        ctx.fillStyle = isLight
          ? (dx - dy > 2 ? pal.dark : dx - dy > -3 ? pal.mid : pal.bright)
          : (dx - dy > 2 ? pal.bright : dx - dy > -3 ? pal.mid : pal.dark);
        ctx.fillRect(moonX + dx, moonY + dy, 1, 1);
      }
    }
  }

  drawGbSprite(ctx, GB_SPRITES.satellite, Math.round(w * 0.88), Math.round(h * 0.22), false, isLight);
  return { staticCanvas, radarY: h - 18 };
}
