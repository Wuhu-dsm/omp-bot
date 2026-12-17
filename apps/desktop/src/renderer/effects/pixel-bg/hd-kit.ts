/** PixiJS v8 原生高清 2D 场景共享基座：平滑渐变纹理、柔光粒子纹理、确定性随机与场景接口。 */
import { CanvasSource, Container, Texture } from 'pixi.js';
import type { BackgroundTheme } from '../../../shared/desktop';

/** 每帧传入高清 PixiJS 场景的只读上下文。 */
export interface HdFrameContext {
  /** 视口逻辑宽度（CSS 像素）。 */ w: number;
  /** 视口逻辑高度（CSS 像素）。 */ h: number;
  /** 帧间隔（秒）。 */ dt: number;
  /** 累计时间（秒）。 */ elapsed: number;
  /** 深浅主题模式。 */ theme: 'dark' | 'light';
  /** 是否处于浅色白昼模式。 */ isLight: boolean;
  /** 页面形态：欢迎页主角态或会话阅读环境态。 */ mode: 'hero' | 'ambient';
  /** 会话运行态（用于动态提速/增强光效）。 */ runState: string;
  /** 平滑后的指针归一化 X（0..1）。 */ px: number;
  /** 平滑后的指针归一化 Y（0..1）。 */ py: number;
  /** 指针是否在空白舞台上激活。 */ pointerActive: boolean;
}

/** 单个原生 PixiJS v8 高清 2D 全景场景接口。 */
export interface HdScene {
  /** 场景主题标识。 */ readonly id: BackgroundTheme;
  /** PixiJS 场景根容器。 */ readonly container: Container;
  /** 窗口尺寸或深浅模式变化时重建高清静态几何与渐变图层。 */
  rebuild(w: number, h: number, theme: 'dark' | 'light'): void;
  /** 推进一帧 60fps 动画与动态光效。 */
  update(ctx: HdFrameContext): void;
  /** 响应空白区域点击互动彩蛋。 */
  impact(nx: number, ny: number, ctx: HdFrameContext): void;
  /** 销毁场景容器与自建 GPU 纹理。 */
  dispose(): void;
}

/** 共享 GPU 贴图池（所有场景复用同一份光晕与星芒纹理）。 */
export interface HdSharedTextures {
  /** 平滑径向光晕贴图（用于霓虹泛光、篝火与体积光）。 */ glow: Texture;
  /** 高清四芒星贴图（用于星辰与金币闪光）。 */ star: Texture;
  /** 释放共享贴图。 */ dispose(): void;
}

/** 将数值夹紧在闭区间 [min, max]。 */
export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** 确定性线性同余伪随机数生成器。 */
export function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || 20260606;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 生成丝滑无色带的垂直渐变 GPU 纹理（支持多色标）。 */
export function makeVerticalGradientTexture(stops: ReadonlyArray<readonly [number, string]>, height = 512): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 2;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  for (const [at, color] of stops) grad.addColorStop(at, color);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2, height);
  return new Texture({ source: new CanvasSource({ resource: canvas, scaleMode: 'linear' }) });
}

/** 生成用于 GPU 加法混合的柔和径向光晕与高清四芒星共享纹理。 */
export function createSharedTextures(): HdSharedTextures {
  const gc = document.createElement('canvas');
  gc.width = 128;
  gc.height = 128;
  const gctx = gc.getContext('2d')!;
  const rg = gctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  rg.addColorStop(0, 'rgba(255,255,255,1)');
  rg.addColorStop(0.24, 'rgba(255,255,255,0.62)');
  rg.addColorStop(0.56, 'rgba(255,255,255,0.16)');
  rg.addColorStop(1, 'rgba(255,255,255,0)');
  gctx.fillStyle = rg;
  gctx.fillRect(0, 0, 128, 128);
  const glow = new Texture({ source: new CanvasSource({ resource: gc, scaleMode: 'linear' }) });

  const sc = document.createElement('canvas');
  sc.width = 48;
  sc.height = 48;
  const sctx = sc.getContext('2d')!;
  sctx.translate(24, 24);
  const sg = sctx.createRadialGradient(0, 0, 0, 0, 0, 22);
  sg.addColorStop(0, 'rgba(255,255,255,1)');
  sg.addColorStop(0.35, 'rgba(255,255,255,0.7)');
  sg.addColorStop(1, 'rgba(255,255,255,0)');
  sctx.fillStyle = sg;
  sctx.beginPath();
  sctx.moveTo(0, -22);
  sctx.quadraticCurveTo(2.4, -2.4, 22, 0);
  sctx.quadraticCurveTo(2.4, 2.4, 0, 22);
  sctx.quadraticCurveTo(-2.4, 2.4, -22, 0);
  sctx.quadraticCurveTo(-2.4, -2.4, 0, -22);
  sctx.closePath();
  sctx.fill();
  const star = new Texture({ source: new CanvasSource({ resource: sc, scaleMode: 'linear' }) });

  return {
    glow,
    star,
    dispose() {
      glow.destroy(true);
      star.destroy(true);
    },
  };
}
