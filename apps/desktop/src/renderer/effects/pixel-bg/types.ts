/** 桌面端低开销 2D 像素动态背景的类型契约与主题目录。 */
import type { BackgroundTheme } from '../../../shared/desktop';

/** RGB 三元组颜色值。 */
export type RgbColor = readonly [number, number, number];

/** 垂直 Bayer 抖动色标节点。 */
export interface GradientStop {
  /** 归一化垂直位置，范围 [0, 1]。 */
  at: number;
  /** 对应 RGB 颜色三元组。 */
  color: RgbColor;
}

/** 指针与交互实时状态。 */
export interface PixelPointer {
  /** 归一化目标横坐标 [0, 1]。 */
  nx: number;
  /** 归一化目标纵坐标 [0, 1]。 */
  ny: number;
  /** 平滑插值后的归一化横坐标。 */
  sx: number;
  /** 平滑插值后的归一化纵坐标。 */
  sy: number;
  /** 当前逻辑像素横坐标。 */
  x: number;
  /** 当前逻辑像素纵坐标。 */
  y: number;
  /** 指针是否位于可交互背景区域。 */
  active: boolean;
  /** 主按钮是否处于按下状态。 */
  down: boolean;
}

/** 传给各像素场景的每帧只读渲染上下文。 */
export interface PixelRenderState {
  /** 逻辑像素缓冲宽度。 */
  w: number;
  /** 逻辑像素缓冲高度。 */
  h: number;
  /** 累计模拟时钟（秒）。 */
  time: number;
  /** 画布模式：欢迎页主角态或会话阅读环境态。 */
  mode: 'hero' | 'ambient';
  /** 会话运行态（驱动超频、极光、追逐等动态反馈）。 */
  runState: string;
  /** 当前工作台配色主题。 */
  theme: 'dark' | 'light';
  /** 是否处于浅色白昼模式。 */
  isLight: boolean;
  /** 霓虹/辉光强度系数。 */
  bloom: number;
  /** 实时指针坐标与按键状态。 */
  pointer: PixelPointer;
  /** 逻辑像素块放大倍数。 */
  pixelSize: number;
}

/** 单个可插拔 2D 像素背景场景接口。 */
export interface PixelScene {
  /** 场景唯一标识。 */
  id: BackgroundTheme;
  /** 场景中文名称。 */
  name: string;
  /** 窗口或主题变化时重建静态预烘烤图层。 */
  resize(bw: number, bh: number, state: PixelRenderState): void;
  /** 推进一帧物理与动画模拟。 */
  update(dt: number, state: PixelRenderState): void;
  /** 将当帧画面绘制到低分辨率离屏像素画布。 */
  render(ctx: CanvasRenderingContext2D, state: PixelRenderState): void;
  /** 响应用户在背景空白处的点击爆发交互。 */
  onImpact?(x: number, y: number, state: PixelRenderState): void;
}

/** 单个动态背景主题在设置面板中的展示元信息。 */
export interface BackgroundThemeInfo {
  /** 主题持久化键值。 */
  id: BackgroundTheme;
  /** 主题中文主标题。 */
  label: string;
  /** 风格系列徽标文案。 */
  badge: string;
  /** 设置卡片展示的一句话视觉与互动简介。 */
  description: string;
  /** 设置内检索用的附加中文与专有关键词。 */
  keywords: readonly string[];
}

/** 桌面端正式内置的 4 套低开销 2D 像素动态背景（默认 GTA 6 罪恶海滨）。 */
export const BACKGROUND_THEMES: readonly BackgroundThemeInfo[] = [
  {
    id: 'vice',
    label: '罪恶海滨 · 迈阿密霓虹',
    badge: 'GTA 6',
    description: '深色紫粉霓虹晚霞与浅色烈日碧海双态，点击公路触发超跑氮气与红蓝警灯追逐彩蛋。',
    keywords: ['gta', 'gta6', '罪恶都市', '迈阿密', '海滨', '棕榈', '超跑', '警车', '默认'],
  },
  {
    id: 'kingdom',
    label: '星耀蘑菇王国',
    badge: '任天堂',
    description: '深色星夜关卡与浅色经典晴空双态，星之子自动吸金币，点击问号砖顶出蘑菇与无敌星。',
    keywords: ['任天堂', '马里奥', '蘑菇', '问号砖', '水管', '金币', '星夜', '晴空'],
  },
  {
    id: 'hyrule',
    label: '海拉鲁静夜',
    badge: '任天堂',
    description: '双子峰希卡神庙、精灵古树与营地篝火，点击篝火添柴爆火星、点击神庙释放青蓝符文波。',
    keywords: ['任天堂', '塞尔达', '海拉鲁', '神庙', '篝火', '大师剑', '萤火虫', '极光'],
  },
  {
    id: 'gameboy',
    label: '掌机星海',
    badge: '任天堂',
    description: '深色暗夜荧光绿与浅色初代 DMG 液晶四阶点阵宇宙，移动驾驶星际战机、点击发射激光碎陨石。',
    keywords: ['任天堂', 'gameboy', 'dmg', '掌机', '液晶', '太空', '战机', '星海'],
  },
] as const;
