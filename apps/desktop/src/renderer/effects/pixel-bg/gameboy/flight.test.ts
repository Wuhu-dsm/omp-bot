import { expect, test } from 'bun:test';
import { cameraFor, LCD, lcdTone } from './raster';
import { MiningRun } from './flight';

const deposits = [{ x: 334, y: 220 }, { x: 380, y: 195 }, { x: 80, y: 239 }];

test('扫掠经过矿石才标记矿点，未扫描的远矿不能开采', () => {
  const run = new MiningRun();
  expect(run.mine(0, 182, 202)).toBe(false);
  run.scan(305, 218, 100);
  run.advance(0.1, false, deposits);
  expect(run.isMarked(0)).toBe(false);
  run.advance(0.8, false, deposits);
  expect(run.phase).toBe('scanned');
  expect(run.isMarked(0)).toBe(true);
  expect(run.isMarked(1)).toBe(true);
  expect(run.isMarked(2)).toBe(false);
  expect(run.mine(2, 182, 202)).toBe(false);
});

test('只采选中的矿，先采集再经空间站转发，抵达结果在空闲时保留', () => {
  const run = new MiningRun();
  run.scan(305, 218, 100);
  run.advance(0.9, false, deposits);
  expect(run.mine(1, 182, 202)).toBe(true);
  expect(run.phase).toBe('approaching');
  run.advance(0.8, false, deposits);
  expect(run.phase).toBe('collecting');
  expect(run.isMined(1)).toBe(false);
  run.advance(0.6, false, deposits);
  expect(run.phase).toBe('relaying');
  expect(run.isMined(1)).toBe(true);
  expect(run.isMined(0)).toBe(false);
  expect(run.mine(0, 370, 182)).toBe(false);
  run.advance(0.44, false, deposits);
  expect(run.phase).toBe('relaying');
  run.advance(0.38, false, deposits);
  expect(run.phase).toBe('sent');
  run.advance(40, false, deposits);
  expect(run.phase).toBe('sent');
  expect(run.mine(1, 370, 182)).toBe(false);
  expect(run.mine(0, 370, 182)).toBe(true);
});

test('减少动态时可分别发现矿点并直接完成回传', () => {
  const run = new MiningRun();
  run.scan(334, 220, 30);
  run.advance(0, true, deposits);
  expect(run.phase).toBe('scanned');
  expect(run.mine(0, 182, 202)).toBe(true);
  run.advance(0, true, deposits);
  expect(run.phase).toBe('sent');
  expect(run.isMined(0)).toBe(true);
});

test('有序点阵只输出四阶硬色，半明度用相邻两阶等量交错', () => {
  const patch = Array.from({ length: 16 }, (_, i) => lcdTone(0.5, i % 4, i >> 2));
  expect(patch).toEqual([1, 2, 1, 2, 2, 1, 2, 1, 1, 2, 1, 2, 2, 1, 2, 1]);
  for (const colors of [LCD.light, LCD.dark]) {
    const ramp = Array.from({ length: 33 }, (_, i) => colors[lcdTone(i / 32, i, 0)]);
    expect(new Set(ramp)).toEqual(new Set(colors));
  }
});

test('生产图集只打包本主题四个原色，透空不含混合颜色', async () => {
  for (const theme of ['light', 'dark'] as const) {
    const png = await Bun.file(new URL(`./atlas-${theme}.png`, import.meta.url)).arrayBuffer();
    const bytes = new DataView(png);
    let colors: number[] = [];
    let alpha: number[] = [];
    for (let offset = 8; offset + 12 <= bytes.byteLength;) {
      const size = bytes.getUint32(offset);
      const tag = bytes.getUint32(offset + 4);
      if (tag === 0x504c5445) { // PLTE：图集实际允许的 RGB 色。
        for (let i = offset + 8; i < offset + 8 + size; i += 3) {
          colors.push(bytes.getUint8(i) << 16 | bytes.getUint8(i + 1) << 8 | bytes.getUint8(i + 2));
        }
      }
      if (tag === 0x74524e53) alpha = [...new Uint8Array(png, offset + 8, size)]; // tRNS：透空项。
      offset += size + 12;
    }
    // PNG 调色板可填充到字节边界，但透明项以外不得引入新原色。
    colors = colors.filter((_, i) => alpha[i] !== 0);
    expect(new Set(colors)).toEqual(new Set(LCD[theme]));
    expect(alpha).toEqual([0]);
  }
});

test('分数设备比例和窄窗也使用对齐的整倍物理像素', () => {
  expect(cameraFor(1280, 820, 1)).toMatchObject({ unit: 3, x: 0, y: 0 });
  const narrow = cameraFor(320, 420, 1.25);
  expect(narrow.unit * 1.25).toBe(1);
  expect(narrow.x * 1.25).toBeCloseTo(Math.round(narrow.x * 1.25));
  expect(narrow.y * 1.25).toBeCloseTo(Math.round(narrow.y * 1.25));
  expect(narrow.x + 334 * narrow.unit).toBeGreaterThan(0);
  expect(narrow.x + 334 * narrow.unit).toBeLessThan(320);
});
