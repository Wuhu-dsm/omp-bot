/** 海湾的局部场：水纹被堤岸裁断，云层、枝叶、航标、飞行物各有独立时钟。 */
import { Graphics, Sprite } from 'pixi.js';
import { clamp, makeRng, type HdSharedTextures } from '../hd-kit';
import type { Art } from './atlas';
import type { Traffic } from './traffic';

const { sin, cos, exp, PI } = Math;

/** 先建立空气层，随后再加建筑和车辆，按真实遮挡顺序拾取。 */
export function airspace({ add }: Art) {
  const sky = add('sky', 0, 0);
  sky.width = 3010;
  sky.height = 810;
  const clouds = Array.from({ length: 5 }, (_, i) => {
    const cloud = add('cloud', 0, 604 + 64 * sin(2 * i), `cloud${i}`);
    cloud.scale.set(.85 + i * .11, .47 + i * .05);
    return cloud;
  });
  const helicopter = add('air', 0, 0);
  helicopter.anchor.set(.5);
  helicopter.scale.set(.41);
  const birds = Array.from({ length: 7 }, (_, i) => {
    const wing = add('gull', 0, 0, `gull${i}`);
    wing.anchor.set(.5);
    return wing;
  });
  let scatter = 0, dive = 0, first = 0;
  return {
    disturb(key: string) {
      if (key === 'air') dive = 1;
      else if (key.startsWith('gull')) { scatter = 1; first = Number(key.slice(4)); }
    },
    draw(t: number, dt: number, shift: number, rain: number, night: boolean) {
      sky.x = -48 + shift * .052;
      clouds.forEach((cloud, i) => {
        cloud.x = (i * 727 + t * (4 + i) + 455) % 3730 - 710 + shift * .042;
        cloud.alpha = .14 + rain * .42;
        cloud.tint = rain > .5 ? 0x6c738c : 0xffffff;
      });
      scatter *= exp(-dt * .56);
      dive *= exp(-dt * .72);
      helicopter.position.set((t * 33 + 1188) % 3096 - 100 + shift * .025, 548 + 27 * sin(t * .6) + dive * 99);
      helicopter.rotation = .024 * sin(t) + dive * .21;
      helicopter.alpha = night ? .7 : .64;
      birds.forEach((bird, i) => {
        const offset = i - first;
        const x = (t * 24 + 4178 + i * 36) % 3280 - 180;
        bird.position.set(2912 - x + shift * .035 + scatter * offset * 17,
          667 + sin(i * 4 + t * .8) * 21 - scatter * (56 + 50 * cos(offset)));
        const s = .32 + .08 * sin(i);
        bird.scale.set(s, s * (1 + .74 * sin(5 * t + i * 1.8)));
        bird.tint = night ? 0xc3c9ec : 0x58626d;
      });
    },
  };
}

/** 岸线以下的水纹和倒影按水域投影，桥墩前后不越界。 */
export function water({ world, add }: Art, shared: HdSharedTextures) {
  const rand = makeRng(735);
  const quays = [1099, 1161, 1969].map((x, i) => {
    const tower = add('crane', x, 802, `crane${i}`);
    tower.anchor.set(.5, 1);
    tower.scale.set(i === 1 ? .64 : .46);
    tower.alpha = .77;
    return { tower, hoist: 0 };
  });
  const ripples = world.addChild(new Graphics());
  const wakes = Array.from({ length: 7 }, () => ({ x: 0, y: 0, age: 3 }));
  const glints = Array.from({ length: 76 }, () => {
    const sprite = world.addChild(new Sprite(shared.glow));
    sprite.anchor.set(.5);
    sprite.blendMode = 'add';
    const y = 894 + rand() * 128;
    const x = 419 + rand() * (884 - (y - 895) * 2.85);
    sprite.position.set(x, y);
    sprite.setSize(14 + rand() * 56, 2 + rand() * 3);
    sprite.tint = shared.theme === 'dark' ? 0xea8b84 : 0xf1fcff;
    return sprite;
  });
  let next = 0;
  return {
    activate(key: string, x: number, y: number) {
      if (key.startsWith('crane')) quays[Number(key.slice(5))].hoist = 1;
      if (key === 'sea') {
        const wave = wakes[next++ % wakes.length];
        wave.x = x; wave.y = y; wave.age = 0;
      }
    },
    draw(t: number, dt: number, rain: number) {
      ripples.clear();
      quays.forEach((dock, i) => {
        dock.hoist = Math.max(0, dock.hoist - dt * .29);
        const { tower } = dock;
        const x = tower.x - tower.width * .42;
        const y = 808 - tower.height;
        const hook = 790 - 32 * sin(dock.hoist * PI) - 3 * sin(t + 5 * i);
        const ink = shared.theme === 'light' ? 0x486270 : 0x342a45;
        ripples.moveTo(x, y).lineTo(x, hook).stroke({ color: ink, width: 1 });
        ripples.rect(x - 6, hook, 12, 6).fill(ink);
        ripples.circle(x, y, 1.6).fill({ color: 0xff897b, alpha: .61 + .39 * sin(t * 3 + i) });
      });
      glints.forEach((s, i) => { s.alpha = (.09 + .08 * sin(t * 2 + i * 3.7)) * (1 + rain); });
      for (const wave of wakes) {
        if (wave.age > 2) continue;
        wave.age += dt;
        const { x, y, age } = wave;
        const width = Math.min(x - 388, 1310 - Math.max(0, y - 894) * 3.1 - x);
        const height = Math.min(y - 804, Math.abs(y - 867) - 13);
        if (width <= 0 || height <= 0) continue;
        for (let j = 0; j < 3; j++) {
          const r = age * 53 - j * 9 + 8;
          if (r > 0) ripples.ellipse(x, y, Math.min(r, width), Math.min(r * .21, height))
            .stroke({ width: 1.7, alpha: .63 * Math.max(0, 1 - age / 2), color: 0xffe9be });
        }
      }
    },
  };
}

/** 低空阵雨落点受云团横向位置限制，不在全景上铺一层滤色。 */
export function shower({ world }: Art) {
  const rand = makeRng(12);
  const drops = Array.from({ length: 540 }, () => [rand() * 1520 - 760, rand() * 1090, rand() * 253 + 464]);
  const streaks = world.addChild(new Graphics());
  return (t: number, center: number, traffic: Traffic) => {
    streaks.clear();
    if (traffic.rain < .015) return;
    for (const [offset, start, speed] of drops) {
      const y = (start + t * speed) % 1090 - 30;
      const x = center + offset - y * .18;
      streaks.moveTo(x, y).lineTo(x - 3, y + 18);
    }
    streaks.stroke({ width: 1.3, color: 0xb4d3f2, alpha: clamp(traffic.rain * .39, 0, .39) });
  };
}
