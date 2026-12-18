/** 所有信号都由实心点阵组成，不使用抗锯齿曲线和透明混色。 */
import type { Graphics } from 'pixi.js';
import type { PixelPoint } from './flight';
import { lcdTone } from './raster';

/** 画轮廓定位的四个液晶角标。 */
export function brackets(g: Graphics, x: number, y: number, r: number, color: number): void {
  const cx = Math.round(x);
  const cy = Math.round(y);
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    const dx = cx + a * r;
    const dy = cy + b * r;
    g.rect(dx - (a > 0 ? 6 : 0), dy, 7, 1);
    g.rect(dx, dy - (b > 0 ? 6 : 0), 1, 7);
  }
  g.fill(color);
}

/** 由像素环分段绘制可扫过物件的方向波。 */
export function arc(g: Graphics, x: number, y: number, r: number, start: number, sweep: number, color: number, step = 1): void {
  if (r < 1) return;
  const dots = Math.max(1, Math.ceil(Math.abs(sweep) * r / step));
  let prevX = Infinity;
  let prevY = Infinity;
  for (let i = 0; i <= dots; i++) {
    const angle = start + sweep * i / dots;
    const px = Math.round(x + r * Math.cos(angle));
    const py = Math.round(y + r * Math.sin(angle));
    if (px === prevX && py === prevY) continue;
    g.rect(px, py, 1, 1);
    prevX = px;
    prevY = py;
  }
  g.fill(color);
}

/** 采矿锥以四阶有序抖动组成数束硬边点线。 */
export function extractionBeam(g: Graphics, from: PixelPoint, to: PixelPoint, progress: number, palette: readonly number[]): void {
  for (let beam = -1; beam <= 1; beam++) {
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y)));
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const px = Math.round(from.x + (to.x - from.x) * u);
      const py = Math.round(from.y + (to.y + beam * 4 - from.y) * u);
      const brightness = beam === 0 ? .96 : .49 + .24 * Math.cos((u - progress * 2) * 18);
      g.rect(px, py, 1, 1).fill(palette[lcdTone(brightness, px, py)]);
    }
  }
}

/** 取样实际矿点—站—栏边路径，只强化正在传输的近端片段。 */
export function telemetry(g: Graphics, from: PixelPoint, to: PixelPoint, progress: number, bend: number,
  trace: number, lead: number): void {
  const steps = Math.max(2, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) + Math.abs(bend)));
  const end = Math.min(1, progress);
  const head = Math.ceil(end * steps);
  for (let i = 0; i <= head; i += 3) {
    const t = Math.min(end, i / steps);
    if (t > end - .15) break;
    g.rect(Math.round(from.x + (to.x - from.x) * t + bend * t * (1 - t)), Math.round(from.y + (to.y - from.y) * t), 1, 1);
  }
  if (head > steps * .15) g.fill(trace);
  const ySpan = to.y - from.y;
  for (let i = Math.max(0, head - Math.ceil(.15 * steps)); i <= head; i++) {
    const t = Math.min(end, i / steps);
    g.rect(Math.round(from.x + (to.x - from.x) * t + bend * t * (1 - t)), Math.round(from.y + ySpan * t), 1, 1);
  }
  g.fill(lead);
}

/** 数据写到栏边后，留下三组短响应栅格。 */
export function receipt(g: Graphics, x: number, y: number, direction: number, color: number): void {
  for (let i = 0; i < 3; i++) {
    g.rect(Math.round(x - i * direction * 3), Math.round(y - 4 + i), 1, 9 - 2 * i);
  }
  g.fill(color);
}
