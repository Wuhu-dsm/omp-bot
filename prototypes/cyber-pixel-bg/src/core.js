/**
 * omp-bot 赛博像素背景引擎共享基座
 *
 * 架构核心：
 * - 所有渲染先落入低分辨率离屏像素缓冲（通常为 1/3 ~ 1/4 屏宽），
 *   再通过主画布关闭插值一次性硬边放大，消除 Retina 全屏 Shader 与海量粒子开销。
 * - 提供 Bayer 4×4 有序抖动、确定性 PRNG、无方块伪影的径向像素光晕与实时遥测。
 */

/** 4×4 Bayer 有序抖动阈值矩阵（归一化到 [0, 1)） */
export const BAYER4 = [
  0 / 16, 8 / 16, 2 / 16, 10 / 16,
  12 / 16, 4 / 16, 14 / 16, 6 / 16,
  3 / 16, 11 / 16, 1 / 16, 9 / 16,
  15 / 16, 7 / 16, 13 / 16, 5 / 16,
];

/** 创建确定性随机数生成器（LCG） */
export function createRng(seed) {
  let state = (seed >>> 0) || 19602026;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** 将 hex 颜色转换为 [r, g, b] 三元组 */
export function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 线性插值两个 RGB 数组并返回 css 颜色字符串 */
export function lerpRgba(a, b, t, alpha = 1) {
  const k = Math.max(0, Math.min(1, t));
  const r = Math.round(a[0] + (b[0] - a[0]) * k);
  const g = Math.round(a[1] + (b[1] - a[1]) * k);
  const bl = Math.round(a[2] + (b[2] - a[2]) * k);
  return alpha >= 0.999 ? `rgb(${r},${g},${bl})` : `rgba(${r},${g},${bl},${alpha.toFixed(3)})`;
}

/** 将数值限制在 [min, max] 之间 */
export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

/** 绘制 1px 锐利像素直线（Bresenham 步进） */
export function plotPixelLine(ctx, x0, y0, x1, y1, color) {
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
  for (let guard = 0; guard < 360; guard++) {
    ctx.fillRect(ix0, iy0, 1, 1);
    if (ix0 === ix1 && iy0 === iy1) break;
    const e2 = err * 2;
    if (e2 > -dy) { err -= dy; ix0 += sx; }
    if (e2 < dx) { err += dx; iy0 += sy; }
  }
}

/** 绘制带 4×4 Bayer 有序抖动的垂直像素梯度 */
export function fillDitheredVerticalGradient(ctx, w, h, stops) {
  const img = ctx.createImageData(w, h);
  const data = img.data;
  const maxIdx = stops.length - 1;
  for (let y = 0; y < h; y++) {
    const ny = h > 1 ? y / (h - 1) : 0;
    let s0 = stops[0];
    let s1 = stops[maxIdx];
    for (let i = 0; i < maxIdx; i++) {
      if (ny >= stops[i].at && ny <= stops[i + 1].at) {
        s0 = stops[i];
        s1 = stops[i + 1];
        break;
      }
    }
    const localT = clamp((ny - s0.at) / Math.max(1e-5, s1.at - s0.at), 0, 1);
    const rowOff = (y & 3) * 4;
    for (let x = 0; x < w; x++) {
      const bayer = BAYER4[rowOff + (x & 3)];
      const scaled = localT * 7;
      const band = Math.floor(scaled);
      const q = clamp((band + (scaled - band > bayer ? 1 : 0)) / 7, 0, 1);
      const idx = (y * w + x) * 4;
      data[idx] = Math.round(s0.color[0] + (s1.color[0] - s0.color[0]) * q);
      data[idx + 1] = Math.round(s0.color[1] + (s1.color[1] - s0.color[1]) * q);
      data[idx + 2] = Math.round(s0.color[2] + (s1.color[2] - s0.color[2]) * q);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * 在低分像素缓冲上绘制无方块伪影的平滑径向霓虹光晕
 * 放大至主画布后自然呈现均匀的赛博像素光污染扩散圈，单次 fillRect 极快。
 */
export function drawPixelGlow(ctx, cx, cy, radius, rgb, intensity = 0.4) {
  if (radius <= 1 || intensity <= 0.01) return;
  const x = Math.round(cx);
  const y = Math.round(cy);
  const r = Math.max(2, Math.round(radius));
  const a0 = clamp(intensity, 0, 0.95);
  const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
  grad.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a0.toFixed(3)})`);
  grad.addColorStop(0.42, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(a0 * 0.46).toFixed(3)})`);
  grad.addColorStop(0.78, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(a0 * 0.11).toFixed(3)})`);
  grad.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

/** 统一像素舞台调度器：管理低分缓冲、帧率节流、指针状态、点击爆发与遥测 */
export class PixelStageHost {
  constructor(canvas, sceneFactories) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.offscreen = document.createElement('canvas');
    this.offCtx = this.offscreen.getContext('2d', { alpha: false });
    this.factories = sceneFactories;
    this.sceneKey = Object.keys(sceneFactories)[0];
    this.scene = null;

    this.pixelSize = 3;
    this.targetFps = 30;
    this.bloomLevel = 1.05;
    this.mode = 'hero';
    this.runState = 'idle';
    this.theme = 'dark';
    this.paused = false;
    this.scanlines = true;

    this.viewW = 1280;
    this.viewH = 800;
    this.bufW = 426;
    this.bufH = 266;

    this.pointer = { nx: 0.68, ny: 0.46, sx: 0.68, sy: 0.46, x: 280, y: 120, active: false, down: false };
    this.metrics = {
      fps: 30,
      drawMs: 0.8,
      bufW: 426,
      bufH: 266,
      pixelCount: 113316,
      pixelRatioSaved: 97.2,
      estMemMb: 2.4,
    };

    this._raf = 0;
    this._lastDraw = 0;
    this._simTime = 0;
    this._fpsFrames = 0;
    this._fpsWindowStart = performance.now();
    this._drawMsAvg = 0.8;
    this._onMetrics = null;
    this._reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this._boundLoop = this._loop.bind(this);
  }

  onMetrics(cb) { this._onMetrics = cb; }

  setScene(key) {
    if (!this.factories[key]) return;
    if (this.scene?.dispose) this.scene.dispose();
    this.sceneKey = key;
    this.scene = this.factories[key]();
    this.resize(true);
    this.renderSingleFrame(0.016);
  }

  setMode(mode) { this.mode = mode === 'ambient' ? 'ambient' : 'hero'; }
  setRunState(state) { this.runState = state || 'idle'; }
  setTargetFps(fps) { this.targetFps = clamp(Math.round(fps), 15, 60); }
  setBloomLevel(level) { this.bloomLevel = clamp(Number(level) || 1, 0.4, 1.5); }

  /** 切换深色 / 浅色原生像素主题并即时重建当前场景静态图层 */
  setTheme(theme) {
    const next = theme === 'light' ? 'light' : 'dark';
    if (next === this.theme && this.scene) return;
    this.theme = next;
    document.documentElement.dataset.theme = next;
    this.resize(true);
    this.renderSingleFrame(0.016);
  }

  setPixelSize(size) {
    const next = clamp(Math.round(size), 2, 5);
    if (next === this.pixelSize) return;
    this.pixelSize = next;
    this.resize(true);
  }

  impact(nx = 0.68, ny = 0.46) {
    if (!this.scene?.onImpact) return;
    this.scene.onImpact(clamp(nx, 0, 1) * this.bufW, clamp(ny, 0, 1) * this.bufH, this._state());
  }

  setPointer(clientX, clientY, active = true) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.pointer.nx = clamp((clientX - rect.left) / rect.width, 0, 1);
    this.pointer.ny = clamp((clientY - rect.top) / rect.height, 0, 1);
    this.pointer.active = active;
  }

  setPointerDown(down) { this.pointer.down = Boolean(down); }

  resize(force = false) {
    const w = Math.max(320, Math.round(window.innerWidth));
    const h = Math.max(240, Math.round(window.innerHeight));
    const bw = Math.max(160, Math.floor(w / this.pixelSize));
    const bh = Math.max(100, Math.floor(h / this.pixelSize));
    if (!force && w === this.viewW && h === this.viewH && bw === this.bufW && bh === this.bufH) return;

    this.viewW = w;
    this.viewH = h;
    this.bufW = bw;
    this.bufH = bh;

    this.canvas.width = w;
    this.canvas.height = h;
    this.offscreen.width = bw;
    this.offscreen.height = bh;
    this.ctx.imageSmoothingEnabled = false;
    this.offCtx.imageSmoothingEnabled = false;

    // 对标 MacBook Retina 2x 原月面全屏像素基准（旧月面 dpr=2）
    const moonDpr = Math.max(window.devicePixelRatio || 2, 2);
    const moonPixels = w * h * moonDpr * moonDpr;
    const bufPixels = bw * bh;
    const estBytes = (bw * bh * 4 * 4.5) + 320_000;
    this.metrics.bufW = bw;
    this.metrics.bufH = bh;
    this.metrics.pixelCount = bufPixels;
    this.metrics.pixelRatioSaved = Number(Math.max(0, (1 - bufPixels / Math.max(1, moonPixels)) * 100).toFixed(1));
    this.metrics.estMemMb = Number((estBytes / (1024 * 1024)).toFixed(1));

    if (this.scene?.resize) this.scene.resize(bw, bh, this._state());
  }

  _state() {
    return {
      w: this.bufW,
      h: this.bufH,
      time: this._simTime,
      mode: this.mode,
      runState: this.runState,
      theme: this.theme,
      isLight: this.theme === 'light',
      bloom: this.bloomLevel,
      pointer: this.pointer,
      pixelSize: this.pixelSize,
    };
  }

  start() {
    if (!this.scene) this.setScene(this.sceneKey);
    if (!this._raf) {
      this._lastDraw = 0;
      this._raf = requestAnimationFrame(this._boundLoop);
    }
  }

  stop() {
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = 0;
    }
  }

  renderSingleFrame(dt = 0.033) {
    if (!this.scene) return;
    const t0 = performance.now();
    this._simTime += dt;
    const follow = 1 - Math.exp(-dt * 12);
    this.pointer.sx += (this.pointer.nx - this.pointer.sx) * follow;
    this.pointer.sy += (this.pointer.ny - this.pointer.sy) * follow;
    this.pointer.x = this.pointer.sx * this.bufW;
    this.pointer.y = this.pointer.sy * this.bufH;

    const state = this._state();
    this.scene.update(dt, state);
    this.scene.render(this.offCtx, state);

    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(this.offscreen, 0, 0, this.bufW, this.bufH, 0, 0, this.viewW, this.viewH);

    if (this.scanlines && this.pixelSize >= 3) {
      this.ctx.fillStyle = this.theme === 'light' ? 'rgba(15,23,42,0.035)' : 'rgba(0,0,0,0.09)';
      const step = this.pixelSize;
      for (let y = step - 1; y < this.viewH; y += step) this.ctx.fillRect(0, y, this.viewW, 1);
    }

    const cost = performance.now() - t0;
    this._drawMsAvg = this._drawMsAvg * 0.86 + cost * 0.14;
    this.metrics.drawMs = Number(this._drawMsAvg.toFixed(2));
  }

  _loop(now) {
    this._raf = requestAnimationFrame(this._boundLoop);
    if (document.hidden || this.paused) return;
    const effectiveFps = this._reducedMotion.matches ? 10 : this.targetFps;
    if (this._lastDraw && now - this._lastDraw < 1000 / effectiveFps - 1.5) return;

    const dt = Math.min(0.08, Math.max(0.004, (now - (this._lastDraw || now - 33)) / 1000));
    this._lastDraw = now;
    this.renderSingleFrame(dt);

    this._fpsFrames++;
    if (now - this._fpsWindowStart >= 500) {
      this.metrics.fps = Math.round(this._fpsFrames / ((now - this._fpsWindowStart) / 1000));
      this._fpsFrames = 0;
      this._fpsWindowStart = now;
      if (this._onMetrics) this._onMetrics(this.metrics);
    }
  }
}
