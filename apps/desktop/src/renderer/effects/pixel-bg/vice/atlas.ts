/** 双版本同坐标图集，保留分层透明度；命中随实际精灵的位移、遮挡、转角和尺度变化。 */
import { Container, Point, Rectangle, Sprite, Texture } from 'pixi.js';
import type { HdSharedTextures } from '../hd-kit';

const frames = {
  palm: [2, 2, 852, 1024], grove: [858, 2, 378, 883], hotel: [1240, 2, 740, 831],
  sky: [1984, 2, 1240, 800], coast: [2, 1030, 2912, 316], road: [2, 1350, 1978, 214],
  apartments: [1984, 1350, 514, 478], wet: [1984, 806, 822, 143], cloud: [1240, 837, 512, 126],
  shadow: [2, 1569, 496, 120], mast: [2918, 1030, 162, 289], air: [2918, 1350, 170, 68],
  coupe: [505, 1569, 375, 130], coupe1: [886, 1569, 196, 128], crane: [3086, 1030, 60, 130],
  tug: [1089, 1569, 118, 78], stern: [1211, 1569, 67, 77], gull: [1282, 1569, 43, 28],
  west: [1329, 1569, 63, 36], east: [1398, 1569, 61, 36],
  keeper: [1514, 1569, 62, 98],
} as const;
type Frame = keyof typeof frames;

/** 海港私有纹理视图，冷却时仅底层资源池有权销毁共享源。 */
export interface Art {
  /** 共用世界根节点。 */ world: Container;
  /** 转弯与船只变向使用的图集帧。 */ textures: Record<Frame, Texture>;
  /** 按遮挡顺序登记精灵；空标识表示不接受点击。 */ add(key: Frame, x: number, y: number, target?: string): Sprite;
  /** 从独立窗格条带取出一扇窗；熄灯后仍保留窗洞命中。 */ addPane(x: number, y: number, index: number): Sprite;
  /** 从视口坐标反向命中可见像素。 */ pick(x: number, y: number): string | null;
  /** 释放图集视图和所有景物。 */ dispose(): void;
}

/** 两相邻街区同时可见，共用一张图集；只在加载时提取一次透明轮廓。 */
export async function harborAtlas(shared: HdSharedTextures): Promise<Art> {
  const source = await shared.load(new URL(`./${shared.theme}.webp`, import.meta.url).href);
  const canvas = document.createElement('canvas');
  canvas.width = source.width / 2;
  canvas.height = source.height / 2;
  const pen = canvas.getContext('2d')!;
  pen.drawImage(source.source.resource as HTMLImageElement, 0, 0, canvas.width, canvas.height);
  const stride = canvas.width;
  const rgba = pen.getImageData(0, 0, canvas.width, canvas.height).data;
  const mask = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < mask.length; i++) mask[i] = rgba[4 * i + 3];
  canvas.width = canvas.height = 0;
  const textures = {} as Record<Frame, Texture>;
  for (const key of Object.keys(frames) as Frame[]) {
    const [x, y, w, h] = frames[key];
    textures[key] = new Texture({ source: source.source, frame: new Rectangle(x, y, w, h) });
  }
  const world = new Container();
  const point = new Point();
  const panes: Texture[] = [];
  function addPane(x: number, y: number, index: number) {
    // 昼夜各自沿百叶、横梁与玻璃透视裁切，透明像素不挡住外墙。
    const frame = new Rectangle(2 + 90 * index, 1702, 88, 128);
    const texture = new Texture({ source: source.source, frame });
    panes.push(texture);
    const pane = world.addChild(new Sprite(texture));
    pane.label = `window${index}`;
    pane.position.set(x, y);
    return pane;
  }
  function add(key: Frame, x: number, y: number, target: string = key) {
    const sprite = new Sprite(textures[key]);
    sprite.label = target;
    sprite.position.set(x, y);
    world.addChild(sprite);
    return sprite;
  }
  function pick(x: number, y: number) {
    for (let i = world.children.length - 1; i >= 0; i--) {
      const sprite = world.children[i];
      if (!(sprite instanceof Sprite) || sprite.texture.source !== source.source || !sprite.label || !sprite.visible) continue;
      sprite.toLocal({ x, y }, undefined, point);
      const frame = sprite.texture.frame;
      const u = point.x + sprite.anchor.x * frame.width;
      const v = point.y + sprite.anchor.y * frame.height;
      if (u < 0 || v < 0 || u >= frame.width || v >= frame.height) continue;
      if (mask[((v + frame.y) >> 1) * stride + ((u + frame.x) >> 1)] > 54) return sprite.label;
    }
    return null;
  }
  return { world, textures, add, addPane, pick, dispose() {
    world.destroy({ children: true });
    for (const texture of panes) texture.destroy(false);
    for (const texture of Object.values(textures)) texture.destroy(false);
  } };
}
