/**
 * 方案七子模块：GTA 6 罪恶海滨（Vice Coast）双主题静态世界预烘烤与像素精灵
 *
 * 原生双主题：
 * - 深色模式：迈阿密紫粉珊瑚晚霞 × Art Deco 霓虹酒店 × 粉金海湾 × 棕榈剪影
 * - 浅色模式：佛罗里达澄澈晴空 × 珊瑚白 Art Deco 酒店 × 碧蓝碎金海浪 × 阳光棕榈
 */

import { BAYER4, createRng, drawPixelGlow, fillDitheredVerticalGradient, hexToRgb } from './core.js';

const RGB_PINK = hexToRgb('#ff4fb8');
const RGB_CORAL = hexToRgb('#ff7b54');
const RGB_CYAN = hexToRgb('#00e0e8');
const RGB_SUN = hexToRgb('#ffe27a');

/** 标志性「VI」迈阿密霓虹点阵招牌（11×7） */
export const VICE_VI_GLYPH = [
  '#...#..###.',
  '#...#...#..',
  '#...#...#..',
  '.#.#....#..',
  '.#.#....#..',
  '..#.....#..',
  '..#....###.',
];

/** 经典复古宽体超跑像素精灵（13×5） */
export const SPORTS_CAR_SPRITE = [
  '...CCCCCC....',
  '.CCWWWWWCCC..',
  'BBBBBBBBBBBBB',
  'HBBBBBBBBBBBT',
  '..KK.....KK..',
];

/** 警用巡逻车像素精灵（13×5，车顶红蓝警灯由动态层交替闪烁） */
export const POLICE_CAR_SPRITE = [
  '....CCRCC....',
  '.CCWWWWWWCC..',
  'WWWWBBBBBBWWW',
  'HWWWBBBBBBWWT',
  '..KK.....KK..',
];

/** 迈阿密海滨巡航像素直升机（13×6） */
export const CHOPPER_SPRITE = [
  '.....KK......',
  '...BBBBBB....',
  'KK.BBWWBBB...',
  'BBBBBBBBBBB..',
  '...BBBBBB....',
  '..KKKKKKKK...',
];

/** 像素五角通缉星（5×5） */
export const WANTED_STAR = [
  '..#..',
  '#####',
  '.###.',
  '.#.#.',
  '#...#',
];

/** 绘制流线阶梯状迈阿密 Art Deco 装饰艺术酒店 */
function drawArtDecoHotel(ctx, x, baseY, bw, bh, isLight, accentPink, accentCyan, hasSign) {
  const topY = baseY - bh;
  const body = isLight ? '#fff6f8' : '#140f24';
  const side = isLight ? '#f4dce6' : '#23163b';
  const trim = isLight ? '#d6bfd0' : '#322152';
  const winLit = isLight ? '#7dd3e8' : '#ffe18a';
  const winDim = isLight ? '#d8eaf2' : '#1e1b38';

  // 主建筑体与右侧阴暗立面
  ctx.fillStyle = body;
  ctx.fillRect(x, topY + 6, bw, bh - 6);
  ctx.fillStyle = side;
  ctx.fillRect(x + bw - Math.max(4, Math.floor(bw * 0.24)), topY + 6, Math.max(4, Math.floor(bw * 0.24)), bh - 6);

  // 经典 Art Deco 阶梯冠顶（Ziggurat Crown）
  const stepW1 = Math.max(8, bw - 8);
  const stepW2 = Math.max(4, bw - 16);
  ctx.fillStyle = body;
  ctx.fillRect(x + Math.floor((bw - stepW1) / 2), topY + 2, stepW1, 4);
  ctx.fillRect(x + Math.floor((bw - stepW2) / 2), topY - 2, stepW2, 4);

  // 标志性粉青双色霓虹装饰竖带与横檐
  ctx.fillStyle = accentPink;
  ctx.fillRect(x, topY + 6, bw, 2);
  ctx.fillRect(x + Math.floor((bw - stepW1) / 2), topY + 2, stepW1, 1);
  ctx.fillStyle = accentCyan;
  ctx.fillRect(x + 2, topY + 10, bw - 4, 1);
  ctx.fillRect(x + Math.floor(bw * 0.5) - 1, topY - 2, 2, bh - 4);

  // 酒店整齐阳台窗格
  for (let wy = topY + 14; wy < baseY - 5; wy += 5) {
    for (let wx = x + 3; wx < x + bw - 4; wx += 4) {
      if (Math.abs(wx - (x + Math.floor(bw * 0.5))) < 3) continue;
      ctx.fillStyle = ((wx + wy) % 3 === 0) ? winLit : winDim;
      ctx.fillRect(wx, wy, 2, 3);
    }
  }

  // 一层遮阳雨棚
  ctx.fillStyle = accentPink;
  ctx.fillRect(x - 1, baseY - 5, bw + 2, 2);
  ctx.fillStyle = trim;
  ctx.fillRect(x, baseY - 3, bw, 3);

  // 屋顶招牌锚点坐标
  if (hasSign) {
    return {
      x: x + Math.floor((bw - 15) * 0.5),
      y: topY - 12,
      w: 15,
      h: 10,
      pink: accentPink,
      cyan: accentCyan,
    };
  }
  return null;
}

/** 预烘烤 GTA 6 罪恶海滨静态天穹、海洋、Art Deco 酒店群、公路与棕榈锚点 */
export function buildViceWorld(w, h, isLight) {
  const rng = createRng(20260526);
  const seaY = Math.floor(h * 0.62);
  const roadY = Math.floor(h * 0.84);

  const staticCanvas = document.createElement('canvas');
  staticCanvas.width = w;
  staticCanvas.height = h;
  const ctx = staticCanvas.getContext('2d', { alpha: false });
  ctx.imageSmoothingEnabled = false;

  // 1. 天穹 Bayer 抖动渐变（深色迈阿密紫粉珊瑚晚霞 / 浅色佛罗里达澄澈晴空）
  if (isLight) {
    fillDitheredVerticalGradient(ctx, w, seaY, [
      { at: 0.0, color: [244, 249, 255] },
      { at: 0.36, color: [222, 242, 252] },
      { at: 0.72, color: [215, 244, 246] },
      { at: 0.90, color: [252, 224, 228] },
      { at: 1.0, color: [255, 206, 198] },
    ]);
  } else {
    fillDitheredVerticalGradient(ctx, w, seaY, [
      { at: 0.0, color: [10, 8, 22] },
      { at: 0.36, color: [26, 14, 52] },
      { at: 0.68, color: [78, 22, 78] },
      { at: 0.88, color: [152, 46, 98] },
      { at: 1.0, color: [222, 92, 92] },
    ]);
  }

  // 2. 迈阿密海湾落日 / 热带烈日（置于中右黄金位）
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
      if (isLight) {
        ctx.fillStyle = ny > 0.55 + b * 0.2 ? '#ffd97a' : '#fff8d6';
      } else {
        ctx.fillStyle = ny < 0.42 + b * 0.14 ? '#fff19c' : ny < 0.72 + b * 0.14 ? '#ff9152' : '#ff4da6';
      }
      ctx.fillRect(px, py, 1, 1);
    }
  }

  // 3. 远景迈阿密天际线剪影（沿地平线延展）
  for (let x = 0; x < w; x += 9) {
    const nx = x / w;
    if (nx > 0.52 && nx < 0.68) continue; // 给海湾落日留出通透视野
    const bw = 6 + Math.floor(rng() * 8);
    const bh = Math.floor((nx > 0.66 ? 26 : 14) + rng() * 18);
    ctx.fillStyle = isLight ? '#bfd7e8' : '#22133d';
    ctx.fillRect(x, seaY - bh, bw, bh);
    ctx.fillStyle = isLight ? '#d8eaf5' : '#3a1d5e';
    ctx.fillRect(x, seaY - bh, bw, 1);
  }

  // 4. 大西洋海湾底色（离屏单独绘制海面渐变再贴至 seaY）
  const seaCanvas = document.createElement('canvas');
  seaCanvas.width = w;
  seaCanvas.height = Math.max(4, roadY - seaY);
  const seaCtx = seaCanvas.getContext('2d', { alpha: false });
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

  // 5. 右侧黄金区：迈阿密 Art Deco 霓虹酒店群（矗立在海岸线右侧）
  const hotelBase = roadY - 4;
  const signs = [];
  const hotelSpecs = [
    { nx: 0.69, nw: 24, nh: 52, pink: isLight ? '#e84393' : '#ff4fb8', cyan: isLight ? '#00a8b5' : '#00f0ff', sign: false },
    { nx: 0.77, nw: 32, nh: 68, pink: isLight ? '#e84393' : '#ff4fb8', cyan: isLight ? '#00a8b5' : '#00f0ff', sign: true },
    { nx: 0.88, nw: 26, nh: 58, pink: isLight ? '#ff7b54' : '#ff9152', cyan: isLight ? '#7c4dff' : '#b26bff', sign: false },
  ];
  for (const hsp of hotelSpecs) {
    const s = drawArtDecoHotel(ctx, Math.round(w * hsp.nx), hotelBase, hsp.nw, hsp.nh, isLight, hsp.pink, hsp.cyan, hsp.sign);
    if (s) signs.push(s);
  }

  // 6. 沙滩步道 + 迈阿密海洋大道（Ocean Drive）
  ctx.fillStyle = isLight ? '#f7e5c6' : '#241a2b';
  ctx.fillRect(0, roadY - 5, w, 5);
  // 公路沥青与双黄/霓虹分割线
  ctx.fillStyle = isLight ? '#465063' : '#10101b';
  ctx.fillRect(0, roadY, w, h - roadY);
  ctx.fillStyle = isLight ? '#e6eef5' : '#00e0e8';
  ctx.fillRect(0, roadY, w, 1);
  const midLane = roadY + Math.floor((h - roadY) * 0.48);
  ctx.fillStyle = isLight ? '#ffd54f' : '#ff4fb8';
  for (let x = 4; x < w; x += 14) ctx.fillRect(x, midLane, 7, 1);

  // 7. 热带高耸棕榈树锚点列表（树干与摇曳树冠在动态层随风轻摆！）
  const palms = [
    { x: Math.round(w * 0.14), y: roadY - 2, h: 42, lean: -6, scale: 0.85 },
    { x: Math.round(w * 0.50), y: roadY - 2, h: 52, lean: 7, scale: 0.95 },
    { x: Math.round(w * 0.66), y: roadY - 2, h: 66, lean: -9, scale: 1.1 },
    { x: Math.round(w * 0.85), y: roadY - 2, h: 72, lean: 8, scale: 1.15 },
    { x: Math.round(w * 0.95), y: roadY - 2, h: 58, lean: -7, scale: 1.0 },
  ];

  // 天空云彩数据（浅色晴空软白热带云 / 深色晚霞紫粉云）
  const clouds = [
    { x: w * 0.22, y: seaY * 0.24, w: 38, speed: 2.2 },
    { x: w * 0.54, y: seaY * 0.18, w: 46, speed: 1.7 },
    { x: w * 0.80, y: seaY * 0.30, w: 32, speed: 2.6 },
  ];

  return {
    seaY,
    roadY,
    sunX,
    sunY,
    sunR,
    staticCanvas,
    signs,
    palms,
    clouds,
    isLight,
  };
}
