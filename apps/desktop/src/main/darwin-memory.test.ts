import { expect, test } from 'bun:test';
import { parseDarwinMemory } from './darwin-memory';

test('按二进制单位换算物理内存足迹，忽略变化符号', () => {
  const samples = parseDarwinMemory('PID MEM\n 120 1.5G+\n121 512K\r\n122 0B\n123 2M-\n124 0.25T\n125 1.1K');
  expect([...samples]).toEqual([[120, 1610612736], [121, 524288], [122, 0], [123, 2097152],
    [124, 274877906944], [125, 1126]]);
});

test('不把已消失的进程、未知单位和非法行计为零', () => {
  const samples = parseDarwinMemory(`PID MEM\n0 3K\n-1 23B\n1.2 5G\n120 -1M\n121 512X\n122 3M extra\n123 ${'9'.repeat(310)}G`);
  expect(samples.size).toBe(0);
  expect(samples.get(124)).toBeUndefined();
  expect(parseDarwinMemory('').size).toBe(0);
});
