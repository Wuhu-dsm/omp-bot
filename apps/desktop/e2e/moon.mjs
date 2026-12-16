/** 离屏检验真实桌面启动尺寸、会话合成帧、主题和无 WebGL 时的原型静态月面。 */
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
      && (light || backend === 'moon-poster' || (canvas.hasAttribute('data-live')
        && canvas.width === Math.round(innerWidth * Math.min(devicePixelRatio, 2))
        && canvas.height === Math.round(innerHeight * Math.min(devicePixelRatio, 2))));
  }, { backend, light });
  const { x, y, width, height } = await page.locator('#mainStage').boundingBox();
  // 仅取右侧未被顶栏、正文或输入框占据的月面；不用画布的内部像素代替最终合成图。
  const region = [x + width * .81, y + height * .56, x + width * .98, y + height * .72].map(Math.round);
  await win.shot(name);
  const pixels = await app.evaluate(({ nativeImage }, { file, region: [left, top, right, bottom] }) => {
    const image = nativeImage.createFromPath(file);
    const bitmap = image.toBitmap();
    const { width } = image.getSize();
    let tint = 0, white = 0, chroma = 0;
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const i = (y * width + x) * 4;
        const max = Math.max(bitmap[i], bitmap[i + 1], bitmap[i + 2]);
        const min = Math.min(bitmap[i], bitmap[i + 1], bitmap[i + 2]);
        chroma += max - min;
        if (max - min >= 12 && max >= 26) tint++;
        if (min >= 245) white++;
      }
    }
    const count = (right - left) * (bottom - top);
    return { tint: tint / count, white: white / count, chroma: chroma / count };
  }, { file: join(output, `${name}.png`), region });
  console.log(`${name} (${backend}): ${JSON.stringify(pixels)}`);
  return pixels;
}

async function resize(win, width, height) {
  await win.app.evaluate(({ BrowserWindow }, [width, height]) =>
    BrowserWindow.getAllWindows()[0].setContentSize(width, height), [width, height]);
  // 无边框离屏窗口在 Windows 上的原生尺寸与渲染视口可能相差 1–2 像素。
  await win.page.waitForFunction(([width, height]) =>
    Math.abs(innerWidth - width) <= 2 && Math.abs(innerHeight - height) <= 2, [width, height]);
}

async function verify(backend, switches) {
  const root = await mkdtemp(join(tmpdir(), 'omp-moon-'));
  const workspace = join(root, '月面回归');
  const agent = join(root, 'agent');
  let provider, win;
  try {
    await Promise.all([workspace, agent, join(root, 'natives')].map(path => mkdir(path)));
    provider = await offlineProvider(agent);
    win = await openWindow(root, workspace, output, false, { switches });
    const { page } = win;
    assert.match(page.url(), /^file:/);
    const initial = await page.evaluate(() => [innerWidth, innerHeight]);
    assert.ok(initial[0] >= 1280 && initial[1] >= 800, `启动时应使用正式宽窗尺寸：${initial.join('×')}`);

    const prefix = backend === 'moon-poster' ? 'poster' : 'webgl';
    const welcome = await inspect(win, `${prefix}-welcome`, backend);
    provider.queue.push({ parts: ['已进入会话。'] });
    await send(page, '查看月面背景');
    await settled(page, '已进入会话。');
    const session = await inspect(win, `${prefix}-session`, backend);
    await page.locator('#themeToggleBtn').click();
    const light = await inspect(win, `${prefix}-light-session`, backend, true);
    // 在浅色完成窄窗缩放，然后回到深色，覆盖隐藏时没有画布帧的情况。
    if (backend !== 'moon-poster') await resize(win, 680, 600);
    await page.locator('#themeToggleBtn').click();
    const narrow = backend !== 'moon-poster' ? await inspect(win, `${prefix}-narrow-session`, backend) : undefined;
    if (narrow) await resize(win, ...initial);
    if (!await page.locator('#newChatBtn').isVisible()) await page.locator('#sidebarToggleBtn').click();
    await page.locator('#newChatBtn').click();
    await page.locator('#welcomeInput').waitFor();
    const returned = await inspect(win, `${prefix}-new-chat`, backend);
    assert.ok(welcome.tint > .25 && returned.tint > .25, '启动和返回新会话的右侧应有清晰可见的月面');
    assert.ok(light.white > .99, '浅色会话应保留白底且不显示深色月面');
    assert.ok(session.tint > .25, '深色会话正文后方应保留清晰明亮的月面与棱镜光污染');
    assert.ok(session.chroma >= welcome.chroma * .65, '深色会话月面不应过度压暗，应保留鲜明棱镜光晕');
    if (narrow) assert.ok(narrow.tint > .1, '窄窗恢复深色后应重新绘出月面');
    await win.close();
    win = undefined;
  } finally {
    if (win && !win.page.isClosed()) await win.app.close();
    provider?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

const failures = [];
// 禁用硬件和软件图形路径，避免 Chromium 默默回退到 SwiftShader。
for (const [backend, switches] of [['webgl2-moon-28k', []], ['moon-poster', ['--disable-gpu', '--disable-software-rasterizer']]]) {
  try { await verify(backend, switches); }
  catch (error) { failures.push(error); }
}
console.log(`桌面月面截图：${output}`);
if (failures.length) throw new AggregateError(failures, '桌面月面回归未通过');
