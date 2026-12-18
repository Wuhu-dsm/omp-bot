/** 炉火分离于石圈；余烬沿风漂移，点燃的火种飞至崖顶石塔并持续燃烧。 */
import { Container, Sprite } from 'pixi.js';
import { clamp, type HdSharedTextures } from '../hd-kit';
import type { HyruleArt } from './art';
import type { Airflow, WindField } from './wind';

const FIRE_X = 448;
const FIRE_Y = 684;
const BEACON_X = 1028;
const BEACON_Y = 198;
const RELAY_SECONDS = 1.25;

interface Ember {
  /** 独立火星纹理。 */ image: Sprite;
  /** 当前剩余生命周期。 */ time: number;
  /** 本次飞行的总寿命。 */ life: number;
  /** 当前横向速度。 */ vx: number;
  /** 向上的飞行速度。 */ rise: number;
  /** 火星的基本光斑尺寸。 */ size: number;
}

/** 使用同源火焰裁片和两处不同光照绘制营火、火种与信标。 */
export function createCampfire(shared: HdSharedTextures, art: HyruleArt, rng: () => number) {
  const light = shared.theme === 'light';
  const camp = new Container();
  const summit = new Container();
  const sparkPath = new Container();
  const smoke = art.sprite('smoke');
  const flame = art.sprite('flame');
  const beacon = art.sprite('flame');
  const air: Airflow = { x: 0, y: 0 };

  function halo(x: number, y: number, w: number, h: number, tint: number): Sprite {
    const image = new Sprite(shared.glow);
    image.position.set(x, y);
    image.anchor.set(0.5);
    image.setSize(w, h);
    image.tint = tint;
    image.blendMode = 'add';
    return image;
  }

  const hearth = halo(FIRE_X, FIRE_Y + 6, 179, 47, 0xef7b21);
  const beaconGlow = halo(BEACON_X, BEACON_Y - 5, 179, 183, 0xf3912f);
  const beaconStone = halo(BEACON_X, BEACON_Y + 43, 48, 127, 0xe98e35);
  const beaconRay = halo(BEACON_X, BEACON_Y - 75, 21, 162, 0xffca73);
  beaconRay.rotation = 0.009;
  flame.anchor.set(0.5, 0.925);
  flame.position.set(FIRE_X, FIRE_Y);
  beacon.anchor.set(0.5, 0.925);
  beacon.position.set(BEACON_X, BEACON_Y);
  camp.addChild(smoke, hearth, flame);
  summit.addChild(beaconGlow, beaconStone, beaconRay, beacon);

  const embers: Ember[] = Array.from({ length: 23 }, (_, i) => {
    const image = halo(0, 0, 5, 7, i % 3 === 0 ? 0xffcb68 : 0xff7f31);
    const size = 1.6 + rng() * 3.2;
    const life = 0.58 + rng() * 1.1;
    const time = life * rng();
    const vx = (rng() - 0.5) * 15;
    const rise = 26 + rng() * 57;
    image.position.set(FIRE_X + (rng() - 0.5) * 29, FIRE_Y - (life - time) * rise);
    camp.addChild(image);
    return { image, time, life, vx, rise, size };
  });
  const seeds = Array.from({ length: 8 }, (_, i) => {
    const image = halo(FIRE_X, FIRE_Y, 25 - i * 1.9, 25 - i * 1.9, i === 0 ? 0xffe3a0 : 0xf29741);
    sparkPath.addChild(image);
    return image;
  });

  let ignited = -Infinity;
  let boost = -Infinity;
  let smokeTouch = -Infinity;
  let lit = false;

  return {
    camp, summit, sparkPath,
    get phase() { return lit ? 'lit' : ignited > -Infinity ? 'kindling' : 'idle'; },
    hit(x: number, y: number) {
      const dy = (y - smoke.y) / Math.cos(smoke.skew.x);
      if (art.hasPixel('smoke', x - smoke.x - Math.sin(smoke.skew.x) * dy, dy, 84)) return 'smoke';
      const rx = x - flame.x;
      const ry = y - flame.y;
      const cos = Math.cos(flame.rotation);
      const sin = Math.sin(flame.rotation);
      const fx = (cos * rx + sin * ry) / flame.scale.x + 35;
      const fy = (cos * ry - sin * rx) / flame.scale.y + 86.025;
      return art.hasPixel('flame', fx, fy, 65) ? 'fire' : null;
    },
    stirSmoke(now: number) { smokeTouch = now; },
    kindle(now: number, reduced: boolean) {
      boost = now;
      if (ignited === -Infinity) ignited = now;
      if (reduced) lit = true;
    },
    draw(field: WindField, now: number, dt: number, reduced: boolean, activity: number) {
      if (ignited !== -Infinity && (now - ignited >= RELAY_SECONDS || reduced)) lit = true;
      const sending = ignited !== -Infinity && !lit;
      const hot = Math.exp(-(now - boost) * 1.3);
      const t = reduced ? 0 : now;
      const flicker = Math.sin(t * 13) * 0.07 + Math.sin(t * 22.3) * 0.035;
      field.sample(now, FIRE_X, FIRE_Y - 15, air);
      const flameSize = light ? 0.92 + hot * 0.24 : 0.20 + hot * 0.8 + (lit ? 0.45 : 0);
      flame.scale.set((flameSize + flicker) * 0.95, flameSize + flicker * 0.8);
      flame.rotation = clamp(air.x * 0.42, -0.43, 0.43) + Math.sin(t * 5.1) * 0.04;
      flame.alpha = light ? 0.98 : Math.min(0.95, 0.34 + (hot + (lit ? 1 : 0)) * 0.61);
      hearth.alpha = (light ? 0.19 : 0.27) + (flicker + hot * 0.28 + Number(lit) * 0.15) * activity;
      const curlAge = now - smokeTouch;
      const curl = curlAge < 1.2 ? (reduced ? 0.45 : Math.sin(curlAge / 1.2 * Math.PI)) : 0;
      smoke.position.set(432 + air.x * 28 + Math.sin(t * 0.8) * 2 + curl * activity * 25, 480 + air.y * 9);
      smoke.skew.x = air.x * 0.18;
      smoke.alpha = (light ? 0.83 : 0.33) * (0.81 + activity * 0.19);
      for (let i = 0; i < embers.length; i++) {
        const ember = embers[i];
        const image = ember.image;
        if (dt > 0) {
          ember.time -= dt;
          if (ember.time <= 0) {
            ember.time += ember.life;
            ember.vx = (rng() - 0.5) * 17;
            image.position.set(FIRE_X + (rng() - 0.5) * 27, FIRE_Y - rng() * 12);
          }
          field.sample(now, image.x, image.y, air);
          ember.vx += (air.x * 99 - ember.vx * 1.8) * dt;
          image.x += ember.vx * dt;
          image.y -= (ember.rise - air.y * 23 + hot * 25) * dt;
        }
        const streak = Math.min(1.4, Math.abs(ember.vx) / 28);
        image.setSize(ember.size * (1 + streak), ember.size * 1.55);
        image.rotation = -ember.vx * 0.023;
        image.alpha = Math.pow(ember.time / ember.life, 1.65) * (0.32 + hot * 0.52 + Number(lit) * 0.28) * activity;
      }
      summit.visible = lit;
      if (lit) {
        field.sample(now, BEACON_X, BEACON_Y, air);
        beacon.rotation = air.x * 0.25 + Math.sin(t * 3.8) * 0.09;
        beacon.scale.set(0.49 + flicker * 0.4, 0.53 + flicker * 0.66 + hot * 0.10);
        beaconGlow.alpha = (light ? 0.31 : 0.84) * activity * (0.91 + flicker);
        beaconStone.alpha = (light ? 0.21 : 0.47) * activity;
        beaconRay.alpha = (light ? 0.24 : 0.54) * activity;
      }
      sparkPath.visible = sending;
      if (sending) {
        const p = (now - ignited) / RELAY_SECONDS;
        for (let i = 0; i < seeds.length; i++) {
          const u = clamp((p - i * 0.033 - 0.15) / 0.85, 0, 1);
          const complement = 1 - u;
          const seed = seeds[i];
          seed.position.set(
            complement * complement * FIRE_X + 2 * u * complement * 714 + u * u * BEACON_X,
            complement * complement * (FIRE_Y - 18) + 2 * u * complement * 269 + u * u * BEACON_Y,
          );
          seed.alpha = u > 0 ? (0.78 - i * 0.081) * activity : 0;
        }
      }
    },
  };
}
