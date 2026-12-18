/** 云脊旷野：远山托住活动天光，林沿与草坡共用同一片有方向的风。 */
import { Container, Sprite } from 'pixi.js';
import { clamp, makeRng, type Box, type HdFrameContext, type HdScene, type HdSharedTextures } from './hd-kit';
import { HEIGHT, WIDTH, loadHyruleArt, type Part } from './hyrule/art';
import { createFlock } from './hyrule/birds';
import { createCampfire } from './hyrule/fire';
import { createMeadow, meadowLine } from './hyrule/meadow';
import { createMeadowLife, createRiverLight } from './hyrule/valley-life';
import { WindField, type Airflow } from './hyrule/wind';

interface PaintedObject {
  /** 原画部件与输入标识。 */ name: Part;
  /** 拥有独立位置及受风反馈的材质精灵。 */ image: Sprite;
  /** 原画左沿。 */ x: number;
  /** 原画上沿。 */ y: number;
  /** 本物件最近一次触碰的场景时刻。 */ touch: number;
}

const CLOUDS = ['west', 'east', 'bank'] as const;
const RUINS = ['stone3', 'stone4', 'stone1', 'stone2', 'stone0'] as const;
const STAR_POSITIONS = [[153, 22], [194, 12], [389, 8], [438, 24], [553, 58], [636, 75],
  [711, 16], [827, 104], [903, 90], [964, 114], [1156, 95], [1111, 21], [1213, 9]];

function contains(box: Box | null, x: number, y: number): boolean {
  return !!box && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
}

/** 创建同一投影下可逐物命中的昼间旷野或夜间星野。 */
export async function createHyruleHdScene(shared: HdSharedTextures): Promise<HdScene> {
  const art = await loadHyruleArt(shared);
  const container = new Container({ eventMode: 'none' });
  const light = shared.theme === 'light';
  const rng = makeRng(16741319);
  const wind = new WindField();
  const air: Airflow = { x: 0, y: 0 };
  const grass = createMeadow(art.textureFor('grass'));
  const flock = createFlock(light, rng);
  const campfire = createCampfire(shared, art, rng);
  const life = createMeadowLife(shared, rng);
  const water = createRiverLight(shared, rng);
  const objects = new Map<Part, PaintedObject>();

  function painted(name: Part): PaintedObject {
    const image = art.sprite(name);
    const actor = { name, image, x: image.x, y: image.y, touch: -Infinity };
    objects.set(name, actor);
    return actor;
  }

  function softLight(tint: number, w: number, h: number, additive = false): Sprite {
    const image = new Sprite(shared.glow);
    image.anchor.set(0.5);
    image.tint = tint;
    image.setSize(w, h);
    if (additive) image.blendMode = 'add';
    return image;
  }

  const clouds = CLOUDS.map(painted);
  const stones = RUINS.map(painted);
  const tower = painted('tower');
  const bridge = painted('bridge');
  const river = painted('river');
  const tree = painted('tree');
  const cliff = painted('ledge');
  const fireplace = painted('camp');
  const shadows = [softLight(0x2b4a66, 310, 94), softLight(0x334e6b, 330, 75)];
  const contact = softLight(light ? 0xf8d991 : 0x82a5bf, 75, 33, true);
  const stars = light ? [] : STAR_POSITIONS.map(([x, y], i) => {
    const star = new Sprite(shared.star);
    star.anchor.set(0.5);
    star.position.set(x, y);
    star.setSize(i % 4 === 2 ? 12 : 7);
    star.tint = 0xc5e4ff;
    star.blendMode = 'add';
    return star;
  });
  const meteor = softLight(light ? 0xe9f3f5 : 0xcceaff, light ? 92 : 53, light ? 15 : 2.2, true);
  meteor.rotation = light ? -0.15 : -0.4;
  meteor.visible = false;

  const waterMask = art.sprite('river');
  water.container.setMask({ mask: waterMask, channel: 'alpha' });
  const scenery = new Sprite(art.valley);
  container.addChild(new Sprite(art.sky), ...stars, meteor, ...clouds.map(({ image }) => image), scenery,
    ...shadows, bridge.image, river.image, waterMask, water.container,
    ...stones.map(({ image }) => image), tower.image, campfire.summit, flock.container, campfire.sparkPath,
    tree.image, cliff.image, contact, fireplace.image, campfire.camp, grass.mesh, life.container);

  let now = 0;
  let zoom = 1;
  let ox = 0;
  let oy = 0;
  let pointerAt = -Infinity;
  let contactAt = -Infinity;
  let skyTouch = -Infinity;
  let skyX = 854;
  let skyY = 166;

  function pulse(actor: PaintedObject, reduced: boolean): number {
    const age = now - actor.touch;
    if (age > 2.15) return 0;
    return reduced ? 0.28 : Math.sin(age * 7) * Math.exp(-age * 1.8);
  }

  function partHit(actor: PaintedObject, x: number, y: number, threshold?: number): boolean {
    const image = actor.image;
    const localY = (y - image.y) / Math.cos(image.skew.x);
    return art.hasPixel(actor.name, x - image.x - Math.sin(image.skew.x) * localY, localY, threshold);
  }

  const grassPixel = (x: number, y: number) => art.hasPixel('grass', x, y, 75);

  function quietAt(ctx: HdFrameContext, x: number, y: number): number {
    return protection(ctx, x * zoom + ox, y * zoom + oy);
  }

  return {
    id: 'hyrule', container,
    get phase() {
      const firePhase = campfire.phase;
      return firePhase === 'idle' && wind.active(now) ? 'gust' : firePhase;
    },
    update(ctx) {
      zoom = Math.max(ctx.w / WIDTH, ctx.h / HEIGHT);
      // 窄屏优先同时容纳炉火和信标；拖栏不会重算构图或撕开地平线。
      const visibleWidth = ctx.w / zoom;
      const center = clamp(735, visibleWidth * 0.5, WIDTH - visibleWidth * 0.5);
      ox = ctx.w * 0.5 - center * zoom;
      oy = clamp(ctx.h * 0.8 - 684 * zoom, ctx.h - HEIGHT * zoom, 0);
      container.scale.set(zoom);
      container.position.set(ox, oy);
      const dt = ctx.reduced ? 0 : ctx.dt;
      now += dt;
      const t = ctx.reduced ? 0 : now;
      const activity = ctx.exploring ? 1 : ctx.mode === 'hero' ? 0.76 : 0.34;

      for (let i = 0; i < clouds.length; i++) {
        const cloud = clouds[i];
        const hit = pulse(cloud, ctx.reduced);
        wind.sample(now, cloud.x + 222, cloud.y + 153, air);
        cloud.image.position.set(
          cloud.x + (Math.sin(t * (0.13 + i * 0.035) + i * 0.95) - Math.sin(i * 0.95)) * (light ? 19 : 11) + air.x * 16 * activity + 12 * hit,
          cloud.y + (Math.cos(t * 0.14 + i) - Math.cos(i)) * 5 + air.y * 9 * activity,
        );
      }
      for (let i = 0; i < shadows.length; i++) {
        const shadow = shadows[i];
        const cloud = clouds[i];
        shadow.position.set((i === 0 ? 417 : 924) + (cloud.image.x - cloud.x) * 2.6, 419 + i * 33 + (cloud.image.y - cloud.y) * 2);
        shadow.alpha = (light ? 0.13 : 0.06) * (0.78 + activity * 0.22);
      }
      for (let i = 0; i < stones.length; i++) {
        const actor = stones[i];
        const { image } = actor;
        const weight = image.width / 154;
        const hit = pulse(actor, ctx.reduced);
        wind.sample(now, actor.x + image.width * 0.5, actor.y + image.height * 0.7, air);
        image.position.set(actor.x + (air.x * 9 + hit * 14) * weight * activity,
          actor.y + (Math.sin(t * 0.9 + i * 2) - Math.sin(i * 2)) * weight * 1.8 + (air.y * 4 - hit * 8) * weight * activity);
      }
      wind.sample(now, 53, 428, air);
      tree.image.skew.x = (Math.sin(t * 1.3) * 0.0012 + air.x * 0.012 + pulse(tree, ctx.reduced) * 0.014) * activity;
      bridge.image.alpha = 1 - Math.abs(pulse(bridge, ctx.reduced)) * 0.08 * activity;
      cliff.image.alpha = 1 - Math.abs(pulse(cliff, ctx.reduced)) * 0.06 * activity;

      const contactAge = now - contactAt;
      contact.visible = contactAge < 1.5;
      if (contact.visible) {
        const age = ctx.reduced ? 0.38 : contactAge;
        contact.setSize(65 + age * 49, 25 + age * 13);
        contact.alpha = (1 - age / 1.5) * activity * quietAt(ctx, contact.x, contact.y) * 0.24;
      }
      for (let i = 0; i < stars.length; i++) {
        const star = stars[i];
        const twinkle = (Math.sin(t * (1.04 + i * 0.13) + i * 2) + 1) * 0.5;
        star.alpha = (0.11 + twinkle * 0.32) * activity;
      }
      const touched = now - skyTouch < 1.3;
      const age = touched ? (ctx.reduced ? 0.36 : now - skyTouch) : (t + 15) % 22;
      meteor.visible = age < 1.24 && (touched || !light);
      if (meteor.visible) {
        const x = touched ? skyX : 854;
        const y = touched ? skyY : 166;
        meteor.position.set(x + age * 107, y - age * 45);
        meteor.alpha = Math.sin(age / 1.24 * Math.PI) * (light ? 0.28 : 0.74) * activity;
      }

      water.draw(now, ctx.reduced, activity * quietAt(ctx, 710, 517));
      flock.draw(wind, now, ctx.reduced, activity);
      campfire.draw(wind, now, dt, ctx.reduced, activity * Math.min(quietAt(ctx, 448, 684), quietAt(ctx, 1028, 198)));
      grass.draw(wind, now, ctx.reduced ? 0 : 1, activity);
      life.draw(wind, now, ctx.reduced, activity);
    },
    hit(screenX, screenY) {
      const x = (screenX - ox) / zoom;
      const y = (screenY - oy) / zoom;
      if (x < 0 || x > WIDTH || y < 0 || y > HEIGHT) return null;
      if (grass.hit(x, y, grassPixel)) return 'grass';
      const flame = campfire.hit(x, y);
      if (flame) return flame;
      if (partHit(fireplace, x, y)) return 'fire';
      if (partHit(cliff, x, y)) return 'ledge';
      if (partHit(tree, x, y)) return 'tree';
      const bird = flock.hit(x, y);
      if (bird >= 0) return `bird-${bird}`;
      if (partHit(tower, x, y)) return 'tower';
      for (let i = stones.length - 1; i >= 0; i--) {
        if (partHit(stones[i], x, y)) return stones[i].name;
      }
      if (partHit(river, x, y, 105)) return 'river';
      if (partHit(bridge, x, y)) return 'bridge';
      if (y > meadowLine(x) - 6) return 'grass';
      if (art.isLand(x, y)) return 'terrain';
      for (let i = clouds.length - 1; i >= 0; i--) {
        if (partHit(clouds[i], x, y, 49)) return clouds[i].name;
      }
      return 'sky';
    },
    input(event, ctx) {
      const x = (event.x - ox) / zoom;
      const y = (event.y - oy) / zoom;
      if (event.kind !== 'activate') {
        if (ctx.reduced || (!ctx.exploring && event.kind !== 'edge') || now - pointerAt < 0.036) return;
        const speed = Math.hypot(event.dx, event.dy) / zoom;
        if (speed < 1.5) return;
        const edge = event.kind === 'edge';
        const power = edge ? clamp(0.24 + speed / 74, 0.29, 0.73) : clamp(0.38 + speed / 62, 0.42, 1.21);
        const originY = edge ? clamp(572 + y * 0.17, 565, 719) : y;
        if (wind.push(now, x, originY, event.dx, event.dy, power)) pointerAt = now;
        return;
      }
      const target = event.target;
      if (!target) return;
      if (target === 'fire') {
        campfire.kindle(now, ctx.reduced);
        return;
      }
      if (target === 'smoke') {
        campfire.stirSmoke(now);
        wind.push(now, x, y, 1, -0.2, 0.56, ctx.reduced);
        return;
      }
      if (target === 'wind') {
        wind.push(now, 265, 651, 1, -0.12, 1.18, ctx.reduced);
        return;
      }
      if (target === 'river') {
        water.ripple(now, x, y);
        return;
      }
      if (target.startsWith('bird-')) {
        flock.startle(Number(target.slice(5)), now, ctx.reduced);
        wind.push(now, x, y, -1, -0.17, 0.41, ctx.reduced);
        return;
      }
      const actor = objects.get(target as Part);
      if (actor) actor.touch = now;
      const direction = x > 774 ? -1 : 1;
      if (target === 'sky') {
        skyTouch = now;
        skyX = x;
        skyY = y;
      } else if (target === 'tower' || target === 'ledge' || target === 'terrain' || target === 'bridge') {
        contact.position.set(x, y);
        contactAt = now;
      }
      if (target === 'tower') {
        // 拨动塔顶仅令当地光色和风场响应，仍要从营火发送火种。
        wind.push(now, x, y, direction, -0.1, 0.39, ctx.reduced);
      } else {
        wind.push(now, x, y, direction, (target === 'grass' || target === 'ledge') ? -0.12 : 0.18, 0.95, ctx.reduced);
      }
    },
    dispose() {
      container.destroy({ children: true });
      flock.dispose();
      grass.dispose();
      life.dispose();
      water.dispose();
      art.dispose();
    },
  };
}

function protection(ctx: HdFrameContext, x: number, y: number): number {
  if (ctx.exploring || ctx.mode !== 'ambient') return 1;
  const layout = ctx.layout;
  return contains(layout.prose, x, y) || contains(layout.composer, x, y) ? 0.42 : 1;
}
