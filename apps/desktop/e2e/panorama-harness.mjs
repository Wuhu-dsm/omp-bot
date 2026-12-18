/** 全景实机验收共用的离屏夹具、真实设置与画面证据。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

export const BASE = { width: 1280, height: 820 };
export const SCENES = ['vice', 'kingdom', 'hyrule', 'gameboy'];
export const CANVAS = '#particleCanvas';
export const EXPLORE = 'dialog[data-landscape-explore]';
export const TERMINAL = '#rightDrawer[data-right-active-kind="terminal"] [data-terminal-view="local"]';
export const READER = '.stream-scroll';
const gpuBudget = 1024 ** 2;

/** 启动独立的隐藏 Electron，模型只连夹具，事件观察沿用桌面验收。 */
export async function panoramaFixture(outputBase, run, { dpr = 1, reduced = false, initialSize = BASE } = {}) {
  await mkdir(outputBase, { recursive: true });
  const output = await mkdtemp(join(outputBase, 'run-'));
  const root = await mkdtemp(join(outputBase, 'scratch-'));
  const workspace = join(root, '四景全景验收');
  const agent = join(root, 'agent');
  let provider, win;
  try {
    await Promise.all([workspace, agent, join(root, 'natives')].map(path => mkdir(path)));
    provider = await offlineProvider(agent);
    win = await openWindow(root, workspace, output, false, {
      initialSize, switches: ['--force-device-scale-factor=1'],
      ...(reduced && { media: { reducedMotion: 'reduce' } }),
    });
    assert.match(win.page.url(), /^file:/, '全景应从打包产物离线加载');
    // 离屏 WebContents 的设备因子固定为 1；原生缩放与像素尺寸同时调整，保持 CSS 视口不变。
    if (dpr !== 1) await win.app.evaluate(({ BrowserWindow }, { dpr, size }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.webContents.setZoomFactor(dpr);
      window.setContentSize(Math.round(size.width * dpr), Math.round(size.height * dpr));
    }, { dpr, size: initialSize });
    await win.page.waitForFunction(({ size, dpr }) => innerWidth === size.width && innerHeight === size.height && devicePixelRatio === dpr,
      { size: initialSize, dpr });
    console.log(`全景验收截图目录：${output}`);
    await run({ ...win, output, provider });
    await win.close();
    win = undefined;
  } catch (error) {
    if (win && !win.page.isClosed()) await win.failure(error);
    throw error;
  } finally {
    if (win && !win.page.isClosed()) await win.app.close();
    provider?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

/** 返回仓库 out 下的本组实机证据目录；不混入原型合成图。 */
export function panoramaOutput(name) {
  return resolve(import.meta.dirname, '../../../out', name);
}

/** 等待完整活动帧，而非仅等待设置偏好提交。 */
export async function waitScene(page, scene, light, exploring = '0') {
  await page.locator(`${CANVAS}[data-live="1"][data-scene="${scene}"][data-light="${light}"][data-exploring="${exploring}"]`).waitFor({ state: 'attached' });
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#particleCanvas');
    return canvas.width > 1 && canvas.height > 1 && getComputedStyle(canvas).pointerEvents === 'none';
  });
}

/** 只读观测本景公开动作相位；不注入背景事件。 */
export async function waitPhase(page, ...phases) {
  await page.locator(phases.map(phase => `${CANVAS}[data-phase="${phase}"]`).join(',')).waitFor({ state: 'attached' });
}

/** 打开真实设置常规页，保留原背景检索入口。 */
export async function openSettings(page) {
  await page.keyboard.press('ControlOrMeta+,');
  await page.locator('[data-bg-option="vice"]').waitFor();
}

/** 跟随真实原生单选卡，核对提交后的唯一选中项。 */
export async function selectAppearance(page, scene, light) {
  const theme = page.locator(`label:has(input[name="theme"][value="${light}"])`);
  await theme.click();
  const background = page.locator(`[data-bg-option="${scene}"]`);
  await background.click();
  await theme.locator('input:checked').waitFor({ state: 'attached' });
  await background.locator('input[name="background"]:checked').waitFor({ state: 'attached' });
  assert.equal(await page.locator('[data-bg-option] input:checked').count(), 1);
}

/** 通过 Esc 退出设置，再等选中的地景真实完成出帧。 */
export async function closeSettings(page, scene, light) {
  await page.keyboard.press('Escape');
  await page.locator('[data-bg-option="vice"]').waitFor({ state: 'hidden' });
  await waitScene(page, scene, light);
}

/** 工作台里的主题与背景都通过设置单选卡切换。 */
export async function pickScene(page, scene, light) {
  await openSettings(page);
  await selectAppearance(page, scene, light);
  await closeSettings(page, scene, light);
}

/** 确认四张缩略图均来自解码后的本地图片，并返回实际资源与版式。 */
export async function thumbnails(page) {
  const cards = page.locator('[data-bg-option]');
  await cards.first().scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const cards = [...document.querySelectorAll('[data-bg-option]')];
    return cards.length === 4 && cards.every(card => {
      const img = card.querySelector('img');
      return img?.complete && img.naturalWidth > 0 && img.naturalHeight > 0 && !/^https?:/.test(img.currentSrc);
    });
  });
  return cards.evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect();
    return { x: rect.x, y: rect.y, src: node.querySelector('img').currentSrc };
  }));
}

/** 由可操作顶栏进入全窗探索，不调用渲染器的态变更接口。 */
export async function enterExplore(page, scene, light) {
  await page.getByRole('button', { name: '探索背景', exact: true }).click();
  await page.locator(EXPLORE).waitFor();
  await waitScene(page, scene, light, '1');
}

/** 同时验证实际模态和画布交互域恢复到工作台。 */
export async function leaveExplore(page, scene, light, viaEscape = false) {
  if (viaEscape) await page.keyboard.press('Escape');
  else await page.locator(EXPLORE).getByRole('button', { name: '返回工作台', exact: true }).click();
  await page.locator(EXPLORE).waitFor({ state: 'hidden' });
  await waitScene(page, scene, light);
}

/** 通过场景的可聚焦按钮进行同一对象动作；键盘模式保留模态内焦点。 */
export async function landAction(page, name, viaKeyboard = false) {
  const action = page.locator(`${EXPLORE} [data-land-action="${name}"]`);
  if (viaKeyboard) await action.press('Enter');
  else await action.click();
}

/** 让系统在 CSS 像素原尺寸调整，不用 CSS 伪造响应式宽度。 */
export async function resizeWindow({ app, page }, width, height) {
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
  await page.waitForFunction(([width, height]) => innerWidth === width && innerHeight === height, [width, height]);
}

/** 真实发送长正文，为滚动、选字和栏边遮光提供稳定夹具。 */
export async function prepareChat({ page, provider }) {
  const tail = '阅读校验结束：对话连续，栏边不过曝。';
  const paragraphs = Array.from({ length: 36 }, (_, i) =>
    `地景阅读样本 ${i + 1}：左右拉伸不应该改变当前会话，也不应该让正文被高亮背景打断。`);
  provider.queue.push({ parts: [[...paragraphs, tail].join('\n\n')] });
  await send(page, '验证全景背景里的正文、阅读位置和输入草稿', 'button');
  await settled(page, tail);
  await page.locator(READER).getByText(tail, { exact: true }).waitFor();
}

/** 使用实际工作台快捷键打开本地终端抽屉。 */
export async function openTerminal(page) {
  await page.keyboard.press('ControlOrMeta+`');
  await page.locator(TERMINAL).waitFor();
}

/** 保留 Moon 的原生最小化、恢复、最大化和还原回归，不主动拉起可见窗口。 */
export async function recoverWindow(win) {
  const { app, page } = win;
  for (const action of ['minimize', 'restore', 'maximize', 'unmaximize']) {
    await app.evaluate(({ BrowserWindow }, action) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (!window.webContents.isOffscreen() || window.isFocusable()) throw new Error('恢复回归仅允许隐藏的离屏 Electron');
      window[action]();
    }, action);
    if (action === 'maximize') {
      await waitScene(page, 'vice', 'dark');
      await sceneShot(win, 'vice-dark-native-restored-maximized');
    }
  }
  await resizeWindow(win, BASE.width, BASE.height);
  await waitScene(page, 'vice', 'dark');
}

/** 用实景 RGB 采样排除空白帧，返回可供人工对照的颜色与分布。 */
export async function sceneShot(win, name, { inMotion = false, device = false, sample = true, palette = false } = {}) {
  const file = join(win.output, `${name}.png`);
  const expected = await win.page.evaluate(device => {
    const scale = device ? devicePixelRatio : 1;
    return { width: Math.round(innerWidth * scale), height: Math.round(innerHeight * scale) };
  }, device);
  if (device) {
    // CDP 页面截图会按缩放反算回 CSS 尺寸；从合成器读出原始物理像素。
    await win.page.waitForFunction(({ width, height }) => {
      const canvas = document.querySelector('#particleCanvas');
      return canvas.width === width && canvas.height === height;
    }, expected);
    const png = await win.app.evaluate(async ({ BrowserWindow }) => {
      const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage();
      return image.toPNG().toString('base64');
    });
    await writeFile(file, png, 'base64');
  } else await win.shot(name, inMotion);
  // 终端正文为不透明实底。按实际露出区域采样，通栏时检查栏面而不是空白命令行。
  const region = await win.page.evaluate(() => {
    if (document.querySelector('dialog[data-landscape-explore]:modal')) return null;
    const terminal = document.querySelector('#rightDrawer[data-right-active-kind="terminal"]');
    if (!terminal) return null;
    const { left, top } = terminal.getBoundingClientRect();
    if (left >= 80) return [0.02, 0.22, (left - 12) / innerWidth, 0.8];
    return [0.03, (top + 2) / innerHeight, 0.97, (top + 34) / innerHeight];
  });
  const result = await win.app.evaluate(({ nativeImage }, { file, sample, palette, region }) => {
    const image = nativeImage.createFromPath(file);
    const size = image.getSize();
    if (!sample) return { size };
    const pixels = image.toBitmap();
    const seen = new Set();
    const tones = new Set();
    const step = palette ? 1 : Math.max(1, Math.round(size.width / 320));
    let min = 255, max = 0;
    const [left, top, right, bottom] = region ?? [0.56, 0.22, 0.83, 0.58];
    for (let y = Math.floor(size.height * top); y < size.height * bottom; y += step) {
      for (let x = Math.floor(size.width * left); x < size.width * right; x += step) {
        const i = (y * size.width + x) * 4;
        const b = pixels[i], g = pixels[i + 1], r = pixels[i + 2];
        const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        min = Math.min(min, light);
        max = Math.max(max, light);
        seen.add((r << 16) | (g << 8) | b);
        tones.add(Math.round(light));
      }
    }
    return { size, unique: seen.size, tones: tones.size, range: max - min };
  }, { file, sample, palette, region });
  assert.deepEqual(result.size, expected, `${name} 截图尺寸`);
  if (sample) assert.ok(result.unique >= 2 && result.range >= 4, `${name} 地景取样为无变化的空白帧`);
  return result;
}

/** 比较两张窗口截图的地景像素，避免只有相位变化而没有画面变化。 */
export async function frameDifference(win, before, after) {
  return win.app.evaluate(({ nativeImage }, files) => {
    const [a, b] = files.map(file => nativeImage.createFromPath(file));
    const { width, height } = a.getSize();
    const first = a.toBitmap();
    const second = b.toBitmap();
    let changed = 0, count = 0;
    for (let y = Math.round(height * 0.15); y < height * 0.91; y += 4) {
      for (let x = Math.round(width * 0.07); x < width * 0.95; x += 4) {
        const i = (y * width + x) * 4;
        if (Math.abs(first[i] - second[i]) >= 12 || Math.abs(first[i + 1] - second[i + 1]) >= 12 ||
          Math.abs(first[i + 2] - second[i + 2]) >= 12) changed++;
        count++;
      }
    }
    return changed / count;
  }, [before, after].map(name => join(win.output, `${name}.png`)));
}

/** 采集实际 Pixi 帧间隔、更新时间与纹理预算；等待至少一秒真实帧。 */
export async function measureScene(page, state) {
  const start = await page.evaluate(() => ({ at: performance.now(), frames: window.OmpParticles.metrics().frames }));
  await page.waitForFunction(({ at, frames }) => performance.now() - at >= 1000 && window.OmpParticles.metrics().frames >= frames + 15, start);
  const result = await page.evaluate(start => window.OmpParticles.metrics(start), start.frames);
  assert.ok(result.intervalP95 > 0 && result.updateP95 >= 0, `${state} 缺少实际帧采样`);
  assert.ok(result.bytes <= 128 * gpuBudget && result.peakBytes <= 192 * gpuBudget, `${state} 超出纹理预算：${JSON.stringify(result)}`);
  console.log(`全景指标 ${state}：${JSON.stringify(result)}`);
  return result;
}
