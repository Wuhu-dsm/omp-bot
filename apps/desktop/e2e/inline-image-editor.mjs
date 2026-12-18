/** 离屏回归：混排剪贴板、UTF-16 选区、方向键、删除、撤销和草稿隔离。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-inline-image-'));
const workspace = join(root, 'workspace');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/inline-image-editor');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';
const image = `<img src="data:image/png;base64,${png}">`;
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
let stub;
let win;

try {
  await Promise.all([agent, workspace, output].map(path => mkdir(path, { recursive: true })));
  stub = await offlineProvider(agent);
  win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { page, shot } = win;
  const input = page.locator('#chatInput');
  const markers = page.locator('[data-input-image-anchor]');
  const rail = page.locator('[data-input-attachments]');
  const ensureMarkers = count => page.waitForFunction(count => document.querySelectorAll('[data-input-image-anchor]').length === count, count);
  const position = () => input.evaluate(field => field.selectionStart);
  async function paste(html, start, end = start, leave = false) {
    await input.evaluate((field, { html, start, end, leave }) => {
      const data = new DataTransfer();
      data.setData('text/html', html);
      field.focus();
      field.setSelectionRange(start, end);
      field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      if (leave) document.querySelector('#newChatBtn').click();
    }, { html, start, end, leave });
  }

  stub.queue.push({ parts: ['编辑器已打开。'] });
  await send(page, '打开图片编辑验收会话。', 'button');
  await settled(page, '编辑器已打开。');
  const head = '起头#1🙂';
  await input.fill(`${head}删掉尾巴`);
  await paste(`甲${image}${image}乙`, head.length, head.length + 2);
  await ensureMarkers(2);
  const value = await input.inputValue();
  assert.ok(value.startsWith(`${head}甲`) && value.endsWith('乙尾巴'), '粘贴应替换所选中文，并保留表情与手写编号');
  assert.doesNotMatch(value, /删掉/);
  await markers.first().waitFor();
  assert.deepEqual(await markers.evaluateAll(rows => rows.map(row => row.getAttribute('data-input-image-anchor'))), ['1', '2']);
  assert.equal(await rail.locator('[data-input-image-thumbnail="2"]').count(), 1);
  await shot('01-inline-images-dark');

  await input.evaluate((field, index) => field.setSelectionRange(index, index), value.indexOf('甲') + 1);
  await input.press('ArrowRight');
  const between = await position();
  await input.press('ArrowRight');
  assert.equal(await position(), value.indexOf('乙'), '两次方向键应跨过两张相邻图片的完整标记');
  assert.ok(between > value.indexOf('甲') && between < value.indexOf('乙'));
  await input.press('Backspace');
  await ensureMarkers(1);
  await input.press(`${modifier}+z`);
  await ensureMarkers(2);
  await input.press(process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+y');
  await ensureMarkers(1);
  await input.evaluate((field, index) => field.setSelectionRange(index, index), value.indexOf('甲') + 1);
  await input.press('Delete');
  await ensureMarkers(0);
  await input.press(`${modifier}+z`);
  await ensureMarkers(1);
  await rail.getByRole('button', { name: /^移除图片 #1 / }).press('Enter');
  await ensureMarkers(0);
  assert.equal(await input.inputValue(), `${head}甲乙尾巴`, '删除图片不应修改正文或手写 #1');

  if (await page.locator('html').getAttribute('data-theme') !== 'light') await page.locator('#themeToggleBtn').click();
  await page.locator('html[data-theme="light"]').waitFor({ state: 'attached' });
  await paste(image, 0);
  await ensureMarkers(1);
  await shot('02-inline-image-light');
  await paste(image, 0, 0, true);
  await page.locator('#welcomeInput').waitFor();
  assert.equal(await page.locator('#welcomeInput').inputValue(), '');
  await ensureMarkers(0);
  assert.equal(stub.calls.length, 1, '编辑器操作不发出模型请求');
  await win.close();
  console.log('图文选区、相邻重复图片、原子删除、撤销和换稿隔离通过');
} catch (error) {
  if (!win) throw error;
  await win.failure(error);
} finally {
  stub?.close();
  await rm(root, { recursive: true, force: true }).catch(error => {
    if (process.platform !== 'win32' || error.code !== 'EBUSY') throw error;
    console.warn('隔离测试目录仍被系统进程占用');
  });
}
if (process.platform === 'win32') process.exit(0);
