/**
 * 桌面端低开销 2D 像素背景核心基座
 *
 * 将全部像素计算收敛到 1/3 屏宽离屏画布，再由主画布关闭插值一次性硬边放大，
 * 彻底移除旧 WebGL2 全屏 Shader 与大纹理开销，支持 30fps 节能节律与深浅双主题即时重建。
 */
import type { BackgroundTheme } from '../../../shared/desktop';
import type { GradientStop, PixelPointer, PixelRenderState, PixelScene, RgbColor } from './types';

/** 4×4 Bayer 有序抖动阈值矩阵（归一化到 [0, 1)）。 */
export const BAYER4: readonly number[] = [
  0 / 16, 8 / 16, 2 / 16, 10 / 16,
  12 / 16, 4 / 16, 14 / 16, 6 / 16,
  3 / 16, 11 / 16, 1 / 16, 9 / 16,
  15 / 16, 7 / 16, 13 / 16, 5 / 16,
];

/** 创建确定性线性同余伪随机数生成器。 */
export function createRng(seed: number): () => number {
  let state = (seed >>> 0) || 19602026;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** 将 hex 颜色转换为 RGB 三元组。 */
export function hexToRgb(hex: string): RgbColor {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 将数值夹紧在闭区间 [min, max]。 */
export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** 绘制 1px 点阵字模（'#' 主色，'+' 强调色，'.' 透明）。 */
export function drawPixelGlyph(
  ctx: CanvasRenderingContext2D,
  glyph: readonly string[],
  x: number,
  y: number,
  mainColor: string,
  accentColor = '#ffffff',
  scale = 1,
): void {
  const ox = Math.round(x);
  const oy = Math.round(y);
  for (let row = 0; row < glyph.length; row++) {
    const line = glyph[row];
    for (let col = 0; col < line.length; col++) {
      const ch = line[col];
      if (ch === '.') continue;
      ctx.fillStyle = ch === '+' ? accentColor : mainColor;
      ctx.fillRect(ox + col * scale, oy + row * scale, scale, scale);
    }
  }
}

/** 绘制带 4×4 Bayer 有序抖动的垂直像素渐变。 */
export function fillDitheredVerticalGradient(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  stops: readonly GradientStop[],
): void {
  if (w <= 0 || h <= 0) return;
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

/** 在低分像素缓冲上绘制平滑径向像素光晕（避免硬角方块伪影）。 */
export function drawPixelGlow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  rgb: RgbColor,
  intensity = 0.4,
): void {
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

/** 窗口级像素舞台调度器：管理低分缓冲、节能帧率节流与状态同步。 */
export class PixelStageHost {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly offscreen: HTMLCanvasElement;
  private readonly offCtx: CanvasRenderingContext2D;
  private readonly factories: Record<BackgroundTheme, () => PixelScene>;
  private readonly reducedMotion: MediaQueryList | null;

  public sceneKey: BackgroundTheme;
  public theme: 'dark' | 'light' = 'dark';
  public mode: 'hero' | 'ambient' = 'hero';
  public runState = 'idle';
  public readonly pixelSize = 3;
  public readonly targetFps = 30;
  public readonly bloomLevel = 1.0;

  private scene: PixelScene | null = null;
  private viewW = 1280;
  private viewH = 800;
  private bufW = 426;
  private bufH = 266;
  private rafId = 0;
  private lastDraw = 0;
  private simTime = 0;
  private disposed = false;

  public readonly pointer: PixelPointer = {
    nx: 0.68, ny: 0.46, sx: 0.68, sy: 0.46, x: 280, y: 120, active: false, down: false,
  };

  constructor(canvas: HTMLCanvasElement, factories: Record<BackgroundTheme, () => PixelScene>, initial: BackgroundTheme) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('无法初始化主画布 2D 上下文');
    this.ctx = ctx;

    this.offscreen = document.createElement('canvas');
    const offCtx = this.offscreen.getContext('2d', { alpha: false });
    if (!offCtx) throw new Error('无法初始化离屏像素缓冲上下文');
    this.offCtx = offCtx;

    this.factories = factories;
    this.sceneKey = initial;
    this.reducedMotion = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  }

  /** 当前活跃引擎后端标识（供验收测试与诊断识别）。 */
  get backend(): string {
    return `pixel-2d-${this.sceneKey}`;
  }

  /** 切换动态背景主题并立即绘出首帧。 */
  setScene(key: BackgroundTheme): void {
    if (!this.factories[key]) return;
    if (this.scene && this.sceneKey === key) return;
    this.sceneKey = key;
    this.scene = this.factories[key]();
    this.resize(true);
    this.renderSingleFrame(0.033);
  }

  /** 切换深色或浅色主题并重建对应静态预烘烤底图。 */
  setTheme(theme: 'dark' | 'light'): void {
    if (this.theme === theme && this.scene) return;
    this.theme = theme;
    this.resize(true);
    this.renderSingleFrame(0.016);
  }

  setMode(mode: 'hero' | 'ambient'): void {
    this.mode = mode === 'ambient' ? 'ambient' : 'hero';
  }

  setRunState(state: string): void {
    this.runState = state || 'idle';
  }

  setPointer(clientX: number, clientY: number, active: boolean): void {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.pointer.nx = clamp((clientX - rect.left) / rect.width, 0, 1);
    this.pointer.ny = clamp((clientY - rect.top) / rect.height, 0, 1);
    this.pointer.active = active;
  }

  setPointerDown(down: boolean): void {
    this.pointer.down = down;
  }

  /** 在归一化坐标 (nx, ny) 触发点击特效。 */
  impact(nx = 0.68, ny = 0.46): void {
    if (!this.scene?.onImpact) return;
    this.scene.onImpact(clamp(nx, 0, 1) * this.bufW, clamp(ny, 0, 1) * this.bufH, this.snapshot());
    this.redraw();
  }

  /** 按当前视口尺寸重建低分辨率逻辑缓冲与静态图层。 */
  resize(force = false): void {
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

    this.scene?.resize(bw, bh, this.snapshot());
  }

  private snapshot(): PixelRenderState {
    return {
      w: this.bufW,
      h: this.bufH,
      time: this.simTime,
      mode: this.mode,
      runState: this.runState,
      theme: this.theme,
      isLight: this.theme === 'light',
      bloom: this.bloomLevel,
      pointer: this.pointer,
      pixelSize: this.pixelSize,
    };
  }

  /** 立即请求下一帧绘制（后台标签页或隐藏时不空转）。 */
  redraw(): void {
    if (this.disposed || document.hidden) return;
    if (!this.scene) this.setScene(this.sceneKey);
    if (!this.rafId) this.rafId = requestAnimationFrame(this.loop);
  }

  /** 同步渲染单帧并硬边放大到主画布。 */
  renderSingleFrame(dt = 0.033): void {
    if (!this.scene) return;
    this.simTime += dt;
    const follow = 1 - Math.exp(-dt * 12);
    this.pointer.sx += (this.pointer.nx - this.pointer.sx) * follow;
    this.pointer.sy += (this.pointer.ny - this.pointer.sy) * follow;
    this.pointer.x = this.pointer.sx * this.bufW;
    this.pointer.y = this.pointer.sy * this.bufH;

    const state = this.snapshot();
    this.scene.update(dt, state);
    this.scene.render(this.offCtx, state);

    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(this.offscreen, 0, 0, this.bufW, this.bufH, 0, 0, this.viewW, this.viewH);

    // 极轻像素微扫描线，增强原生像素点阵质感而不影响正文阅读
    this.ctx.fillStyle = this.theme === 'light' ? 'rgba(15,23,42,0.03)' : 'rgba(0,0,0,0.08)';
    for (let y = this.pixelSize - 1; y < this.viewH; y += this.pixelSize) {
      this.ctx.fillRect(0, y, this.viewW, 1);
    }
    if (!this.canvas.hasAttribute('data-live')) this.canvas.setAttribute('data-live', '');
  }

  private readonly loop = (now: number): void => {
    this.rafId = 0;
    if (this.disposed || document.hidden) return;
    const particlesOff = document.documentElement.dataset.particles === 'off';
    if (particlesOff) return;

    const moving = document.documentElement.dataset.shimmer !== 'off' && !this.reducedMotion?.matches;
    const interval = 1000 / this.targetFps;
    if (!this.lastDraw || now - this.lastDraw >= interval - 1.5) {
      const dt = Math.min(0.08, Math.max(0.008, (now - (this.lastDraw || now - 33)) / 1000));
      this.lastDraw = now;
      this.renderSingleFrame(moving ? dt : 0.001);
    }
    if (moving) this.rafId = requestAnimationFrame(this.loop);
  };

  /** 启动调度器并立即渲染首帧。 */
  start(): void {
    if (!this.scene) this.setScene(this.sceneKey);
    else this.renderSingleFrame(0.016);
    this.redraw();
  }

  /** 释放动画帧句柄。 */
  dispose(): void {
    this.disposed = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }
}
