/**
 * 方案四子模块：星耀蘑菇王国静态世界预烘烤与经典任天堂风像素精灵库
 *
 * 视觉构成：
 * - 深邃靛蓝星夜 Bayer 4×4 抖动夜空、远景圆顶圆点像素山丘、微笑夜云、星光城堡剪影
 * - 底部暗夜砖块地面、翡翠像素水管、终点旗杆，左侧主阅读区保持开阔低噪
 */

import { BAYER4, createRng, drawPixelGlow, fillDitheredVerticalGradient, hexToRgb } from './core.js';

const RGB_GOLD = hexToRgb('#ffd84d');
const RGB_CYAN = hexToRgb('#56e1ff');
const RGB_VIOLET = hexToRgb('#7f6bff');

/** 16-bit 任天堂风点阵精灵图集（字符映射自定义色表） */
export const KINGDOM_SPRITES = {
  /** 经典像素小冒险家（站立/奔跑双帧，8×10） */
  heroWalk: [
    [
      '..RRRR..',
      '.RRRRRR.',
      '.BBFFFB.',
      '.BFFFFF.',
      '..RRRR..',
      '.BBRRBB.',
      '.BBBBBB.',
      '..BB.BB.',
      '.DD...DD',
      '........',
    ],
    [
      '..RRRR..',
      '.RRRRRR.',
      '.BBFFFB.',
      '.BFFFFF.',
      '..RRRR..',
      'BBBRRBBB',
      '..BBBB..',
      '.DD..DD.',
      'DD....DD',
      '........',
    ],
  ],
  /** 小冒险家跳跃帧（举手顶砖经典姿势！） */
  heroJump: [
    '..RRRR.F',
    '.RRRRRRF',
    '.BBFFFB.',
    '.BFFFFF.',
    '.BRRRRR.',
    'BBBBBBB.',
    '..BBBB..',
    '.DD..DD.',
    '........',
    '........',
  ],
  /** 星之子精灵 Luma（鼠标跟随光精灵，7×7） */
  luma: [
    '...Y...',
    '..YYY..',
    '.YYKYY.',
    'YYYYYYY',
    '.YYYYY.',
    '..Y.Y..',
    '.......',
  ],
  /** 超级蘑菇（7×7） */
  mushroom: [
    '..RRR..',
    '.RWWRR.',
    'RRWWRRR',
    'RRRRRRR',
    '.FFFFF.',
    '.FKFKF.',
    '..FFF..',
  ],
  /** 超级无敌星（7×7） */
  star: [
    '...Y...',
    '..YYY..',
    'YYYYYYY',
    '.YKYYK.',
    '..YYY..',
    '.YY.YY.',
    'Y.....Y',
  ],
  /** 发光问号砖块（10×10） */
  qBlock: [
    'KKKKKKKKKK',
    'KYYYYYYYYK',
    'KYBYYYYBYK',
    'KYYYWWYYYK',
    'KYYWYYWYYK',
    'KYYYYWYYYK',
    'KYYYYWYYYK',
    'KYBYYYYBYK',
    'KYYYYWYYYK',
    'KKKKKKKKKK',
  ],
};

/** 按颜色映射表绘制彩色像素精灵（支持水平翻转） */
export function drawColorSprite(ctx, sprite, x, y, palette, flipX = false) {
  const ox = Math.round(x);
  const oy = Math.round(y);
  const w = sprite[0].length;
  for (let r = 0; r < sprite.length; r++) {
    const row = sprite[r];
    for (let c = 0; c < w; c++) {
      const ch = row[c];
      if (ch === '.') continue;
      const col = palette[ch];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(ox + (flipX ? w - 1 - c : c), oy + r, 1, 1);
    }
  }
}

/** 绘制带圆弧顶部与椭圆斑点的经典马里奥风远景山丘 */
function drawRoundHill(ctx, cx, groundY, rw, rh, bodyCol, spotCol, rimCol) {
  for (let dy = 0; dy < rh; dy++) {
    const t = dy / rh;
    const half = Math.round(rw * Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t))));
    const py = groundY - rh + dy;
    ctx.fillStyle = bodyCol;
    ctx.fillRect(cx - half, py, half * 2, 1);
    // 顶缘受月光微照的高光发丝边
    if (dy < 2) {
      ctx.fillStyle = rimCol;
      ctx.fillRect(cx - half, py, half * 2, 1);
    } else {
      ctx.fillStyle = rimCol;
      ctx.fillRect(cx - half, py, 1, 1);
      ctx.fillRect(cx + half - 1, py, 1, 1);
    }
  }
  // 标志性胶囊椭圆斑点装饰
  ctx.fillStyle = spotCol;
  if (rw > 18 && rh > 22) {
    ctx.fillRect(cx - Math.floor(rw * 0.34), groundY - Math.floor(rh * 0.56), 3, 6);
    ctx.fillRect(cx + Math.floor(rw * 0.22), groundY - Math.floor(rh * 0.42), 3, 5);
  }
}

/** 绘制复古翡翠绿色像素水管（含高光竖条与管口阴影） */
function drawPipe(ctx, x, groundY, h) {
  const w = 16;
  const topY = groundY - h;
  // 管身
  ctx.fillStyle = '#0f6b47';
  ctx.fillRect(x + 2, topY + 6, w - 4, h - 6);
  ctx.fillStyle = '#1fb56e';
  ctx.fillRect(x + 3, topY + 6, 4, h - 6);
  ctx.fillStyle = '#6cf0a2';
  ctx.fillRect(x + 4, topY + 6, 1, h - 6);
  ctx.fillStyle = '#083b27';
  ctx.fillRect(x + w - 4, topY + 6, 2, h - 6);

  // 管口加宽帽沿
  ctx.fillStyle = '#072b1d';
  ctx.fillRect(x, topY, w, 7);
  ctx.fillStyle = '#158f58';
  ctx.fillRect(x + 1, topY + 1, w - 2, 5);
  ctx.fillStyle = '#29cf7e';
  ctx.fillRect(x + 2, topY + 1, 5, 5);
  ctx.fillStyle = '#8efcc0';
  ctx.fillRect(x + 3, topY + 1, 2, 5);
  ctx.fillStyle = '#093f2a';
  ctx.fillRect(x + w - 3, topY + 1, 2, 5);
}

/** 绘制右侧城堡与终点旗杆（支持星夜深蓝 / 晴空暖石砖） */
function drawCastle(ctx, x, groundY, isLight) {
  const cw = 36;
  const ch = 40;
  const topY = groundY - ch;
  ctx.fillStyle = isLight ? '#c9b5a3' : '#181a33';
  ctx.fillRect(x, topY + 12, cw, ch - 12);
  ctx.fillStyle = isLight ? '#d9c8b8' : '#24294f';
  ctx.fillRect(x + 7, topY, cw - 14, 14);
  ctx.fillStyle = isLight ? '#e8dbd0' : '#38417a';
  for (let i = 0; i < 5; i++) ctx.fillRect(x + i * 8, topY + 10, 4, 3);
  for (let i = 0; i < 3; i++) ctx.fillRect(x + 8 + i * 8, topY - 2, 4, 3);
  ctx.fillStyle = isLight ? '#4f4038' : '#080812';
  ctx.fillRect(x + 13, groundY - 14, 10, 14);
  ctx.fillRect(x + 15, groundY - 16, 6, 2);
  ctx.fillStyle = isLight ? '#5c4b42' : '#ffd84d';
  ctx.fillRect(x + 12, topY + 4, 3, 4);
  ctx.fillRect(x + 21, topY + 4, 3, 4);
  ctx.fillStyle = isLight ? '#b09a88' : '#101226';
  for (let y = topY + 15; y < groundY - 2; y += 4) ctx.fillRect(x + 1, y, cw - 2, 1);

  const poleX = x - 14;
  const poleTop = groundY - 62;
  ctx.fillStyle = isLight ? '#6b859e' : '#8aa8d6';
  ctx.fillRect(poleX, poleTop, 2, 62);
  ctx.fillStyle = '#ffb82e';
  ctx.fillRect(poleX - 1, poleTop - 3, 4, 4);
}

/** 预烘烤整张蘑菇王国背景（深色星夜关卡 / 浅色经典 1-1 晴空白昼） */
export function buildKingdomWorld(w, h, isLight = false) {
  const rng = createRng(19850913);
  const groundY = Math.floor(h * 0.84);

  const staticCanvas = document.createElement('canvas');
  staticCanvas.width = w;
  staticCanvas.height = h;
  const ctx = staticCanvas.getContext('2d', { alpha: false });
  ctx.imageSmoothingEnabled = false;

  // 1. 深色靛蓝星夜 / 浅色护眼晴空淡蓝 Bayer 抖动天空
  fillDitheredVerticalGradient(
    ctx,
    w,
    groundY,
    isLight
      ? [
          { at: 0.0, color: [248, 252, 255] },
          { at: 0.42, color: [228, 243, 255] },
          { at: 0.78, color: [198, 231, 255] },
          { at: 1.0, color: [176, 222, 252] },
        ]
      : [
          { at: 0.0, color: [6, 8, 20] },
          { at: 0.42, color: [11, 16, 38] },
          { at: 0.78, color: [20, 27, 62] },
          { at: 1.0, color: [30, 36, 78] },
        ],
  );

  if (!isLight) {
    drawPixelGlow(ctx, w * 0.72, groundY * 0.28, Math.round(Math.min(w, h) * 0.34), RGB_VIOLET, 0.24);
    drawPixelGlow(ctx, w * 0.84, groundY * 0.65, Math.round(Math.min(w, h) * 0.24), RGB_GOLD, 0.16);
    drawPixelGlow(ctx, w * 0.56, groundY * 0.78, Math.round(Math.min(w, h) * 0.22), RGB_CYAN, 0.14);

    // 像素弯月
    const mx = Math.round(w * 0.73);
    const my = Math.round(groundY * 0.24);
    const mr = Math.max(10, Math.round(Math.min(w, h) * 0.07));
    for (let dy = -mr; dy <= mr; dy++) {
      for (let dx = -mr; dx <= mr; dx++) {
        if (dx * dx + dy * dy <= mr * mr && (dx + mr * 0.42) ** 2 + (dy + mr * 0.18) ** 2 > mr * mr * 0.78) {
          const b = BAYER4[(((my + dy) & 3) * 4) + ((mx + dx) & 3)];
          ctx.fillStyle = dx > 0 || b < 0.4 ? '#fff3a8' : '#ffd257';
          ctx.fillRect(mx + dx, my + dy, 1, 1);
        }
      }
    }
  } else {
    // 晴空白昼柔和暖阳
    const sx = Math.round(w * 0.76);
    const sy = Math.round(groundY * 0.22);
    const sr = Math.max(10, Math.round(Math.min(w, h) * 0.065));
    drawPixelGlow(ctx, sx, sy, sr * 3, RGB_GOLD, 0.26);
    for (let dy = -sr; dy <= sr; dy++) {
      for (let dx = -sr; dx <= sr; dx++) {
        if (dx * dx + dy * dy <= sr * sr) {
          ctx.fillStyle = dx * dx + dy * dy < sr * sr * 0.5 ? '#fff8cc' : '#ffde6b';
          ctx.fillRect(sx + dx, sy + dy, 1, 1);
        }
      }
    }
  }

  // 2. 经典远景圆顶圆点像素山丘（浅色为清新草绿山丘）
  if (isLight) {
    drawRoundHill(ctx, Math.round(w * 0.18), groundY, 44, 34, '#8bd4a4', '#6bc28c', '#4ca871');
    drawRoundHill(ctx, Math.round(w * 0.48), groundY, 56, 46, '#79cc98', '#5bb87f', '#429e68');
    drawRoundHill(ctx, Math.round(w * 0.76), groundY, 68, 62, '#69c28b', '#4eb074', '#38965d');
    drawRoundHill(ctx, Math.round(w * 0.94), groundY, 42, 42, '#78c996', '#58b57d', '#3e9963');
  } else {
    drawRoundHill(ctx, Math.round(w * 0.18), groundY, 44, 34, '#131d42', '#1c2b5e', '#2c4287');
    drawRoundHill(ctx, Math.round(w * 0.48), groundY, 56, 46, '#101938', '#182654', '#263c7a');
    drawRoundHill(ctx, Math.round(w * 0.76), groundY, 68, 62, '#142047', '#1e3068', '#3352a1');
    drawRoundHill(ctx, Math.round(w * 0.94), groundY, 42, 42, '#0f1734', '#182654', '#294085');
  }

  // 3. 砖块地面（浅色为经典暖陶土砖 + 翠绿草皮）
  ctx.fillStyle = isLight ? '#c87e52' : '#0c1224';
  ctx.fillRect(0, groundY, w, h - groundY);
  ctx.fillStyle = isLight ? '#2da85d' : '#1c6b5e';
  ctx.fillRect(0, groundY, w, 3);
  ctx.fillStyle = isLight ? '#66e08b' : '#38c793';
  ctx.fillRect(0, groundY, w, 1);
  for (let by = groundY + 4; by < h; by += 8) {
    const offset = ((by - groundY) / 8) % 2 === 0 ? 0 : 6;
    for (let bx = -offset; bx < w; bx += 12) {
      ctx.fillStyle = isLight ? '#d99366' : '#18203d';
      ctx.fillRect(bx + 1, by + 1, 10, 6);
      ctx.fillStyle = isLight ? '#edb287' : '#243059';
      ctx.fillRect(bx + 1, by + 1, 10, 1);
      ctx.fillRect(bx + 1, by + 1, 1, 6);
    }
  }

  // 4. 经典水管与右侧城堡
  const pipes = [
    { x: Math.round(w * 0.44), h: 24 },
    { x: Math.round(w * 0.68), h: 32 },
  ];
  for (const p of pipes) drawPipe(ctx, p.x, groundY, p.h);

  const castleX = Math.round(w * 0.85);
  drawCastle(ctx, castleX, groundY, isLight);

  // 5. 交互式浮空砖块组与发光「?」问号砖（集中在中右区域，可点击顶出金币和蘑菇！）
  const blocks = [];
  const rowY1 = groundY - 38;
  const rowY2 = groundY - 70;
  const group1X = Math.round(w * 0.54);
  for (let i = 0; i < 5; i++) {
    blocks.push({
      x: group1X + i * 11,
      y: rowY1,
      isQuestion: i === 1 || i === 3,
      bump: 0,
      reward: i === 1 ? 'mushroom' : 'coin',
    });
  }
  const group2X = Math.round(w * 0.72);
  for (let i = 0; i < 3; i++) {
    blocks.push({
      x: group2X + i * 11,
      y: rowY2,
      isQuestion: i === 1,
      bump: 0,
      reward: 'star',
    });
  }

  // 6. 漂浮星夜云朵与闪烁星群
  const stars = [];
  for (let i = 0; i < Math.min(85, Math.floor(w * 0.2)); i++) {
    stars.push({
      x: rng() * w,
      y: rng() * (groundY - 40),
      phase: rng() * 6.28,
      cross: rng() > 0.82,
      color: rng() > 0.65 ? '#fff3a8' : rng() > 0.3 ? '#7eeeff' : '#b7bfff',
    });
  }

  const clouds = [
    { x: w * 0.24, y: groundY * 0.22, w: 30, speed: 3.2 },
    { x: w * 0.56, y: groundY * 0.16, w: 38, speed: 2.4 },
    { x: w * 0.86, y: groundY * 0.32, w: 26, speed: 3.8 },
  ];

  // 7. 空中排列的像素金币弧线（飞过或用火球击中可吃掉并再生）
  const coins = [];
  const arcX = Math.round(w * 0.57);
  for (let i = 0; i < 5; i++) {
    coins.push({
      x: arcX + i * 10,
      y: rowY1 - 16 - Math.round(Math.sin((i / 4) * Math.PI) * 10),
      alive: true,
      respawn: 0,
      phase: i * 0.7,
    });
  }

  return {
    groundY,
    staticCanvas,
    pipes,
    castleX,
    blocks,
    stars,
    clouds,
    coins,
  };
}
