/** 按 SDK 色域保留 14 级色相，并将各色的亮度约束到主题正文对比度。 */
import type { MagicKeyword } from '@omp-bot/protocol';

function linear(value: number) {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function tone(hue: number, saturation: number, luminance: number) {
  const phase = ((hue % 360 + 360) % 360) / 30;
  const factor = (offset: number) => {
    const k = (offset + phase) % 12;
    return Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  const red = factor(0), green = factor(8), blue = factor(4);
  let low = 0, high = 1;
  for (let step = 0; step < 10; step++) {
    const l = (low + high) / 2;
    const c = saturation * Math.min(l, 1 - l);
    const y = 0.2126 * linear(l - c * red) + 0.7152 * linear(l - c * green) + 0.0722 * linear(l - c * blue);
    if (y < luminance) low = l;
    else high = l;
  }
  const l = (low + high) / 2;
  const c = saturation * Math.min(l, 1 - l);
  const hex = (k: number) => Math.round((l - c * k) * 255).toString(16).padStart(2, '0');
  return `#${hex(red)}${hex(green)}${hex(blue)}`;
}

/** 逐级校准黄绿与蓝紫的实际相对亮度，而不是对所有色相指定同一 HSL 明度。 */
export function magicSpectrum({ hue, lightness = [62, 62] }: MagicKeyword) {
  const light: string[] = [];
  const dark: string[] = [];
  for (let step = 0; step < 14; step++) {
    const phase = step / 13;
    const h = hue[0] + (hue[1] - hue[0]) * phase;
    const bias = (lightness[0] + (lightness[1] - lightness[0]) * phase - 62) / 100;
    light.push(tone(h, 0.88, Math.min(0.135, 0.123 + bias * 0.13)));
    dark.push(tone(h, 0.83, Math.max(0.37, 0.44 + bias * 0.34)));
  }
  return { light, dark };
}
