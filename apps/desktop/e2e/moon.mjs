/** 离屏检验真实桌面启动默认 GTA 6 像素背景、深浅双主题联动与设置面板四主题切换。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const outputBase = resolve(import.meta.dirname, '../../../out/m1-s1.1/moon');
await mkdir(outputBase, { recursive: true });
const output = await mkdtemp(join(outputBase, 'run-'));

async function inspect(win, name, backend, light = false) {
  const { page, app } = win;
  await page.waitForFunction(({ backend, light }) => {
    const canvas = document.getElementById('particleCanvas');
    return window.OmpParticles?.backend === backend
      && document.documentElement.dataset.theme === (light ? 'light' : 'dark')
      && canvas?.hasAttribute('data-live')
      && canvas.width === Math.round(innerWidth)
      && canvas.height === Math.round(innerHeight);
  }, { backend, light });
  await page.waitForTimeout(160);
  const { x, y, width, height } = await page.locator('#mainStage').boundingBox();
  const region = [x + width * 0.72, y + height * 0.56, x + width * 0.96, y + height * 0.78].map(Math.round);
  await win.shot(name);
  const pixels = await app.evaluate(({ nativeImage }, { file, region: [left, top, right, bottom] }) => {
    const image = nativeImage.createFromPath(file);
    const bitmap = image.toBitmap();
    const { width } = image.getSize();
    let tint = 0, bright = 0, chroma = 0;
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const i = (y * width + x) * 4;
        const max = Math.max(bitmap[i], bitmap[i + 1], bitmap[i + 2]);
        const min = Math.min(bitmap[i], bitmap[i + 1], bitmap[i + 2]);
        chroma += max - min;
        if (max - min >= 10 && max >= 24) tint++;
        if (max >= 165) bright++;
      }
    }
    const count = Math.max(1, (right - left) * (bottom - top));
    return { tint: tint / count, bright: bright / count, chroma: chroma / count };
  }, { file: join(output, `${name}.png`), region });
  console.log(`${name} (${backend}): ${JSON.stringify(pixels)}`);
  return pixels;
}

const root = await mkdtemp(join(tmpdir(), 'omp-pixel-bg-'));
const workspace = join(root, '像素背景回归');
const agent = join(root, 'agent');
let provider, win;
try {
  await Promise.all([workspace, agent, join(root, 'natives')].map(path => mkdir(path)));
  provider = await offlineProvider(agent);
  win = await openWindow(root, workspace, output, false);
  const { page } = win;
  assert.match(page.url(), /^file:/);

  // 1. 默认启动应为 GTA 6 罪恶海滨（深色）
  const welcomeDark = await inspect(win, '01-vice-dark-welcome', 'pixel-2d-vice', false);
  assert.ok(welcomeDark.tint > 0.2, '启动默认深色 GTA 6 罪恶海滨右侧应有清晰像素色彩');

  // 2. 打开设置面板，确认 4 套预览卡渲染并截图
  await page.keyboard.press('ControlOrMeta+,');
  await page.locator('.bg-picker-grid').waitFor();
  assert.equal(await page.locator('.bg-picker-canvas').count(), 4);
  await page.locator('.bg-picker-grid').scrollIntoViewIfNeeded();
  await page.waitForTimeout(180);
  await win.shot('02-settings-dark-picker');

  // 3. 在设置面板内切换为「海拉鲁静夜」，再切浅色主题检查 4 张预览图实时联动
  await page.locator('[data-bg-option="hyrule"]').click();
  await page.waitForFunction(() => window.OmpParticles?.backend === 'pixel-2d-hyrule');
  await page.locator('input[name="theme"][value="light"]').click({ force: true });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  await page.locator('.bg-picker-grid').scrollIntoViewIfNeeded();
  await page.waitForTimeout(180);
  await win.shot('03-settings-light-picker');

  // 4. 关闭设置，验证浅色海拉鲁对话流可读性与像素背景可见
  await page.keyboard.press('Escape');
  provider.queue.push({ parts: ['已完成浅色与深色像素动态背景切换验证。'] });
  await send(page, '验证海拉鲁浅色背景与文字可读性');
  await settled(page, '已完成浅色与深色像素动态背景切换验证。');
  const hyruleLight = await inspect(win, '04-hyrule-light-chat', 'pixel-2d-hyrule', true);
  assert.ok(hyruleLight.bright > 0.4, '浅色主题下应渲染明亮通透的白昼像素背景');

  // 5. 切回默认 GTA 6 罪恶海滨（浅色）并验证会话画布
  await page.keyboard.press('ControlOrMeta+,');
  await page.locator('[data-bg-option="vice"]').click();
  await page.keyboard.press('Escape');
  const viceLight = await inspect(win, '05-vice-light-chat', 'pixel-2d-vice', true);
  assert.ok(viceLight.tint > 0.15 && viceLight.bright > 0.4, '浅色 GTA 6 罪恶海滨应呈现清晰海滨色彩');

  // 6. 验证星耀蘑菇王国（浅色经典 1-1）与掌机星海（浅色初代 DMG 液晶）
  await page.keyboard.press('ControlOrMeta+,');
  await page.locator('[data-bg-option="kingdom"]').click();
  await page.keyboard.press('Escape');
  await inspect(win, '06-kingdom-light-chat', 'pixel-2d-kingdom', true);

  await page.keyboard.press('ControlOrMeta+,');
  await page.locator('[data-bg-option="gameboy"]').click();
  await page.keyboard.press('Escape');
  await inspect(win, '07-gameboy-light-chat', 'pixel-2d-gameboy', true);

  await win.close();
  win = undefined;
  console.log(`桌面像素背景验收截图：${output}`);
} finally {
  if (win && !win.page.isClosed()) await win.app.close();
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
