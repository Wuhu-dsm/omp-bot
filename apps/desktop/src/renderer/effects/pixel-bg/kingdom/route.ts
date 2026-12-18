/** 邮路按画面里的落脚点计时，信使、邮章与风车共用一条因果链。 */
export const POSTAL_ROUTE = {
  /** 信使在桥上的起跑点。 */ startX: 135,
  /** 桥面高度。 */ groundY: 230,
  /** 齿轮的横向轴心。 */ gearX: 166,
  /** 齿轮的纵向轴心。 */ gearY: 224,
  /** 第一阶落点的横坐标。 */ firstX: 211,
  /** 第一阶跳台的高度。 */ firstY: 215,
  /** 第二阶落点的横坐标。 */ lastX: 278,
  /** 第二阶跳台的高度。 */ lastY: 197,
  /** 待拾取邮章的横坐标。 */ stampX: 278,
  /** 待拾取邮章的纵坐标。 */ stampY: 180,
  /** 风车收章处的横坐标。 */ millX: 365,
  /** 风车收章处的纵坐标。 */ millY: 113,
} as const;

const DELIVERY_END = 1.96;

/** 蓄力、两次起落与邮章传递的世界坐标。 */
export class PostalDelivery {
  private time = -1;
  /** 当前脚底中心的横坐标。 */
  x: number = POSTAL_ROUTE.startX;
  /** 当前脚底中心的纵坐标。 */
  y: number = POSTAL_ROUTE.groundY;
  /** 显示的邮章横坐标。 */
  stampX: number = POSTAL_ROUTE.stampX;
  /** 显示的邮章纵坐标。 */
  stampY: number = POSTAL_ROUTE.stampY;
  /** 当前动作阶段。 */
  phase: 'idle' | 'charge' | 'jump' | 'land' | 'stamp' | 'lit' = 'idle';

  /** 只在空闲或前一轮已完成时重新投递；减少动态直接留下结果。 */
  start(reduced: boolean): void {
    if (this.phase !== 'idle' && this.phase !== 'lit') return;
    this.time = 0;
    this.update(0, reduced);
  }

  /** 按连续秒数推进；中途开启减少动态时完成当前投递。 */
  update(dt: number, reduced: boolean): void {
    if (this.time < 0 || this.time >= DELIVERY_END) return;
    const t = this.time = reduced ? DELIVERY_END : Math.min(DELIVERY_END, this.time + dt);
    const p = POSTAL_ROUTE;
    this.stampX = p.stampX;
    this.stampY = p.stampY;
    if (t < 0.24) {
      this.phase = 'charge';
      this.x = p.startX;
      this.y = p.groundY + 2;
    } else if (t < 0.72) {
      this.jump((t - 0.24) / 0.48, p.startX, p.groundY, p.firstX, p.firstY, 26);
    } else if (t < 0.85) {
      this.phase = 'land';
      this.x = p.firstX;
      this.y = p.firstY;
    } else if (t < 1.33) {
      this.jump((t - 0.85) / 0.48, p.firstX, p.firstY, p.lastX, p.lastY, 29);
    } else {
      this.x = p.lastX;
      this.y = p.lastY;
      if (t < 1.47) {
        this.phase = 'land';
        this.stampY = this.y - 14;
      } else {
        this.phase = t < DELIVERY_END ? 'stamp' : 'lit';
        const f = this.phase === 'lit' ? 1 : (t - 1.47) / (DELIVERY_END - 1.47);
        this.stampX = Math.round(p.stampX + (p.millX - p.stampX) * f);
        this.stampY = Math.round(this.y - 14 + (p.millY - this.y + 14) * f - 28 * f * (1 - f));
      }
    }
  }

  private jump(f: number, fromX: number, fromY: number, toX: number, toY: number, lift: number): void {
    this.phase = 'jump';
    this.x = Math.round(fromX + (toX - fromX) * f);
    this.y = Math.round(fromY + (toY - fromY) * f - 4 * lift * f * (1 - f));
  }
}

/** 可见裁切与指针反算共用物理像素原点；不按 CSS 宽高拉伸邮路。 */
export class PostalViewport {
  private dpr = 1;
  private pan = 0;
  private nativeScale = 3;
  private left = 0;
  private top = 0;
  /** 在 Pixi 逻辑坐标中每个美术像素占据的尺寸。 */
  get scale(): number { return this.nativeScale / this.dpr; }
  /** 画布左沿的 CSS 坐标。 */
  get x(): number { return this.left / this.dpr; }
  /** 画布顶沿的 CSS 坐标。 */
  get y(): number { return this.top / this.dpr; }

  /** 取覆盖屏幕的最小整数放大倍数，窄屏优先保留邮路与水面。 */
  resize(w: number, h: number, dpr: number, exploring: boolean): void {
    this.dpr = dpr;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    this.nativeScale = Math.max(1, Math.ceil(Math.max(pw / 427, ph / 274)));
    const cropX = pw - 427 * this.nativeScale;
    const cropY = ph - 274 * this.nativeScale;
    const home = cropX * (w < 680 ? 0.34 : 0.5);
    this.pan = exploring ? Math.min(-home, Math.max(cropX - home, this.pan)) : 0;
    this.left = Math.round(home + this.pan);
    this.top = Math.round(cropY * (cropY < -this.nativeScale * 8 ? 0.98 : 0.5));
  }

  /** 仅探索时调用；由下次视口布局限制在真实绘景内。 */
  drag(cssDx: number): void { this.pan += cssDx * this.dpr; }
  /** 使用实际光栅化的原点反查场景图素。 */
  worldX(cssX: number): number { return Math.floor((cssX * this.dpr - this.left) / this.nativeScale); }
  /** 使用实际光栅化的原点反查场景图素。 */
  worldY(cssY: number): number { return Math.floor((cssY * this.dpr - this.top) / this.nativeScale); }
}
