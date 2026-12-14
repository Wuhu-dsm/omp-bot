import { seededRandom } from "./canvas-loop.js";
import { piEdge, piSize, piX, piY, piZone } from "./pi-geometry.js";

interface Particle {
  /** 固定的归位横坐标。 */
  readonly bx: number;
  /** 固定的归位纵坐标。 */
  readonly by: number;
  /** 当前横坐标。 */
  x: number;
  /** 当前纵坐标。 */
  y: number;
  /** 阻尼弹簧的水平速度。 */
  vx: number;
  /** 阻尼弹簧的垂直速度。 */
  vy: number;
  /** 附着、半调消融或逸散决定漂移行为。 */
  readonly kind: "body" | "halftone" | "shed" | "ambient";
  /** 粒子闪烁前的基础透明度。 */
  readonly opacity: number;
  /** 斜向扫光经过粒子的相对位置。 */
  readonly diagonal: number;
  /** 按棱镜斜向位置选取的调色索引。 */
  readonly pigment: number;
  /** 未受高光增强时的粒子边长。 */
  readonly size: number;
  /** 相互独立的漂移与闪烁相位。 */
  readonly phase: number;
  /** 余弦漂移和闪烁的频率系数。 */
  readonly speed: number;
}

interface Pigment {
  /** 红色通道。 */
  readonly r: number;
  /** 绿色通道。 */
  readonly g: number;
  /** 蓝色通道。 */
  readonly b: number;
  /** 不受扫光时可直接使用的颜色。 */
  readonly css: string;
}

const paletteSteps = 256;

function makeParticle(
  bx: number,
  by: number,
  kind: Particle["kind"],
  opacity: number,
  diagonal: number,
  size: number,
  phase: number,
  speed: number,
): Particle {
  return {
    bx,
    by,
    x: bx,
    y: by,
    vx: 0,
    vy: 0,
    kind,
    opacity,
    diagonal,
    pigment: Math.round(diagonal * (paletteSteps - 1)),
    size,
    phase,
    speed,
  };
}

/** 固定种子生成贴附于几何体的 1450 颗粒子和 320 颗外逸微粒。 */
export function createPiParticles(): readonly Particle[] {
  const random = seededRandom(19608881);
  const particles: Particle[] = [];
  while (particles.length < 1450) {
    const nx = 0.08 + random() * 0.84;
    const ny = 0.08 + random() * 0.82;
    const zone = piZone(nx, ny);
    if (!zone) continue;
    const edge = piEdge(nx, ny);
    const fade = zone === "halftone" ? 1 - (ny - 0.56) / 0.24 : 1;
    if (zone === "halftone" ? random() > fade * 0.95 : !edge && random() > 0.34) continue;
    const opacity = zone === "halftone" ? 0.45 + fade * 0.55 : edge ? 0.92 : 0.52;
    const size = edge
      ? 1.15 + random() * 1.1
      : zone === "halftone"
        ? 1.45 + random() * 1.15
        : 0.85 + random() * 0.95;
    particles.push(
      makeParticle(
        piX + nx * piSize,
        piY + ny * piSize,
        zone,
        opacity,
        (nx + ny) / 2,
        size,
        random() * Math.PI * 2,
        0.5 + random() * 1.1,
      ),
    );
  }
  for (let i = 0; i < 320; i++) {
    const shed = i < 190;
    const nx = shed ? 0.22 + random() * 0.24 : 0.06 + random() * 0.88;
    const ny = shed ? 0.55 + random() * 0.36 : 0.08 + random() * 0.84;
    particles.push(
      makeParticle(
        piX + nx * piSize + (random() - 0.5) * 14,
        piY + ny * piSize + (random() - 0.5) * 14,
        shed ? "shed" : "ambient",
        shed ? 0.68 : 0.44,
        (nx + ny) / 2,
        0.75 + random() * 1.25,
        random() * Math.PI * 2,
        0.6 + random() * 1.3,
      ),
    );
  }
  return particles;
}

/** 按材质预取粒子底色，只有扫光照亮的粒子需要在绘制时改变颜色。 */
export function createPiPalette(light: boolean): readonly Pigment[] {
  return Array.from({ length: paletteSteps }, (_, index) => {
    const f = (index / (paletteSteps - 1)) * 2;
    const r = f < 1 ? 248 - 101 * f : 147 * (2 - f);
    const g = f < 1 ? 79 + 19 * f : 98 + ((light ? 204 : 219) - 98) * (f - 1);
    const b = f < 1 ? 204 + 40 * f : 244 + ((light ? 218 : 228) - 244) * (f - 1);
    return { r, g, b, css: `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})` };
  });
}

function updateParticle(
  pt: Particle,
  time: number,
  moving: boolean,
  mouseX: number,
  mouseY: number,
) {
  const angle = time * pt.speed + pt.phase;
  let dx: number;
  let dy: number;
  switch (pt.kind) {
    case "ambient":
      dx = Math.sin(angle) * 10.5;
      dy = Math.cos(angle) * 8;
      break;
    case "shed":
      dx = Math.sin(angle) * 6.5;
      dy = ((time * 14 * pt.speed + pt.phase * 9) % 28) - 6;
      break;
    case "halftone":
      dx = Math.sin(time * 1.4 + pt.phase) * 1.8;
      dy = Math.cos(time * 1.6 + pt.phase) * 1.4;
      break;
    default:
      dx = Math.sin(time * 1.1 + pt.phase) * 0.55;
      dy = 0;
  }
  const tx = pt.bx + dx;
  const ty = pt.by + dy;
  if (!moving) {
    pt.x = tx;
    pt.y = ty;
    pt.vx = 0;
    pt.vy = 0;
    return;
  }
  dx = pt.x - mouseX;
  dy = pt.y - mouseY;
  const distanceSquared = dx * dx + dy * dy;
  if (distanceSquared < 3600 && distanceSquared > 0.1) {
    const distance = Math.sqrt(distanceSquared);
    const force = ((1 - distance / 60) * 2.4) / distance;
    pt.vx += dx * force;
    pt.vy += dy * force;
  }
  pt.vx = (pt.vx + (tx - pt.x) * 0.14) * 0.78;
  pt.vy = (pt.vy + (ty - pt.y) * 0.14) * 0.78;
  pt.x += pt.vx;
  pt.y += pt.vy;
}

/** 将粒子与镜面用到的同一帧主体合成到离屏画布。 */
export function drawPiParticles(
  ctx: CanvasRenderingContext2D,
  particles: readonly Particle[],
  palette: readonly Pigment[],
  time: number,
  moving: boolean,
  shine: number,
  mouseX: number,
  mouseY: number,
) {
  for (const pt of particles) {
    updateParticle(pt, time, moving, mouseX, mouseY);
    const hit = Math.max(0, 1 - Math.abs(pt.diagonal - shine) / 0.18);
    // 归一化的斜向位置只会索引已预填充的 256 个色阶。
    const { r, g, b, css } = palette[pt.pigment] as Pigment;
    const boost = hit * 0.75;
    ctx.fillStyle =
      boost > 0
        ? `rgb(${Math.round(r + (255 - r) * boost)},${Math.round(g + (255 - g) * boost)},${Math.round(b + (255 - b) * boost)})`
        : css;
    ctx.globalAlpha = pt.opacity * (0.62 + 0.38 * Math.sin(time * 2.6 * pt.speed + pt.phase));
    const size = pt.size * (1 + hit * 0.45);
    ctx.fillRect(pt.x - size / 2, pt.y - size / 2, size, size);
  }
}
