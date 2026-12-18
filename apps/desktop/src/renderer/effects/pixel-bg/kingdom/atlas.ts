import { Rectangle, Sprite, Texture } from 'pixi.js';

/** 独立实体在当前图集帧中的原始图素区域。 */
interface PixelFrame {
  /** 共享源上的横坐标。 */ readonly x: number;
  /** 共享源上的纵坐标。 */ readonly y: number;
  /** 当前瓦片的宽度。 */ readonly w: number;
  /** 当前瓦片的高度。 */ readonly h: number;
  /** 只拥有帧引用，不拥有图集源。 */ readonly texture: Texture;
}

/** CPU 读取一次图集蒙版；不会把透明外框当成点按目标。 */
export class PostalAtlas {
  private readonly alpha: Uint8Array;
  private readonly stride: number;
  private readonly frames: Texture[] = [];

  /** 从已解码的共享图集读取原始图素。 */
  constructor(private readonly source: Texture) {
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(source.source.resource as HTMLImageElement, 0, 0);
    const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
    this.alpha = new Uint8Array(canvas.width * canvas.height);
    for (let i = 0; i < this.alpha.length; i++) this.alpha[i] = rgba[i * 4 + 3]!;
    this.stride = canvas.width;
  }

  /** 以原始图素定义连续帧，显示和命中不重复计算矩形。 */
  strip(x: number, y: number, w: number, h: number, count = 1, cols = count, dx = w): PixelFrame[] {
    return Array.from({ length: count }, (_, n) => {
      const sx = x + n % cols * dx;
      const sy = y + Math.floor(n / cols) * h;
      const texture = new Texture({ source: this.source.source, frame: new Rectangle(sx, sy, w, h) });
      this.frames.push(texture);
      return { x: sx, y: sy, w, h, texture };
    });
  }

  /** 检查可见轮廓上的原始图素。 */
  opaque(frame: PixelFrame, x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= frame.w || y >= frame.h) return false;
    return this.alpha[(frame.y + y) * this.stride + frame.x + x]! >= 128;
  }

  /** 图集源由加载批次回收；场景只释放视图。 */
  dispose(): void { for (const frame of this.frames) frame.destroy(); }
}

/** 逐帧物件和命中共享一个显示实体，也支持同一瓦片在多处使用。 */
export class PostalSprite {
  /** 可放入场景树的点阵精灵。 */
  readonly sprite: Sprite;
  private index = 0;

  /** 创建定位在世界图素上的独立物件。 */
  constructor(
    private readonly atlas: PostalAtlas,
    private readonly frames: readonly PixelFrame[],
    x: number,
    y: number,
    /** 指针命中可见图素时返回的物件标识。 */
    readonly target: string | null = null,
  ) {
    this.sprite = new Sprite(frames[0]!.texture);
    this.sprite.position.set(x, y);
  }

  /** 更换事先离线栅格化的轮廓，而不是在 GPU 中旋转低分辨率图素。 */
  pose(index: number): void {
    if (this.index === index) return;
    this.index = index;
    this.sprite.texture = this.frames[index]!.texture;
  }

  /** 按当前帧、当前位置和显隐顺序命中。 */
  hit(x: number, y: number): boolean {
    return this.sprite.visible && this.atlas.opaque(this.frames[this.index]!, x - this.sprite.x, y - this.sprite.y);
  }
}
