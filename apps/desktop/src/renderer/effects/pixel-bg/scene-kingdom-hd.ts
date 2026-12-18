/** 风车邮路：原色分层点阵、局部风与水、信使的两次实地落脚。 */
import { Container, Graphics } from 'pixi.js';
import type { HdFrameContext, HdScene, HdSharedTextures, SceneInput } from './hd-kit';
import { PostalAtlas, PostalSprite } from './kingdom/atlas';
import { POSTAL_ROUTE, PostalDelivery, PostalViewport } from './kingdom/route';

const art = {
  light: new URL('./kingdom/light.png', import.meta.url).href,
  dark: new URL('./kingdom/dark.png', import.meta.url).href,
  courier: new URL('./kingdom/courier.png', import.meta.url).href,
};
const p = POSTAL_ROUTE;
const between = (x: number, lo: number, hi: number) => x >= lo && x < hi;

// 山腰小村跟随天色换灯；各处仍在原画屋檐下，不飘进道路。
const houses = [
  [151, 206], [177, 203], [190, 204], [282, 181], [288, 183], [303, 179],
] as const;
const pierLamps = [31, 103, 175, 251, 326, 400];

/** 加载与图集纹理共用宿主的生命周期，视景只拥有帧与容器。 */
export async function createKingdomHdScene(shared: HdSharedTextures): Promise<HdScene> {
  const [terrainArt, courierArt] = await Promise.all([
    shared.load(art[shared.theme], true), shared.load(art.courier, true),
  ]);
  const atlas = new PostalAtlas(terrainArt);
  const character = new PostalAtlas(courierArt);
  const container = new Container();
  const camera = new PostalViewport();
  const route = new PostalDelivery();
  const day = shared.theme === 'light';
  const hitables: PostalSprite[] = [];
  function put(object: PostalSprite): PostalSprite {
    container.addChild(object.sprite);
    if (object.target) hitables.push(object);
    return object;
  }

  function terrain(sx: number, sy: number, w: number, h: number, x: number, y: number, target?: string): PostalSprite {
    return put(new PostalSprite(atlas, atlas.strip(sx, sy, w, h), x, y, target));
  }

  terrain(0, 0, 427, 154, 0, 0);
  terrain(0, 176, 427, 76, 0, 154);
  terrain(0, 252, 427, 44, 0, 230);
  const celestial = terrain(244, 708, 16, 16, 95, 152, 'celestial');
  const skyClouds = [
    terrain(128, 676, 64, 16, 129, 151, 'cloud:0'),
    terrain(192, 676, 64, 16, 238, 147, 'cloud:1'),
    terrain(256, 676, 64, 16, 69, 165, 'cloud:2'),
  ];
  const village = houses.map(([x, y]) => {
    const window = new Graphics()
      .rect(x, y, 1, 2).fill(day ? 0xffdc87 : 0xe9ac60)
      .rect(x + 3, y + 1, 1, 1).fill(day ? 0xffc966 : 0xffdc89);
    window.alpha = day ? 0.82 : 0.58;
    return container.addChild(window);
  });
  const orchard = put(new PostalSprite(atlas, atlas.strip(0, 340, 84, 224, 5), 0, 0, 'orchard'));
  const groves = [
    put(new PostalSprite(atlas, atlas.strip(356, 676, 34, 31, 3, 3, 36), 304, 171, 'grove:0')),
    put(new PostalSprite(atlas, atlas.strip(464, 676, 28, 37, 3, 3, 36), 399, 138, 'grove:1')),
  ];
  const sails = put(new PostalSprite(atlas, atlas.strip(432, 0, 100, 100, 36, 7), 327, 62, 'sails'));
  const windows = [terrain(48, 676, 16, 16, 370, 130), terrain(64, 676, 16, 16, 370, 146)];
  const waterwheel = put(new PostalSprite(atlas, atlas.strip(0, 564, 40, 40, 16, 10), 337, 177, 'wheel'));
  const spill = put(new PostalSprite(atlas, atlas.strip(0, 644, 48, 32, 8), 332, 206, 'stream'));
  const ripples = atlas.strip(344, 676, 12, 12);
  const ripple = put(new PostalSprite(atlas, ripples, 0, 0));
  const wave = put(new PostalSprite(atlas, ripples, 0, 0));
  // 栈道是可逐块受力的 16×16 瓦片；桥墩及斜撑在水波前遮挡。
  terrain(0, 312, 427, 28, 0, 246, 'bridge');
  const bridge = Array.from({ length: 27 }, (_, i) => terrain(i * 16, 296, 16, 16, i * 16, 230, `deck:${i}`));
  const mailbox = put(new PostalSprite(atlas, atlas.strip(0, 676, 24, 48, 2), 91, 183, 'mail'));
  const lamp = terrain(332, 676, 12, 12, 0, 0);
  const fruit = terrain(320, 676, 12, 12, 0, 0, 'fruit');
  const herbs = new Graphics()
    .rect(1, 4, 1, 3).fill(day ? 0x63924e : 0x265f59)
    .rect(2, 3, 1, 4).fill(day ? 0x9daf59 : 0x53896b)
    .rect(3, 5, 3, 1).fill(day ? 0xc8b769 : 0x797866)
    .rect(6, 2, 1, 5).fill(day ? 0x8d9f58 : 0x476b62)
    .rect(7, 2, 2, 1).fill(day ? 0xf4d784 : 0xad9b6d)
    .rect(9, 5, 2, 2).fill(day ? 0x718f47 : 0x326659);
  container.addChild(herbs);
  const platform = [188, 259].map((x, i) =>
    Array.from({ length: 3 }, (_, j) => terrain(80 + j * 16, 676, 16, 16, x + j * 16, i ? p.lastY : p.firstY, `platform:${i}`)));
  const shadow = new Graphics()
    .rect(0, 1, 13, 1).fill({ color: 0x28182a, alpha: 0.28 })
    .rect(3, 0, 7, 3).fill({ color: 0x28182a, alpha: 0.18 });
  // 信使离地时阴影仍贴着桥面或下一阶跳台。
  container.addChild(shadow);
  const postage = character.strip(128, 0, 32, 32);
  const courier = put(new PostalSprite(character, character.strip(0, 0, 32, 32, 3), p.startX - 16, p.groundY - 32, 'courier'));
  const gear = put(new PostalSprite(atlas, atlas.strip(48, 708, 16, 16, 12), p.gearX - 8, p.gearY - 8, 'gear'));
  const stamp = put(new PostalSprite(character, postage, p.stampX - 16, p.stampY - 26, 'stamp'));
  const envelope = put(new PostalSprite(character, postage, 0, 0, 'mail'));
  const signal = new Graphics()
    .rect(0, 2, 5, 1).fill(0xffe4a3).rect(2, 0, 1, 5).fill(0xffe4a3)
    .rect(10, 7, 3, 1).fill(0xffd778).rect(11, 6, 1, 3).fill(0xffd778)
    .rect(-7, 12, 3, 1).fill(0xffcf7d).rect(-6, 11, 1, 3).fill(0xffcf7d);
  container.addChild(signal);

  let elapsed = 0;
  let wind = 0;
  let current = 0;
  let mill = 0;
  let wheel = 0;
  let gearDrive = 0;
  let orchardBeat = -1;
  let orchardX = 55;
  let orchardY = 137;
  let orchardPicked = false;
  const groveBeat = [0, 0];
  const groveMoved = [false, false];
  const cloudBeat = [0, 0, 0];
  const cloudOffset = [0, 0, 0];
  const firstCloudX = [129, 238, 69];
  const platformBeat = [0, 0];
  let mailOpen = false;
  let mailTime = -1;
  let courierBeat = 0;
  let stampBeat = 0;
  let villageLights = day ? 0 : (1 << houses.length) - 1;
  let celestialWarm = false;
  let windowBits = 0;
  let herbTime = -1;
  let herbX = 0;
  let herbY = 0;
  let rippleX = 0;
  let rippleY = 0;
  let rippleTime = -1;
  let bridgeIndex = -1;
  let bridgeTime = -1;
  let hover: string | null = null;

  function hit(wx: number, wy: number): string | null {
    const x = camera.worldX(wx);
    const y = camera.worldY(wy);
    if (!between(x, 0, 427) || !between(y, 0, 274)) return null;
    for (let i = hitables.length - 1; i >= 0; i--) {
      const object = hitables[i]!;
      if (object.hit(x, y)) return object.target;
    }
    if (between(x, 372, 385)) {
      if (between(y, 132, 142)) return 'window:0';
      if (between(y, 148, 159)) return 'window:1';
    }
    if (x > 353 + Math.max(0, 160 - y) / 3 && x < 401 - Math.max(0, 167 - y) / 4 && between(y, 120, 177)) return 'mill';
    if (y >= 248) return 'river';
    if ((between(x, 335, 367) && between(y, 206, 223)) || (x > 207 && y > 221 && y < 230)) return 'stream';
    for (let i = 0; i < houses.length; i++) {
      const [hx, hy] = houses[i]!;
      if (between(x, hx - 2, hx + 5) && between(y, hy - 4, hy + 3)) return `house:${i}`;
    }
    if (y > 194) return 'terrace';
    return y > 173 ? 'ridges' : 'sky';
  }

  function rippleAt(x: number, y: number, ctx: HdFrameContext): void {
    rippleX = x;
    rippleY = y;
    rippleTime = ctx.reduced ? 0.24 : 0;
    current = 1;
  }

  function input(event: SceneInput, ctx: HdFrameContext): void {
    if (event.kind === 'move') {
      hover = ctx.exploring ? hit(event.x, event.y) : null;
      return;
    }
    if (event.kind === 'edge') {
      gearDrive = Math.max(gearDrive, Math.min(0.5, Math.hypot(event.dx, event.dy) * 0.045));
      return;
    }
    if (event.kind === 'drag') {
      if (ctx.exploring && !ctx.reduced) camera.drag(event.dx);
      return;
    }
    const x = camera.worldX(event.x);
    const y = camera.worldY(event.y);
    const target = event.target ?? hit(event.x, event.y);
    switch (target) {
      case 'gear':
        gearDrive = 1;
        if (ctx.mode === 'hero' || ctx.exploring || ctx.reduced) route.start(ctx.reduced);
        break;
      case 'mail':
        mailOpen = !mailOpen;
        mailTime = ctx.reduced ? 0.28 : 0;
        break;
      case 'courier': courierBeat = 0.6; break;
      case 'stamp': stampBeat = 0.7; break;
      case 'platform:0': platformBeat[0] = 0.4; break;
      case 'platform:1': platformBeat[1] = 0.4; break;
      case 'orchard':
        orchardBeat = ctx.reduced ? 1 : 0;
        orchardPicked = !orchardPicked;
        orchardX = x < 32 ? 19 : 55;
        orchardY = y < 88 ? 69 : 137;
        break;
      case 'fruit': orchardPicked = false; break;
      case 'grove:0': groveBeat[0] = 0.9; groveMoved[0] = !groveMoved[0]; current = Math.max(0.6, current); break;
      case 'grove:1': groveBeat[1] = 0.9; groveMoved[1] = !groveMoved[1]; current = Math.max(0.6, current); break;
      case 'celestial':
        celestialWarm = !celestialWarm;
        cloudBeat[2] = celestialWarm ? 1 : -1;
        break;
      case 'ridges': case 'sky': case 'cloud:0': case 'cloud:1': case 'cloud:2': {
        const i = target.startsWith('cloud:') ? Number(target.slice(6)) : x < 110 ? 2 : x < 220 ? 0 : 1;
        const dir = x > firstCloudX[i]! + 18 ? -1 : 1;
        cloudBeat[i] = dir;
        cloudOffset[i] = Math.max(-17, Math.min(17, cloudOffset[i]! + 8 * dir));
        wind = Math.max(0.65, wind);
        break;
      }
      case 'mill': case 'sails':
        wind = 1;
        current = Math.max(0.45, current);
        if (ctx.reduced) mill = (mill + 3) % 36;
        break;
      case 'wheel':
        current = 1;
        if (ctx.reduced) wheel = (wheel + 3) % 16;
        rippleAt(351, 222, ctx);
        break;
      case 'window:0': windowBits ^= 1; break;
      case 'window:1': windowBits ^= 2; break;
      case 'river': case 'stream': rippleAt(x, y, ctx); break;
      case 'terrace':
        herbX = x;
        herbY = y;
        herbTime = ctx.reduced ? 0.18 : 0;
        current = Math.max(0.55, current);
        break;
      default:
        if (target?.startsWith('house:')) {
          villageLights ^= 1 << Number(target.slice(6));
        } else if (target === 'bridge' || target?.startsWith('deck:')) {
          if (bridgeIndex >= 0) {
            const last = bridge[bridgeIndex]!.sprite;
            last.y = 230;
            last.tint = 0xffffff;
          }
          bridgeTime = ctx.reduced ? 0.2 : 0;
          bridgeIndex = Math.min(26, Math.max(0, x >> 4));
        }
    }
  }

  function update(ctx: HdFrameContext): void {
    camera.resize(ctx.w, ctx.h, ctx.dpr, ctx.exploring);
    container.position.set(camera.x, camera.y);
    container.scale.set(camera.scale);
    const reduced = ctx.reduced;
    const calm = ctx.mode === 'ambient' && !ctx.exploring;
    const dt = reduced ? 0 : ctx.dt;
    elapsed += dt * (calm ? 0.44 : 1);
    const started = route.phase;
    route.update(dt, reduced);
    const phase = route.phase;
    const lit = phase === 'lit';
    if (started !== phase && phase === 'land') platformBeat[route.x === p.firstX ? 0 : 1] = 0.26;
    if (started !== phase && lit && !reduced) wind = Math.max(0.4, wind);
    if (mailTime >= 0) mailTime += dt;
    if (rippleTime >= 0) rippleTime += dt;
    if (orchardBeat >= 0) orchardBeat += dt;
    if (bridgeTime >= 0) bridgeTime += dt;
    if (herbTime >= 0) herbTime += dt;
    courierBeat = Math.max(0, courierBeat - dt);
    stampBeat = Math.max(0, stampBeat - dt);
    gearDrive = Math.max(0, gearDrive - dt * 1.5);
    wind = Math.max(0, wind - dt * 0.65);
    current = Math.max(0, current - dt * 0.72);
    const env = dt * (calm ? 0.45 : 1);
    mill = (mill + env * (1 + wind * 9 + (lit ? 2 : 0))) % 36;
    wheel = (wheel + env * (3 + current * 18)) % 16;
    sails.pose(Math.floor(mill));
    waterwheel.pose(Math.floor(wheel));
    spill.pose(reduced ? (current ? 2 : 0) : Math.floor(elapsed * (day ? 7 : 5) + wheel / 4) % 8);
    spill.sprite.alpha = current > 0 ? 0.72 + current * 0.28 : day ? 0.48 : 0.6;
    for (let i = 0; i < skyClouds.length; i++) {
      const beat = cloudBeat[i]!;
      cloudBeat[i] = Math.sign(beat) * Math.max(0, Math.abs(beat) - dt * 0.44);
      const drift = reduced ? 0 : 12 * Math.sin(elapsed * (0.07 + i * 0.02) + i);
      const cloud = skyClouds[i]!.sprite;
      cloud.x = firstCloudX[i]! + Math.round(cloudOffset[i]! + 6 * beat + drift);
      cloud.y = (i === 0 ? 151 : i === 1 ? 147 : 165) + Math.round(Math.abs(beat) * 2);
    }
    celestial.sprite.tint = celestialWarm ? (day ? 0xffc976 : 0xc4d9ff) : 0xffffff;
    for (let i = 0; i < village.length; i++) village[i]!.visible = (villageLights & (1 << i)) !== 0;
    const flutter = orchardBeat >= 0 && orchardBeat < 1.2 ? Math.sin(orchardBeat * 13) * (1 - orchardBeat / 1.2) : 0;
    const orchardPose = reduced ? (orchardPicked ? 1 : 0) : Math.round(1.75 * flutter + Math.sin(elapsed * 1.1) * 0.65);
    orchard.pose(orchardPose < 0 ? 2 - orchardPose : orchardPose);
    for (let i = 0; i < groves.length; i++) {
      const beat = groveBeat[i]!;
      groveBeat[i] = Math.max(0, beat - dt);
      groves[i]!.pose(reduced ? (groveMoved[i] ? 1 : 0) : beat > 0 ? (Math.floor(beat * 11) % 2 + 1) : 0);
    }
    fruit.sprite.visible = orchardPicked;
    if (orchardPicked) {
      const f = Math.min(1, Math.max(0, orchardBeat));
      fruit.sprite.position.set(orchardX + Math.round(10 * f) - 6, Math.round(orchardY + (224 - orchardY) * f * f) - 6);
    }
    for (let i = 0; i < platform.length; i++) {
      const beat = platformBeat[i]!;
      platformBeat[i] = Math.max(0, beat - dt);
      const dip = !reduced && beat > 0.08 ? 1 : 0;
      for (const tile of platform[i]!) {
        tile.sprite.y = (i ? p.lastY : p.firstY) + dip;
        tile.sprite.tint = beat > 0 ? 0xffd99d : 0xffffff;
      }
    }
    herbs.visible = herbTime >= 0 && herbTime < 0.8;
    if (herbs.visible) {
      const sway = reduced ? 1 : Math.round(Math.sin(herbTime * 14) * 2);
      herbs.position.set(herbX - 5 + sway, herbY - 6);
      herbs.alpha = Math.min(1, (0.8 - herbTime) * 4);
    }
    if (bridgeIndex >= 0) {
      const beat = Math.max(0, 1 - bridgeTime * 1.2);
      const tile = bridge[bridgeIndex]!.sprite;
      tile.y = !reduced && beat > 0.72 ? 231 : 230;
      tile.tint = beat > 0 ? 0xffddaa : 0xffffff;
      const lampIndex = Math.min(5, Math.round((bridgeIndex * 16 - 23) / 74));
      lamp.sprite.visible = beat > 0;
      lamp.sprite.position.set(pierLamps[Math.max(0, lampIndex)]! - 6, 242);
      if (beat <= 0) bridgeIndex = -1;
    } else lamp.sprite.visible = false;
    ripple.sprite.visible = rippleTime >= 0 && rippleTime < 1;
    if (ripple.sprite.visible) {
      ripple.sprite.position.set(rippleX - 6 + Math.floor(7 * rippleTime), rippleY - 6 + Math.floor(rippleTime * 3));
      ripple.sprite.alpha = 1 - rippleTime * 0.75;
    }
    wave.sprite.visible = current > 0;
    wave.sprite.position.set(330 - Math.floor((1 - current) * 25), 219);
    wave.sprite.alpha = current * 0.7;
    for (let i = 0; i < windows.length; i++) {
      const shutter = (windowBits & (1 << i)) !== 0;
      windows[i]!.sprite.visible = lit || shutter;
      windows[i]!.sprite.alpha = lit && shutter ? 0.42 : 1;
    }
    mailbox.pose(mailOpen || hover === 'mail' ? 1 : 0);
    envelope.sprite.visible = mailOpen && mailTime < 1.1;
    if (envelope.sprite.visible) envelope.sprite.position.set(89, 175 - Math.round(Math.min(1, mailTime * 3) * 11));
    const landing = route.x >= 259 ? 1 : between(route.x, 188, 236) ? 0 : -1;
    const ground = landing >= 0 ? platform[landing]![0]!.sprite.y : p.groundY;
    shadow.position.set(route.x - 6, ground - 1);
    shadow.alpha = route.phase === 'jump' ? 0.55 : 0.9;
    const bounce = (phase === 'idle' || lit) && !reduced && courierBeat > 0 ? Math.round(Math.sin(courierBeat / 0.6 * Math.PI) * 5) : 0;
    const feet = phase === 'land' || phase === 'stamp' || lit ? ground : route.y;
    courier.sprite.position.set(route.x - 16, feet - 32 - bounce);
    courier.pose(phase === 'charge' || phase === 'land' ? 2 : phase === 'jump' ? 1 + (Math.floor(elapsed * 13) % 2) : courierBeat > 0 ? 1 : 0);
    const gearTurn = phase === 'charge' ? 3 + elapsed * 14 : lit ? 1 : 0;
    gear.pose(reduced ? (lit || gearDrive ? 1 : 0) : Math.floor(gearDrive * 6 + gearTurn) % 12);
    gear.sprite.tint = hover === 'gear' || phase === 'charge' ? 0xfee0a0 : 0xffffff;
    const bob = !reduced && (phase === 'idle' || lit && stampBeat > 0)
      ? Math.round(Math.sin(elapsed * 2.6) * (stampBeat > 0 ? 4 : 1)) : 0;
    stamp.sprite.position.set(route.stampX - 16, route.stampY - 26 + bob);
    stamp.sprite.tint = stampBeat > 0 ? 0xffe48d : 0xffffff;
    signal.visible = lit || phase === 'stamp';
    if (signal.visible) {
      signal.position.set(route.stampX + (lit ? 13 : -11), route.stampY - (lit ? 8 : 1));
      signal.alpha = lit && day ? 0.75 : 1;
    }
  }

  return {
    id: 'kingdom', container, hit, input, update,
    get phase() {
      if (route.phase !== 'idle') return route.phase;
      return mailOpen && mailTime >= 0 && mailTime < 1.1 ? 'mail' : 'idle';
    },
    dispose() {
      container.destroy({ children: true });
      character.dispose();
      atlas.dispose();
    },
  };
}
