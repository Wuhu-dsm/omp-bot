/** 桥叶、航标、排队灯和载具共用交通状态；不以动画结束时间推定通行权。 */
import { Graphics, Sprite } from 'pixi.js';
import type { HdSharedTextures } from '../hd-kit';
import type { Art } from './atlas';
import type { Traffic } from './traffic';

/** 将船、桥、路面的通行状态投影到世界坐标。 */
export function channel({ world, add, textures }: Art, shared: HdSharedTextures, traffic: Traffic) {
  const west = add('west', 652, 860, 'bridge');
  const east = add('east', 776, 860, 'bridge');
  west.pivot.set(0, 16);
  east.pivot.set(61, 16);
  const lamp = world.addChild(new Sprite(shared.glow));
  lamp.anchor.set(.5);
  lamp.position.set(815, 841);
  lamp.setSize(24);
  lamp.blendMode = 'add';
  // 闸杆在机座的铰点上转动，红白分段随杆移动，不随每帧重画。
  const base = world.addChild(new Graphics());
  base.rect(811, 841, 8, 13).fill(0x293747).rect(813, 842, 3, 9).fill(0xcab7a1);
  const arm = world.addChild(new Graphics());
  arm.position.set(815, 843);
  arm.rect(-1.6, -36, 3.2, 36).fill(0xe8d5b3);
  for (let y = -36; y < 0; y += 9) arm.rect(-1.6, y, 3.2, 5).fill(0xc94639);
  arm.circle(0, 0, 2.7).fill(0x874639);
  const wake = world.addChild(new Graphics());
  const tug = add('tug', 859, 968, 'boat');
  tug.anchor.set(.5, 1);
  return (t: number) => {
    const { gate, lift, boat } = traffic;
    west.rotation = -1.03 * lift;
    east.rotation = 1.03 * lift;
    lamp.tint = gate > 0 ? 0xff2414 : 0x69f6be;
    lamp.alpha = gate > 0 ? .8 : shared.theme === 'dark' ? .36 : .13;
    const u = Math.min(1, boat);
    const v = Math.max(0, boat - 1);
    const x = 849 - 132 * u - v * 2;
    const y = 997 - 56 * u - 55 * Math.min(2, v) - 25 * Math.max(0, v - 2) + 1.2 * Math.sin(t * 3);
    tug.position.set(x, y);
    tug.texture = boat < .68 ? textures.tug : textures.stern;
    tug.scale.set(boat < .68 ? -.92 + .39 * u : .89 - .17 * v, boat < .68 ? .92 - .39 * u : .89 - .17 * v);
    tug.rotation = .018 * Math.sin(2 * t);
    wake.clear();
    arm.rotation = -Math.PI * .5 * gate;
    for (let i = 0; i < 6; i++) {
      const width = tug.width * (.6 + .1 * i);
      const sy = y - 4 + i * 3 + Math.sin(i + t * 3);
      wake.moveTo(x - width, sy).lineTo(x - width * .21, sy - 1).moveTo(x + width, sy).lineTo(x + width * .32, sy - 1);
    }
    wake.stroke({ color: 0xc7edfa, width: 1.3, alpha: shared.theme === 'light' ? .58 : .25 });
  };
}

/** 画面与命中共用路标中心，向海的箭头也要避开下沿的键盘操作条。 */
export const forkSigns = [
  { x: 1616, y: 770, route: 'canal' },
  { x: 1630, y: 884, route: 'coast' },
] as const;

/** 轮影、车尾和车灯用同一轴距，变道拐弯时切到斜向帧。 */
export function boulevard({ add, world, textures }: Art, shared: HdSharedTextures, traffic: Traffic) {
  add('road', 934, 810, 'street');
  const reflection = add('wet', 2090, 881, '');
  const shadow = add('shadow', 1387, 892, '');
  shadow.alpha = shared.theme === 'light' ? .38 : .56;
  const vehicles = traffic.cars.map((car, i) => {
    const tyre = world.addChild(new Sprite(shared.glow));
    tyre.anchor.set(.5);
    tyre.tint = 0x090811;
    const body = add('coupe', car.x, car.y, car.id);
    body.anchor.set(.5, .89);
    body.tint = [0xffffff, 0xffad89, 0xffdf89, 0xd9f5ff, 0xafd3dd, 0xd2e0ff, 0xffbf75][i];
    const tail = world.addChild(new Sprite(shared.glow));
    const lamp = world.addChild(new Sprite(shared.glow));
    for (const light of [tail, lamp]) { light.anchor.set(.5); light.blendMode = 'add'; }
    lamp.tint = 0xffde9c;
    tail.tint = 0xff260d;
    return { car, tyre, body, tail, lamp };
  });
  // 车辆穿过桥塔背面；塔身可直接请求通船，不让后车截走点击。
  add('keeper', 924, 792, 'bridge');
  const signs = world.addChild(new Graphics());
  for (const { x, y, route } of forkSigns) {
    const dy = route === 'canal' ? 24 : -24;
    signs.circle(x, y, 34).fill({ color: 0x101326, alpha: .89 }).stroke({ color: 0xffcd93, width: 2 });
    signs.moveTo(x + 12, y + dy * .48).lineTo(x - 11, y - dy * .48).lineTo(x - 11, y + dy * .18)
      .moveTo(x - 11, y - dy * .48).lineTo(x + 5, y - dy * .48).stroke({ width: 4, color: 0xffdfa4 });
  }
  signs.visible = false;
  return (sway: number, explore: boolean) => {
    const dark = shared.theme === 'dark';
    const wet = traffic.rain;
    reflection.alpha = (dark ? .24 : .04) + .45 * wet;
    shadow.skew.x = sway * 4.5;
    for (const { car, tyre, body, tail, lamp } of vehicles) {
      const { x, y, width: w, distance: s } = car;
      const turn = car.route === 'coast' && s > 5.22;
      const h = w * (turn ? .65 : .35);
      body.texture = turn ? textures.coupe1 : textures.coupe;
      body.position.set(x, y);
      body.setSize(w, h);
      tyre.position.set(x, y - h * .025);
      tyre.setSize(w * 1.58, h * .55);
      lamp.position.set(x - w * .48, y - h * .34);
      lamp.alpha = turn || car.parked ? 0 : (dark ? .75 : .09) + .25 * wet;
      lamp.setSize(w * (.22 + wet * .42), h * .42);
      tail.position.set(x + w * .46, y - h * .29);
      tail.setSize(Math.max(8, w * .18), Math.max(6, h * .32));
      tail.alpha = car.braking ? 1 : car.parked ? 0 : dark ? .63 : .1;
    }
    const show = explore && traffic.atFork;
    if (show && !signs.visible) world.addChild(signs);
    signs.visible = show;
  };
}
