/**
 * 方案二子模块：合成波天穹、预烘烤渐变太阳、星河与双层雄浑低多边形山脉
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

function makeLayer(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { alpha: true });
  ctx.imageSmoothingEnabled = false;
  return { canvas: c, ctx };
}

/** 一次性预烘烤复古 Bayer 渐变太阳圆盘（每帧按切片逐行拷贝，提速 4 倍以上） */
function bakeSunDisc(r, pendingStyle = false) {
  const size = r * 2 + 2;
  const layer = makeLayer(size, size);
  const { ctx } = layer;
  const cx = r + 1;
  const cy = r + 1;
  const r2 = r * r;

  for (let dy = -r; dy <= r; dy++) {
    const ny = (dy + r) / (r * 2);
    const span = Math.floor(Math.sqrt(Math.max(0, r2 - dy * dy)));
    let colorA = '#fff08c';
    let colorB = '#ff8b3d';
    let localT = ny / 0.34;
    if (ny > 0.34 && ny <= 0.68) {
      colorA = '#ff6d6a';
      colorB = '#f84fcc';
      localT = (ny - 0.34) / 0.34;
    } else if (ny > 0.68) {
      colorA = '#f84fcc';
      colorB = '#9362f4';
      localT = (ny - 0.68) / 0.32;
    }
    if (pendingStyle) {
      colorA = '#ffef8a';
      colorB = '#ff6b2c';
    }
    const py = cy + dy;
    const rowOff = (py & 3) * 4;
    for (let dx = -span; dx <= span; dx++) {
      const px = cx + dx;
      const b = BAYER4[rowOff + (px & 3)];
      ctx.fillStyle = localT > b ? colorB : colorA;
      ctx.fillRect(px, py, 1, 1);
    }
  }
  return layer.canvas;
}

/** 绘制宽厚雄浑的非对称低多边形像素山脉（含明暗斜坡面、棱脊线与受光描边） */
function paintFacetedMountains(ctx, peaks, horizonY, style) {
  for (let i = 0; i < peaks.length - 1; i++) {
    const p0 = peaks[i];
    const p1 = peaks[i + 1];
    const xStart = Math.round(p0.x);
    const xEnd = Math.round(p1.x);
    if (xEnd <= xStart) continue;
    const rising = p1.y < p0.y;
    const bodyColor = rising ? style.litFace : style.darkFace;
    const ridgeColor = rising ? style.litRidge : style.darkRidge;

    for (let x = xStart; x <= xEnd; x++) {
      const t = (x - xStart) / (xEnd - xStart);
      const yTop = Math.round(p0.y + (p1.y - p0.y) * t);
      const h = horizonY - yTop;
      if (h <= 0) continue;

      ctx.fillStyle = bodyColor;
      ctx.fillRect(x, yTop, 1, h);

      if (rising && h > 5) {
        const bevel = Math.min(h, 8);
        for (let dy = 1; dy < bevel; dy++) {
          const b = BAYER4[(((yTop + dy) & 3) * 4) + (x & 3)];
          if (1 - dy / bevel > b) {
            ctx.fillStyle = style.bevelTint;
            ctx.fillRect(x, yTop + dy, 1, 1);
          }
        }
      }
      ctx.fillStyle = ridgeColor;
      ctx.fillRect(x, yTop, 1, 1);
    }

    // 峰顶切面分界线：区分受光坡与阴影坡
    if (i > 0 && p0.y < horizonY - 10 && p0.y <= peaks[i - 1].y && p0.y <= p1.y) {
      const ridgeH = Math.round((horizonY - p0.y) * 0.82);
      ctx.fillStyle = style.facetLine;
      for (let dy = 1; dy < ridgeH; dy++) {
        ctx.fillRect(Math.round(p0.x + dy * style.facetSlope), Math.round(p0.y + dy), 1, 1);
      }
    }
  }
}

/** 生成高低错落、宽厚不对称的峡谷山脉折线（避免机械等腰尖刺） */
function generateOrganicMountains(layerW, horizonY, sunX, maxH, rng, dense = false) {
  const pts = [{ x: 0, y: horizonY }];
  let x = 0;
  let high = true;
  while (x < layerW - 14) {
    const step = (dense ? 18 : 28) + Math.floor(rng() * (dense ? 24 : 38));
    x = Math.min(layerW - 1, x + step);
    const dist = Math.abs(x - sunX) / (layerW * 0.25);
    const valleyMask = Math.min(1, Math.max(0.10, dist * dist));
    const hVal = high
      ? (12 + rng() * maxH) * valleyMask
      : (3 + rng() * maxH * 0.36) * valleyMask;
    pts.push({ x, y: Math.round(horizonY - hVal) });
    high = !high;
  }
  pts.push({ x: layerW, y: horizonY });
  return pts;
}

/** 构建合成波静态天穹、预烘烤太阳圆盘、星尘与双层山脉（支持深色 Outrun / 浅色 Vaporwave 白昼） */
export function buildSynthwaveBackdrop(w, h, isLight = false) {
  const rng = createRng(19842077);
  const horizonY = Math.floor(h * 0.56);
  const sunX = Math.round(w * 0.66);
  const sunY = Math.round(horizonY - Math.min(w, h) * 0.145);
  const sunR = Math.max(20, Math.round(Math.min(w, h) * 0.195));
  const pad = 28;
  const layerW = w + pad * 2;

  const sky = makeLayer(w, horizonY);
  fillDitheredVerticalGradient(
    sky.ctx,
    w,
    horizonY,
    isLight
      ? [
          { at: 0.0, color: [248, 249, 255] },
          { at: 0.38, color: [232, 242, 255] },
          { at: 0.72, color: [244, 230, 252] },
          { at: 0.92, color: [255, 224, 242] },
          { at: 1.0, color: [255, 212, 232] },
        ]
      : [
          { at: 0.0, color: [5, 4, 11] },
          { at: 0.38, color: [12, 8, 28] },
          { at: 0.72, color: [31, 12, 54] },
          { at: 0.92, color: [72, 18, 86] },
          { at: 1.0, color: [118, 28, 108] },
        ],
  );

  // 丝滑径向大气光晕
  drawPixelGlow(sky.ctx, sunX, horizonY * 0.86, Math.round(sunR * 2.9), RGB_PINK, isLight ? 0.24 : 0.44);
  drawPixelGlow(sky.ctx, sunX - sunR * 0.75, horizonY * 0.94, Math.round(sunR * 2.2), RGB_VIOLET, isLight ? 0.16 : 0.30);
  drawPixelGlow(sky.ctx, sunX + sunR * 0.95, horizonY * 0.92, Math.round(sunR * 2.0), RGB_CYAN, isLight ? 0.15 : 0.24);

  if (!isLight) {
    for (let i = 0; i < Math.floor(w * 1.3); i++) {
      const t = rng();
      const sx = Math.floor(t * w);
      const sy = Math.floor(horizonY * (0.62 - t * 0.48) + (rng() - 0.5) * 32);
      if (sy < 2 || sy >= horizonY - 4) continue;
      sky.ctx.fillStyle = rng() > 0.55 ? 'rgba(147,98,244,0.18)' : 'rgba(0,219,228,0.14)';
      sky.ctx.fillRect(sx, sy, 1, 1);
    }
  }

  const stars = [];
  const starCount = Math.min(110, Math.floor(w * 0.25));
  for (let i = 0; i < starCount; i++) {
    stars.push({
      x: rng() * w,
      y: rng() * (horizonY - 8),
      z: 0.25 + rng() * 0.95,
      phase: rng() * 6.28,
      cross: rng() > 0.86,
      color: isLight
        ? (rng() > 0.5 ? '#c46be8' : '#00a8c0')
        : (rng() > 0.65 ? '#66f7ff' : rng() > 0.3 ? '#f8a3e6' : '#e4e8ff'),
    });
  }

  const farMtn = makeLayer(layerW, horizonY);
  const farPeaks = generateOrganicMountains(layerW, horizonY, sunX + pad, horizonY * 0.44, rng, false);
  paintFacetedMountains(
    farMtn.ctx,
    farPeaks,
    horizonY,
    isLight
      ? {
          litFace: '#e4d8f8',
          darkFace: '#cfc2eb',
          bevelTint: 'rgba(232,72,176,0.22)',
          litRidge: '#e03cb0',
          darkRidge: '#8a68d6',
          facetLine: 'rgba(224,60,176,0.34)',
          facetSlope: 0.24,
        }
      : {
          litFace: '#271347',
          darkFace: '#140b29',
          bevelTint: 'rgba(248,79,204,0.28)',
          litRidge: '#f84fcc',
          darkRidge: '#7344cc',
          facetLine: 'rgba(248,79,204,0.34)',
          facetSlope: 0.24,
        },
  );

  const nearMtn = makeLayer(layerW, horizonY);
  const nearPeaks = generateOrganicMountains(layerW, horizonY, sunX + pad, horizonY * 0.28, rng, true);
  paintFacetedMountains(
    nearMtn.ctx,
    nearPeaks,
    horizonY,
    isLight
      ? {
          litFace: '#cfe8f5',
          darkFace: '#b6d5ea',
          bevelTint: 'rgba(0,176,196,0.22)',
          litRidge: '#009eb3',
          darkRidge: '#6b7ec2',
          facetLine: 'rgba(0,158,179,0.40)',
          facetSlope: -0.22,
        }
      : {
          litFace: '#12102a',
          darkFace: '#080713',
          bevelTint: 'rgba(0,219,228,0.24)',
          litRidge: '#00dbe4',
          darkRidge: '#4f388c',
          facetLine: 'rgba(0,219,228,0.42)',
          facetSlope: -0.22,
        },
  );

  return {
    horizonY,
    sunX,
    sunY,
    sunR,
    pad,
    skyCanvas: sky.canvas,
    sunCanvas: bakeSunDisc(sunR, false),
    sunPendingCanvas: bakeSunDisc(sunR, true),
    farMtnCanvas: farMtn.canvas,
    nearMtnCanvas: nearMtn.canvas,
    stars,
  };
}
