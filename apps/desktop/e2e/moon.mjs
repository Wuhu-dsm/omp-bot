/** 离屏检验 PixiJS v8 HD-2D 像素引擎、8 态整窗联动（左栏/顶栏/右抽屉）、重塑欢迎页与设置面板切换。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const outputBase = resolve(import.meta.dirname, '../../../out/m1-s1.1/moon');
await mkdir(outputBase, { recursive: true });
const output = await mkdtemp(join(outputBase, 'run-'));

async function inspect(win, name, bg, light = false) {
  const { page, app } = win;
  await page.waitForFunction(({ bg, light }) => {
    const canvas = document.getElementById('particleCanvas');
    const backend = window.OmpParticles?.backend ?? '';
    return (backend === `pixi-v8-${bg}` || backend === `pixel-2d-${bg}`)
      && document.documentElement.dataset.bg === bg
      && document.documentElement.dataset.theme === (light ? 'light' : 'dark')
      && canvas?.hasAttribute('data-live')
      && canvas.width > 0
      && canvas.height > 0;
  }, { bg, light });
  await page.waitForTimeout(220);
  const backend = await page.evaluate(() => window.OmpParticles?.backend ?? '');
  const { x, y, width, height } = await page.locator('#mainStage').boundingBox();
  const region = [x + width * 0.68, y + height * 0.56, x + width * 0.94, y + height * 0.78].map(Math.round);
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
        if (max - min >= 8 && max >= 20) tint++;
        if (max >= 155) bright++;
      }
    }
    const count = Math.max(1, (right - left) * (bottom - top));
    return { tint: tint / count, bright: bright / count, chroma: chroma / count };
  }, { file: join(output, `${name}.png`), region });
  console.log(`${name} (${backend}): ${JSON.stringify(pixels)}`);
  return { backend, pixels };
}

async function pickTheme(page, bg, theme) {
  await page.keyboard.press('ControlOrMeta+,');
  await page.locator('.bg-picker-grid').waitFor();
  if (bg) await page.locator(`[data-bg-option="${bg}"]`).click();
  if (theme) await page.locator(`input[name="theme"][value="${theme}"]`).click({ force: true });
  await page.keyboard.press('Escape');
}

const root = await mkdtemp(join(tmpdir(), 'omp-pixi-bg-'));
const workspace = join(root, '像素主题整窗联动');
const agent = join(root, 'agent');
let provider, win;
try {
  await Promise.all([workspace, agent, join(root, 'natives')].map(path => mkdir(path)));
  provider = await offlineProvider(agent);
  win = await openWindow(root, workspace, output, false);
  const { page } = win;
  assert.match(page.url(), /^file:/);

  // 1. 验证默认 GTA 6 深色欢迎页：旧版 π 雕塑已移除、新欢迎头与 4 枚快捷胶囊就绪、PixiJS v8 生效
  assert.equal(await page.locator('#piHeroCanvas').count(), 0, '旧版粒子 π 雕塑必须已移除');
  await page.locator('#welcomeHero').waitFor();
  assert.equal(await page.locator('.welcome-chip').count(), 4);
  const viceDark = await inspect(win, '01-vice-dark-welcome', 'vice', false);
  assert.ok(viceDark.backend.startsWith('pixi-v8-'), `应启用 PixiJS v8 渲染器，实际为 ${viceDark.backend}`);
  assert.ok(viceDark.pixels.tint > 0.2, '默认 GTA 6 深色欢迎页应呈现鲜明霓虹海滨色彩');

  // 2. 验证快捷起步胶囊点击自动填入草稿
  await page.locator('.welcome-chip').first().click();
  assert.ok((await page.locator('#welcomeInput').inputValue()).includes('目录结构'));
  await page.locator('#welcomeInput').fill('');

  // 3. 验证欢迎页右下角一键切换 + 海拉鲁深色整窗联动
  await page.locator('.welcome-scene-cycle').click();
  await page.waitForFunction(() => document.documentElement.dataset.bg === 'kingdom');
  await page.locator('.welcome-scene-cycle').click();
  await inspect(win, '02-hyrule-dark-welcome', 'hyrule', false);

  // 4. 切换为掌机星海浅色（初代 DMG-01 整窗绿屏联动）
  await pickTheme(page, 'gameboy', 'light');
  await inspect(win, '03-gameboy-light-welcome', 'gameboy', true);

  // 5. 设置面板深/浅四主题实时预览卡片
  await page.keyboard.press('ControlOrMeta+,');
  await page.locator('.bg-picker-grid').scrollIntoViewIfNeeded();
  await page.waitForTimeout(180);
  await win.shot('04-settings-light-picker');
  await page.locator('input[name="theme"][value="dark"]').click({ force: true });
  await page.locator('[data-bg-option="vice"]').click();
  await page.waitForTimeout(180);
  await win.shot('05-settings-dark-picker');
  await page.keyboard.press('Escape');

  // 6. 发起会话并打开右侧终端抽屉，检验左栏 + 中央对话 + 右抽屉三栏一体化（GTA 6 深色 & 海拉鲁浅色）
  provider.queue.push({ parts: ['已完成 PixiJS v8 HD-2D 背景与整窗三栏毛玻璃联动验证。'] });
  await send(page, '验证左栏、中央对话流与右侧抽屉的整窗主题联动');
  await settled(page, '已完成 PixiJS v8 HD-2D 背景与整窗三栏毛玻璃联动验证。');
  await page.keyboard.press('ControlOrMeta+`');
  await page.locator('.term-drawer').waitFor();
  await inspect(win, '06-vice-dark-chat-drawer', 'vice', false);

  await pickTheme(page, 'hyrule', 'light');
  await inspect(win, '07-hyrule-light-chat-drawer', 'hyrule', true);

  await pickTheme(page, 'kingdom', 'light');
  await inspect(win, '08-kingdom-light-chat-drawer', 'kingdom', true);

  await win.close();
  win = undefined;
  console.log(`PixiJS v8 整窗主题验收截图：${output}`);
} finally {
  if (win && !win.page.isClosed()) await win.app.close();
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
