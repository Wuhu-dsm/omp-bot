/** PixiJS v8 主舞台宿主：组合低分像素纹理层、GPU 大气光晕粒子层与 HD-2D 光学后处理滤镜。 */
import 'pixi.js/unsafe-eval';
import { Application, CanvasSource, Container, Sprite, Texture } from 'pixi.js';
import type { BackgroundTheme } from '../../../shared/desktop';
import { clamp, PixelStageHost } from './core';
import { Hd2dPixelFilter } from './hd2d-filter';
import { PixiAtmosphereLayer } from './pixi-atmosphere';
import type { PixelPointer, PixelRenderState, PixelScene } from './types';

interface LowResBuffer {
  /** 低分辨率离屏像素画布。 */ canvas: HTMLCanvasElement;
  /** 2D 绘制上下文。 */ ctx: CanvasRenderingContext2D;
  /** 逻辑宽度。 */ w: number;
  /** 逻辑高度。 */ h: number;
}

function makeLowResBuffer(w: number, h: number): LowResBuffer {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.imageSmoothingEnabled = false;
  return { canvas, ctx, w, h };
}

/** 基于 PixiJS v8 的 HD-2D 像素动态背景宿主，异常环境自动回退至 2D 宿主。 */
export class PixiPixelStageHost {
  private readonly canvas: HTMLCanvasElement;
  private readonly factories: Record<BackgroundTheme, () => PixelScene>;
  private readonly reducedQuery: MediaQueryList | null;
  private app: Application | null = null;
  private fallback: PixelStageHost | null = null;
  private root: Container | null = null;
  private worldSprite: Sprite | null = null;
  private worldSource: CanvasSource | null = null;
  private worldTexture: Texture | null = null;
  private atmosphere: PixiAtmosphereLayer | null = null;
  private filter: Hd2dPixelFilter | null = null;
  private buf: LowResBuffer | null = null;
  private scene: PixelScene | null = null;
  private sceneKey: BackgroundTheme;
  private mode: 'hero' | 'ambient' = 'hero';
  private runState = 'idle';
  private theme: 'dark' | 'light' = 'dark';
  private disposed = false;
  private ready = false;
  private elapsed = 0;
  private width = 1280;
  private height = 800;
  private pixelSize = 3;
  private needsSceneRebuild = true;

  readonly pointer: PixelPointer = {
    nx: 0.65, ny: 0.42, sx: 0.65, sy: 0.42, x: 0, y: 0, active: false, down: false,
  };

  constructor(
    canvas: HTMLCanvasElement,
    factories: Record<BackgroundTheme, () => PixelScene>,
    initialScene: BackgroundTheme,
    initialTheme: 'dark' | 'light',
  ) {
    this.canvas = canvas;
    this.factories = factories;
    this.sceneKey = initialScene;
    this.theme = initialTheme;
    this.reducedQuery = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  }

  /** 当前激活渲染后端标识。 */
  get backend(): string {
    if (this.fallback) return this.fallback.backend;
    return this.ready ? `pixi-v8-${this.sceneKey}` : `pixi-boot-${this.sceneKey}`;
  }

  /** 异步初始化 PixiJS v8 WebGL 应用与三层 HD-2D 像素管线。 */
  async start(): Promise<void> {
    if (this.disposed) return;
    this.measureViewport();
    try {
      const app = new Application();
      await app.init({
        canvas: this.canvas,
        width: this.width,
        height: this.height,
        preference: 'webgl',
        antialias: false,
        autoDensity: true,
        resolution: Math.min(window.devicePixelRatio || 1, 1.5),
        backgroundColor: this.theme === 'light' ? 0xf7f8fa : 0x070708,
        backgroundAlpha: 1,
        powerPreference: 'low-power',
      });
      if (this.disposed) {
        app.destroy(false, { children: true, texture: true });
        return;
      }
      this.app = app;
      this.buildSceneGraph(app);
      this.mountScene(this.sceneKey);
      this.ready = true;
      this.canvas.setAttribute('data-live', '1');
      this.canvas.dataset.engine = 'pixi-v8';

      this.renderStep(0.016, true);
      app.ticker.maxFPS = 60;
      app.ticker.add(ticker => {
        if (this.disposed || document.hidden || this.reducedQuery?.matches) return;
        const dt = Math.min(0.05, Math.max(0.004, ticker.deltaMS / 1000));
        this.renderStep(dt, false);
      });
    } catch {
      if (this.disposed) return;
      const host = new PixelStageHost(this.canvas, this.factories, this.sceneKey);
      host.setTheme(this.theme);
      host.setMode(this.mode);
      host.setRunState(this.runState);
      this.fallback = host;
      host.start();
    }
  }

  private buildSceneGraph(app: Application): void {
    const buf = this.allocateBuffer();
    this.buf = buf;
    const source = new CanvasSource({ resource: buf.canvas, scaleMode: 'nearest' });
    const texture = new Texture({ source });
    const worldSprite = new Sprite(texture);
    const atmosphere = new PixiAtmosphereLayer(this.sceneKey, this.theme);
    const filter = new Hd2dPixelFilter();
    const root = new Container();

    root.addChild(worldSprite);
    root.addChild(atmosphere.container);
    root.filters = [filter];
    app.stage.addChild(root);

    this.worldSource = source;
    this.worldTexture = texture;
    this.worldSprite = worldSprite;
    this.atmosphere = atmosphere;
    this.filter = filter;
    this.root = root;
    this.fitWorldSprite();
  }

  private allocateBuffer(): LowResBuffer {
    this.pixelSize = this.width >= 1500 ? 3 : this.width >= 960 ? 3 : 2;
    const bw = Math.max(240, Math.min(520, Math.round(this.width / this.pixelSize)));
    const bh = Math.max(150, Math.min(340, Math.round(this.height / this.pixelSize)));
    return makeLowResBuffer(bw, bh);
  }

  private measureViewport(): void {
    this.width = Math.max(320, Math.round(window.innerWidth));
    this.height = Math.max(240, Math.round(window.innerHeight));
  }

  private fitWorldSprite(): void {
    if (!this.worldSprite || !this.root || !this.app) return;
    this.worldSprite.x = 0;
    this.worldSprite.y = 0;
    this.worldSprite.width = this.width;
    this.worldSprite.height = this.height;
    this.root.filterArea = this.app.screen;
  }

  private mountScene(key: BackgroundTheme): void {
    const factory = this.factories[key] ?? this.factories.vice;
    this.sceneKey = key;
    this.scene = factory();
    this.needsSceneRebuild = true;
    this.atmosphere?.setStyle(key, this.theme);
  }

  private buildState(): PixelRenderState {
    const bw = this.buf?.w ?? 460;
    const bh = this.buf?.h ?? 290;
    this.pointer.x = this.pointer.sx * bw;
    this.pointer.y = this.pointer.sy * bh;
    return {
      w: bw,
      h: bh,
      time: this.elapsed,
      mode: this.mode,
      runState: this.runState,
      theme: this.theme,
      isLight: this.theme === 'light',
      bloom: this.mode === 'hero' ? 1.0 : 0.78,
      pointer: this.pointer,
      pixelSize: this.pixelSize,
    };
  }

  /** 响应视口尺寸变化并重建匹配纵横比的低分像素缓冲。 */
  resize(): void {
    if (this.fallback) { this.fallback.resize(); return; }
    this.measureViewport();
    if (!this.app || !this.worldSprite || !this.worldTexture) return;
    this.app.renderer.resize(this.width, this.height);
    const nextBuf = this.allocateBuffer();
    if (!this.buf || nextBuf.w !== this.buf.w || nextBuf.h !== this.buf.h) {
      this.buf = nextBuf;
      const oldSource = this.worldSource;
      const nextSource = new CanvasSource({ resource: nextBuf.canvas, scaleMode: 'nearest' });
      this.worldSource = nextSource;
      this.worldTexture.source = nextSource;
      oldSource?.destroy();
      this.needsSceneRebuild = true;
    }
    this.fitWorldSprite();
    this.redraw();
  }

  /** 切换当前像素场景。 */
  setScene(key: BackgroundTheme): void {
    if (this.fallback) { this.fallback.setScene(key); return; }
    if (this.sceneKey === key && this.scene) return;
    this.sceneKey = key;
    if (this.ready) {
      this.mountScene(key);
      this.redraw();
    }
  }

  /** 切换深浅视觉模式并重建预烘烤像素图层。 */
  setTheme(theme: 'dark' | 'light'): void {
    if (this.fallback) { this.fallback.setTheme(theme); return; }
    if (this.theme === theme) return;
    this.theme = theme;
    this.needsSceneRebuild = true;
    if (this.app) this.app.renderer.background.color = theme === 'light' ? 0xf7f8fa : 0x070708;
    this.atmosphere?.setStyle(this.sceneKey, theme);
    this.redraw();
  }

  /** 设置舞台形态（欢迎页 / 会话环境态）。 */
  setMode(mode: 'hero' | 'ambient'): void {
    this.mode = mode;
    if (this.fallback) this.fallback.setMode(mode);
  }

  /** 设置当前会话运行态。 */
  setRunState(state: string): void {
    this.runState = state;
    if (this.fallback) this.fallback.setRunState(state);
  }

  /** 更新空白舞台指针归一化坐标。 */
  setPointer(clientX: number, clientY: number, active: boolean): void {
    if (this.fallback) { this.fallback.setPointer(clientX, clientY, active); return; }
    this.pointer.nx = clamp(clientX / Math.max(1, window.innerWidth), 0, 1);
    this.pointer.ny = clamp(clientY / Math.max(1, window.innerHeight), 0, 1);
    this.pointer.active = active;
  }

  /** 设置指针按下状态。 */
  setPointerDown(down: boolean): void {
    this.pointer.down = down;
    if (this.fallback) this.fallback.setPointerDown(down);
  }

  /** 在空白区域点击时同步触发场景像素彩蛋与 GPU 粒子冲击波。 */
  impact(nx: number, ny: number): void {
    if (this.fallback) { this.fallback.impact(nx, ny); return; }
    const cx = clamp(nx, 0, 1);
    const cy = clamp(ny, 0, 1);
    if (this.buf && this.scene) {
      const state = this.buildState();
      this.scene.onImpact?.(cx * this.buf.w, cy * this.buf.h, state);
    }
    this.atmosphere?.burst(cx, cy, this.width, this.height);
    this.redraw();
  }

  /** 立即请求同步刷新一帧画面。 */
  redraw(): void {
    if (this.fallback) { this.fallback.redraw(); return; }
    if (!this.ready || this.disposed) return;
    this.renderStep(0.016, true);
  }

  private renderStep(dt: number, forceRender: boolean): void {
    if (!this.app || !this.buf || !this.scene || !this.worldSource || !this.filter || !this.atmosphere) return;
    this.elapsed += dt;
    const smooth = 1 - Math.exp(-dt * 9);
    this.pointer.sx += (this.pointer.nx - this.pointer.sx) * smooth;
    this.pointer.sy += (this.pointer.ny - this.pointer.sy) * smooth;

    const state = this.buildState();
    if (this.needsSceneRebuild) {
      this.scene.resize(this.buf.w, this.buf.h, state);
      this.needsSceneRebuild = false;
    }
    this.scene.update(dt, state);
    this.scene.render(this.buf.ctx, state);
    this.worldSource.update();

    const ambient = this.mode === 'ambient';
    this.atmosphere.update(dt, this.elapsed, this.width, this.height, ambient, this.pointer.sx, this.pointer.sy);
    this.filter.sync(this.elapsed, this.theme, this.sceneKey, ambient, this.pointer.sx, this.pointer.sy, this.width, this.height);
    if (forceRender) this.app.render();
  }

  /** 停止渲染循环并彻底释放 PixiJS WebGL 与纹理资源。 */
  dispose(): void {
    this.disposed = true;
    this.ready = false;
    this.fallback?.dispose();
    this.fallback = null;
    this.scene = null;
    this.atmosphere?.dispose();
    this.atmosphere = null;
    this.filter?.destroy();
    this.filter = null;
    this.worldTexture?.destroy(true);
    this.worldTexture = null;
    this.worldSource = null;
    this.worldSprite = null;
    this.root = null;
    if (this.app) {
      this.app.destroy(false, { children: true, texture: false });
      this.app = null;
    }
    this.canvas.removeAttribute('data-live');
    delete this.canvas.dataset.engine;
  }
}
