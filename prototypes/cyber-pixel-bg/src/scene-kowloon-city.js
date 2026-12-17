/**
 * 方案一子模块：九龙雨夜城市静态层预烘烤
 *
 * 在窗口尺寸变化时一次性预烘烤天穹（Bayer 抖动 + 全息月环）以及远/中/近三层赛博建筑，
 * 每帧仅按视差偏移做少量 drawImage 合成，兼顾电影级像素细节与极低 GPU/CPU 占用。
 */

import {
  BAYER4,
  createRng,
  drawPixelGlow,
  fillDitheredVerticalGradient,
  hexToRgb,
} from './core.js';

const RGB_PINK = hexToRgb('#f84fcc');
const RGB_VIOLET = hexToRgb('#9362f4');
const RGB_CYAN = hexToRgb('#00dbe4');
const RGB_AMBER = hexToRgb('#ff9e2c');

/** 创建指定尺寸的离屏像素画布 */
function makeLayer(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { alpha: true });
  ctx.imageSmoothingEnabled = false;
  return { canvas: c, ctx };
}

/** 绘制带斜切扫描缝与像素轨道的全息残月（致敬原月面的赛博彩蛋） */
function drawHoloMoon(ctx, cx, cy, r) {
  const r2 = r * r;
  drawPixelGlow(ctx, cx, cy, r * 2.1, RGB_VIOLET, 0.24);
  drawPixelGlow(ctx, cx + r * 0.25, cy - r * 0.2, r * 1.4, RGB_CYAN, 0.18);

  for (let dy = -r; dy <= r; dy++) {
    // 顶部与底部叠加赛博扫描切口，呈现全息投影感
    if (dy > r * 0.25 && ((dy + 100) % 4 === 0)) continue;
    if (dy > r * 0.58 && ((dy + 100) % 2 === 0)) continue;
    const span = Math.floor(Math.sqrt(Math.max(0, r2 - dy * dy)));
    const py = Math.round(cy + dy);
    for (let dx = -span; dx <= span; dx++) {
      const px = Math.round(cx + dx);
      // 左侧内切阴影形成赛博新月/行星体体积感
      const rim = (dx + r * 0.35) / (r * 1.35);
      const bayer = BAYER4[((py & 3) * 4) + (px & 3)];
      if (rim < 0.08 + bayer * 0.18) {
        if (Math.abs(dx * dx + dy * dy - r2) < r * 2.2) {
          ctx.fillStyle = 'rgba(147,98,244,0.38)';
          ctx.fillRect(px, py, 1, 1);
        }
        continue;
      }
      if (rim > 0.72 + bayer * 0.14) {
        ctx.fillStyle = '#9cf8ff';
      } else if (rim > 0.42 + bayer * 0.16) {
        ctx.fillStyle = '#38d7e8';
      } else {
        ctx.fillStyle = '#9b59f6';
      }
      ctx.fillRect(px, py, 1, 1);
    }
  }

  // 倾斜像素轨道环
  for (let i = -r * 1.7; i <= r * 1.7; i += 0.6) {
    const t = i / (r * 1.7);
    const ox = Math.round(cx + i);
    const oy = Math.round(cy + i * 0.24 + Math.sin(t * Math.PI) * 3);
    if (Math.abs(i) < r * 0.92 && oy < cy + 2) continue;
    ctx.fillStyle = Math.abs(t) > 0.75 ? 'rgba(248,79,204,0.55)' : 'rgba(0,219,228,0.68)';
    ctx.fillRect(ox, oy, 1, 1);
  }
}

/** 预烘烤天穹层（支持深色雨夜光污染与浅色赛博晴雾白昼） */
function bakeSky(w, horizonY, rng, isLight) {
  const layer = makeLayer(w, horizonY);
  const { ctx } = layer;

  fillDitheredVerticalGradient(
    ctx,
    w,
    horizonY,
    isLight
      ? [
          { at: 0.0, color: [247, 250, 255] },
          { at: 0.36, color: [232, 240, 252] },
          { at: 0.68, color: [222, 229, 248] },
          { at: 0.88, color: [239, 224, 246] },
          { at: 1.0, color: [248, 224, 242] },
        ]
      : [
          { at: 0.0, color: [5, 5, 11] },
          { at: 0.34, color: [10, 9, 22] },
          { at: 0.64, color: [24, 13, 44] },
          { at: 0.86, color: [54, 17, 62] },
          { at: 1.0, color: [88, 25, 86] },
        ],
  );

  // 像素星尘（仅深色夜空渲染）
  if (!isLight) {
    const starCount = Math.floor(w * 0.24);
    for (let i = 0; i < starCount; i++) {
      const sx = Math.floor(rng() * w);
      const sy = Math.floor(rng() * horizonY * 0.62);
      const bright = rng();
      ctx.fillStyle = bright > 0.86
        ? (rng() > 0.5 ? 'rgba(130,245,255,0.75)' : 'rgba(248,140,224,0.72)')
        : 'rgba(195,205,240,0.28)';
      ctx.fillRect(sx, sy, 1, 1);
    }
  }

  // 右侧与底部大气光污染漫射光团
  drawPixelGlow(ctx, w * 0.78, horizonY * 0.86, Math.round(w * 0.24), RGB_PINK, isLight ? 0.22 : 0.38);
  drawPixelGlow(ctx, w * 0.64, horizonY * 0.92, Math.round(w * 0.20), RGB_CYAN, isLight ? 0.18 : 0.30);
  drawPixelGlow(ctx, w * 0.32, horizonY * 0.94, Math.round(w * 0.16), RGB_VIOLET, isLight ? 0.14 : 0.22);

  // 全息残月置于中右偏上黄金谷口，完整露出避免被最高楼截断
  const moonR = Math.max(13, Math.round(Math.min(w, horizonY) * 0.14));
  drawHoloMoon(ctx, Math.round(w * 0.56), Math.round(horizonY * 0.27), moonR);

  // 低空拉长的赛博云带剪影
  for (let i = 0; i < 6; i++) {
    const cx = Math.floor(rng() * w);
    const cy = Math.floor(horizonY * (0.16 + rng() * 0.44));
    const cw = 26 + Math.floor(rng() * 44);
    ctx.fillStyle = isLight
      ? 'rgba(255,255,255,0.68)'
      : i % 2 === 0 ? 'rgba(147,98,244,0.12)' : 'rgba(248,79,204,0.10)';
    ctx.fillRect(cx, cy, cw, 2);
    ctx.fillRect(cx + 5, cy - 1, Math.max(8, cw - 12), 1);
  }

  return layer.canvas;
}

/** 绘制单栋像素建筑并收集动态窗格与航空灯坐标 */
function paintBuilding(ctx, x, topY, bw, bh, palette, rng, beacons, windows) {
  const { body, side, rim, winColors, density, accentColor } = palette;
  ctx.fillStyle = body;
  ctx.fillRect(x, topY, bw, bh);

  // 右侧微亮立面模拟侧面霓虹反光
  const sideW = Math.max(2, Math.floor(bw * 0.22));
  ctx.fillStyle = side;
  ctx.fillRect(x + bw - sideW, topY, sideW, bh);

  // 顶部发丝受光边与屋顶阶梯/机电箱结构
  ctx.fillStyle = rim;
  ctx.fillRect(x, topY, bw, 1);
  if (bw >= 12 && rng() > 0.35) {
    const capW = Math.max(4, Math.floor(bw * (0.45 + rng() * 0.3)));
    const capH = 3 + Math.floor(rng() * 5);
    const capX = x + Math.floor((bw - capW) * 0.5);
    ctx.fillStyle = body;
    ctx.fillRect(capX, topY - capH, capW, capH);
    ctx.fillStyle = rim;
    ctx.fillRect(capX, topY - capH, capW, 1);
    if (rng() > 0.45) {
      const antX = capX + Math.floor(capW * 0.5);
      const antH = 6 + Math.floor(rng() * 14);
      ctx.fillStyle = '#2d2848';
      ctx.fillRect(antX, topY - capH - antH, 1, antH);
      beacons.push({
        x: antX,
        y: topY - capH - antH,
        phase: rng() * Math.PI * 2,
        color: rng() > 0.38 ? '#ff3b7f' : '#00f0ff',
      });
    }
  }

  // 顶部横向霓虹饰条
  if (accentColor && bw >= 10 && rng() > 0.42) {
    ctx.fillStyle = accentColor;
    ctx.fillRect(x + 1, topY + 2, bw - 2, 1);
    if (bw >= 16) ctx.fillRect(x + 2, topY + 4, Math.floor(bw * 0.55), 1);
  }

  // 像素窗格矩阵（保留部分随机动态窗格供点击 EMP 或呼吸点亮）
  const stepX = bw >= 18 ? 3 : 2;
  const stepY = 3;
  for (let wy = topY + 6; wy < topY + bh - 3; wy += stepY) {
    // 随机整层暗楼层形成真实建筑节律
    if (rng() < 0.22) continue;
    for (let wx = x + 2; wx < x + bw - 2; wx += stepX) {
      const roll = rng();
      if (roll > density) continue;
      const color = winColors[Math.floor(rng() * winColors.length)];
      ctx.fillStyle = color;
      ctx.fillRect(wx, wy, stepX === 3 ? 2 : 1, 1);
      if (rng() < 0.09 && windows.length < 180) {
        windows.push({ x: wx, y: wy, w: stepX === 3 ? 2 : 1, color, phase: rng() * 6.28 });
      }
    }
  }
}

/**
 * 构建整座九龙雨夜城市的预烘烤资源包
 * @param {number} w 逻辑宽度
 * @param {number} h 逻辑高度
 */
export function buildKowloonCity(w, h, isLight = false) {
  const rng = createRng(20771960);
  const horizonY = Math.floor(h * 0.76);
  const pad = 28; // 视差左右余量
  const layerW = w + pad * 2;

  const skyCanvas = bakeSky(w, horizonY, rng, isLight);
  const far = makeLayer(layerW, horizonY);
  const mid = makeLayer(layerW, horizonY);
  const near = makeLayer(layerW, horizonY);

  const beacons = [];
  const dynamicWindows = [];
  const signs = [];
  const roofBeams = [];

  // 1. 远景巨构层（深色紫黑剪影 / 浅色银灰蓝薄雾摩天楼）
  let cursor = 0;
  while (cursor < layerW) {
    const bw = 12 + Math.floor(rng() * 22);
    const nx = cursor / layerW;
    const heightBias = nx > 0.56 ? 0.56 : nx < 0.18 ? 0.42 : 0.28;
    const bh = Math.floor(horizonY * (0.18 + rng() * heightBias));
    paintBuilding(
      far.ctx,
      cursor,
      horizonY - bh,
      bw,
      bh,
      isLight
        ? {
            body: '#d8e0ef',
            side: '#cad5ea',
            rim: 'rgba(120,86,214,0.38)',
            winColors: ['rgba(255,255,255,0.65)', 'rgba(0,168,188,0.28)', 'rgba(220,56,168,0.22)'],
            density: 0.20,
            accentColor: rng() > 0.72 ? 'rgba(0,168,188,0.45)' : null,
          }
        : {
            body: '#120d24',
            side: '#1c1236',
            rim: 'rgba(147,98,244,0.35)',
            winColors: ['rgba(147,98,244,0.36)', 'rgba(0,219,228,0.28)', 'rgba(248,79,204,0.28)'],
            density: 0.22,
            accentColor: rng() > 0.72 ? 'rgba(0,219,228,0.42)' : null,
          },
      rng,
      beacons,
      dynamicWindows,
    );
    cursor += bw - Math.floor(rng() * 3);
  }

  // 2. 中景赛博摩天楼群 + 屋顶全息光束锚点
  cursor = 0;
  while (cursor < layerW) {
    const nx = cursor / layerW;
    if (nx > 0.22 && nx < 0.48 && rng() < 0.34) {
      cursor += 10 + Math.floor(rng() * 14);
      continue;
    }
    const bw = 14 + Math.floor(rng() * 24);
    const maxRatio = nx > 0.58 ? 0.68 : nx < 0.18 ? 0.48 : 0.34;
    const bh = Math.floor(horizonY * (0.20 + rng() * maxRatio));
    const topY = horizonY - bh;
    const accent = rng() > 0.5 ? (isLight ? '#d926a9' : '#f84fcc') : (isLight ? '#009eb3' : '#00dbe4');
    paintBuilding(
      mid.ctx,
      cursor,
      topY,
      bw,
      bh,
      isLight
        ? {
            body: '#c3cde2',
            side: '#b2bfd9',
            rim: 'rgba(217,38,169,0.52)',
            winColors: ['#ffffff', '#009eb3', '#d926a9', '#7c4dff', '#eaf6ff'],
            density: 0.32,
            accentColor: rng() > 0.55 ? accent : null,
          }
        : {
            body: '#0c0b17',
            side: '#19132e',
            rim: 'rgba(248,79,204,0.45)',
            winColors: ['#00dbe4', '#f84fcc', '#ffd27d', '#9362f4', '#a8f6ff'],
            density: 0.34,
            accentColor: rng() > 0.55 ? accent : null,
          },
      rng,
      beacons,
      dynamicWindows,
    );
    if (nx > 0.52 && bh > horizonY * 0.42 && roofBeams.length < 4 && rng() > 0.45) {
      roofBeams.push({
        x: cursor + Math.floor(bw * 0.5) - pad,
        y: topY,
        color: roofBeams.length % 2 === 0 ? RGB_CYAN : RGB_PINK,
        tilt: (rng() - 0.5) * 0.45,
        phase: rng() * 6.28,
      });
    }
    cursor += bw + Math.floor(rng() * 4);
  }

  // 3. 近景右侧标志性赛博巨塔 + 左侧极边缘门框楼 + 汉字点阵霓虹招牌
  const heroTowers = [
    { nx: 0.01, nw: 0.09, nh: 0.52, sign: ['ni', 'ye'], color: isLight ? '#0096ad' : '#00dbe4', glow: RGB_CYAN, side: 'right' },
    { nx: 0.62, nw: 0.11, nh: 0.62, sign: ['dian', 'meng'], color: isLight ? '#d6229f' : '#f84fcc', glow: RGB_PINK, side: 'left' },
    { nx: 0.75, nw: 0.13, nh: 0.76, sign: ['pi', 'guang', 'cheng'], color: isLight ? '#0096ad' : '#00dbe4', glow: RGB_CYAN, side: 'left' },
    { nx: 0.89, nw: 0.12, nh: 0.66, sign: ['O', 'M', 'P'], color: isLight ? '#d97706' : '#ff9e2c', glow: RGB_AMBER, side: 'left' },
  ];

  for (const t of heroTowers) {
    const bx = Math.round(pad + w * t.nx);
    const bw = Math.max(22, Math.round(w * t.nw));
    const bh = Math.round(horizonY * t.nh);
    const topY = horizonY - bh;

    paintBuilding(
      near.ctx,
      bx,
      topY,
      bw,
      bh,
      isLight
        ? {
            body: '#9eacc9',
            side: '#8a99ba',
            rim: t.color,
            winColors: ['#ffffff', '#0096ad', '#d6229f', '#7c4dff'],
            density: 0.38,
            accentColor: t.color,
          }
        : {
            body: '#080811',
            side: '#151029',
            rim: t.color,
            winColors: ['#66f7ff', '#f84fcc', '#ffd178', '#b794ff'],
            density: 0.42,
            accentColor: t.color,
          },
      rng,
      beacons,
      dynamicWindows,
    );

    const signW = 11;
    const signH = t.sign.length * 10 + 5;
    const sx = t.side === 'left' ? bx - signW - 2 : bx + bw + 2;
    const sy = topY + Math.min(bh - signH - 6, Math.max(8, Math.floor(bh * 0.18)));

    near.ctx.fillStyle = isLight ? '#7c8ba8' : '#2c2742';
    const armX = t.side === 'left' ? sx + signW : bx + bw;
    near.ctx.fillRect(armX, sy + 3, 2, 1);
    near.ctx.fillRect(armX, sy + signH - 4, 2, 1);

    signs.push({
      x: sx,
      y: sy,
      w: signW,
      h: signH,
      glyphs: t.sign,
      color: t.color,
      glow: t.glow,
      phase: rng() * 12,
      flickerSeed: rng() * 100,
    });
  }

  near.ctx.fillStyle = isLight ? '#8897b5' : '#07060d';
  near.ctx.fillRect(0, horizonY - 3, layerW, 3);
  for (let x = 2; x < layerW; x += 9) {
    near.ctx.fillStyle = (x % 18 === 2) ? 'rgba(0,180,200,0.85)' : 'rgba(225,52,175,0.78)';
    near.ctx.fillRect(x, horizonY - 2, 3, 1);
  }

  return {
    horizonY,
    pad,
    skyCanvas,
    farCanvas: far.canvas,
    midCanvas: mid.canvas,
    nearCanvas: near.canvas,
    beacons,
    dynamicWindows,
    signs,
    roofBeams,
  };
}
