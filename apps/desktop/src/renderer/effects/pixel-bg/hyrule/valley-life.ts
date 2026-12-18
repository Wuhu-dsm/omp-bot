/** 水面反光顺流，花粉来自草坡、夜萤循各自领地，不跨地景撒通用粒子。 */
import { Container, Graphics, GraphicsContext, Sprite } from 'pixi.js';
import { clamp, type HdSharedTextures } from '../hd-kit';
import { meadowLine } from './meadow';
import type { Airflow, WindField } from './wind';

const CHANNEL = [
  [711, 427], [732, 431], [695, 443], [712, 451], [759, 456], [808, 469],
  [777, 480], [727, 485], [650, 490], [597, 501], [550, 514], [598, 526],
  [673, 535], [735, 546], [760, 561], [727, 575], [679, 588], [621, 601], [602, 617], [657, 635],
];
const DISTANCE = CHANNEL.reduce<number[]>((dist, point, i) => {
  dist.push(i ? dist[i - 1] + Math.hypot(point[0] - CHANNEL[i - 1][0], point[1] - CHANNEL[i - 1][1]) : 0);
  return dist;
}, []);
const CHANNEL_LENGTH = DISTANCE[DISTANCE.length - 1];

/** 用已画河道的流向控制冷暖碎光和岸内的局部涟漪。 */
export function createRiverLight(shared: HdSharedTextures, rng: () => number) {
  const light = shared.theme === 'light';
  const container = new Container();
  const wakes = Array.from({ length: 20 }, (_, i) => {
    const image = new Sprite(shared.glow);
    image.anchor.set(0.5);
    image.tint = light ? 0xa2f5e8 : 0x69d8fc;
    image.blendMode = 'add';
    container.addChild(image);
    return { image, offset: i / 20 + rng() * 0.02, variant: rng() };
  });
  const contour = new GraphicsContext().ellipse(0, 0, 15, 3.7)
    .stroke({ width: 1.15, color: light ? 0xc3fff1 : 0x66cfff });
  const rings = [new Graphics(contour), new Graphics(contour), new Graphics(contour)];
  container.addChild(...rings);
  let last = -Infinity;
  let rippleX = 0;
  let rippleY = 0;
  return {
    container,
    ripple(now: number, x: number, y: number) { last = now; rippleX = x; rippleY = y; },
    draw(now: number, reduced: boolean, activity: number) {
      for (const { image, offset, variant } of wakes) {
        const length = ((offset + (reduced ? 0 : now / 15)) % 1) * CHANNEL_LENGTH;
        let i = 1;
        while (DISTANCE[i] < length) i++;
        const a = CHANNEL[i - 1];
        const b = CHANNEL[i];
        const p = (length - DISTANCE[i - 1]) / (DISTANCE[i] - DISTANCE[i - 1]);
        const depth = 0.32 + length / CHANNEL_LENGTH * 0.9;
        image.position.set(a[0] + p * (b[0] - a[0]), a[1] + p * (b[1] - a[1]) + (variant - 0.5) * 11 * depth);
        image.rotation = Math.atan2(b[1] - a[1], b[0] - a[0]) * 0.22;
        image.setSize((12 + variant * 36) * depth, (1.2 + variant * 4.2) * depth);
        image.alpha = (light ? 0.25 : 0.67) * (0.34 + variant * 0.66) * activity;
      }
      const time = now - last;
      for (let i = 0; i < rings.length; i++) {
        const age = (reduced && time < 1.32 ? 0.5 : time) - i * 0.16;
        const ring = rings[i];
        ring.visible = age >= 0 && age < 0.98;
        if (!ring.visible) continue;
        const scale = Math.min(1, Math.max(0.28, (rippleY - 408) / 178));
        ring.position.set(rippleX + age * 6, rippleY + age * 2.5);
        ring.scale.set(scale * (0.42 + age * 1.34));
        ring.alpha = (1 - age) * 0.57 * activity;
      }
    },
    dispose() { contour.destroy(); },
  };
}

interface Seed {
  /** 叶状草籽或发光萤虫。 */ image: Sprite | Graphics;
  /** 所属草簇的横坐标。 */ x: number;
  /** 所属草簇的纵坐标。 */ y: number;
  /** 种子自身的相位。 */ offset: number;
  /** 发源时的风向。 */ direction: number;
  /** 最近一次被风带起的时刻。 */ launch: number;
}

/** 草籽只在风经过对应草簇后升起；夜里则是局部泛光的萤虫。 */
export function createMeadowLife(shared: HdSharedTextures, rng: () => number) {
  const light = shared.theme === 'light';
  const container = new Container();
  const husk = new GraphicsContext().moveTo(-3.1, 0).quadraticCurveTo(-1.1, -1.65, 2.1, -0.47)
    .quadraticCurveTo(0.87, 0.85, -3.1, 0).fill(0xf6da95)
    .moveTo(0.8, 0).lineTo(3.4, 0.45).stroke({ color: 0xb98e55, width: 0.52 });
  const count = light ? 45 : 33;
  const seeds: Seed[] = Array.from({ length: count }, (_, i) => {
    let image: Seed['image'];
    if (light) image = new Graphics(husk);
    else {
      const glow = new Sprite(shared.glow);
      glow.anchor.set(0.5);
      glow.tint = 0xe9df77;
      glow.blendMode = 'add';
      image = glow;
    }
    const x = 42 + 1196 * (i + rng() * 0.6) / count;
    const y = meadowLine(x) - 14 - rng() * 35;
    const offset = rng();
    container.addChild(image);
    return { image, x, y, offset, direction: 1, launch: -Infinity };
  });
  const air: Airflow = { x: 0, y: 0 };
  return {
    container,
    draw(field: WindField, now: number, reduced: boolean, activity: number) {
      for (const seed of seeds) {
        const { image, x, y, offset } = seed;
        const duration = 1.26 + offset * 0.86;
        let age = now - seed.launch;
        field.sample(now, x, y, air);
        if (age > duration + 0.45 && Math.hypot(air.x, air.y) > 0.16 + offset * 0.13) {
          seed.direction = Math.sign(air.x) || 1;
          seed.launch = now - (reduced ? 0.65 : 0);
          age = now - seed.launch;
        }
        if (light && age > duration) {
          image.visible = false;
          continue;
        }
        const t = reduced ? 0 : now;
        const glide = age < duration ? (1 - age / duration) * age * (85 + offset * 96) : 0;
        image.visible = true;
        image.position.set(
          x + glide * seed.direction + Math.sin(t * 1.8 + offset * 15) * (light ? 8 : 11),
          y - glide * 0.58 - Math.sin(t * 2 + offset * 9) * (light ? 3 : 8),
        );
        if (light) {
          image.scale.set(0.35 + offset * 0.63);
          image.alpha = clamp((1 - age / duration) * 1.8, 0, 1) * activity;
          image.rotation = seed.direction * 0.41 + Math.sin(t * 5 + offset * 11) * 0.85;
        } else {
          image.setSize(5 + offset * 9, 5 + offset * 9);
          const glow = Math.pow((Math.sin(t * (1.4 + offset) + offset * 36) + 1) * 0.5, 3);
          image.alpha = (0.17 + glow * 0.61) * activity;
        }
      }
    },
    dispose() { husk.destroy(); },
  };
}
