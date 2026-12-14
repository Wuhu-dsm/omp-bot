import { piHeight, piHorizon, piSize, piWidth, piX, piY } from "./pi-geometry.js";

type Stop = readonly [offset: number, color: string];

function withStops(gradient: CanvasGradient, stops: readonly Stop[]) {
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
}

/** 构建静态材质光场，只有激光扫光随帧移动。 */
export function createPiMaterial(
  off: CanvasRenderingContext2D,
  ctx: CanvasRenderingContext2D,
  light: boolean,
): PiMaterial {
  const glow = (x: number, y: number, radius: number) =>
    off.createRadialGradient(
      piX + piSize * x,
      piY + piSize * y,
      6,
      piX + piSize * x,
      piY + piSize * y,
      radius,
    );
  return {
    leftGlow: withStops(
      glow(0.34, 0.38, 86),
      light
        ? [
            [0, "#7c3aed38"],
            [0.55, "#4f46e514"],
            [1, "#ffffff00"],
          ]
        : [
            [0, "#f84fcc57"],
            [0.5, "#9362f424"],
            [1, "#00000000"],
          ],
    ),
    rightGlow: withStops(
      glow(0.72, 0.62, 82),
      light
        ? [
            [0, "#0284c733"],
            [1, "#ffffff00"],
          ]
        : [
            [0, "#00dbe452"],
            [1, "#00000000"],
          ],
    ),
    body: withStops(off.createLinearGradient(piX, piY, piX + piSize, piY + piSize), [
      [0, "#f84fcceb"],
      [0.48, "#9362f4e6"],
      [1, light ? "#00ccdaf0" : "#00dbe4f2"],
    ]),
    blade: [
      [0, "#ffffff00"],
      [0.45, "#ffffff2e"],
      [0.5, light ? "#ffffffe0" : "#ffffffc7"],
      [0.56, "#ffffff29"],
      [1, "#ffffff00"],
    ],
    rim: withStops(
      off.createLinearGradient(piX, piY, piX + piSize, piY + piSize),
      light
        ? [
            [0, "#ffffffd9"],
            [0.5, "#c7d2feb8"],
            [1, "#bae6fdf2"],
          ]
        : [
            [0, "#ffc4f4eb"],
            [0.5, "#ffffffa6"],
            [1, "#aafcfff5"],
          ],
    ),
    pool: withStops(
      ctx.createRadialGradient(0, 0, 6, 0, 0, 155),
      light
        ? [
            [0, "#9362f438"],
            [0.45, "#f84fcc21"],
            [0.75, "#00ccda1a"],
            [1, "#ffffff00"],
          ]
        : [
            [0, "#9362f470"],
            [0.45, "#00dbe438"],
            [0.75, "#f84fcc1f"],
            [1, "#00000000"],
          ],
    ),
    horizon: withStops(
      ctx.createLinearGradient(piWidth * 0.16, piHorizon, piWidth * 0.84, piHorizon),
      light
        ? [
            [0, "#4f46e500"],
            [0.28, "#4f46e53d"],
            [0.5, "#0284c77a"],
            [0.72, "#7c3aed3d"],
            [1, "#0284c700"],
          ]
        : [
            [0, "#f84fcc00"],
            [0.28, "#f84fcc61"],
            [0.5, "#00dbe4b8"],
            [0.72, "#9362f461"],
            [1, "#00dbe400"],
          ],
    ),
  };
}

/** 复用两种主题各自的渐变，绘制主体的体积晕、斜切玻璃、芯片纹与菲涅尔描边。 */
export function drawPiBody(
  ctx: CanvasRenderingContext2D,
  path: Path2D,
  material: PiMaterial,
  light: boolean,
  shine: number,
) {
  ctx.fillStyle = material.leftGlow;
  ctx.fillRect(piX - 60, piY - 30, piSize + 120, piSize + 60);
  ctx.fillStyle = material.rightGlow;
  ctx.fillRect(piX - 40, piY - 20, piSize + 100, piSize + 60);
  ctx.fillStyle = material.body;
  ctx.fill(path);

  ctx.save();
  ctx.clip(path);
  ctx.fillStyle = light ? "#ffffff24" : "#05050a29";
  for (let y = piY; y < piY + piSize; y += 3.5) ctx.fillRect(piX, y, piSize, 1);
  const bladeX = piX + (shine - 0.1) * piSize * 1.45;
  ctx.fillStyle = withStops(
    ctx.createLinearGradient(bladeX - 42, piY, bladeX + 42, piY + piSize),
    material.blade,
  );
  ctx.fillRect(piX - 20, piY - 10, piSize + 40, piSize + 20);
  ctx.restore();
  ctx.lineWidth = 1.35;
  ctx.strokeStyle = material.rim;
  ctx.stroke(path);
}

/** 合成底部焦散池、逐行偏移的倒影、细光丝和同一帧清晰主体。 */
export function composePi(
  ctx: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  material: PiMaterial,
  time: number,
  light: boolean,
) {
  ctx.clearRect(0, 0, piWidth, piHeight);
  ctx.save();
  ctx.translate(piWidth / 2, piHorizon + 4);
  ctx.scale(1, 0.22);
  ctx.fillStyle = material.pool;
  ctx.beginPath();
  ctx.arc(0, 0, 155, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const reflectionHeight = piHeight - piHorizon - 6;
  const slice = 2.5;
  const pixelsPerY = source.height / piHeight;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, piHorizon, piWidth, reflectionHeight);
  ctx.clip();
  for (let y = 0; y < reflectionHeight; y += slice) {
    const progress = y / reflectionHeight;
    const alpha = (1 - progress) ** 1.85 * (light ? 0.34 : 0.46);
    if (alpha <= 0.01) break;
    const ripple = Math.sin(y * 0.22 - time * 2.4) * (0.6 + progress * 4.2);
    ctx.globalAlpha = alpha;
    ctx.drawImage(
      source,
      0,
      (piHorizon - y * 1.12) * pixelsPerY,
      source.width,
      slice * pixelsPerY,
      ripple,
      piHorizon + y,
      piWidth,
      slice + 0.5,
    );
  }
  ctx.restore();
  ctx.fillStyle = material.horizon;
  ctx.fillRect(piWidth * 0.16, piHorizon - 0.5, piWidth * 0.68, 1);
  ctx.drawImage(source, 0, 0, piWidth, piHeight);
}

interface PiMaterial {
  /** 左侧体积晕的品红／靛紫光。 */
  readonly leftGlow: CanvasGradient;
  /** 右侧体积晕的冷青光。 */
  readonly rightGlow: CanvasGradient;
  /** 紫、洋红和青构成的玻璃切面。 */
  readonly body: CanvasGradient;
  /** 掠过主体的动态高光色阶。 */
  readonly blade: readonly Stop[];
  /** 随棱镜位置改变色彩的边缘高光。 */
  readonly rim: CanvasGradient;
  /** 贴地的湿镜焦散光池。 */
  readonly pool: CanvasGradient;
  /** 划分反射面的一像素棱镜线。 */
  readonly horizon: CanvasGradient;
}
