/** 局部风包沿输入方向推进；草、鸟、浮石和余烬各在自己的世界位置取样。 */
const LIFETIME = 2.8;
const SPEED = 540;
const SLOTS = 16;

/** 复用的地景风速采样结果。 */
export interface Airflow {
  /** 横向分量，正值向右。 */ x: number;
  /** 纵向分量，正值向下。 */ y: number;
}

interface Gust extends Airflow {
  /** 单位传播方向的横分量。 */ dx: number;
  /** 单位传播方向的纵分量。 */ dy: number;
  /** 风包创建时的场景秒数。 */ start: number;
  /** 风包的初始强度。 */ force: number;
}

/** 用有限风包表示传播、侧向扩散和衰减，不改动远处未抵达的地面。 */
export class WindField {
  private readonly packets: Gust[] = Array.from({ length: SLOTS }, () => ({
    x: 0, y: 0, dx: 0, dy: 0, start: -Infinity, force: 0,
  }));
  private next = 0;
  private last = -Infinity;

  /** 发出沿指针或栏边输入方向传播的脉冲。返回是否获得有效方向。 */
  push(now: number, x: number, y: number, dx: number, dy: number, force: number, settled = false): boolean {
    const length = Math.hypot(dx, dy);
    if (!length) return false;
    if (settled) for (const packet of this.packets) packet.start = -Infinity;
    const gust = this.packets[this.next];
    this.next = (this.next + 1) % SLOTS;
    gust.x = x;
    gust.y = y;
    gust.dx = dx / length;
    gust.dy = dy / length;
    gust.start = settled ? now - 0.64 : now;
    gust.force = force;
    this.last = now;
    return true;
  }

  /** 当前是否仍处于有风反馈的时间段。 */
  active(now: number): boolean {
    return now - this.last < LIFETIME;
  }

  /** 在固定世界点取样；重叠风包叠加而逆向风包抵消。 */
  sample(now: number, x: number, y: number, out: Airflow): void {
    let vx = 0;
    let vy = 0;
    for (const gust of this.packets) {
      const age = now - gust.start;
      if (age < 0 || age >= LIFETIME) continue;
      const ox = x - gust.x;
      const oy = y - gust.y;
      const along = ox * gust.dx + oy * gust.dy;
      const across = oy * gust.dx - ox * gust.dy;
      const front = 98 + age * 116;
      const side = 66 + age * 150;
      const longitudinal = 1 - Math.abs(along - age * SPEED) / front;
      const lateral = 1 - Math.abs(across) / side;
      if (longitudinal <= 0 || lateral <= 0) continue;
      const force = longitudinal * lateral * (1 - age / LIFETIME) * gust.force;
      vx += gust.dx * force;
      vy += gust.dy * force;
    }
    const limit = Math.max(1, Math.hypot(vx, vy));
    out.x = vx / limit;
    out.y = vy / limit;
  }
}
