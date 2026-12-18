/** 潮汐大道：会话望向海湾，展开时沿同一条海岸线取景至酒店街角。 */
import { Sprite } from 'pixi.js';
import { clamp, type HdFrameContext, type HdScene, type HdSharedTextures } from './hd-kit';
import { harborAtlas } from './vice/atlas';
import { boulevard, channel, forkSigns } from './vice/road';
import { Traffic } from './vice/traffic';
import { airspace, shower, water } from './vice/weather';

/** 建立两相邻街区及其交通；酒店的窗、棕榈和街面都在各自的深度层。 */
export async function createViceHdScene(shared: HdSharedTextures): Promise<HdScene> {
  const art = await harborAtlas(shared);
  const { add, world } = art;
  const traffic = new Traffic();
  const night = shared.theme === 'dark';
  const air = airspace(art);
  add('coast', 0, 708, 'shore');
  const sea = water(art, shared);
  const span = channel(art, shared, traffic);
  add('mast', 60, 381);
  add('apartments', 0, 546);
  add('hotel', 2172, 83);
  const windows = [
    [2554, 315], [2569, 298], [2592, 280], [2626, 273], [2667, 267], [2778, 264], [2827, 268], [2879, 274],
    [2554, 479], [2570, 473], [2593, 460], [2626, 456], [2667, 453], [2778, 448], [2827, 452], [2879, 457],
    [135, 708], [141, 881],
  ].map(([x, y], i) => {
    const pane = art.addPane(x, y, i);
    pane.alpha = night && (i === 4 || i === 11) ? .92 : 0;
    return pane;
  });
  const roadway = boulevard(art, shared, traffic);
  const grove = add('grove', 2912, 883);
  grove.anchor.set(1, 1);
  const palm = add('palm', 1510, 1024);
  palm.pivot.set(746, 1024);
  const flash = world.addChild(new Sprite(shared.glow));
  flash.blendMode = 'add';
  flash.anchor.set(.5);
  flash.alpha = 0;
  const rain = shower(art);
  let camera = 0, maxPan = 0, destination = 0, scale = 1;
  let distance = '', moving = false, explore = false, weatherCenter = 2150;
  let wind = 0, groveWind = 0, elapsed = 0;

  function project(ctx: HdFrameContext) {
    const { w, h, exploring, reduced } = ctx;
    const next = exploring ? 'explore' : ctx.mode;
    scale = Math.max(h / (next === 'ambient' ? 870 : 984), w / 2912);
    maxPan = 2912 - w / scale;
    const hotel = Math.min(maxPan, Math.max(0, 2700 - w / scale * .863));
    const bay = clamp(930 - w / scale * .62, 0, maxPan);
    if (next !== distance) {
      destination = next === 'ambient' ? bay : hotel;
      if (!distance || next === 'ambient') camera = destination;
      if (exploring) traffic.action = 'idle';
      else traffic.follow = undefined;
      distance = next;
    }
    if (!exploring) destination = next === 'ambient' ? bay : hotel;
    explore = exploring;
    if (traffic.follow && !reduced) destination = traffic.follow.x - w / scale * .64;
    destination = clamp(destination, 0, maxPan);
    camera = reduced || next === 'ambient' ? destination : camera + (destination - camera) * (1 - Math.exp(-ctx.dt * 10));
    moving = Math.abs(camera - destination) > 1;
    if (!moving) camera = destination;
    world.scale.set(scale);
    world.position.set(-camera * scale, h - 1014 * scale);
  }

  function hit(x: number, y: number) {
    const u = (x - world.x) / scale, v = (y - world.y) / scale;
    if (explore && traffic.atFork) {
      for (const sign of forkSigns) if (Math.hypot(u - sign.x, v - sign.y) <= 34) return sign.route;
    }
    const key = art.pick(x, y);
    if (key !== 'shore') return key;
    if (v < 803 || u > 1410) return 'harbor';
    if (u >= 380 && u < 1390 && (Math.abs(v - (854 + Math.abs(u - 910) * .025)) <= 12 ||
      Math.abs(u - 815) < 7 && v > 805 && v < 855 ||
      v < 894 && [408, 495, 640, 787, 1122, 1230].some(p => Math.abs(u - p) < 12))) return 'bridge';
    return u < 1320 - Math.max(0, v - 894) * 3 ? 'sea' : 'shoreline';
  }

  function gleam(x: number, y: number, strong = false) {
    flash.position.set(x, y);
    flash.tint = strong ? 0xffbe7e : 0xf6d4ae;
    flash.alpha = strong ? .92 : .58;
    flash.setSize(strong ? 184 : 103, strong ? 85 : 44);
  }

  return {
    id: 'vice', container: world, hit, dispose: art.dispose,
    get phase() { return moving && (traffic.phase === 'idle' || traffic.atFork) ? 'travel' : traffic.phase; },
    update(ctx) {
      const dt = ctx.reduced ? 0 : ctx.dt;
      elapsed += dt;
      traffic.step(dt);
      project(ctx);
      const shift = camera - 688;
      air.draw(elapsed, dt, shift, traffic.rain, night);
      sea.draw(elapsed, dt, traffic.rain);
      span(elapsed);
      wind *= Math.exp(-dt * .86);
      groveWind *= Math.exp(-dt * .91);
      const strength = ctx.mode === 'ambient' && !explore ? .36 : 1;
      const sway = strength * .004 * Math.sin(elapsed * 1.32) + wind * .035 * Math.cos(4 * elapsed);
      palm.x = 1510 - shift * .034;
      palm.skew.x = sway;
      grove.skew.x = .003 * Math.sin(1.3 * elapsed) + groveWind * .031 * Math.cos(4 * elapsed);
      flash.alpha *= Math.exp(-dt * 2.5);
      roadway(sway, explore);
      rain(elapsed, weatherCenter, traffic);
    },
    input(event, ctx) {
      const { kind, target } = event;
      const x = (event.x - world.x) / scale, y = (event.y - world.y) / scale;
      if (kind === 'drag' && explore) {
        traffic.follow = undefined;
        traffic.action = 'pan';
        camera = destination = clamp(camera - event.dx / scale, 0, maxPan);
        return;
      }
      if (kind === 'edge') { gleam(x, y); return; }
      if (kind === 'move') {
        if (!ctx.reduced && y < 450 && Math.abs(x - 1410) < 420) wind = Math.min(.36, wind + Math.abs(event.dx) / 140);
        return;
      }
      if (!target) return;
      if (target.startsWith('window')) {
        const glass = windows[Number(target.slice(6))];
        glass.alpha = glass.alpha ? 0 : .92;
      } else if (target === 'palm') wind = 1;
      else if (target === 'grove') groveWind = 1;
      else if (target === 'sea' || target.startsWith('crane')) sea.activate(target, x, y);
      else if (target === 'air' || target.startsWith('gull')) air.disturb(target);
      else if (target === 'bridge' || target === 'boat') {
        traffic.request(ctx.reduced);
        if (explore) destination = 714 - ctx.w / scale * .5;
      } else if (target === 'rain' || target === 'sky' || target.startsWith('cloud')) {
        weatherCenter = x;
        traffic.raining = !traffic.raining;
        traffic.action = traffic.raining ? 'rain' : 'dry';
        if (ctx.reduced) traffic.rain = Number(traffic.raining);
      } else if (target === 'coast' || target === 'canal') {
        traffic.choose(target);
        if (ctx.reduced) destination = target === 'coast' ? 1220 : 0;
      } else if (traffic.cars.some(car => car.id === target)) {
        if (explore && !ctx.reduced) traffic.track(target);
        else {
          const car = traffic.cars.find(item => item.id === target)!;
          if (ctx.mode === 'hero' && !ctx.reduced) car.parked = false;
          gleam(car.x - car.width * .46, car.y - car.width * .12, true);
        }
      } else if (target === 'mast') gleam(140, 391, true);
      else if (target === 'street') {
        gleam(x, y, true);
        if (explore) { traffic.follow = undefined; destination = x - ctx.w / scale / 2; }
      } else gleam(x, y, target === 'hotel' || target === 'apartments');
    },
  };
}
