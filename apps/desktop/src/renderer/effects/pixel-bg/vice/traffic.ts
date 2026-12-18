/** 沿岸共用一段单行路。里程在分岔之前共用，之后只有桥车受闸门约束。 */
type Route = 'canal' | 'coast';
type Crossing = 'idle' | 'calling' | 'blocking' | 'raising' | 'open' | 'closing' | 'cleared';
type Waypoint = readonly [metres: number, x: number, y: number, width: number];
const FORK = 4;
const STOP = 8.3;
const EXIT = 11.1;
const entry: Waypoint[] = [[-4, 3440, 976, 399], [0, 2700, 907, 365], [1, 2450, 956, 303],
  [2.2, 2136, 933, 235], [3.2, 1920, 907, 160], [FORK, 1785, 892, 131]];
const canal: Waypoint[] = [...entry, [5.3, 1540, 875, 81], [6, 1386, 861, 47], [7, 1181, 856, 44],
  [STOP, 856, 853, 42], [10, 714, 853, 39], [EXIT, 606, 855, 39], [13.5, 315, 866, 38]];
const coast: Waypoint[] = [...entry, [5.1, 1554, 901, 111], [5.7, 1397, 915, 116],
  [6.6, 1319, 962, 142], [7.8, 1156, 1109, 248], [8.6, 1014, 1246, 302]];

/** 所有位置、车宽与方向共用同一透视插值；不为命中另造一条线路。 */
class Vehicle {
  x = 0;
  y = 0;
  width = 0;
  braking = false;
  parked = false;
  selected = false;
  constructor(readonly id: string, public distance: number, public route: Route) { this.place(); }

  place() {
    const path = this.route === 'canal' ? canal : coast;
    let i = 1;
    while (i < path.length - 1 && path[i][0] < this.distance) i++;
    const prev = path[i - 1];
    const next = path[i];
    const k = (this.distance - prev[0]) / (next[0] - prev[0]);
    this.x = prev[1] + k * (next[1] - prev[1]);
    this.y = prev[2] + k * (next[2] - prev[2]);
    // 路过的车辆在外侧车道行驶，泊车位仅由街角的车使用。
    if (this.id !== 'car' && this.distance < 1) this.y += Math.min(135, (1 - this.distance) * 135);
    this.width = prev[3] + k * (next[3] - prev[3]);
  }
}

/** 船、闸、车的单向互锁；雨天减速并增大刹车距离。 */
export class Traffic {
  readonly cars = [new Vehicle('car', 0, 'canal'), new Vehicle('coral', 5.9, 'canal'),
    new Vehicle('gold', 9, 'canal'), new Vehicle('ivory', 11.8, 'canal'), new Vehicle('lagoon', 4.6, 'coast'),
    new Vehicle('pearl', 3.2, 'canal'), new Vehicle('saffron', 1.5, 'canal')];
  private readonly queue = this.cars.slice();
  follow?: Vehicle;
  crossing: Crossing = 'idle';
  action = 'idle';
  rain = 0;
  raining = false;
  lift = 0;
  boat = 0;
  gate = 0;

  constructor() { this.cars[0].parked = true; }

  /** 船在开桥前止于等待区，驶过旋转半径才可落桥。 */
  request(reduced = false) {
    if (reduced) {
      // 减少动态时直接在通船与通车两帧间切换，不能等一只暂停的时钟落桥。
      const open = this.crossing !== 'open';
      this.follow = undefined;
      this.action = 'cleared';
      this.crossing = open ? 'open' : 'cleared';
      this.gate = this.lift = Number(open);
      this.boat = open ? 2 : 4;
      if (open) {
        let beyond = EXIT;
        this.queue.sort((a, b) => a.distance - b.distance);
        for (const car of this.queue) {
          if (car.route !== 'canal' || car.distance <= STOP) continue;
          car.distance = Math.max(car.distance, beyond);
          car.place();
          beyond = car.distance + 1.12 + .36 * this.rain;
        }
      }
      return;
    }
    if (this.busy) return;
    this.crossing = 'calling';
    this.boat = 0;
    this.follow = undefined;
    this.action = 'cleared';
  }

  /** 等候驾驶者选路时，其后的车也不能越过。 */
  get atFork() { return this.follow?.distance === FORK && !this.follow.selected; }
  /** 车辆已在桥上时，封路不阻塞其驶离。 */
  get busy() { return this.crossing !== 'idle' && this.crossing !== 'cleared'; }
  /** 对外显示控制通行的实际阶段。 */
  get phase() { return this.busy ? this.crossing : this.atFork ? 'fork' : this.action; }

  /** 开始跟拍，已越过岔口的车沿原路继续。 */
  track(id: string) {
    const car = this.cars.find(item => item.id === id);
    if (!car) return;
    car.parked = false;
    car.selected = car.distance > FORK;
    this.follow = car;
    this.action = 'follow';
  }

  /** 仅作用于当前车，不改变其它车辆的默认路线。 */
  choose(route: Route) {
    if (!this.follow) this.track('car');
    const car = this.follow!;
    if (car.distance > FORK) return;
    car.route = route;
    car.selected = true;
    this.action = route;
  }

  /** 连续推进交通，一次只跨越一个互锁阶段。 */
  step(dt: number) {
    this.rain += (Number(this.raining) - this.rain) * (1 - Math.exp(-dt * 2.1));
    switch (this.crossing) {
      case 'calling':
        this.boat = Math.min(1, this.boat + dt * 1.1);
        if (this.boat === 1) this.crossing = 'blocking';
        break;
      case 'blocking':
        this.gate = Math.min(1, this.gate + dt * 2);
        if (this.gate === 1 && !this.cars.some(car => car.route === 'canal' && car.distance > STOP && car.distance < EXIT)) {
          this.crossing = 'raising';
        }
        break;
      case 'raising':
        this.lift = Math.min(1, this.lift + dt * .78);
        if (this.lift === 1) this.crossing = 'open';
        break;
      case 'open':
        this.boat = Math.min(3, this.boat + dt * .92);
        if (this.boat === 3) this.crossing = 'closing';
        break;
      case 'closing':
        this.lift = Math.max(0, this.lift - dt * .86);
        if (this.lift === 0) this.crossing = 'cleared';
        break;
      case 'cleared':
        this.gate = Math.max(0, this.gate - dt * 2.4);
        this.boat = Math.min(4, this.boat + dt * .6);
        break;
    }
    const closed = this.gate > 0 || this.crossing === 'blocking';
    this.queue.sort((a, b) => b.distance - a.distance);
    const gap = 1.12 + .36 * this.rain;
    let onBridge = Infinity, onCoast = Infinity;
    for (const car of this.queue) {
      if (car.parked) continue;
      const from = car.distance;
      const bridge = car.route === 'canal';
      const leading = from < FORK ? Math.min(onBridge, onCoast) : bridge ? onBridge : onCoast;
      let end = leading - gap;
      if (car === this.follow && !car.selected) end = Math.min(end, FORK);
      if (closed && bridge && from <= STOP) end = Math.min(end, STOP);
      const speed = (from < FORK ? 1.65 : 1.93) * (1 - .24 * this.rain);
      car.distance = Math.max(from, Math.min(end, from + dt * speed));
      car.braking = end - car.distance < .1;
      if (bridge) onBridge = car.distance;
      else onCoast = car.distance;
      if (car.distance >= (bridge ? 13.5 : 8.6)) {
        if (car === this.follow) { this.follow = undefined; this.action = 'idle'; }
        car.parked = car.id === 'car';
        let last = -.8;
        for (const other of this.cars) if (!other.parked) last = Math.min(last, other.distance);
        car.distance = car.parked ? 0 : last - 1.6;
        car.route = closed || bridge && car.id === 'ivory' ? 'coast' : 'canal';
      }
      car.place();
    }
  }
}
