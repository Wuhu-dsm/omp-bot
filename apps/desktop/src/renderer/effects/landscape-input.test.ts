/** 物件移动、空白按下与拖动回起点均不可误触。 */
import { expect, test } from 'bun:test';
import { Press } from './landscape-input';

test('五像素内须在同一物件上释放，不能让驶过的另一辆车接到点击', () => {
  const start = new Press(1, 80, 40, 'car', true);
  expect(start.finish(83, 44, 'car')).toBe('car');
  expect(start.finish(83, 44, 'gold')).toBeNull();
  expect(start.finish(84, 44, 'car')).toBeNull();
  expect(new Press(1, 80, 40, null, true).finish(80, 40, 'car')).toBeNull();
});

test('横拖越界后回到相同像素仍是拖动，首段距离完整', () => {
  const start = new Press(1, 100, 110, 'boat', true);
  expect(start.move(96, 110)).toBeUndefined();
  expect(start.move(88, 110)).toEqual({ dx: -12, dy: 0 });
  expect(start.move(100, 110)).toEqual({ dx: 12, dy: 0 });
  expect(start.finish(100, 110, 'boat')).toBeNull();
});
