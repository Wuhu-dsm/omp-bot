/** 地景与宿主共用一套视口坐标，物件命中与绘制使用同一相机。 */
import { CanvasSource, type Container, Texture } from 'pixi.js';
import type { BackgroundTheme } from '../../../shared/desktop';

/** 窗口内实际可见的逻辑像素区域。 */
export interface Box {
  /** 左沿。 */ x: number;
  /** 顶沿。 */ y: number;
  /** 宽度。 */ w: number;
  /** 高度。 */ h: number;
}

/** 由工作台持有；浮盖只遮挡，不移动世界原点。 */
export interface Landscape {
  /** 左栏。 */ left: Box | null;
  /** 右栏。 */ right: Box | null;
  /** 正文列。 */ prose: Box | null;
  /** 输入器。 */ composer: Box | null;
  /** 概览、浮盖和覆盖抽屉。 */ overlays: Box[];
  /** 两侧固定栏之间的舞台。 */ stage: Box;
}

/** 按下到释放只保留目标标识，坐标均为整窗 CSS 像素。 */
export interface SceneInput {
  /** 移动、横拖、栏边交互或已确认的物件动作。 */ kind: 'move' | 'drag' | 'edge' | 'activate';
  /** 横坐标。 */ x: number;
  /** 纵坐标。 */ y: number;
  /** 横向位移。 */ dx: number;
  /** 纵向位移。 */ dy: number;
  /** 已确认点击的物件或键盘动作。 */ target?: string;
}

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
  /** 设备比例，点阵相机在物理像素中对齐。 */ dpr: number;
  /** 是否进入全景探索。 */ exploring: boolean;
  /** 减少动态时动作直接落到静态结果。 */ reduced: boolean;
  /** 工作台可见区域。 */ layout: Landscape;
}

/** 单个原生 PixiJS v8 高清 2D 全景场景接口。 */
export interface HdScene {
  /** 场景主题标识。 */ readonly id: BackgroundTheme;
  /** PixiJS 场景根容器。 */ readonly container: Container;
  /** 布局变化用零时间更新，避免重建绘景。 */
  update(ctx: HdFrameContext): void;
  /** 在当前画面上返回最上层可操作物件。 */
  hit(x: number, y: number): string | null;
  /** 响应场景局部事件。 */
  input(event: SceneInput, ctx: HdFrameContext): void;
  /** 对外可观察的动作阶段，用于无障碍反馈与验收。 */
  readonly phase: string;
  /** 销毁场景容器与自建 GPU 纹理。 */
  dispose(): void;
}

/** 共享 GPU 贴图池（所有场景复用同一份光晕与星芒纹理）。 */
export interface HdSharedTextures {
  /** 平滑径向光晕贴图（用于霓虹泛光、篝火与体积光）。 */ glow: Texture;
  /** 高清四芒星贴图（用于星辰与金币闪光）。 */ star: Texture;
  /** 当前加载批次的昼夜版本。 */ theme: 'light' | 'dark';
  /** 独占纹理按解码后 RGBA 大小估算，不重复计算图集帧。 */ readonly bytes: number;
  /** 当前场景私有的离线素材，随场景统一销毁。 */
  load(url: string, nearest?: boolean): Promise<Texture>;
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

/** 光晕和图集与加载批次同寿命；淘汰的批次不再上传纹理。 */
export function createSharedTextures(theme: HdSharedTextures['theme'], signal: AbortSignal): HdSharedTextures {
  const images: Texture[] = [];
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
    theme,
    get bytes() {
      return images.reduce((sum, image) => sum + image.width * image.height * 4, (128 * 128 + 48 * 48) * 4);
    },
    async load(url, nearest) {
      const image = new Image();
      image.src = url;
      await image.decode();
      signal.throwIfAborted();
      const texture = Texture.from(image, true);
      texture.source.scaleMode = nearest ? 'nearest' : 'linear';
      images.push(texture);
      return texture;
    },
    dispose() {
      for (const texture of images) texture.destroy(true);
      glow.destroy(true);
      star.destroy(true);
    },
  };
}
