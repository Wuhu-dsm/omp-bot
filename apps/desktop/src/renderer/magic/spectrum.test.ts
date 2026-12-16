import { expect, test } from 'bun:test';
import { magicSpectrum } from './spectrum';

function luminance(rgb: string) {
  const channels = [1, 3, 5].map(offset => parseInt(rgb.slice(offset, offset + 2), 16) / 255);
  return channels.reduce((total, channel, index) => total + [0.2126, 0.7152, 0.0722][index] *
    (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4), 0);
}

function contrast(ink: string, surface: string) {
  const a = luminance(ink), b = luminance(surface);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('虹色掠过较亮的黄绿和较暗的蓝紫时，在两种会话表面仍保持正文对比度', () => {
  const { light, dark } = magicSpectrum({ word: 'ultrathink', hue: [0, 330] });
  for (const [palette, surface] of [[light, '#e5e9f2'], [dark, '#30323d']] as const) {
    expect(palette).toHaveLength(14);
    expect(new Set(palette).size).toBe(14);
    for (const stop of palette) expect(contrast(stop, surface)).toBeGreaterThanOrEqual(4.5);
    const dominant = (stop: string) => {
      const rgb = [1, 3, 5].map(offset => parseInt(stop.slice(offset, offset + 2), 16));
      return rgb.indexOf(Math.max(...rgb));
    };
    expect([0, 5, 9, 12].map(index => dominant(palette[index]))).toEqual([0, 1, 2, 0]);
  }
});
