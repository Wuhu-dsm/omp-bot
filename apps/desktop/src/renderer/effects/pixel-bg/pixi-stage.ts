/** 原生 Retina 高清 PixiJS v8 主舞台宿主：按显示器原生 devicePixelRatio + 抗锯齿实时绘制 4 套全窗全景 2D 场景。 */
import 'pixi.js/unsafe-eval';
import { Application, Rectangle } from 'pixi.js';
import type { BackgroundTheme } from '../../../shared/desktop';
import { clamp, createSharedTextures, type HdFrameContext, type HdScene, type HdSharedTextures } from './hd-kit';

/** 高清场景工厂签名。 */
export type HdSceneFactory = (shared: HdSharedTextures) => HdScene;

/** 原生 Retina 高清 PixiJS v8 舞台宿主。 */
export class PixiHdStageHost {
  private readonly canvas: HTMLCanvasElement;
  private readonly factories: Record<BackgroundTheme, HdSceneFactory>;
  private readonly reducedQuery: MediaQueryList | null;
  private app: Application | null = null;
  private shared: HdSharedTextures | null = null;
  private scene: HdScene | null = null;
  private sceneKey: BackgroundTheme;
  private mode: 'hero' | 'ambient' = 'hero';
  private runState = 'idle';
  private theme: 'dark' | 'light' = 'dark';
  private disposed = false;
  private ready = false;
  private elapsed = 0;
  private width = 1280;
  private height = 800;
  private nx = 0.58;
  private ny = 0.44;
  private sx = 0.58;
  private sy = 0.44;
  private pointerActive = false;

  constructor(
    canvas: HTMLCanvasElement,
    factories: Record<BackgroundTheme, HdSceneFactory>,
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

  /** 当前渲染后端标识（如 `pixi-hd-vice`）。 */
  get backend(): string {
    return this.ready ? `pixi-hd-${this.sceneKey}` : `pixi-boot-${this.sceneKey}`;
  }

  /** 异步初始化对齐显示器原生 DPR 与硬件抗锯齿的 PixiJS v8 渲染器。 */
  async start(): Promise<void> {
    if (this.disposed) return;
    this.measureViewport();
    const app = new Application();
    await app.init({
      canvas: this.canvas,
      width: this.width,
      height: this.height,
      preference: 'webgl',
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      backgroundColor: this.theme === 'light' ? 0xf7f8fa : 0x070708,
      backgroundAlpha: 1,
      powerPreference: 'low-power',
    });
    if (this.disposed) {
      app.destroy(false, { children: true, texture: true });
      return;
    }
    this.app = app;
    this.shared = createSharedTextures();
    this.mountScene(this.sceneKey);
    this.ready = true;
    this.canvas.setAttribute('data-live', '1');
    this.canvas.dataset.engine = 'pixi-v8-hd';

    this.stepFrame(0.016, true);
    app.ticker.maxFPS = 60;
    app.ticker.add(ticker => {
      if (this.disposed || document.hidden || this.reducedQuery?.matches) return;
      const dt = Math.min(0.05, Math.max(0.004, ticker.deltaMS / 1000));
      this.stepFrame(dt, false);
    });
  }

  private measureViewport(): void {
    this.width = Math.max(320, Math.round(window.innerWidth));
    this.height = Math.max(240, Math.round(window.innerHeight));
  }

  private mountScene(key: BackgroundTheme): void {
    if (!this.app || !this.shared) return;
    if (this.scene) {
      this.app.stage.removeChild(this.scene.container);
      this.scene.dispose();
    }
    const factory = this.factories[key] ?? this.factories.vice;
    const next = factory(this.shared);
    next.rebuild(this.width, this.height, this.theme);
    this.app.stage.addChild(next.container);
    this.scene = next;
    this.sceneKey = key;
  }

  private buildFrameContext(dt: number): HdFrameContext {
    return {
      w: this.width,
      h: this.height,
      dt,
      elapsed: this.elapsed,
      theme: this.theme,
      isLight: this.theme === 'light',
      mode: this.mode,
      runState: this.runState,
      px: this.sx,
      py: this.sy,
      pointerActive: this.pointerActive,
    };
  }

  private stepFrame(dt: number, forceRender: boolean): void {
    if (!this.app || !this.scene) return;
    this.elapsed += dt;
    const k = 1 - Math.exp(-dt * 9);
    this.sx += (this.nx - this.sx) * k;
    this.sy += (this.ny - this.sy) * k;
    this.scene.update(this.buildFrameContext(dt));
    if (forceRender) this.app.render();
  }

  /** 窗口缩放时以原生 DPR 同步调整渲染器并重建矢量场景；最小化产生的极小尺寸直接忽略。 */
  resize(): void {
    if (window.innerWidth < 16 || window.innerHeight < 16) return;
    const prevW = this.width;
    const prevH = this.height;
    this.measureViewport();
    if (!this.app || !this.scene) return;
    if (this.width !== prevW || this.height !== prevH) {
      this.app.renderer.resize(this.width, this.height);
      this.scene.rebuild(this.width, this.height, this.theme);
    }
    this.redraw();
  }

  /** 从最小化、最大化动画或 WebGL 上下文恢复后强制同步尺寸并重绘一帧，防止黑屏。 */
  recover(rebuildScene = false): void {
    if (!this.ready || this.disposed || !this.app) return;
    if (window.innerWidth >= 16 && window.innerHeight >= 16) {
      this.measureViewport();
      this.app.renderer.resize(this.width, this.height);
    }
    if (rebuildScene) {
      this.shared?.dispose();
      this.shared = createSharedTextures();
      this.mountScene(this.sceneKey);
    } else {
      this.scene?.rebuild(this.width, this.height, this.theme);
    }
    this.redraw();
  }

  /** 切换当前高清 2D 动态背景主题。 */
  setScene(key: BackgroundTheme): void {
    if (this.sceneKey === key && this.scene) return;
    this.sceneKey = key;
    if (this.ready) {
      this.mountScene(key);
      this.redraw();
    }
  }

  /** 切换深浅配色并立即重建场景渐变与建筑光色。 */
  setTheme(theme: 'dark' | 'light'): void {
    if (this.theme === theme) return;
    this.theme = theme;
    if (this.app) this.app.renderer.background.color = theme === 'light' ? 0xf7f8fa : 0x070708;
    if (this.ready && this.scene) {
      this.scene.rebuild(this.width, this.height, theme);
      this.redraw();
    }
  }

  /** 设置舞台形态（欢迎页 / 会话阅读态）。 */
  setMode(mode: 'hero' | 'ambient'): void {
    this.mode = mode;
  }

  /** 设置会话运行态。 */
  setRunState(state: string): void {
    this.runState = state;
  }

  /** 更新空白舞台指针归一化坐标。 */
  setPointer(clientX: number, clientY: number, active: boolean): void {
    this.nx = clamp(clientX / Math.max(1, window.innerWidth), 0, 1);
    this.ny = clamp(clientY / Math.max(1, window.innerHeight), 0, 1);
    this.pointerActive = active;
  }

  /** 清除指针激活态。 */
  clearPointer(): void {
    this.pointerActive = false;
  }

  /** 在空白区域点击时触发场景互动彩蛋。 */
  impact(nx: number, ny: number): void {
    if (!this.ready || !this.scene) return;
    this.scene.impact(clamp(nx, 0, 1), clamp(ny, 0, 1), this.buildFrameContext(0.016));
    this.redraw();
  }

  /** 立即请求同步刷新一帧。 */
  redraw(): void {
    if (!this.ready || this.disposed) return;
    this.stepFrame(0.016, true);
  }

  /**
   * 复用唯一 PixiJS v8 GPU 渲染器，为设置面板 2×2 卡片提取与真实背景完全一致的高清缩略图（零额外 WebGL 上下文）。
   */
  renderPreview(target: HTMLCanvasElement, themeId: BackgroundTheme, theme: 'dark' | 'light'): boolean {
    if (!this.ready || !this.app || !this.shared) return false;
    const pw = 480;
    const ph = 272;
    const factory = this.factories[themeId] ?? this.factories.vice;
    const temp = factory(this.shared);
    temp.rebuild(pw, ph, theme);
    const frameCtx: HdFrameContext = {
      w: pw, h: ph, dt: 0.05, elapsed: 2.1, theme, isLight: theme === 'light',
      mode: 'hero', runState: 'idle', px: 0.62, py: 0.42, pointerActive: false,
    };
    for (let i = 0; i < 6; i++) {
      frameCtx.elapsed += 0.05;
      temp.update(frameCtx);
    }
    const extracted = this.app.renderer.extract.canvas({
      target: temp.container,
      frame: new Rectangle(0, 0, pw, ph),
      resolution: 1,
    }) as HTMLCanvasElement;
    temp.dispose();

    target.width = pw;
    target.height = ph;
    const ctx = target.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(extracted, 0, 0, pw, ph);
    }
    return true;
  }

  /** 停止渲染循环并彻底释放 PixiJS WebGL 与纹理资源。 */
  dispose(): void {
    this.disposed = true;
    this.ready = false;
    if (this.scene) {
      this.scene.dispose();
      this.scene = null;
    }
    this.shared?.dispose();
    this.shared = null;
    if (this.app) {
      this.app.destroy(false, { children: true, texture: false });
      this.app = null;
    }
    this.canvas.removeAttribute('data-live');
    delete this.canvas.dataset.engine;
  }
}
