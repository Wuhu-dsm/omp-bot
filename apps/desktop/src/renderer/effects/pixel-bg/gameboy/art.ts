/** 分层图集将星空补全，不给已离开原位的物件留下底图重影。 */
import { Rectangle, Sprite, Texture } from 'pixi.js';
import type { HdSharedTextures } from '../hd-kit';

// 图集矩形（u/v/w/h）与场景原点（x/y）共用整数点阵。
const FRAMES = {
  sky: [1, 1, 427, 274, 0, 0],
  planet: [430, 1, 257, 227, 0, 0],
  moon: [689, 1, 28, 29, 202, 111],
  station: [719, 1, 163, 115, 264, 37],
  leftRidge: [884, 1, 78, 64, 0, 210],
  floor: [67, 277, 380, 53, 47, 221],
  rightRidge: [449, 277, 109, 76, 318, 198],
  leftCrag: [1, 277, 64, 27, 0, 247],
  rightCrag: [560, 277, 52, 23, 375, 251],
  ore0: [614, 277, 14, 8, 328, 217],
  ore1: [630, 277, 19, 14, 343, 224],
  ore2: [651, 277, 24, 20, 369, 185],
  ore3: [677, 277, 7, 5, 414, 180],
  ore4: [686, 277, 34, 17, 293, 244],
  ore5: [722, 277, 15, 9, 260, 251],
  ore6: [739, 277, 13, 8, 104, 237],
  ore7: [754, 277, 13, 10, 84, 243],
  ore8: [769, 277, 7, 5, 73, 236],
  ore9: [778, 277, 11, 6, 116, 252],
  ore10: [791, 277, 9, 5, 160, 261],
  probe: [802, 277, 20, 12, 0, 0],
} as const;

/** 带有图集像素轮廓的独立场景物件。 */
export interface PixelBody {
  /** 物件命中标识，与图集帧一一对应。 */ key: keyof typeof FRAMES;
  /** 当前帧精灵。 */ sprite: Sprite;
  /** 场景初始横坐标。 */ x: number;
  /** 场景初始纵坐标。 */ y: number;
  /** 图集帧宽度。 */ w: number;
  /** 图集帧高度。 */ h: number;
  /** 图集帧在每行中的像素地址。 */ alphaOffset: number;
}

/** 加载与主题匹配的离线四阶图，记录和渲染完全一致的可见像素。 */
export async function loadArt(shared: HdSharedTextures) {
  const url = shared.theme === 'light'
    ? new URL('./atlas-light.png', import.meta.url).href
    : new URL('./atlas-dark.png', import.meta.url).href;
  const atlas = await shared.load(url, true);
  const resource = atlas.source.resource as HTMLImageElement;
  const canvas = document.createElement('canvas');
  canvas.width = resource.naturalWidth;
  canvas.height = resource.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(resource, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const stride = canvas.width;
  // 只保留命中所需的位图；纹理继续由原有贴图池管理。
  const opaque = new Uint8Array(Math.ceil(stride * canvas.height / 8));
  for (let i = 0; i < stride * canvas.height; i++) {
    if (pixels[4 * i + 3]) opaque[i >> 3] |= 1 << (i & 7);
  }

  const bodies = {} as Record<PixelBody['key'], PixelBody>;
  for (const key of Object.keys(FRAMES) as PixelBody['key'][]) {
    const [u, v, w, h, x, y] = FRAMES[key];
    const texture = new Texture({ source: atlas.source, frame: new Rectangle(u, v, w, h) });
    const sprite = new Sprite(texture);
    sprite.position.set(x, y);
    bodies[key] = { key, sprite, x, y, w, h, alphaOffset: v * stride + u };
  }

  return {
    bodies,
    hit(body: PixelBody, worldX: number, worldY: number): boolean {
      const x = Math.floor(worldX - body.sprite.x);
      const y = Math.floor(worldY - body.sprite.y);
      if (x < 0 || y < 0 || x >= body.w || y >= body.h) return false;
      const i = body.alphaOffset + y * stride + x;
      return (opaque[i >> 3] & (1 << (i & 7))) !== 0;
    },
    dispose(): void {
      for (const body of Object.values(bodies)) body.sprite.texture.destroy(false);
    },
  };
}
