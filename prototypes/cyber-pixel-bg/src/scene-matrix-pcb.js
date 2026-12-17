/**
 * 方案三子模块：精密赛博 PCB 电路拓扑生成与静态主板预烘烤
 *
 * 构建包含真实邻接表（节点 + 45°/正交走线边）、核心 π 量子处理器与次级 IC 封装的
 * 赛博像素主板，将静态暗黑阻焊层与金属引脚一次性预烘烤，供实时光包网络零负担叠加。
 */

import { BAYER4, createRng, drawPixelGlow, hexToRgb } from './core.js';

const RGB_CYAN = hexToRgb('#00dbe4');
const RGB_VIOLET = hexToRgb('#9362f4');
const RGB_PINK = hexToRgb('#f84fcc');

/** 在离屏画布绘制 1px 像素直线（支持正交与 45° 走线） */
export function drawTraceSegment(ctx, x0, y0, x1, y1, color) {
  ctx.fillStyle = color;
  let ix0 = Math.round(x0);
  let iy0 = Math.round(y0);
  const ix1 = Math.round(x1);
  const iy1 = Math.round(y1);
  const dx = Math.abs(ix1 - ix0);
  const dy = Math.abs(iy1 - iy0);
  const sx = ix0 < ix1 ? 1 : -1;
  const sy = iy0 < iy1 ? 1 : -1;
  let err = dx - dy;
  for (let guard = 0; guard < 240; guard++) {
    ctx.fillRect(ix0, iy0, 1, 1);
    if (ix0 === ix1 && iy0 === iy1) break;
    const e2 = err * 2;
    if (e2 > -dy) { err -= dy; ix0 += sx; }
    if (e2 < dx) { err += dx; iy0 += sy; }
  }
}

/** 绘制次级 IC 芯片封装（支持深色硅片 / 浅色陶瓷基板） */
function drawChipPackage(ctx, chip, isLight) {
  const { x, y, w, h, accent } = chip;
  ctx.fillStyle = isLight ? '#c2ccde' : '#24273d';
  for (let px = x + 3; px <= x + w - 4; px += 3) {
    ctx.fillRect(px, y - 2, 1, 2);
    ctx.fillRect(px, y + h, 1, 2);
  }
  for (let py = y + 3; py <= y + h - 4; py += 3) {
    ctx.fillRect(x - 2, py, 2, 1);
    ctx.fillRect(x + w, py, 2, 1);
  }

  ctx.fillStyle = isLight ? '#eef2f9' : '#0a0b13';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = isLight ? '#cbd5e6' : '#1f2338';
  ctx.fillRect(x, y, w, 1);
  ctx.fillRect(x, y + h - 1, w, 1);
  ctx.fillRect(x, y, 1, h);
  ctx.fillRect(x + w - 1, y, 1, h);

  ctx.fillStyle = isLight ? '#e2e8f5' : '#131627';
  ctx.fillRect(x + 3, y + 3, w - 6, h - 6);
  ctx.fillStyle = accent;
  ctx.fillRect(x + 2, y + 2, 2, 2);
}

/**
 * 构建赛博电路主板拓扑图与静态预烘烤画布（支持深色曜石主板 / 浅色陶瓷白金主板）
 */
export function buildMatrixPcb(w, h, isLight = false) {
  const rng = createRng(31415926);
  const cell = Math.max(12, Math.round(Math.min(w, h) / 19));
  const cols = Math.floor((w - 16) / cell);
  const rows = Math.floor((h - 16) / cell);
  const offX = Math.floor((w - (cols - 1) * cell) * 0.5);
  const offY = Math.floor((h - (rows - 1) * cell) * 0.5);

  // 核心 π 量子处理器位于右侧黄金焦点区，确保左侧对话文字区域克制通透
  const coreCol = Math.min(cols - 3, Math.max(3, Math.round(cols * 0.72)));
  const coreRow = Math.min(rows - 3, Math.max(3, Math.round(rows * 0.48)));
  const core = {
    x: offX + coreCol * cell,
    y: offY + coreRow * cell,
    size: Math.max(26, Math.round(cell * 2.15)),
  };

  // 构建规则格点节点列表
  const nodes = [];
  const grid = Array.from({ length: rows }, () => new Array(cols).fill(-1));

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const nx = offX + c * cell;
      const ny = offY + r * cell;
      const insideCore = Math.abs(nx - core.x) < core.size * 0.65 && Math.abs(ny - core.y) < core.size * 0.65;
      if (insideCore) continue;
      // 左侧对话主阅读区适当稀疏，右侧电路高度密集
      const rightWeight = nx / Math.max(1, w);
      if (rightWeight < 0.42 && rng() < 0.24) continue;

      const id = nodes.length;
      grid[r][c] = id;
      nodes.push({
        id,
        x: nx,
        y: ny,
        r,
        c,
        edges: [],
        energy: 0,
        via: rng() > 0.48,
        hue: rng() > 0.62 ? 0 : rng() > 0.32 ? 1 : 2, // 0青 1品红 2紫
      });
    }
  }

  // 构建正交 + 45° 斜切真实电路走线边（优先连向右侧量子核）
  const edges = [];
  const dirs = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = grid[r][c];
      if (a < 0) continue;
      for (const [dc, dr] of dirs) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        const b = grid[nr][nc];
        if (b < 0) continue;
        // 对角 45° 走线略稀疏，避免杂乱网状交叉，保留真实 PCB 工业美感
        const isDiag = dc !== 0 && dr !== 0;
        const prob = isDiag ? 0.26 : 0.66;
        if (rng() > prob) continue;

        const edgeId = edges.length;
        const na = nodes[a];
        const nb = nodes[b];
        const dist = Math.hypot(nb.x - na.x, nb.y - na.y);
        const edge = {
          id: edgeId,
          a,
          b,
          len: dist,
          glow: 0,
          tint: (na.hue + nb.hue) % 3,
        };
        edges.push(edge);
        na.edges.push(edgeId);
        nb.edges.push(edgeId);
      }
    }
  }

  // 记录紧邻 π 量子核的外围引脚接入节点（用于核心辐射脉冲）
  const coreRingNodes = [];
  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i];
    const dist = Math.hypot(nd.x - core.x, nd.y - core.y);
    if (dist < core.size * 1.15 && nd.edges.length > 0) {
      coreRingNodes.push(nd.id);
    }
  }

  // 挑选 5~7 处次级芯片封装位（集中在右侧与下缘）
  const chips = [];
  const chipAnchors = [
    [0.86, 0.22, 22, 16, '#00dbe4'],
    [0.88, 0.78, 24, 18, '#f84fcc'],
    [0.54, 0.80, 20, 14, '#9362f4'],
    [0.56, 0.19, 18, 14, '#00dbe4'],
    [0.14, 0.82, 18, 14, '#9362f4'],
    [0.34, 0.86, 16, 12, '#f84fcc'],
  ];
  for (const [rx, ry, cw, ch, accent] of chipAnchors) {
    const cx = Math.round(w * rx - cw * 0.5);
    const cy = Math.round(h * ry - ch * 0.5);
    if (Math.hypot(cx + cw * 0.5 - core.x, cy + ch * 0.5 - core.y) < core.size * 1.2) continue;
    chips.push({ x: cx, y: cy, w: cw, h: ch, accent });
  }

  // ---- 预烘烤静态暗黑阻焊层与 PCB 铜箔纹理 ----
  const staticCanvas = document.createElement('canvas');
  staticCanvas.width = w;
  staticCanvas.height = h;
  const ctx = staticCanvas.getContext('2d', { alpha: false });
  ctx.imageSmoothingEnabled = false;

  // 深邃曜石阻焊层 或 浅色珍珠陶瓷基板
  ctx.fillStyle = isLight ? '#f6f8fc' : '#06060b';
  ctx.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const b = BAYER4[((y & 3) * 4) + (x & 3)];
      if (b > 0.78) {
        ctx.fillStyle = isLight ? '#edf1f8' : '#0a0b15';
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  drawPixelGlow(ctx, core.x, core.y, Math.round(core.size * 2.1), RGB_VIOLET, isLight ? 0.14 : 0.22);
  drawPixelGlow(ctx, core.x + 14, core.y - 10, Math.round(core.size * 1.3), RGB_CYAN, isLight ? 0.12 : 0.16);
  drawPixelGlow(ctx, core.x - 16, core.y + 14, Math.round(core.size * 1.2), RGB_PINK, isLight ? 0.10 : 0.14);

  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const na = nodes[e.a];
    const nb = nodes[e.b];
    drawTraceSegment(ctx, na.x, na.y, nb.x, nb.y, isLight ? '#dde3f0' : '#14172a');
  }

  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i];
    if (!nd.edges.length) continue;
    if (nd.via) {
      ctx.fillStyle = isLight ? '#c7d0e3' : '#20243d';
      ctx.fillRect(nd.x - 1, nd.y - 1, 3, 3);
      ctx.fillStyle = isLight ? '#f6f8fc' : '#07070c';
      ctx.fillRect(nd.x, nd.y, 1, 1);
    } else {
      ctx.fillStyle = isLight ? '#d2d9e9' : '#1b1f36';
      ctx.fillRect(nd.x, nd.y, 1, 1);
    }
  }

  for (let i = 0; i < chips.length; i++) {
    drawChipPackage(ctx, chips[i], isLight);
  }

  const half = Math.floor(core.size * 0.5);
  const cx0 = core.x - half;
  const cy0 = core.y - half;
  ctx.fillStyle = isLight ? '#b8c4db' : '#272c48';
  for (let p = 3; p <= core.size - 4; p += 3) {
    ctx.fillRect(cx0 + p, cy0 - 3, 1, 3);
    ctx.fillRect(cx0 + p, cy0 + core.size, 1, 3);
    ctx.fillRect(cx0 - 3, cy0 + p, 3, 1);
    ctx.fillRect(cx0 + core.size, cy0 + p, 3, 1);
  }
  ctx.fillStyle = isLight ? '#ffffff' : '#090913';
  ctx.fillRect(cx0, cy0, core.size, core.size);
  ctx.fillStyle = isLight ? '#b6c2dc' : '#332959';
  ctx.fillRect(cx0, cy0, core.size, 1);
  ctx.fillRect(cx0, cy0 + core.size - 1, core.size, 1);
  ctx.fillRect(cx0, cy0, 1, core.size);
  ctx.fillRect(cx0 + core.size - 1, cy0, 1, core.size);

  return {
    cell,
    core,
    nodes,
    edges,
    chips,
    coreRingNodes,
    staticCanvas,
  };
}
