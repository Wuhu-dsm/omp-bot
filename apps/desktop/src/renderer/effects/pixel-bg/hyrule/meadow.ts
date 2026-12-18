/** 只弯折原画上的草冠和穗子，石块、地基与草根不动。 */
import { Mesh, MeshGeometry, type Texture } from 'pixi.js';
import { clamp } from '../hd-kit';
import { HEIGHT, WIDTH } from './art';
import type { Airflow, WindField } from './wind';

const TOP = 548;
const COLUMNS = 24;
const ROWS = 7;
const ROOTS = [664, 656, 673, 701, 723, 750, 752, 772, 784, 783, 789];

/** 草坡受风线，兼用于连续地面的区域命中。 */
export function meadowLine(x: number): number {
  const col = clamp(x * (ROOTS.length - 1) / WIDTH, 0, ROOTS.length - 1);
  const i = Math.floor(col);
  const from = ROOTS[i];
  return from + ((ROOTS[i + 1] ?? from) - from) * (col - i);
}

/** 用一张小型可变形网格携带连续草幅，不逐根重绘。 */
export function createMeadow(texture: Texture) {
  const xy = new Float32Array(COLUMNS * ROWS * 2);
  const uv = new Float32Array(xy.length);
  const ix = new Uint32Array((COLUMNS - 1) * (ROWS - 1) * 6);
  let next = 0;
  for (let col = 0; col < COLUMNS; col++) {
    for (let row = 0; row < ROWS; row++) {
      const i = col * ROWS + row;
      uv[2 * i] = col / (COLUMNS - 1);
      uv[2 * i + 1] = row / (ROWS - 1);
      xy[2 * i] = uv[2 * i] * WIDTH;
      xy[2 * i + 1] = uv[2 * i + 1] * (HEIGHT - TOP);
      if (col && row) {
        const a = i - ROWS - 1;
        ix[next++] = a;
        ix[next++] = i - 1;
        ix[next++] = i;
        ix[next++] = a;
        ix[next++] = i;
        ix[next++] = i - ROWS;
      }
    }
  }
  const geometry = new MeshGeometry({ positions: xy, uvs: uv, indices: ix });
  const mesh = new Mesh({ texture, geometry, y: TOP });
  const air: Airflow = { x: 0, y: 0 };
  const bendX = new Float32Array(COLUMNS);
  const bendY = new Float32Array(COLUMNS);

  function draw(field: WindField, now: number, motion: number, activity: number): void {
    for (let col = 0; col < COLUMNS; col++) {
      const x = col * WIDTH / (COLUMNS - 1);
      const root = meadowLine(x);
      field.sample(now, x, root - 35, air);
      const side = Math.min(1, x / 55, (WIDTH - x) / 55);
      const sway = Math.sin(now * 1.7 - x * 0.013) * 2.2 * motion;
      bendX[col] = (sway + air.x * 30) * activity * side;
      bendY[col] = (air.y * 14 + Math.abs(air.x) * 6) * activity;
      for (let row = 0; row < ROWS; row++) {
        const i = col * ROWS + row;
        const y = uv[2 * i + 1] * (HEIGHT - TOP);
        const tip = clamp((root + 19 - TOP - y) / 104, 0, 1);
        xy[2 * i] = x + bendX[col] * tip;
        xy[2 * i + 1] = y + bendY[col] * tip;
      }
    }
    geometry.getBuffer('aPosition').update();
  }

  function hit(x: number, y: number, hasGrass: (gx: number, gy: number) => boolean): boolean {
    const c = clamp(x * (COLUMNS - 1) / WIDTH, 0, COLUMNS - 1);
    const left = Math.floor(c);
    const right = Math.min(left + 1, COLUMNS - 1);
    const s = c - left;
    const tip = clamp((meadowLine(x) + 19 - y) / 104, 0, 1);
    return hasGrass(
      x - (bendX[left] + (bendX[right] - bendX[left]) * s) * tip,
      y - TOP - (bendY[left] + (bendY[right] - bendY[left]) * s) * tip,
    );
  }

  return { mesh, draw, hit, dispose: () => geometry.destroy() };
}
