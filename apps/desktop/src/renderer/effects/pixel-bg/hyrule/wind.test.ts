import { describe, expect, test } from 'bun:test';
import { WindField } from './wind';

function velocity(field: WindField, time: number, x: number, y: number) {
  const value = { x: 0, y: 0 };
  field.sample(time, x, y, value);
  return value;
}

describe('云脊旷野的风场', () => {
  test('顺扫动方向先压过近草，再吹到远处鸟群；背风侧和高空不一起跳动', () => {
    const field = new WindField();
    field.push(0, 250, 650, 100, 0, 1);
    expect(velocity(field, 0.15, 332, 643).x).toBeGreaterThan(0.65);
    expect(velocity(field, 0.15, 592, 603).x).toBe(0);
    expect(velocity(field, 0.64, 592, 603).x).toBeGreaterThan(0.4);
    expect(velocity(field, 0.64, 592, 365)).toEqual({ x: 0, y: 0 });
    expect(velocity(field, 0.64, 195, 650)).toEqual({ x: 0, y: 0 });
    expect(velocity(field, 3.0, 720, 650)).toEqual({ x: 0, y: 0 });
    expect(field.active(3.0)).toBe(false);
  });

  test('反向斜扫会把火星带向左上，而不是全景统一向右', () => {
    const field = new WindField();
    field.push(5, 665, 755, -6, -2, 1);
    const ember = velocity(field, 5.42, 449, 683);
    expect(ember.x).toBeLessThan(-0.7);
    expect(ember.y).toBeLessThan(-0.2);
    expect(velocity(field, 5.42, 900, 810)).toEqual({ x: 0, y: 0 });
  });

  test('减少动态时允许直接查看风抵达断崖后的静态结果', () => {
    const field = new WindField();
    field.push(10, 250, 650, 1, 0, 1, true);
    expect(velocity(field, 10, 596, 650).x).toBeGreaterThan(0.7);
    expect(velocity(field, 10, 250, 650).x).toBe(0);
  });
});
