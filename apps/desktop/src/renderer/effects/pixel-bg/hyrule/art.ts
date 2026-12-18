/** 云、障碍物、草冠、河水及火源使用各自的原画图层，图集仅负责存放。 */
import { Rectangle, Sprite, Texture } from 'pixi.js';
import type { HdSharedTextures } from '../hd-kit';

/** 批准原画的坐标宽高。 */
export const WIDTH = 1280;
export const HEIGHT = 820;

// 前两列是图集坐标，后四列为场景中的原始矩形。
const FRAMES = {
  grass: [0, 0, 0, 548, 1280, 272],
  west: [0, 276, 0, 0, 545, 260],
  east: [550, 276, 834, 0, 446, 300],
  bank: [1000, 276, 438, 109, 438, 187],
  tree: [1440, 0, 0, 0, 132, 583],
  river: [0, 584, 518, 401, 343, 264],
  ledge: [348, 584, 0, 669, 568, 151],
  bridge: [921, 584, 70, 370, 326, 136],
  tower: [1252, 584, 984, 190, 88, 211],
  stone0: [1345, 584, 224, 215, 154, 150],
  stone1: [1350, 744, 448, 316, 66, 75],
  stone2: [1420, 744, 756, 293, 81, 84],
  stone3: [1506, 584, 398, 350, 30, 48],
  stone4: [1540, 584, 705, 343, 33, 48],
  camp: [348, 740, 347, 653, 194, 82],
  flame: [550, 740, 413, 598, 70, 93],
  smoke: [625, 740, 432, 480, 72, 115],
} as const;

/** 可单独摆放的原画部件。 */
export type Part = keyof typeof FRAMES;

function makeSilhouette(texture: Texture) {
  // 一次读取四分之一分辨率的透明度，之后命中不读 GPU 或 DOM。
  const canvas = document.createElement('canvas');
  const width = canvas.width = Math.ceil(texture.width / 2);
  const height = canvas.height = Math.ceil(texture.height / 2);
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(texture.source.resource as CanvasImageSource, 0, 0, width, height);
  const rgba = context.getImageData(0, 0, width, height).data;
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
  return (x: number, y: number) => {
    const column = Math.floor(x / 2);
    const row = Math.floor(y / 2);
    return column >= 0 && column < width && row >= 0 && row < height ? alpha[row * width + column] : 0;
  };
}

/** 原画基础图层、裁片及对应可见轮廓。 */
export interface HyruleArt {
  /** 补画后的天空底。 */ sky: Texture;
  /** 去除独立物件后的谷地和坡面。 */ valley: Texture;
  /** 创建位于原画坐标的独立精灵。 */ sprite(name: Part): Sprite;
  /** 获取图集裁片，供草冠网格重用。 */ textureFor(name: Part): Texture;
  /** 按裁片内局部坐标查询可见像素。 */ hasPixel(name: Part, x: number, y: number, threshold?: number): boolean;
  /** 按世界坐标查询天空前方的地形。 */ isLand(x: number, y: number): boolean;
  /** 释放裁片，不销毁共享图集底层。 */ dispose(): void;
}

/** 只载入当前昼夜的原画；裁片共享图集底层显存。 */
export async function loadHyruleArt(shared: HdSharedTextures): Promise<HyruleArt> {
  const light = shared.theme === 'light';
  const [painting, sky, valley] = await Promise.all(light ? [
    shared.load(new URL('./light-atlas.webp', import.meta.url).href),
    shared.load(new URL('./light-sky.webp', import.meta.url).href),
    shared.load(new URL('./light-valley.webp', import.meta.url).href),
  ] : [
    shared.load(new URL('./dark-atlas.webp', import.meta.url).href),
    shared.load(new URL('./dark-sky.webp', import.meta.url).href),
    shared.load(new URL('./dark-valley.webp', import.meta.url).href),
  ]);
  const atlasAlpha = makeSilhouette(painting);
  const landAlpha = makeSilhouette(valley);
  const cuts = new Map<Part, Texture>();

  function textureFor(name: Part): Texture {
    const [u, v, , , w, h] = FRAMES[name];
    let texture = cuts.get(name);
    if (!texture) {
      texture = new Texture({ source: painting.source, frame: new Rectangle(u, v, w, h) });
      cuts.set(name, texture);
    }
    return texture;
  }

  function sprite(name: Part): Sprite {
    const [, , x, y] = FRAMES[name];
    const image = new Sprite(textureFor(name));
    image.position.set(x, y);
    return image;
  }

  function hasPixel(name: Part, x: number, y: number, threshold = 65): boolean {
    const [u, v, , , w, h] = FRAMES[name];
    return x >= 0 && y >= 0 && x < w && y < h && atlasAlpha(x + u, y + v) > threshold;
  }

  return {
    sky, valley, sprite, hasPixel, textureFor,
    isLand(x: number, y: number) { return landAlpha(x, y) > 160; },
    dispose() { for (const texture of cuts.values()) texture.destroy(); },
  };
}
