/**
 * GTA 6 罪恶海滨（Vice Coast）双主题静态世界预烘烤与像素精灵
 *
 * - 深色主题：迈阿密紫粉珊瑚晚霞 × Art Deco 霓虹酒店 × 粉金海湾 × 棕榈剪影
 * - 浅色主题：佛罗里达澄澈晴空 × 珊瑚白 Art Deco 酒店 × 碧蓝碎金海浪 × 阳光棕榈
 */
import { BAYER4, createRng, drawPixelGlow, fillDitheredVerticalGradient, hexToRgb } from './core';

const RGB_PINK = hexToRgb('#ff4fb8');
const RGB_CORAL = hexToRgb('#ff7b54');
const RGB_SUN = hexToRgb('#ffe27a');

/** 标志性「VI」迈阿密霓虹点阵招牌（11×7）。 */
export const VICE_VI_GLYPH: readonly string[] = [
  '#...#..###.',
  '#...#...#..',
  '#...#...#..',
  '.#.#....#..',
  '.#.#....#..',
  '..#.....#..',
  '..#....###.',
];

/** 经典复古宽体超跑像素精灵（13×5）。 */
export const SPORTS_CAR_SPRITE: readonly string[] = [
  '...CCCCCC....',
  '.CCWWWWWCCC..',
  'BBBBBBBBBBBBB',
  'HBBBBBBBBBBBT',
  '..KK.....KK..',
];

/** 警用巡逻车像素精灵（13×5）。 */
export const POLICE_CAR_SPRITE: readonly string[] = [
  '....CCRCC....',
  '.CCWWWWWWCC..',
  'WWWWBBBBBBWWW',
  'HWWWBBBBBBWWT',
  '..KK.....KK..',
];

/** 迈阿密海滨巡航像素直升机（13×6）。 */
export const CHOPPER_SPRITE: readonly string[] = [
  '.....KK......',
  '...BBBBBB....',
  'KK.BBWWBBB...',
  'BBBBBBBBBBB..',
  '...BBBBBB....',
  '..KKKKKKKK...',
];

/** 像素五角通缉星（5×5）。 */
export const WANTED_STAR: readonly string[] = [
  '..#..',
  '#####',
  '.###.',
  '.#.#.',
  '#...#',
];

/** 酒店霓虹招牌锚点。 */
export interface ViceSign {
  /** 左上角 X。 */ x: number;
  /** 左上角 Y。 */ y: number;
  /** 招牌宽度。 */ w: number;
  /** 招牌高度。 */ h: number;
  /** 主粉红色。 */ pink: string;
  /** 边框青色。 */ cyan: string;
}

/** 棕榈树锚点参数。 */
export interface VicePalm {
  /** 树根横坐标。 */ x: number;
  /** 树根纵坐标。 */ y: number;
  /** 树高。 */ h: number;
  /** 树干弯曲倾角偏移。 */ lean: number;
  /** 树冠缩放比例。 */ scale: number;
}

/** 飘动云朵状态。 */
export interface ViceCloud {
  /** 横坐标。 */ x: number;
  /** 纵坐标。 */ y: number;
  /** 宽度。 */ w: number;
  /** 水平漂移速度。 */ speed: number;
}

/** 预烘烤完成的罪恶海滨世界数据结构。 */
export interface ViceWorld {
  /** 海平线 Y。 */ seaY: number;
  /** 海洋大道顶边 Y。 */ roadY: number;
  /** 落日/烈日圆心 X。 */ sunX: number;
  /** 落日/烈日圆心 Y。 */ sunY: number;
  /** 太阳半径。 */ sunR: number;
  /** 预烘烤静态底图画布。 */ staticCanvas: HTMLCanvasElement;
  /** 酒店屋顶招牌列表。 */ signs: ViceSign[];
  /** 海岸棕榈树列表。 */ palms: VicePalm[];
  /** 天空云朵列表。 */ clouds: ViceCloud[];
}

function drawArtDecoHotel(
  ctx: CanvasRenderingContext2D,
  x: number,
  baseY: number,
  bw: number,
  bh: number,
  isLight: boolean,
  accentPink: string,
  accentCyan: string,
  hasSign: boolean,
): ViceSign | null {
  const topY = baseY - bh;
  const body = isLight ? '#fff6f8' : '#140f24';
  const side = isLight ? '#f4dce6' : '#23163b';
  const trim = isLight ? '#d6bfd0' : '#322152';
  const winLit = isLight ? '#7dd3e8' : '#ffe18a';
  const winDim = isLight ? '#d8eaf2' : '#1e1b38';

  ctx.fillStyle = body;
  ctx.fillRect(x, topY + 6, bw, bh - 6);
  const sideW = Math.max(4, Math.floor(bw * 0.24));
  ctx.fillStyle = side;
  ctx.fillRect(x + bw - sideW, topY + 6, sideW, bh - 6);

  const stepW1 = Math.max(8, bw - 8);
  const stepW2 = Math.max(4, bw - 16);
  ctx.fillStyle = body;
  ctx.fillRect(x + Math.floor((bw - stepW1) / 2), topY + 2, stepW1, 4);
  ctx.fillRect(x + Math.floor((bw - stepW2) / 2), topY - 2, stepW2, 4);

  ctx.fillStyle = accentPink;
  ctx.fillRect(x, topY + 6, bw, 2);
  ctx.fillRect(x + Math.floor((bw - stepW1) / 2), topY + 2, stepW1, 1);
  ctx.fillStyle = accentCyan;
  ctx.fillRect(x + 2, topY + 10, bw - 4, 1);
  ctx.fillRect(x + Math.floor(bw * 0.5) - 1, topY - 2, 2, bh - 4);

  for (let wy = topY + 14; wy < baseY - 5; wy += 5) {
    for (let wx = x + 3; wx < x + bw - 4; wx += 4) {
      if (Math.abs(wx - (x + Math.floor(bw * 0.5))) < 3) continue;
      ctx.fillStyle = ((wx + wy) % 3 === 0) ? winLit : winDim;
      ctx.fillRect(wx, wy, 2, 3);
    }
  }

  ctx.fillStyle = accentPink;
  ctx.fillRect(x - 1, baseY - 5, bw + 2, 2);
  ctx.fillStyle = trim;
  ctx.fillRect(x, baseY - 3, bw, 3);

  if (!hasSign) return null;
  return { x: x + Math.floor((bw - 15) * 0.5), y: topY - 12, w: 15, h: 10, pink: accentPink, cyan: accentCyan };
}

/** 预烘烤 GTA 6 罪恶海滨静态天穹、海洋、Art Deco 酒店与海洋大道。 */
export function buildViceWorld(w: number, h: number, isLight: boolean): ViceWorld {
  const rng = createRng(20260526);
  const seaY = Math.floor(h * 0.62);
  const roadY = Math.floor(h * 0.84);

  const staticCanvas = document.createElement('canvas');
  staticCanvas.width = w;
  staticCanvas.height = h;
  const ctx = staticCanvas.getContext('2d', { alpha: false })!;
  ctx.imageSmoothingEnabled = false;

  fillDitheredVerticalGradient(
    ctx,
    w,
    seaY,
    isLight
      ? [
          { at: 0.0, color: [244, 249, 255] },
          { at: 0.36, color: [222, 242, 252] },
          { at: 0.72, color: [215, 244, 246] },
          { at: 0.90, color: [252, 224, 228] },
          { at: 1.0, color: [255, 206, 198] },
        ]
      : [
          { at: 0.0, color: [10, 8, 22] },
          { at: 0.36, color: [26, 14, 52] },
          { at: 0.68, color: [78, 22, 78] },
          { at: 0.88, color: [152, 46, 98] },
          { at: 1.0, color: [222, 92, 92] },
        ],
  );

  const sunX = Math.round(w * 0.61);
  const sunR = Math.max(15, Math.round(Math.min(w, h) * 0.105));
  const sunY = isLight ? Math.round(seaY * 0.42) : Math.round(seaY - sunR * 0.45);
  drawPixelGlow(ctx, sunX, sunY, Math.round(sunR * 2.5), isLight ? RGB_SUN : RGB_CORAL, isLight ? 0.30 : 0.42);
  if (!isLight) drawPixelGlow(ctx, sunX + 18, seaY - 6, Math.round(sunR * 2.4), RGB_PINK, 0.30);

  for (let dy = -sunR; dy <= sunR; dy++) {
    const py = sunY + dy;
    if (py >= seaY) break;
    const span = Math.floor(Math.sqrt(Math.max(0, sunR * sunR - dy * dy)));
    const ny = (dy + sunR) / (sunR * 2);
    for (let dx = -span; dx <= span; dx++) {
      const px = sunX + dx;
      const b = BAYER4[((py & 3) * 4) + (px & 3)];
      ctx.fillStyle = isLight
        ? (ny > 0.55 + b * 0.2 ? '#ffd97a' : '#fff8d6')
        : (ny < 0.42 + b * 0.14 ? '#fff19c' : ny < 0.72 + b * 0.14 ? '#ff9152' : '#ff4da6');
      ctx.fillRect(px, py, 1, 1);
    }
  }

  for (let x = 0; x < w; x += 9) {
    const nx = x / w;
    if (nx > 0.52 && nx < 0.68) continue;
    const bw = 6 + Math.floor(rng() * 8);
    const bh = Math.floor((nx > 0.66 ? 26 : 14) + rng() * 18);
    ctx.fillStyle = isLight ? '#bfd7e8' : '#22133d';
    ctx.fillRect(x, seaY - bh, bw, bh);
    ctx.fillStyle = isLight ? '#d8eaf5' : '#3a1d5e';
    ctx.fillRect(x, seaY - bh, bw, 1);
  }

  const seaCanvas = document.createElement('canvas');
  seaCanvas.width = w;
  seaCanvas.height = Math.max(4, roadY - seaY);
  const seaCtx = seaCanvas.getContext('2d', { alpha: false })!;
  fillDitheredVerticalGradient(
    seaCtx,
    w,
    seaCanvas.height,
    isLight
      ? [
          { at: 0.0, color: [152, 224, 238] },
          { at: 0.45, color: [94, 198, 224] },
          { at: 1.0, color: [68, 174, 206] },
        ]
      : [
          { at: 0.0, color: [96, 30, 82] },
          { at: 0.45, color: [38, 16, 58] },
          { at: 1.0, color: [14, 12, 30] },
        ],
  );
  ctx.drawImage(seaCanvas, 0, seaY);

  const hotelBase = roadY - 4;
  const signs: ViceSign[] = [];
  const hotelSpecs = [
    { nx: 0.69, nw: 24, nh: 52, pink: isLight ? '#e84393' : '#ff4fb8', cyan: isLight ? '#00a8b5' : '#00f0ff', sign: false },
    { nx: 0.77, nw: 32, nh: 68, pink: isLight ? '#e84393' : '#ff4fb8', cyan: isLight ? '#00a8b5' : '#00f0ff', sign: true },
    { nx: 0.88, nw: 26, nh: 58, pink: isLight ? '#ff7b54' : '#ff9152', cyan: isLight ? '#7c4dff' : '#b26bff', sign: false },
  ];
  for (const hsp of hotelSpecs) {
    const s = drawArtDecoHotel(ctx, Math.round(w * hsp.nx), hotelBase, hsp.nw, hsp.nh, isLight, hsp.pink, hsp.cyan, hsp.sign);
    if (s) signs.push(s);
  }

  ctx.fillStyle = isLight ? '#f7e5c6' : '#241a2b';
  ctx.fillRect(0, roadY - 5, w, 5);
  ctx.fillStyle = isLight ? '#465063' : '#10101b';
  ctx.fillRect(0, roadY, w, h - roadY);
  ctx.fillStyle = isLight ? '#e6eef5' : '#00e0e8';
  ctx.fillRect(0, roadY, w, 1);
  const midLane = roadY + Math.floor((h - roadY) * 0.48);
  ctx.fillStyle = isLight ? '#ffd54f' : '#ff4fb8';
  for (let x = 4; x < w; x += 14) ctx.fillRect(x, midLane, 7, 1);

  const palms: VicePalm[] = [
    { x: Math.round(w * 0.14), y: roadY - 2, h: 42, lean: -6, scale: 0.85 },
    { x: Math.round(w * 0.50), y: roadY - 2, h: 52, lean: 7, scale: 0.95 },
    { x: Math.round(w * 0.66), y: roadY - 2, h: 66, lean: -9, scale: 1.1 },
    { x: Math.round(w * 0.85), y: roadY - 2, h: 72, lean: 8, scale: 1.15 },
    { x: Math.round(w * 0.95), y: roadY - 2, h: 58, lean: -7, scale: 1.0 },
  ];

  const clouds: ViceCloud[] = [
    { x: w * 0.22, y: seaY * 0.24, w: 38, speed: 2.2 },
    { x: w * 0.54, y: seaY * 0.18, w: 46, speed: 1.7 },
    { x: w * 0.80, y: seaY * 0.30, w: 32, speed: 2.6 },
  ];

  return { seaY, roadY, sunX, sunY, sunR, staticCanvas, signs, palms, clouds };
}
