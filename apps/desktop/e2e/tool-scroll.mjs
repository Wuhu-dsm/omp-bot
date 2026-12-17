/** 真实滚轮穿过命令、工具列表和对话；不通过设置 scrollTop 模拟交接。 */
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';
import { firstMessage } from './shortcuts.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-tool-scroll-'));
const workspace = join(root, '月面预览');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/tool-scroll');
let provider;
let win;

/** 只取当前可见交集内的点，避免 hover 自动调整祖先位置，掩盖滚动被拦截的问题。 */
async function wheel(page, target, delta, receiver) {
  const hit = await page.waitForFunction(el => {
    const boxes = [el, el.closest('.mixed-list'), el.closest('.stream-scroll')].map(node => node.getBoundingClientRect());
    const top = Math.max(...boxes.map(box => box.top));
    const bottom = Math.min(...boxes.map(box => box.bottom));
    const x = boxes[0].left + 64, y = (top + bottom) / 2;
    return bottom > top && el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
  }, await target.elementHandle(), { timeout: 2500 });
  const { x, y } = await hit.jsonValue();
  const before = await receiver.evaluate(el => el.scrollTop);
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, delta);
  await page.waitForFunction(([el, start, dy]) => {
    const moved = (el.scrollTop - start) * dy > 0;
    const max = el.scrollHeight - el.clientHeight;
    if (start + dy <= 0) return moved && el.scrollTop === 0;
    if (start + dy >= max) return moved && max - el.scrollTop < 1;
    return moved;
  }, [await receiver.elementHandle(), before, delta], { timeout: 2500 });
}

try {
  await Promise.all([output, agent, join(root, 'natives'), join(workspace, 'assets')].map(dir => mkdir(dir, { recursive: true })));
  await copyFile(resolve(import.meta.dirname, '../../../prototypes/s1-prototype/moon/idle.webp'), join(workspace, 'assets/moon.webp'));
  await writeFile(join(workspace, 'theme.ts'), "export const texture = 'assets/moon.webp';\n");
  provider = await offlineProvider(agent);
  win = await openWindow(root, workspace, output, false, { switches: ['--force-device-scale-factor=1'],
    initialSize: { width: 1280, height: 1060 }, media: { reducedMotion: 'reduce' } });
  const { page, shot } = win;
  const frames = Array.from({ length: 32 }, (_, i) => `月面预览 · 第 ${i + 1} 帧`);
  const finished = '已核对预览资源。';
  provider.queue.push(
    { tool: 'bash', intent: '列出预览帧', args: { command: frames.map(frame => `printf '${frame}\\n'`).join('\n') } },
    ...['assets', 'assets/moon.webp', 'theme.ts'].map(path => ({ tool: 'read', args: { path } })),
    { tool: 'bash', intent: '统计预览帧数', args: { command: 'printf "32\\n"' } },
    { parts: [`${finished}\n\n${frames.map(frame => `- ${frame}`).join('\n')}`] });
  await send(page, '核对月面预览的贴图和主题文件，列出所有预览帧。');
  await settled(page, finished);
  const stream = page.locator('.stream-scroll');
  await stream.press(firstMessage);
  await page.locator('.stream-duration').click();
  await page.locator('.mixed-title').click();
  const list = page.locator('.mixed-list.is-full');
  const readGroup = list.locator('[data-read-bundle] > button');
  assert.equal(await readGroup.getAttribute('aria-expanded'), 'false');
  await readGroup.press('Enter');
  const names = list.locator('.tool-read .tool-name');
  assert.deepEqual(await names.allTextContents(), ['assets/', 'moon.webp', 'theme.ts']);
  for (const theme of ['light', 'dark']) {
    if (await page.locator('html').getAttribute('data-theme') !== theme) await page.locator('#themeToggleBtn').click();
    await page.locator(`html[data-theme=${theme}]`).waitFor();
    await page.mouse.move(1, 1);
    await shot(`files-${theme}`);
    const [directory, image, code] = await names.evaluateAll(items => items.map(el => getComputedStyle(el).color));
    assert.equal(image, code);
    assert.notEqual(image, directory);
    assert.notEqual(image, await list.locator('.tool-read .tool-verb').nth(1).evaluate(el => getComputedStyle(el).color));
    console.log(theme, { directory, image, code });
  }

  const rows = list.locator('[data-tool=bash]');
  const input = rows.first().locator('.tool-input');
  const result = rows.first().locator('.tool-output');
  await rows.first().locator('.tool-summary').click();
  await result.filter({ hasText: frames.at(-1) }).waitFor();
  await shot('command');
  await wheel(page, input, 1200, input);
  assert.equal(await list.evaluate(el => el.scrollTop), 0);
  await wheel(page, input, 1200, list);
  assert.equal(await stream.evaluate(el => el.scrollTop), 0);
  await shot('output');
  await wheel(page, result, 72, stream);
  await wheel(page, result, -1200, result);
  await wheel(page, result, -1200, list);
  await wheel(page, input, -1200, input);
  await wheel(page, input, -1200, stream);
  await rows.first().locator('.tool-summary').click();
  await rows.last().locator('.tool-summary').click();
  await rows.last().locator('.tool-output').filter({ hasText: '32' }).waitFor();
  await shot('short');
  assert.ok(await list.evaluate(el => el.scrollHeight === el.clientHeight), '短命令和工具列表均无溢出');
  await wheel(page, rows.last().locator('.tool-input'), 72, stream);
  await wheel(page, rows.last().locator('.tool-output'), -1200, stream);
  await win.close();
  console.log('Bash 命令、输出、工具列表与对话双向滚动交接，短命令及双主题读取行通过');
} catch (error) {
  if (win) await win.failure(error);
  throw error;
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
