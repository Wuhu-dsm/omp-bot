/** 林沿鸟群取样风前缘，各自从栖点振翅、散开并重新落回林梢。 */
import { Container, Graphics, GraphicsContext } from 'pixi.js';
import { clamp } from '../hd-kit';
import type { Airflow, WindField } from './wind';

interface Bird {
  /** 共享逐帧翅形的独立绘图物件。 */ image: Graphics;
  /** 栖点横坐标。 */ roostX: number;
  /** 栖点纵坐标。 */ roostY: number;
  /** 起飞时刻。 */ launch: number;
  /** 起飞横坐标。 */ fromX: number;
  /** 起飞纵坐标。 */ fromY: number;
  /** 分散飞行方向。 */ direction: number;
  /** 振翅节拍及编队位置差。 */ variant: number;
  /** 远近对应的绘制尺寸。 */ scale: number;
}

function wingFrames(light: boolean): GraphicsContext[] {
  const feather = light ? 0x213c4a : 0xa7c8df;
  const edge = light ? 0x7990a1 : 0x658dad;
  return [-6.4, -4.1, -1.7, 0.8, 3.4, 5.2].map(y => new GraphicsContext()
    .moveTo(0, 0).bezierCurveTo(-3, -2, -7, y + 1, -12, y - 1)
    .quadraticCurveTo(-9, y + 3, -6, y + 2).quadraticCurveTo(-2, 2, 0, 2)
    .quadraticCurveTo(3, 1, 5.5, y - 0.6).quadraticCurveTo(9, y - 4, 11, y - 2.2)
    .quadraticCurveTo(6.3, y - 2.0, 4.5, y + 2).quadraticCurveTo(3, 2.5, 0, 3)
    .lineTo(-1.8, 4.7).lineTo(-1.8, 3).lineTo(-3.1, 3.9).closePath().fill(feather)
    .moveTo(-11, y - 0.8).quadraticCurveTo(-5, y + 0.4, 0, 1).stroke({ color: edge, width: 0.56, alpha: 0.78 }));
}

/** 绘制能被风吹惊或逐只点中的鸟群。 */
export function createFlock(light: boolean, random: () => number) {
  const container = new Container();
  const frames = wingFrames(light);
  const birds: Bird[] = Array.from({ length: 13 }, (_, i) => {
    const x = 566 + i * 15 + random() * 30;
    const y = 587 - i * 2.3 + random() * 28;
    const image = new Graphics(frames[0]);
    image.position.set(x, y);
    image.visible = false;
    container.addChild(image);
    return {
      image, roostX: x, roostY: y, fromX: x, fromY: y, launch: -Infinity, direction: 1,
      variant: random(), scale: 0.55 + random() * 0.45,
    };
  });
  const air: Airflow = { x: 0, y: 0 };

  function launch(bird: Bird, now: number, x: number, y: number, direction: number, reduced: boolean): void {
    bird.fromX = x;
    bird.fromY = y;
    bird.direction = direction || 1;
    bird.launch = now - (reduced ? 0.67 : 0);
  }

  return {
    container,
    draw(field: WindField, now: number, reduced: boolean, activity: number) {
      for (let i = 0; i < birds.length; i++) {
        const bird = birds[i];
        const { image, variant, scale } = bird;
        const duration = 3.0 + 1.1 * variant;
        let age = now - bird.launch;
        if (age >= duration) {
          field.sample(now, bird.roostX, bird.roostY, air);
          if (Math.hypot(air.x, air.y) > 0.135 - 0.036 * variant) {
            launch(bird, now, bird.roostX, bird.roostY, Math.sign(air.x), reduced);
            age = now - bird.launch;
          } else {
            image.visible = i < 3 && light;
            if (image.visible) {
              image.position.set(648 + i * 37 + Math.sin(now * 0.21 + i * 0.12) * 49, 338 + i * 19 + Math.sin(now * 0.63 + i) * 8);
              image.scale.set(scale * 0.61);
              image.rotation = -0.05;
              image.context = frames[reduced ? 1 : Math.round((Math.sin(now * 11 + i) + 1) * 2.5)];
              image.alpha = 0.35;
            }
            continue;
          }
        }
        const progress = age / duration;
        const travel = (58 + 42 * variant) * Math.sin(progress * Math.PI) + (164 + 57 * variant) * progress;
        const rise = (120 + 95 * variant) * Math.sin(Math.PI * Math.pow(progress, 0.62));
        image.visible = true;
        image.position.set(
          bird.fromX + bird.direction * travel,
          bird.fromY - rise * (0.66 + activity * 0.34) + Math.sin(age * 3 + i) * 9 * progress,
        );
        image.rotation = bird.direction * (-0.24 * (1 - progress * 2) + 0.1 * Math.sin(age * 2 + i));
        image.scale.set(bird.direction * scale, scale);
        const flap = Math.round((Math.sin(age * (16 + 6 * variant) + i) + 1) * 2.5);
        image.context = frames[reduced ? 1 : flap];
        image.alpha = clamp((1 - progress) * 4, 0, 1) * (0.46 + activity * 0.54);
      }
    },
    hit(x: number, y: number): number {
      for (let i = birds.length - 1; i >= 0; i--) {
        const image = birds[i].image;
        if (!image.visible || image.alpha < 0.2) continue;
        const rx = x - image.x;
        const ry = y - image.y;
        if (Math.abs(rx) > 13 || Math.abs(ry) > 10) continue;
        const c = Math.cos(image.rotation);
        const s = Math.sin(image.rotation);
        const localX = (c * rx + s * ry) / image.scale.x;
        const localY = (c * ry - s * rx) / image.scale.y;
        if (image.context.containsPoint({ x: localX, y: localY })) return i;
      }
      return -1;
    },
    startle(i: number, now: number, reduced: boolean) {
      const bird = birds[i];
      launch(bird, now, bird.image.x, bird.image.y, -bird.direction, reduced);
    },
    dispose() { for (const frame of frames) frame.destroy(); },
  };
}
