/**
 * 赛博像素背景三方案核心逻辑回归测试
 * 验证：基础数学工具、点阵字模完整度、无浏览器下的确定性随机与单文件构建产物完整性
 */

import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BAYER4, clamp, createRng, hexToRgb, lerpRgba } from '../src/core.js';
import { DRONE_SPRITE, NANOBOT_FRAMES, PIXEL_GLYPHS } from '../src/pixel-glyphs.js';

describe('cyber-pixel-bg 核心基座与像素素材', () => {
  test('Bayer 4x4 矩阵覆盖 16 个规范化抖动阈值', () => {
    expect(BAYER4).toHaveLength(16);
    expect(Math.min(...BAYER4)).toBe(0);
    expect(Math.max(...BAYER4)).toBeLessThan(1);
  });

  test('确定性 PRNG 对同一 seed 生成一致序列', () => {
    const a = createRng(2077);
    const b = createRng(2077);
    const seqA = Array.from({ length: 8 }, () => a());
    const seqB = Array.from({ length: 8 }, () => b());
    expect(seqA).toEqual(seqB);
  });

  test('颜色解析与插值工具正确计算', () => {
    expect(hexToRgb('#f84fcc')).toEqual([248, 79, 204]);
    expect(hexToRgb('#00dbe4')).toEqual([0, 219, 228]);
    expect(lerpRgba([0, 0, 0], [100, 200, 50], 0.5, 1)).toBe('rgb(50,100,25)');
    expect(clamp(12, 0, 10)).toBe(10);
  });

  test('点阵汉字、π 标志与精灵尺寸均规范对齐', () => {
    for (const [key, rows] of Object.entries(PIXEL_GLYPHS)) {
      expect(rows.length).toBeGreaterThanOrEqual(5);
      const width = rows[0].length;
      for (const row of rows) {
        expect(row.length).toBe(width);
      }
      expect(key.length).toBeGreaterThan(0);
    }
    expect(DRONE_SPRITE).toHaveLength(5);
    expect(NANOBOT_FRAMES).toHaveLength(2);
  });

  test('单文件离线裁决台 HTML 成功构建并内联全部脚本与样式', () => {
    const outHtml = resolve(import.meta.dir, '../../../out/cyber-pixel-bg/cyber-pixel-lab.html');
    expect(existsSync(outHtml)).toBe(true);
    const content = readFileSync(outHtml, 'utf8');
    expect(content).toContain('九龙雨夜 · 霓虹天际线');
    expect(content).toContain('合成波 · 无限光网格');
    expect(content).toContain('电路霓虹 · 量子生态矩阵');
    expect(content).toContain('星耀蘑菇王国 · 深夜关卡');
    expect(content).toContain('海拉鲁静夜 · 篝火与神庙');
    expect(content).toContain('掌机星海 · 翠绿点阵宇宙');
    expect(content).toContain('罪恶海滨 · 迈阿密霓虹');
    expect(content).toContain('html[data-theme="light"]');
    expect(content).not.toContain('href="./styles.css"');
  });
});
