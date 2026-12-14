/** 定稿画布的逻辑宽度。 */
export const piWidth = 540;
/** 定稿画布的逻辑高度。 */
export const piHeight = 264;
/** π 主体在逻辑坐标中的大小。 */
export const piSize = 166;
/** 主体左缘，含斜切余量。 */
export const piX = (piWidth - piSize) / 2;
/** 主体上缘，含光晕留白。 */
export const piY = 16;
/** 地平线贴在完整右腿底端稍下方。 */
export const piHorizon = piY + piSize * 0.905;

function slant(y: number) {
  return (0.5 - y) * 0.08;
}

/** 测试归一化点是否在不对称 π 内，左腿下部为独立半调区。 */
export function piZone(nx: number, ny: number): "body" | "halftone" | undefined {
  const x = nx - slant(ny);
  if (ny >= 0.1 && ny <= 0.255 && x >= 0.1 && x <= 0.9) return "body";
  if (ny > 0.255 && ny <= 0.88 && x >= 0.58 && x <= 0.745) return "body";
  if (ny > 0.255 && ny <= 0.8 && x >= 0.255 && x <= 0.42) {
    return ny <= 0.56 ? "body" : "halftone";
  }
}

/** 粒子沿斜切外轮廓加密，让高光边缘更锐利。 */
export function piEdge(x: number, y: number): boolean {
  const eps = 0.015;
  return !piZone(x + eps, y) || !piZone(x - eps, y) || !piZone(x, y + eps) || !piZone(x, y - eps);
}

/** 实体轮廓；左腿下部留给粒子消融，不填充实体。 */
export function createPiPath(): Path2D {
  const points = [
    [0.9, 0.1],
    [0.9, 0.255],
    [0.745, 0.255],
    [0.745, 0.88],
    [0.58, 0.88],
    [0.58, 0.255],
    [0.42, 0.255],
    [0.42, 0.58],
    [0.255, 0.58],
    [0.255, 0.255],
    [0.1, 0.255],
  ] as const;
  const path = new Path2D();
  path.moveTo(piX + (0.1 + slant(0.1)) * piSize, piY + 0.1 * piSize);
  for (const [x, y] of points) {
    path.lineTo(piX + (x + slant(y)) * piSize, piY + y * piSize);
  }
  path.closePath();
  return path;
}
