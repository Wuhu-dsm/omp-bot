/** 共用路段、分岔与船车通行权边界。 */
import { expect, test } from 'bun:test';
import { Traffic } from './traffic';

function advance(traffic: Traffic, seconds: number) {
  for (let i = 0; i < seconds * 60; i++) traffic.step(1 / 60);
}

for (const route of ['canal', 'coast'] as const) {
  test(`只让选中车辆在岔口等待，再驶入 ${route === 'canal' ? '桥面' : '海滨坡道'}`, () => {
    const flow = new Traffic();
    flow.track('car');
    advance(flow, 4);
    expect(flow.atFork).toBe(true);
    const car = flow.cars[0];
    const other = flow.cars[1];
    const prior = other.route;
    flow.choose(route);
    expect(other.route).toBe(prior);
    advance(flow, 1.4);
    expect(car.distance).toBeGreaterThan(6);
    expect(route === 'canal' ? car.y < 860 : car.y > 930).toBe(true);
  });
}

test('船未过先封路，桥面净空再升桥，候车不穿桥，落桥才重新放行', () => {
  const flow = new Traffic();
  flow.request();
  const phases = new Set<string>();
  let queue = 0;
  for (let i = 0; i < 600; i++) {
    flow.step(1 / 60);
    phases.add(flow.phase);
    if (flow.lift > 0) {
      expect(flow.cars.some(c => c.route === 'canal' && c.distance > 8.3 && c.distance < 11.1)).toBe(false);
      queue = Math.max(queue, flow.cars.filter(c => c.braking).length);
    }
    if (flow.boat > 1 && flow.boat < 3) expect(flow.lift).toBe(1);
  }
  expect([...phases]).toEqual(['calling', 'blocking', 'raising', 'open', 'closing', 'cleared']);
  expect(queue).toBeGreaterThan(0);
  expect(flow.gate).toBe(0);
  expect(flow.cars.some(c => c.distance > 8.3)).toBe(true);
});

test('同一车队在雨中减速且等待间距更大', () => {
  const gaps = [false, true].map(raining => {
    const flow = new Traffic();
    flow.raining = raining;
    flow.request();
    advance(flow, 4.5);
    const lane = flow.cars.filter(c => !c.parked && c.route === 'canal').sort((a, b) => b.distance - a.distance);
    return lane[0].distance - lane[1].distance;
  });
  expect(gaps[1]).toBeGreaterThan(gaps[0]);
});
