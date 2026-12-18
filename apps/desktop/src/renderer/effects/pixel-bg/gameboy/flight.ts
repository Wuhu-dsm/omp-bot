/** 扫描、采集和回传的一条因果链；逻辑以点阵世界像素和秒计量。 */

/** 点阵世界中的位置。 */
export interface PixelPoint {
  /** 横坐标。 */ x: number;
  /** 纵坐标。 */ y: number;
}

type FlightPhase = 'idle' | 'scanning' | 'scanned' | 'approaching' | 'collecting' | 'relaying' | 'sent';

const SCAN = 0.88;
const APPROACH = 0.72;
const COLLECT = 0.58;
const RELAY = 0.85;

/** 矿脉只有在扫掠波经过后才能采集，已耗尽的矿脉不再显示为目标。 */
export class MiningRun {
  /** 由渲染和无障碍反馈共享的动作阶段。 */
  phase: FlightPhase = 'idle';
  /** 扫描波的出发点。 */
  readonly source: PixelPoint = { x: 0, y: 0 };
  /** 起飞时飞船的位置，拉住相同的起点完成接近曲线。 */
  readonly departure: PixelPoint = { x: 0, y: 0 };
  /** 当前或刚完成采集的矿石序号。 */
  selected = -1;
  private time = 0;
  private range = 0;
  private marked = 0;
  private mined = 0;

  /** 采矿中的舱体不可中断；发现和回传结果保持到下一次操作。 */
  get busy(): boolean {
    return this.phase === 'approaching' || this.phase === 'collecting' || this.phase === 'relaying';
  }

  /** 可见扫码前沿的半径。 */
  get radius(): number { return this.range * Math.min(1, this.time / SCAN); }
  /** 飞船离开巡航线后的飞行进度。 */
  get approach(): number { return Math.min(1, this.time / APPROACH); }
  /** 采矿光束取样时钟。 */
  get extraction(): number { return Math.max(0, Math.min(1, (this.time - APPROACH) / COLLECT)); }
  /** 向空间站和边框传输的进度。 */
  get relay(): number { return Math.max(0, Math.min(1, (this.time - APPROACH - COLLECT) / RELAY)); }
  /** 回传后返回巡航线的时间。 */
  get sinceSent(): number { return Math.max(0, this.time - APPROACH - COLLECT - RELAY); }

  /** 向局部矿带发送扫描波。 */
  scan(x: number, y: number, range: number): void {
    if (this.busy) return;
    this.phase = 'scanning';
    this.time = 0;
    this.marked = 0;
    this.range = range;
    this.source.x = x;
    this.source.y = y;
  }

  /** 只有画面中已标记且未耗尽的矿脉允许起飞。 */
  mine(index: number, shipX: number, shipY: number): boolean {
    if (this.busy || !this.isMarked(index) || this.isMined(index)) return false;
    this.selected = index;
    this.departure.x = shipX;
    this.departure.y = shipY;
    this.phase = 'approaching';
    this.time = 0;
    return true;
  }

  /** 扫描波抵达并标记了这块矿。 */
  isMarked(index: number): boolean { return (this.marked & (1 << index)) !== 0; }
  /** 这一块矿已经收取。 */
  isMined(index: number): boolean { return (this.mined & (1 << index)) !== 0; }

  /** 探索保留分镜；减少动态时跳到同样的静态结果。 */
  advance(dt: number, reduced: boolean, deposits: readonly PixelPoint[]): void {
    if (this.phase === 'scanning') {
      this.time = reduced ? SCAN : this.time + dt;
      const limit = this.radius ** 2;
      for (let i = 0; i < deposits.length; i++) {
        const ore = deposits[i];
        if ((ore.x - this.source.x) ** 2 + (ore.y - this.source.y) ** 2 <= limit) this.marked |= 1 << i;
      }
      if (this.time >= SCAN) this.phase = (this.marked & ~this.mined) !== 0 ? 'scanned' : 'idle';
    } else if (this.busy) {
      this.time = reduced ? APPROACH + COLLECT + RELAY : this.time + dt;
      if (this.time < APPROACH) this.phase = 'approaching';
      else if (this.time < APPROACH + COLLECT) this.phase = 'collecting';
      else {
        this.mined |= 1 << this.selected;
        this.phase = this.time < APPROACH + COLLECT + RELAY ? 'relaying' : 'sent';
      }
    } else if (this.phase === 'sent' && !reduced) this.time += dt;
  }
}
