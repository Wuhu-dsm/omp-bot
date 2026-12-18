import { describe, expect, test } from 'bun:test';
import { PostalDelivery, PostalViewport } from './route';

describe('风车邮路', () => {
  test('两次落脚后邮章才离开跳台，送达后风车维持亮灯', () => {
    const route = new PostalDelivery();
    route.start(false);
    expect(route.phase).toBe('charge');
    route.update(0.48, false);
    expect(route.phase).toBe('jump');
    expect(route.y).toBeLessThan(200);
    route.start(false);
    expect(route.phase).toBe('jump');
    route.update(0.27, false);
    expect([route.phase, route.x, route.y]).toEqual(['land', 211, 215]);
    route.update(0.3, false);
    expect(route.phase).toBe('jump');
    route.update(0.34, false);
    expect([route.phase, route.x, route.y]).toEqual(['land', 278, 197]);
    route.update(0.31, false);
    expect(route.phase).toBe('stamp');
    expect(route.stampX).toBeGreaterThan(278);
    expect(route.stampX).toBeLessThan(365);
    route.update(0.4, false);
    route.update(12, false);
    expect([route.phase, route.stampX, route.stampY]).toEqual(['lit', 365, 113]);
  });

  test('减少动态保留落脚、邮章和亮灯结果；切换时不留半空的信使', () => {
    const route = new PostalDelivery();
    route.start(true);
    expect([route.phase, route.x, route.y]).toEqual(['lit', 278, 197]);
    route.start(false);
    route.update(0.4, false);
    expect(route.phase).toBe('jump');
    route.update(0, true);
    expect([route.phase, route.x, route.y]).toEqual(['lit', 278, 197]);
    expect([route.stampX, route.stampY]).toEqual([365, 113]);
  });

  test('分数 DPR 不重采样，批准原图的齿轮由可见图素反算', () => {
    const camera = new PostalViewport();
    camera.resize(1280, 820, 1, true);
    expect([camera.worldX(498), camera.worldY(675)]).toEqual([166, 225]);
    camera.resize(1280, 820, 1.25, true);
    expect(camera.scale * 1.25).toBe(4);
    expect(Number.isInteger(camera.x * 1.25)).toBe(true);
    expect(Number.isInteger(camera.y * 1.25)).toBe(true);
    expect([camera.worldX(489), camera.worldY(665)]).toEqual([166, 225]);
  });

  test('窄屏能沿邮路到两端，退出探索则恢复阅读取景', () => {
    const camera = new PostalViewport();
    camera.resize(320, 420, 1, false);
    const readingX = camera.x;
    camera.drag(-2000);
    camera.resize(320, 420, 1, true);
    expect(camera.worldX(319)).toBe(426);
    expect(camera.worldY(378)).toBeGreaterThan(229);
    camera.drag(4000);
    camera.resize(320, 420, 1, true);
    expect(camera.worldX(0)).toBe(0);
    camera.resize(320, 420, 1, false);
    expect(camera.x).toBe(readingX);
  });
});
