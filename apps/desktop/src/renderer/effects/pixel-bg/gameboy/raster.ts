/** LCD 世界使用与批准美术一致的四阶色和物理点阵。 */
export const WORLD_WIDTH = 427;
export const WORLD_HEIGHT = 274;

/** 两套原色由对应的反射屏、背光屏图集定义，由暗到亮。 */
export const LCD = {
  light: [0x233928, 0x596c36, 0x9bac5b, 0xe5e9a4],
  dark: [0x051b19, 0x104937, 0x53af6b, 0xc1fa9c],
} as const;

const BAYER_4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;

/** 将亮度分配给相邻的两阶硬色；阈值锁在世界点阵，不随光束浮动。 */
export function lcdTone(lightness: number, x: number, y: number): 0 | 1 | 2 | 3 {
  const threshold = (BAYER_4[((y & 3) << 2) + (x & 3)] + 0.5) / 16;
  return Math.max(0, Math.min(3, Math.floor(lightness * 3 + threshold))) as 0 | 1 | 2 | 3;
}

/** 点阵相机的尺幅由物理像素决定；窄窗裁切左侧，保留主矿带和中继站。 */
export function cameraFor(w: number, h: number, dpr: number) {
  const width = Math.round(w * dpr);
  const height = Math.round(h * dpr);
  const scale = Math.max(1, Math.min(Math.floor(width / 278),
    Math.round(Math.max(width / WORLD_WIDTH, height / WORLD_HEIGHT))));
  const gapX = width - WORLD_WIDTH * scale;
  const gapY = height - WORLD_HEIGHT * scale;
  const bias = gapX < -48 * scale ? 0.9 : 0.5;
  return {
    unit: scale / dpr,
    x: Math.floor(gapX * bias + .5) / dpr,
    y: Math.floor(gapY * .24 + .5) / dpr,
  };
}
