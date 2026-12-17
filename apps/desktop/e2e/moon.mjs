/** 离屏检验原生 Retina 高清 PixiJS v8 全景背景、原版 π 雕塑居中欢迎页与左/中/右三栏通透联动。 */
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
    return window.OmpParticles?.backend === `pixi-hd-${bg}`
      && document.documentElement.dataset.bg === bg
      && document.documentElement.dataset.theme === (light ? 'light' : 'dark')
      && canvas?.hasAttribute('data-live')
      && canvas.width > 0
      && canvas.height > 0;
  }, { bg, light });
  await page.waitForTimeout(220);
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
  console.log(`${name} (pixi-hd-${bg}): ${JSON.stringify(pixels)}`);
  return pixels;
}

async function pickTheme(page, bg, theme) {
  await page.keyboard.press('ControlOrMeta+,');
  await page.locator('.bg-picker-grid').waitFor();
  if (bg) await page.locator(`[data-bg-option="${bg}"]`).click();
  if (theme) await page.locator(`input[name="theme"][value="${theme}"]`).click({ force: true });
  await page.keyboard.press('Escape');
}

const root = await mkdtemp(join(tmpdir(), 'omp-pixi-hd-'));
const workspace = join(root, '高清全景联动');
const agent = join(root, 'agent');
let provider, win;
try {
  await Promise.all([workspace, agent, join(root, 'natives')].map(path => mkdir(path)));
  provider = await offlineProvider(agent);
  win = await openWindow(root, workspace, output, false);
  const { page } = win;
  assert.match(page.url(), /^file:/);

  // 1. 验证原版 π 雕塑恢复、输入器上提居中且 PixiJS v8 高清后端生效
  await page.waitForFunction(() => document.querySelector('#piHeroCanvas')?.width > 0);
  const heroBox = await page.locator('#piHeroCanvas').boundingBox();
  const draftBox = await page.locator('#draftSlot').boundingBox();
  assert.ok(heroBox && draftBox && draftBox.y - (heroBox.y + heroBox.height) < 120, '欢迎输入器应紧贴 π 雕塑下方居中');
  const viceDark = await inspect(win, '01-vice-dark-welcome', 'vice', false);
  assert.ok(viceDark.tint > 0.25, '默认 GTA 6 高清深色欢迎页应呈现鲜明迈阿密霓虹色彩');

  // 1b. 回归检验最小化 → 恢复 → 最大化 → 还原后画面绝不黑屏
  await win.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
  await page.waitForTimeout(200);
  await win.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore());
  await win.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize());
  const viceMax = await inspect(win, '01b-vice-after-max', 'vice', false);
  assert.ok(viceMax.tint > 0.25, '最小化恢复并最大化后 PixiJS 画布不得黑屏');
  await win.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
  await win.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1392, 900));

  // 2. 验证任天堂三套高清全景欢迎页（蘑菇王国浅色 / 海拉鲁深色 / 掌机星海浅色）
  await pickTheme(page, 'kingdom', 'light');
  await inspect(win, '02-kingdom-light-welcome', 'kingdom', true);

  await pickTheme(page, 'hyrule', 'dark');
  await inspect(win, '03-hyrule-dark-welcome', 'hyrule', false);

  await pickTheme(page, 'gameboy', 'light');
  await inspect(win, '04-gameboy-light-welcome', 'gameboy', true);

  // 3. 验证设置面板 4 张实时 GPU 高清缩略预览图（浅色 & 深色）
  await page.keyboard.press('ControlOrMeta+,');
  await page.locator('.bg-picker-grid').scrollIntoViewIfNeeded();
  await page.waitForTimeout(220);
  await win.shot('05-settings-light-picker');
  await page.locator('input[name="theme"][value="dark"]').click({ force: true });
  await page.locator('[data-bg-option="vice"]').click();
  await page.waitForTimeout(220);
  await win.shot('06-settings-dark-picker');
  await page.keyboard.press('Escape');

  // 4. 发起会话并展开右侧终端抽屉，检验左栏 + 中央对话 + 右侧透光抽屉三栏连续全景
  provider.queue.push({ parts: ['已完成原生 Retina 高清 PixiJS v8 全景背景与左中右三栏通透联动验证。'] });
  await send(page, '验证左栏、中央对话流与右侧终端抽屉的连续全景视觉');
  await settled(page, '已完成原生 Retina 高清 PixiJS v8 全景背景与左中右三栏通透联动验证。');
  await page.keyboard.press('ControlOrMeta+`');
  await page.locator('.term-drawer').waitFor();
  await inspect(win, '07-vice-dark-chat-drawer', 'vice', false);

  await pickTheme(page, 'hyrule', 'light');
  await inspect(win, '08-hyrule-light-chat-drawer', 'hyrule', true);

  await win.close();
  win = undefined;
  console.log(`PixiJS v8 高清全景验收截图：${output}`);
} finally {
  if (win && !win.page.isClosed()) await win.app.close();
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
