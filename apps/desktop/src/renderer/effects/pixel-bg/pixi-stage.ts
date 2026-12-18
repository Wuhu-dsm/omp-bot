/** 唯一的 Pixi 舞台：加载交接、画面调度和设备恢复统一在渲染器边界处理。 */
import 'pixi.js/unsafe-eval';
import { Application } from 'pixi.js';
import type { BackgroundTheme } from '../../../shared/desktop';
import { clamp, createSharedTextures, type HdFrameContext, type HdScene, type HdSharedTextures, type Landscape, type SceneInput } from './hd-kit';
import { FrameStats } from './frame-stats';
import { SceneSlot } from './scene-slot';

/** 每次只解码当前选择的景和配色。 */
export type HdSceneFactory = (shared: HdSharedTextures) => Promise<HdScene>;
interface Mounted {
  /** 完整就绪的场景。 */ scene: HdScene;
  /** 场景持有的图集。 */ pool: HdSharedTextures;
  /** 按子视图、父纹理顺序释放。 */ dispose(): void;
}

/** 共享一个手动驱动的 WebGL 渲染器，禁止 Pixi 自动 ticker 二次出帧。 */
export class PixiHdStageHost {
  private app?: Application;
  private readonly slot = new SceneSlot<Mounted>();
  private readonly stats = new FrameStats();
  private readonly reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  private disposed = false;
  private lost = false;
  private scene?: HdScene;
  private foreground = false;
  private next = 0;
  private last = 0;
  private raf = 0;
  private dirty = true;
  private interactiveUntil = 0;
  private readonly ctx: HdFrameContext;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly factories: Record<BackgroundTheme, HdSceneFactory>,
    private key: BackgroundTheme, private tone: 'dark' | 'light') {
    const w = window.innerWidth, h = window.innerHeight;
    this.ctx = { w, h, dpr: window.devicePixelRatio, theme: tone, isLight: tone === 'light', dt: 0, elapsed: 0,
      mode: 'hero', runState: 'idle', px: .5, py: .5, pointerActive: false, exploring: false, reduced: this.reduce.matches,
      layout: { stage: { x: 0, y: 0, w, h }, left: null, right: null, prose: null, composer: null, overlays: [] } };
  }

  /** 返回已上屏场景而非仍在解码的选择。 */
  get backend() { return this.scene ? `pixi-hd-${this.scene.id}` : `pixi-boot-${this.key}`; }
  /** 供真实窗口采集帧与纹理预算。 */
  metrics(since?: number) { return this.stats.read(this.ctx.dpr, since); }
  /** 当前可操作的画面范围。 */
  get layout() { return this.ctx.layout; }
  /** 探索与工作台不共享命中权限。 */
  get exploring() { return this.ctx.exploring; }

  /** 图集尚未完成时可继续响应偏好更新，选择以当前值为准。 */
  async start() {
    const app = new Application();
    await app.init({ canvas: this.canvas, width: this.ctx.w, height: this.ctx.h, resolution: this.ctx.dpr,
      preference: 'webgl', autoStart: false, autoDensity: true, antialias: false, powerPreference: 'low-power',
      backgroundColor: this.tone === 'light' ? 0xf7f8fa : 0x10111b });
    if (this.disposed) { app.destroy(false, { children: true }); return; }
    this.app = app;
    this.reduce.addEventListener('change', this.onMotion);
    document.addEventListener('visibilitychange', this.visibility);
    this.canvas.addEventListener('webglcontextlost', this.lose);
    this.canvas.addEventListener('webglcontextrestored', this.restore);
    this.resize();
    this.load();
  }

  private load() {
    if (!this.app || this.lost) return;
    const { key, tone, app } = this;
    void this.slot.replace(async signal => {
      const pool = createSharedTextures(tone, signal);
      try {
        const scene = await this.factories[key](pool);
        return { scene, pool, dispose() { scene.dispose(); pool.dispose(); } };
      } catch (error) {
        pool.dispose();
        throw error;
      }
    }, ({ scene, pool }) => {
      if (this.scene) app.stage.removeChild(this.scene.container);
      app.stage.addChild(scene.container);
      this.scene = scene;
      this.ctx.theme = tone;
      this.ctx.isLight = tone === 'light';
      this.ctx.elapsed = 0;
      this.ctx.pointerActive = false;
      this.stats.reset(pool.bytes);
      this.last = 0;
      this.schedule(true);
    }).catch(error => { console.error('无法加载地景', key, error); });
  }

  private onMotion = () => {
    this.ctx.reduced = this.reduce.matches;
    this.last = 0;
    this.schedule(true);
  };
  private lose = (event: Event) => { event.preventDefault(); this.lost = true; this.stop(); };
  private restore = () => { this.lost = false; this.resize(); this.load(); };
  private visibility = () => {
    this.stop();
    if (this.foreground && !document.hidden) { this.resize(); this.schedule(true); }
  };
  private stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = this.last = this.next = 0;
  }

  /** 动画时钟仅在前台运转；减少动态允许显式动作触发单帧。 */
  private schedule(dirty = false) {
    this.dirty ||= dirty;
    if (!this.scene || this.raf || this.disposed || this.lost || !this.foreground || document.hidden) return;
    if (this.dirty || !this.ctx.reduced) this.raf = requestAnimationFrame(this.draw);
  }

  private draw = (now: number) => {
    this.raf = 0;
    if (!this.app || !this.scene || document.hidden) return;
    const ctx = this.ctx;
    if (!this.dirty && now < this.next - 1) { this.schedule(); return; }
    const interval = this.last ? now - this.last : 0;
    this.last = now;
    const fps = ctx.exploring || now < this.interactiveUntil ? 60 : ctx.mode === 'hero' ? 30 : 20;
    this.next = now + 1000 / fps;
    this.dirty = false;
    ctx.dt = ctx.reduced ? 0 : clamp(interval * .001, 0, .067);
    ctx.elapsed += ctx.dt;
    const start = performance.now();
    this.scene.update(ctx);
    this.app.render();
    this.stats.sample(interval, performance.now() - start);
    const data = this.canvas.dataset;
    if (data.scene !== this.scene.id || data.light !== ctx.theme) {
      data.scene = this.scene.id; data.light = ctx.theme; data.live = '1'; data.engine = 'pixi-v8-hd';
    }
    const mode = ctx.exploring ? '1' : '0';
    if (data.exploring !== mode) data.exploring = mode;
    if (data.phase !== this.scene.phase) data.phase = this.scene.phase;
    this.schedule();
  };

  /** 布局变化只更新相机，不重建场景和当前动作。 */
  resize() {
    const w = window.innerWidth, h = window.innerHeight, dpr = window.devicePixelRatio;
    if (w < 16 || h < 16 || this.lost) return;
    const ctx = this.ctx;
    if (this.app && (this.app.screen.width !== w || this.app.screen.height !== h || this.app.renderer.resolution !== dpr)) {
      this.app.renderer.resize(w, h, dpr);
    }
    ctx.w = w; ctx.h = h; ctx.dpr = dpr;
    this.schedule(true);
  }

  /** 接收一次提交中的工作台快照，防止昼夜与选景分别触发两次加载。 */
  sync(key: BackgroundTheme, tone: 'dark' | 'light', ambient: boolean, runState: string, exploring: boolean, foreground: boolean) {
    const switched = key !== this.key || tone !== this.tone;
    this.key = key;
    this.tone = tone;
    this.ctx.mode = ambient ? 'ambient' : 'hero';
    this.ctx.runState = runState;
    this.ctx.exploring = exploring;
    if (switched) this.load();
    if (this.foreground !== foreground) {
      this.foreground = foreground;
      this.visibility();
    }
    this.schedule(true);
  }

  /** 栏宽或遮挡变动时安装新布局；真实位移也驱动机械、水面和风。 */
  arrange(layout: Landscape) {
    const prior = this.ctx.layout.stage;
    const { stage } = layout;
    this.ctx.layout = layout;
    const left = stage.x - prior.x;
    const right = stage.x + stage.w - prior.x - prior.w;
    if (!this.exploring && (left || right)) {
      this.input({ kind: 'edge', dx: left || right, dy: 0, x: left ? stage.x : stage.x + stage.w, y: this.ctx.h * .68 });
    }
    this.schedule(true);
  }

  /** 按当前可见图素回查，不让新主题的按键作用于旧画面。 */
  hit(x: number, y: number) { return this.scene?.id === this.key && this.tone === this.ctx.theme ? this.scene.hit(x, y) : null; }
  /** 清空旧的悬停状态。 */
  leave() { this.ctx.pointerActive = false; }
  /** 将一次指针输入交给当前相机。 */
  input(event: SceneInput) {
    if (!this.scene || this.key !== this.scene.id || this.tone !== this.ctx.theme) return;
    const ctx = this.ctx;
    if (ctx.reduced && event.kind === 'move') return;
    ctx.px = event.x / ctx.w; ctx.py = event.y / ctx.h; ctx.pointerActive = true;
    this.scene.input(event, ctx);
    this.interactiveUntil = performance.now() + 600;
    this.schedule(true);
  }
  /** 键盘与辅助技术只可在探索中调用。 */
  activate(target: string) {
    if (this.exploring) this.input({ kind: 'activate', x: this.ctx.w / 2, y: this.ctx.h / 2, dx: 0, dy: 0, target });
  }
  /** 销毁时先断开调度与解码，再销毁 GPU。 */
  dispose() {
    this.disposed = true;
    this.stop();
    this.reduce.removeEventListener('change', this.onMotion);
    document.removeEventListener('visibilitychange', this.visibility);
    this.canvas.removeEventListener('webglcontextlost', this.lose);
    this.canvas.removeEventListener('webglcontextrestored', this.restore);
    this.slot.dispose();
    this.app?.destroy(false, { children: true, texture: false });
  }
}
