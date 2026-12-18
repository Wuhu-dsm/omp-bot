/** 用真实对话图像的邻近背景像素估算 WCAG 对比度，不只比对 CSS token。 */
import assert from 'node:assert/strict';
import { join } from 'node:path';

/** 将当前正文和核心图标的前景颜色与实际截图邻域对比，输出最不利样本。 */
export async function inspectContrast({ app, page, output }, name) {
  const probes = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    function makeProbe(color, points) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return { foreground: [...ctx.getImageData(0, 0, 1, 1).data], points };
    }
    const reader = document.querySelector('.stream-scroll').getBoundingClientRect();
    const body = [];
    for (const paragraph of document.querySelectorAll('.stream-scroll .stream-prose p')) {
      const text = paragraph.firstChild;
      if (text?.nodeType !== Node.TEXT_NODE || text.length < 8) continue;
      const range = new Range();
      range.setStart(text, 0);
      range.setEnd(text, 6);
      const rect = range.getBoundingClientRect();
      if (rect.top < reader.top + 5 || rect.bottom > reader.bottom - 5 || range.getClientRects().length !== 1) continue;
      const points = [0.1, 0.4, 0.7, 0.9].flatMap(step => {
        const x = Math.round(rect.left + step * rect.width);
        return [[x, Math.floor(rect.top - 2)], [x, Math.ceil(rect.bottom + 2)]];
      });
      body.push(makeProbe(getComputedStyle(paragraph).color, points));
      if (body.length >= 5) break;
    }
    const icons = [];
    for (const selector of ['#sidebarToggleBtn svg', '#rightDrawerToggleBtn svg']) {
      const svg = document.querySelector(selector);
      const path = [...svg.querySelectorAll('path, rect, line')].find(node => getComputedStyle(node).stroke !== 'none');
      const color = path ? getComputedStyle(path).stroke : getComputedStyle(svg).color;
      const { left, right, top, bottom, width, height } = svg.getBoundingClientRect();
      if (!width || !height) continue;
      const x = Math.round(left + width / 2), y = Math.round(top + height / 2);
      icons.push(makeProbe(color, [[Math.floor(left - 2), y], [Math.ceil(right + 2), y],
        [x, Math.floor(top - 2)], [x, Math.ceil(bottom + 2)]]));
    }
    return { body, icons };
  });
  assert.ok(probes.body.length && probes.icons.length, `${name} 缺少可读的正文或核心图标`);
  const contrast = await app.evaluate(({ nativeImage }, { file, probes }) => {
    const image = nativeImage.createFromPath(file);
    const { width, height } = image.getSize();
    const pixels = image.toBitmap();
    const linear = value => (value <= 10.31475 ? value / 3294.6 : ((value / 255 + 0.055) / 1.055) ** 2.4);
    const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    function sample({ foreground, points }) {
      const opacity = foreground[3] / 255;
      return points.filter(([x, y]) => x >= 0 && y >= 0 && x < width && y < height).map(([x, y]) => {
        const i = (y * width + x) * 4;
        const rgb = [pixels[i + 2], pixels[i + 1], pixels[i]];
        const paper = luminance(rgb);
        const ink = luminance(rgb.map((channel, n) => channel * (1 - opacity) + foreground[n] * opacity));
        return (Math.max(paper, ink) + 0.05) / (Math.min(paper, ink) + 0.05);
      });
    }
    return { body: Math.min(...probes.body.flatMap(sample)), icons: Math.min(...probes.icons.flatMap(sample)) };
  }, { file: join(output, `${name}.png`), probes });
  console.log(`对比度采样 ${name}：正文 ${contrast.body.toFixed(2)}:1，关键图标 ${contrast.icons.toFixed(2)}:1`);
  assert.ok(contrast.body >= 4.5, `${name} 正文背景对比度低于 4.5:1`);
  assert.ok(contrast.icons >= 3, `${name} 关键图标背景对比度低于 3:1`);
}
