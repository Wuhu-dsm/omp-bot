/** 掌机星海：四阶 LCD 点阵上的矿带、采集船与中继航线。 */
import { Container, Graphics } from 'pixi.js';
import { clamp, type HdFrameContext, type HdScene, type HdSharedTextures, type SceneInput } from './hd-kit';
import { loadArt, type PixelBody } from './gameboy/art';
import { MiningRun } from './gameboy/flight';
import { cameraFor, LCD, WORLD_HEIGHT, WORLD_WIDTH } from './gameboy/raster';
import { arc, brackets, extractionBeam, receipt, telemetry } from './gameboy/scope';

/** 双主题均沿独立的离线点阵图层摆放；视口、命中和动作共享一张世界坐标网。 */
export async function createGameboyHdScene(shared: HdSharedTextures): Promise<HdScene> {
  const art = await loadArt(shared);
  const b = art.bodies;
  const palette = LCD[shared.theme];
  const container = new Container();
  const world = new Container();
  const sky = new Graphics();
  const stars = new Graphics();
  const signals = new Graphics();
  const beaconStars = [{ x: 287, y: 29 }, { x: 246, y: 143 }, { x: 309, y: 169 }];
  const ridges = [b.floor, b.leftRidge, b.rightRidge, b.leftCrag, b.rightCrag];
  const ore = [b.ore0, b.ore1, b.ore2, b.ore3, b.ore4, b.ore5, b.ore6, b.ore7, b.ore8, b.ore9, b.ore10];
  const solids = [b.planet, b.moon, b.station, ...ridges, ...ore, b.probe];
  world.addChild(sky, b.sky.sprite, stars, ...solids.map(part => part.sprite), signals);
  container.addChild(world);

  const run = new MiningRun();
  const deposits = ore.map(() => ({ x: 0, y: 0 }));
  const probe = { x: 182, y: 202 };
  const nozzle = { x: 0, y: 0 };
  const station = { x: 352, y: 101 };
  const terminal = { x: 426, y: 101 };
  const edge = { x: 0, y: 0, age: 1, direction: 1 };
  const flash = { body: null as PixelBody | null, x: 0, y: 0, age: 1 };
  let camera = cameraFor(1280, 820, 1);
  let time = 0;
  let sweepCharge = 0;
  let scanHeading = 0;
  let width = 0;
  let height = 0;
  let dpr = 0;
  let left = 0;
  let right = WORLD_WIDTH;
  let top = 0;
  let bottom = WORLD_HEIGHT;
  let belt = 0;

  function project(ctx: HdFrameContext): void {
    if (ctx.w === width && ctx.h === height && ctx.dpr === dpr) return;
    width = ctx.w;
    height = ctx.h;
    dpr = ctx.dpr;
    camera = cameraFor(width, height, dpr);
    world.position.set(camera.x, camera.y);
    world.scale.set(camera.unit);
    left = Math.floor(-camera.x / camera.unit);
    top = Math.floor(-camera.y / camera.unit);
    right = Math.ceil((width - camera.x) / camera.unit);
    bottom = Math.ceil((height - camera.y) / camera.unit);
    belt = Math.max(0, bottom - WORLD_HEIGHT);
    sky.clear().rect(left, top, right - left, bottom - top).fill(palette[0]);
    // 图集外仍是同一星域；扩展只在视口变化时绘制，不铺贴另一张底图。
    const cells = 9;
    let plotted = false;
    for (let y = Math.floor(top / cells); y < bottom / cells; y++) for (let x = Math.floor(left / cells); x < right / cells; x++) {
      const hash = Math.imul(x ^ 913, 1597334677) ^ Math.imul(y ^ 199, 1161951471);
      if ((hash & 3) !== 0) continue;
      const px = x * cells + ((hash >>> 7) & 7);
      const py = y * cells + ((hash >>> 15) & 7);
      if (px >= 0 && px < WORLD_WIDTH && py >= 0 && py < WORLD_HEIGHT) continue;
      sky.rect(px, py, 1, 1);
      plotted = true;
    }
    if (plotted) sky.fill(palette[1]);
  }

  function moveBody(body: PixelBody, dx: number, dy: number): void {
    body.sprite.position.set(body.x + Math.round(dx), body.y + Math.round(dy));
  }

  function arrange(): void {
    const recoil = flash.age < .7 ? Math.sin(flash.age / .7 * Math.PI) : 0;
    moveBody(b.planet, Math.min(0, left) + (Math.cos(time * .19) - 1) * 1.7 - (flash.body === b.planet ? recoil : 0),
      Math.min(0, top) + (Math.cos(time * .16) - 1));
    moveBody(b.moon, 6 * Math.sin(time * .28) + (flash.body === b.planet ? 4 * recoil : 0),
      4 * (1 - Math.cos(time * .27)) - (flash.body === b.moon ? 3 * recoil : 0));
    moveBody(b.station, Math.min(0, right - 390) + 2 * Math.sin(time * .22), Math.sin(time * .57));
    station.x = b.station.sprite.x + 88;
    station.y = b.station.sprite.y + 64;
    moveBody(b.floor, 0, belt);
    moveBody(b.leftRidge, Math.min(0, left), belt - .9 * Math.sin(time * .46) ** 2);
    moveBody(b.leftCrag, Math.min(0, left), belt + .8 * Math.sin(time * .51));
    moveBody(b.rightRidge, Math.max(0, right - WORLD_WIDTH), belt - .8 * Math.sin(time * .44) ** 2);
    moveBody(b.rightCrag, Math.max(0, right - WORLD_WIDTH), belt + .8 * Math.sin(time * .56));
    for (let i = 0; i < ore.length; i++) {
      const rock = ore[i];
      // 探索时保持矿带缓行；主矿离开原位也不脱离其描线范围。
      const dx = (i === 0 ? 1 : 2.2) * Math.sin(time * (.39 + i * .041));
      const dy = (i === 0 ? -.75 : 1.7) * Math.sin(time * .34 + i * .41) ** 2;
      moveBody(rock, dx, belt + dy);
      deposits[i].x = rock.sprite.x + (rock.w >> 1);
      deposits[i].y = rock.sprite.y + (rock.h >> 1);
    }
  }

  function moveProbe(quiet: boolean): void {
    probe.x = clamp(182 + 17 * Math.sin(time * .55), left + 15, right - 15);
    probe.y = 202 + belt + 3 * Math.sin(time * .91);
    const deposit = deposits[run.selected];
    if (!quiet && deposit && (run.busy || run.phase === 'sent' && run.sinceSent < .8)) {
      const approach = run.approach ** 2 * (3 - 2 * run.approach);
      const depart = run.phase === 'sent' ? 1 - run.sinceSent / .8 : 1;
      const dockingX = deposit.x - 19;
      const dockingY = deposit.y - 13;
      probe.x += (run.departure.x + (dockingX - run.departure.x) * approach - probe.x) * depart;
      probe.y += (run.departure.y + (dockingY - run.departure.y) * approach - probe.y) * depart
        - 23 * Math.sin(Math.PI * approach) * depart;
    }
    b.probe.sprite.position.set(Math.round(probe.x - 10), Math.round(probe.y - 6));
    nozzle.x = b.probe.sprite.x + 18;
    nozzle.y = b.probe.sprite.y + 6;
  }

  function routeToEdge(ctx: HdFrameContext): void {
    const rightPane = ctx.exploring ? null : ctx.layout.right;
    const leftPane = ctx.exploring ? null : ctx.layout.left;
    const cssX = rightPane?.x ?? (leftPane ? leftPane.x + leftPane.w : ctx.w - camera.unit);
    const pane = rightPane ?? leftPane;
    const cssY = camera.y + (station.y + 11) * camera.unit;
    terminal.x = Math.round((cssX - camera.x) / camera.unit);
    terminal.y = Math.round(((pane ? clamp(cssY, pane.y, pane.y + pane.h - camera.unit) : cssY) - camera.y) / camera.unit);
  }

  function draw(ctx: HdFrameContext, quiet: boolean): void {
    const bright = palette[quiet ? 2 : 3];
    const soft = palette[quiet ? 1 : 2];
    stars.clear();
    for (let i = 0; i < beaconStars.length; i++) {
      const star = beaconStars[i];
      const tone = shared.theme === 'dark' && Math.sin(time * 1.7 + i * 2) > .79 ? soft : palette[1];
      stars.rect(star.x, star.y, 1, 1).fill(tone);
    }
    signals.clear();
    const lamps = Math.floor(time * (shared.theme === 'dark' ? 3 : 1.5)) % 5;
    signals.rect(station.x + lamps * 2 - 6, station.y + 8, 1, 1).fill(soft);
    if (!quiet) {
      for (let i = 0; i < 4; i++) {
        const offset = (i * 3 + Math.floor(time * 13)) % 12;
        signals.rect(b.probe.sprite.x - offset - 2, Math.round(probe.y) + (i & 1 ? -1 : 1), 1, 1)
          .fill(palette[i === 0 ? 3 : 1 + (i & 1)]);
      }
    }
    if (run.phase === 'scanning') {
      const radius = quiet ? Math.min(run.radius, 32) : run.radius;
      if (!quiet) arc(signals, run.source.x, run.source.y, radius, scanHeading + 1.35, Math.PI * 2 - 2.7, palette[1], 4);
      for (let i = 0; i < 3; i++) {
        arc(signals, run.source.x, run.source.y, radius - i * 5, scanHeading - 1.35, 2.7, i === 0 ? soft : palette[1], 2);
      }
    }
    for (let i = 0; i < ore.length; i++) {
      const { x, y } = deposits[i];
      if (run.isMined(i)) {
        // 取走亮矿脉，留下嵌在原矿石轮廓中的暗蚀刻。
        for (let k = -2; k <= 2; k++) {
          const px = x + k;
          const py = y - (k >> 1);
          if (art.hit(ore[i], px, py)) signals.rect(px, py, 1, 1).fill(k & 1 ? palette[1] : palette[0]);
        }
        continue;
      }
      if (!run.isMarked(i)) continue;
      if (!quiet && (i === 0 || i === run.selected)) brackets(signals, x, y - 1, i === 0 ? 13 : 15, bright);
      else signals.rect(x, y - (ore[i].h >> 1) - 2, 2, 1).fill(soft);
    }
    const selected = deposits[run.selected];
    if (selected && run.phase === 'collecting') {
      if (!quiet) extractionBeam(signals, nozzle, selected, run.extraction, palette);
      arc(signals, selected.x, selected.y, 3 + 7 * run.extraction, 0, Math.PI * 2, bright, 2);
    }
    if (selected && (run.phase === 'relaying' || run.phase === 'sent')) {
      routeToEdge(ctx);
      const p = run.relay;
      if (!quiet && run.phase === 'relaying') {
        telemetry(signals, selected, station, Math.min(1, p / .67), 97, palette[1], bright);
        if (p >= .67) telemetry(signals, station, terminal, (p - .67) / .33, 8, palette[1], bright);
      }
      if (p > .67) {
        const radius = quiet ? 6 : 36;
        arc(signals, station.x, station.y - 5, radius, -Math.PI + .18, Math.PI - .36, soft, 2);
        if (!quiet) arc(signals, station.x, station.y - 5, radius + 5, -Math.PI + .22, Math.PI - .44, palette[1], 2);
      }
      if (run.phase === 'sent') receipt(signals, terminal.x, terminal.y, terminal.x >= station.x ? 1 : -1, soft);
    }
    if (flash.age < .7) {
      const dx = flash.body?.sprite.x ?? 0;
      const dy = flash.body?.sprite.y ?? 0;
      const wave = Math.min(1, flash.age / .7);
      arc(signals, dx + flash.x, dy + flash.y, (quiet ? 4 : 6) + wave * (quiet ? 6 : 16), 0, Math.PI * 2, soft, 2);
      if (flash.body === b.station && !quiet) {
        routeToEdge(ctx);
        if (ctx.reduced) receipt(signals, terminal.x, terminal.y, terminal.x >= station.x ? 1 : -1, soft);
        else telemetry(signals, station, terminal, wave, 8, palette[1], soft);
      }
    }
    if (!ctx.reduced && edge.age < .65) {
      const distance = edge.age / .65 * 26;
      arc(signals, edge.x, edge.y, 4 + distance, edge.direction > 0 ? -.96 : Math.PI - .96, 1.92, soft, 2);
    }
  }

  function update(ctx: HdFrameContext): void {
    project(ctx);
    const quiet = !ctx.exploring && ctx.mode === 'ambient';
    if (!ctx.reduced) {
      time += ctx.dt * (quiet ? .47 : 1);
      edge.age += ctx.dt;
      flash.age += ctx.dt;
      sweepCharge = Math.max(0, sweepCharge - ctx.dt * 55);
    }
    arrange();
    run.advance(ctx.dt, ctx.reduced, deposits);
    moveProbe(quiet);
    draw(ctx, quiet);
  }

  function hit(x: number, y: number): string | null {
    const wx = (x - camera.x) / camera.unit;
    const wy = (y - camera.y) / camera.unit;
    for (let i = solids.length - 1; i >= 0; i--) if (art.hit(solids[i], wx, wy)) return solids[i].key;
    const beacon = beaconStars.findIndex(point => point.x === Math.floor(wx) && point.y === Math.floor(wy));
    return beacon < 0 ? null : `star${beacon}`;
  }

  function scan(x: number, y: number, range: number, direction: number): void {
    if (run.busy) return;
    scanHeading = direction;
    run.scan(x, y, range);
  }

  function input(event: SceneInput, ctx: HdFrameContext): void {
    const x = (event.x - camera.x) / camera.unit;
    const y = (event.y - camera.y) / camera.unit;
    if (event.kind === 'edge') {
      if (!ctx.reduced) {
        edge.x = x;
        edge.y = y;
        edge.direction = x < (left + right) / 2 ? 1 : -1;
        edge.age = 0;
      }
      return;
    }
    if (event.kind === 'move' || event.kind === 'drag') {
      if (ctx.exploring && !ctx.reduced && run.phase === 'idle' && y > 164 + belt && Math.abs(event.dx) > Math.abs(event.dy)) {
        sweepCharge += Math.abs(event.dx) / camera.unit;
        if (sweepCharge >= 36) {
          const direction = event.dx > 0 ? 1 : -1;
          scan(x - direction * 30, y, 154, direction > 0 ? 0 : Math.PI);
          sweepCharge = 0;
        }
      }
      return;
    }
    const target = event.target;
    if (!target) return;
    if (target === 'mine') {
      const visible = deposits.findIndex(({ x: ox, y: oy }, i) =>
        run.isMarked(i) && !run.isMined(i) && ox > left && ox < right && oy > top && oy < bottom);
      if (visible !== -1) run.mine(visible, probe.x, probe.y);
    } else if (target === 'scan' || target === 'probe') scan(probe.x, probe.y, 204, 0);
    else if (target.startsWith('ore')) {
      const index = Number(target.slice(3));
      if (!run.mine(index, probe.x, probe.y) && !run.isMined(index)) scan(x, y, 95, x < probe.x ? 0 : Math.PI);
    } else {
      const body = b[target as PixelBody['key']];
      const star = target.startsWith('star') ? beaconStars[Number(target.slice(4))] : undefined;
      if (body || star) {
        flash.body = body ?? null;
        flash.x = star?.x ?? Math.round(x - body.sprite.x);
        flash.y = star?.y ?? Math.round(y - body.sprite.y);
        flash.age = 0;
        if (star || ridges.includes(body)) scan(flash.body ? x : flash.x, y, 130, x < 270 ? 0 : Math.PI);
      }
    }
    if (ctx.reduced) run.advance(0, true, deposits);
  }

  return {
    id: 'gameboy', container, update, hit, input,
    get phase() { return run.phase; },
    dispose() {
      art.dispose();
      container.destroy({ children: true });
    },
  };
}
