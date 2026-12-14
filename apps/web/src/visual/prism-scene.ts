/** 弧心在屏幕外右下方；以参考点锚定欢迎和对话两种构图。 */
export class PrismArc {
  /** 弧心的缓冲区横坐标。 */
  x = 0;
  /** 弧心的缓冲区纵坐标。 */
  y = 0;
  /** 弧线半径。 */
  radius = 0;
  /** 相对于 1920×1080 定稿的屏幕缩放。 */
  scale = 1;

  /** 将两个着色通道和 2D 回退对齐到同一条弧线。 */
  update(width: number, height: number, welcome: boolean, pointerX: number, pointerY: number) {
    this.scale = Math.min(1.85, Math.max(0.55, Math.sqrt((width * height) / (1920 * 1080))));
    this.x = width * (welcome ? 1.18 : 1.24) + (740 + (pointerX - 0.5) * 26) * this.scale;
    this.y = height * (welcome ? 1.38 : 1.44) + (1060 + (pointerY - 0.5) * 18) * this.scale;
    this.radius = Math.hypot(
      this.x - width * (welcome ? 0.58 : 0.64),
      this.y - height * (welcome ? 0.68 : 0.72),
    );
  }
}

/** 暗色场景的渲染后端：GPU 动画或低开销静态像素弧。 */
export interface PrismRenderer {
  /** 只有 GPU 后端需要连续帧。 */
  readonly animated: boolean;
  /** 以当前构图和视差绘制；后端仅在像素尺寸变更时调整缓冲区。 */
  draw(
    width: number,
    height: number,
    arc: PrismArc,
    time: number,
    dpr: number,
    welcome: boolean,
  ): void;
  /** 释放上下文资源与缓冲区。 */
  dispose(): void;
}
