/** 构建 Worker 和桌面后运行：node apps/desktop/e2e/visual.mjs。证据写入 out/m1-s1.1/visual 下的新运行目录。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { assertScratch } from '../../../scripts/verification-platform.mjs';
import { openWindow } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';
import { visualCases } from './visual-cases.mjs';
import { contracts, cropBox, geometryProblems, styles } from './visual-contract.mjs';
import { comparePixels } from './visual-pixels.mjs';

const repo = resolve(import.meta.dirname, '../../..');
const screenshots = { type: 'png', scale: 'css', animations: 'disabled', caret: 'hide' };
const sizes = [{ width: 1280, height: 800, narrow: false }, { width: 680, height: 600, narrow: true }];
const themes = ['dark', 'light'];
const media = { reducedMotion: 'reduce' };
const mime = new Map(Object.entries({ '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' }));

// 原型原始脚本、样式和月面纹理按原路径加载；HTTP 回环免去 file:// 的本地纹理限制，无需生成含本机摘要的预览。
async function servePrototype() {
  const base = join(repo, 'prototypes');
  const server = createServer(async (request, response) => {
    try {
      const path = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
      const file = resolve(base, `.${path}`);
      const type = mime.get(extname(file));
      if (request.method !== 'GET' || !file.startsWith(base + sep) || !type) {
        response.writeHead(404).end();
        return;
      }
      const body = await readFile(file);
      response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { origin: `http://127.0.0.1:${server.address().port}`, async close() {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  } };
}

async function fixture(root) {
  const workspace = join(root, 'omp-bot');
  const agent = join(root, 'agent');
  await Promise.all([workspace, agent, join(root, 'natives')].map(path => mkdir(path, { recursive: true })));
  // 仅建立隔离 Git 工作区；不提交，不检出项目原分支，也不依赖用户 Git 签名或模板。
  execFileSync('git', ['init', '--initial-branch=dev', '--template=', '--quiet'], { cwd: workspace, windowsHide: true });
  return { workspace, agent };
}

async function prototypeWindow(app) {
  const opened = app.waitForEvent('window');
  const id = await app.evaluate(async ({ BrowserWindow }) => {
    const window = new BrowserWindow({ frame: false, show: false, useContentSize: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false,
        partition: 'visual-prototype', backgroundThrottling: false, offscreen: true } });
    await window.loadURL('about:blank');
    return window.id;
  });
  const page = await opened;
  page.setDefaultTimeout(12000);
  return { page, id };
}

async function theme(page, value) {
  if (await page.locator('html').getAttribute('data-theme') !== value) {
    await page.locator('#themeToggleBtn, #theme').click();
    await page.locator(`html[data-theme=${value}]`).waitFor({ state: 'attached' });
    await ready(page);
  }
}

async function viewport(page, { width, height }) {
  await page.waitForFunction(({ width, height }) => innerWidth === width && innerHeight === height, { width, height });
  return page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
    overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight,
    moon: window.OmpParticles?.backend ?? null, moonTime: window.OmpParticles?.time ?? null }));
}

// 不操作被比较页面的状态、样式或时钟，只读坐标和最终 computedStyle。
async function measure(page, elements, side) {
  const out = {};
  for (const { name, selector, textBounds } of elements) {
    out[name] = await page.locator(typeof selector === 'string' ? selector : selector[side]).filter({ visible: true }).first().evaluate((node, { styles, textBounds }) => {
      // 同文段落按实际文字墨迹区计分，行尾空白中的月面由整窗差图覆盖。
      const target = textBounds ? document.createRange() : node;
      if (textBounds) target.selectNodeContents(node.querySelector('p') ?? node);
      const { x, y, width, height, right, bottom } = target.getBoundingClientRect();
      const css = getComputedStyle(node);
      return { x, y, width, height, right, bottom, ...Object.fromEntries(styles.map(key => [key, css[key]])) };
    }, { styles, textBounds }, { timeout: 2200 });
  }
  return out;
}

async function ready(page) {
  await page.mouse.move(0, 0);
  await page.evaluate(async () => {
    await document.fonts.ready;
    // 主题切换会逐级触发继承色的过渡。等待连续两个静止的合成帧，不能只等第一批动画。
    let stable = 0;
    while (stable < 2) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const pending = document.getAnimations().filter(animation => animation.playState === 'running'
        && animation.effect?.getTiming().iterations !== Infinity);
      if (!pending.length) stable++;
      else {
        stable = 0;
        await Promise.allSettled(pending.map(animation => animation.finished));
      }
    }
  });
}

async function runner(win, server, output, report) {
  const { app, page: product } = win;
  const desktopId = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].id);
  const { page: prototype, id } = await prototypeWindow(app);
  const issues = [];
  prototype.on('pageerror', error => issues.push(`原型脚本错误：${error.message}`));
  prototype.on('request', request => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== server.origin) issues.push('原型发起了外部请求');
  });
  prototype.on('response', response => {
    if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) {
      issues.push(`原型资源 ${new URL(response.url()).pathname}：HTTP ${response.status()}`);
    }
  });
  await prototype.emulateMedia(media);
  const chromium = await app.evaluate(() => process.versions.chrome);
  report.chromium = chromium;
  let navigation = 0;
  const visit = async path => {
    const expected = new URL(path, `${server.origin}/`);
    // 同一路径只切 hash 时 Chromium 复用文档，导致菜单与历史滚动留在下一组。
    expected.searchParams.set('capture', String(++navigation));
    const response = await prototype.goto(expected.href, { waitUntil: 'load' });
    assert.equal(response?.status(), 200, `原型入口必须真实加载：${expected.pathname}`);
    assert.equal(new URL(prototype.url()).pathname, expected.pathname);
    assert.equal(await prototype.evaluate(() => typeof window.ompDesktop), 'undefined');
  };
  let frame;
  let color;
  const matrix = async (path, run, { keepPrototype = false } = {}) => {
    let loaded = false;
    for (frame of sizes) {
      await app.evaluate(({ BrowserWindow }, { ids, width, height }) => {
        for (const id of ids) BrowserWindow.fromId(id).setContentSize(width, height);
      }, { ids: [desktopId, id], ...frame });
      await Promise.all([product, prototype].map(page => viewport(page, frame)));
      for (color of themes) {
        // 独立评审的模态层会锁定顶栏焦点；先切主题，再由原交互入口开启对应浮层。
        const route = /#(search|settings|pool)$/.exec(path)?.[1];
        if (!loaded || !keepPrototype) await visit(route ? path.replace(/#[a-z]+$/, '#stream') : path);
        loaded = true;
        await theme(prototype, color);
        await theme(product, color);
        if (route === 'search') await prototype.locator('#searchTrigger').click();
        if (route === 'settings') {
          await prototype.locator('#switcher').click();
          await prototype.locator('#scenes [data-id=settings]').click();
        }
        if (route === 'pool') await prototype.locator('#pool').click();
        await run(frame);
      }
    }
  };
  const capture = async scene => {
    const config = contracts[scene];
    const name = `${scene}-${frame.narrow ? 'narrow' : 'wide'}-${color}`;
    const folder = join(output, name);
    await mkdir(folder);
    const chatSurface = new URL(prototype.url()).searchParams.get('surface') === 'moon';
    if (chatSurface && color === 'dark') {
      await Promise.all([prototype, product].map(page => page.locator('#particleCanvas[data-live]').waitFor()));
    }
    await Promise.all([ready(prototype), ready(product)]);
    const reference = join(folder, 'prototype.png');
    const production = join(folder, 'desktop.png');
    // 从 Electron 的合成帧直接读取两张原图，隐藏的窗口不必切入前台。
    await app.evaluate(async ({ BrowserWindow }, captures) => {
      const { writeFile } = process.getBuiltinModule('fs/promises');
      await Promise.all(captures.map(async ([windowId, file]) => {
        const view = BrowserWindow.fromId(windowId).webContents;
        const image = await view.capturePage(undefined, { stayHidden: true, stayAwake: true });
        await writeFile(file, image.toPNG());
      }));
    }, [[id, reference], [desktopId, production]]);
    const item = { name, scene, theme: color, viewport: frame, expectedDifference: config.notes, problems: [] };
    report.cases.push(item);
    console.log(`已配对：${name}`);
    try {
      const [a, b] = await Promise.all([viewport(prototype, frame), viewport(product, frame)]);
      item.rendering = { prototype: a, desktop: b };
      if (a.dpr !== 1 || b.dpr !== 1) item.problems.push(`设备像素比不是 1：${a.dpr} / ${b.dpr}`);
      if (a.overflow || b.overflow) item.problems.push('文档溢出视口');
      if ((scene === '03-welcome' || chatSurface) && (a.moon !== b.moon || a.moonTime !== b.moonTime)) {
        item.problems.push('月面渲染方式或时相不同');
      }
      const regions = [];
      try {
        const [ref, prod] = await Promise.all([
          measure(prototype, config.elements, 'prototype'), measure(product, config.elements, 'desktop'),
        ]);
        item.geometry = { prototype: ref, desktop: prod };
        item.problems.push(...geometryProblems(config, ref, prod, frame));
        for (const { name, limit, crop } of config.regions) {
          regions.push({ name, limit, reference: cropBox(ref[name], crop, frame), product: cropBox(prod[name], crop, frame) });
        }
      } catch (error) {
        item.problems.push(`无法测量关键区域：${error.message}`);
      }
      const stats = await comparePixels(app, { reference, product: production, difference: join(folder, 'diff.png'), viewport: frame, regions });
      item.pixels = stats;
      item.frameLimit = { materialRatio: .45, meanMaxChannelDelta: 35 };
      if (stats.frame.materialRatio > item.frameLimit.materialRatio ||
          stats.frame.meanMaxChannelDelta > item.frameLimit.meanMaxChannelDelta) item.problems.push('整窗出现大面积色差');
      for (const region of stats.regions) {
        const { materialRatio, meanMaxChannelDelta } = region;
        if (materialRatio > region.limit || meanMaxChannelDelta > 20) {
          item.problems.push(`${region.name} 实质变化 ${(materialRatio * 100).toFixed(2)}%，预算 ${region.limit * 100}%，平均通道差 ${meanMaxChannelDelta.toFixed(2)}`);
        }
      }
    } catch (error) {
      item.problems.push(error.message);
    } finally {
      await writeFile(join(folder, 'stats.json'), JSON.stringify(item, null, 2));
    }
  };
  return { product, prototype, visit, matrix, capture, issues, async close() {
    await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.destroy(), id);
  } };
}

const outputBase = join(repo, 'out', 'm1-s1.1', 'visual');
await mkdir(outputBase, { recursive: true });
const output = await mkdtemp(join(outputBase, 'run-'));
const parentRoot = process.env.OMP_BOT_E2E_VISUAL_ROOT;
const root = parentRoot ? assertScratch(parentRoot, 'omp-visual-') : await mkdtemp(join(tmpdir(), 'omp-visual-'));
const report = { cases: [], problems: [], passed: false };
let server;
let provider;
let win;
let visual;
let closed = false;
try {
  const { workspace, agent } = await fixture(root);
  server = await servePrototype();
  provider = await offlineProvider(agent);
  // 两端均从首帧起减少动态，防止先启动的桌面月面已前进数帧才暂停。1 CSS 像素对应 1 设备像素。
  win = await openWindow(root, workspace, output, false, { media, initialSize: sizes[0], switches: [
    // 月面合成层只支持灰阶抗锯齿，避免原型的纯色画布额外启用彩色子像素渲染。
    '--force-device-scale-factor=1', '--disable-lcd-text', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
  ] });
  visual = await runner(win, server, output, report);
  assert.match(win.page.url(), /^file:/, '验收只测生产构建产物');
  await visualCases({ ...visual, provider, workspace });
  await visual.close();
  await win.close();
  closed = true;
  report.problems.push(...visual.issues);
  assert.equal(report.cases.length, Object.keys(contracts).length * sizes.length * themes.length, '视觉覆盖不全');
  assert.equal(new Set(report.cases.map(({ name }) => name)).size, report.cases.length, '有重复的视觉用例');
  assert.equal(provider.queue.length, 0, '真实 SDK 未消费测试模型的所有步骤');
  const failures = report.cases.filter(({ problems }) => problems.length);
  assert.equal(failures.length + report.problems.length, 0, `视觉回归失败：${failures.map(({ name, problems }) => `${name}: ${problems[0]}`).join('; ')} ${report.problems.join('; ')}`);
  report.passed = true;
  console.log(`通过 ${report.cases.length} 组原型／正式端逐像素验收：${output}`);
} catch (error) {
  report.problems.push(error.message);
  if (!closed) {
    // 实际中断窗口保留本次现场，已完成场景的成对原图与统计不覆盖。
    const prototype = visual?.prototype;
    if (prototype && !prototype.isClosed()) await prototype.screenshot({ ...screenshots,
      path: join(output, 'failure-prototype.png'), timeout: 2500 }).catch(() => {});
    if (visual && !visual.prototype.isClosed()) await visual.close();
    if (win) await win.failure(error);
  }
  throw error;
} finally {
  try {
    if (win && !closed && !win.page.isClosed()) await win.app.close();
  } finally {
    provider?.close();
    try {
      await server?.close();
      await writeFile(join(output, 'result.json'), JSON.stringify(report, null, 2));
    } finally {
      if (!parentRoot) await rm(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
