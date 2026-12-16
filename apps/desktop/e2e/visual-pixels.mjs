import { writeFile } from 'node:fs/promises';

/** 使用同一 Electron 的 PNG 解码器比较原图；差图不遮罩、不裁切。 */
export async function comparePixels(app, { reference, product, difference, viewport, regions }) {
  const { png, ...stats } = await app.evaluate(({ nativeImage }, { reference, product, viewport, regions }) => {
    const { width, height } = viewport;
    const decode = path => {
      const image = nativeImage.createFromPath(path);
      const size = image.getSize();
      if (size.width !== width || size.height !== height) {
        throw new Error(`截图尺寸 ${size.width}×${size.height} 不等于预期 ${width}×${height}`);
      }
      return image.toBitmap();
    };
    const before = decode(reference);
    const after = decode(product);
    const diff = Buffer.allocUnsafe(before.length);
    const threshold = 16;
    const box = { x: 0, y: 0, width, height };
    // 局部统计用同尺寸矩形。局部对齐只发生在统计中，原图的移动仍完整出现在全幅差图中。
    const compare = (a, b, paint) => {
      const w = Math.min(a.width, b.width);
      const h = Math.min(a.height, b.height);
      const pixels = w * h;
      let changed = 0;
      let material = 0;
      let sum = 0;
      let max = 0;
      for (let y = 0; y < h; y++) {
        let i = ((a.y + y) * width + a.x) * 4;
        let j = ((b.y + y) * width + b.x) * 4;
        for (let x = 0; x < w; x++, i += 4, j += 4) {
          const blue = Math.abs(before[i] - after[j]);
          const green = Math.abs(before[i + 1] - after[j + 1]);
          const red = Math.abs(before[i + 2] - after[j + 2]);
          const alpha = Math.abs(before[i + 3] - after[j + 3]);
          const delta = Math.max(blue, green, red, alpha);
          if (delta) changed++;
          if (delta > threshold) material++;
          sum += delta;
          max = Math.max(max, delta);
          if (paint) {
            // 同色像素保留淡灰定位；有差异的像素用洋红亮度表示绝对 RGB/透明度差。
            const gray = (before[i] + before[i + 1] + before[i + 2]) / 12;
            diff[i] = diff[i + 2] = delta ? Math.min(255, 90 + 3 * delta) : gray;
            diff[i + 1] = delta ? 0 : gray;
            diff[i + 3] = 255;
          }
        }
      }
      return { pixels, changed, changedRatio: changed / pixels, material, materialRatio: material / pixels,
        meanMaxChannelDelta: sum / pixels, maxChannelDelta: max };
    };
    const frame = compare(box, box, true);
    const png = nativeImage.createFromBitmap(diff, { width, height, scaleFactor: 1 }).toPNG().toString('base64');
    const results = regions.map(region => ({ ...region, ...compare(region.reference, region.product, false) }));
    // 不能让两个同样空白的画布通过对照。深色右侧月面应有可见的亮区，浅色应为白底。
    const moon = regions.find(region => region.name === 'moon');
    if (moon) {
      for (const [image, rect] of [[before, moon.reference], [after, moon.product]]) {
        let lit = 0;
        for (let y = rect.y; y < rect.y + rect.height; y++) {
          for (let x = rect.x; x < rect.x + rect.width; x++) {
            const i = (y * width + x) * 4;
            if (Math.max(image[i], image[i + 1], image[i + 2]) >= 75) lit++;
          }
        }
        if (lit < rect.width * rect.height * .05) throw new Error('欢迎页右侧月面未绘制');
      }
    }
    return { png, threshold, frame, regions: results };
  }, { reference, product, viewport, regions });
  await writeFile(difference, Buffer.from(png, 'base64'));
  return stats;
}
