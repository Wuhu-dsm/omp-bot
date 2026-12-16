/** 正式桌面和 Worker：仅控制模型工具顺序，图片与文本均从临时工作区读取。 */
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-read-preview-'));
const workspace = join(root, '界面资源');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/read-preview');
const assets = resolve(import.meta.dirname, '../../../prototypes/s1-prototype/moon');
const picture = '月面.webp';
const source = '主题.txt';
const excerpt = '记录.log';
const summary = 'tool-snapshot.ts';
const title = '核对月面图片和主题配置';
const finished = '已核对图片、主题和日志。';
const active = '.stream-turn[data-latest]';
let provider;
let imageRef;
let savedSource;

async function run(action) {
  const win = await openWindow(root, workspace, output);
  try {
    await action(win);
    await win.close();
  } catch (error) { await win.failure(error); }
}

async function inspect({ page, shot, app }, cold) {
  const turn = page.locator('.stream-turn').filter({ hasText: finished });
  await turn.locator('.stream-duration').click();
  const reads = turn.locator('[data-tool=read]:not([inert])');
  const buttons = reads.locator('button.tool-file');
  await buttons.first().waitFor();
  assert.deepEqual(await buttons.locator('.tool-name').allTextContents(), [picture, source, excerpt, summary]);
  assert.deepEqual(await reads.locator('.tool-range-note').allTextContents(), ['超出快照上限', '仅摘要']);
  assert.deepEqual(await reads.locator('.tool-range').allTextContents(), ['#L1-3']);
  assert.equal(await reads.locator('.desktop-file-result, .tool-slide').count(), 0);
  const panel = page.getByRole('complementary', { name: '文件预览' });
  const image = panel.getByRole('img', { name: picture });
  await buttons.first().click();
  await image.evaluate(img => img.decode());
  const actual = await image.evaluate(img => img.currentSrc);
  assert.ok(actual.startsWith('data:image/webp;base64,'));
  if (cold) assert.ok(actual === savedSource, '原图被替换后不应改用当前磁盘版本');
  else savedSource = actual;
  assert.ok(await image.evaluate(img => img.naturalWidth > img.naturalHeight && img.clientWidth > 0));
  assert.equal(await panel.locator('.pv-wrap, [data-action=wrap], [data-mode=diff]').count(), 0);
  assert.ok((await panel.boundingBox()).x > (await buttons.first().boundingBox()).x);
  await page.mouse.move(2, 2);
  await shot(cold ? 'reopened-image' : 'image');
  await buttons.nth(1).click();
  await panel.getByText('主题：月面', { exact: false }).first().waitFor();
  assert.equal(await panel.locator('img').count(), 0);
  assert.equal(await panel.locator('.pv-row[data-mark=focus]').count(), 3);
  assert.equal(await panel.locator('.pv-range-note').count(), 0);
  await buttons.nth(3).getByText('仅摘要').click();
  await panel.getByText('本次只返回了摘要，无法定位原文行号。').waitFor();
  assert.match(await panel.locator('.pv-result').innerText(), /projectSnapshot/);
  assert.equal(await panel.locator('.pv-jump, .pv-line').count(), 0);
  if (!cold) {
    await page.mouse.move(2, 2);
    await shot('summary');
    await buttons.nth(2).hover();
    await page.getByRole('tooltip').filter({ hasText: '文件超过 256 KiB' }).waitFor();
  }
  await buttons.nth(2).getByText('超出快照上限').click();
  await panel.getByText('文件超过 256 KiB，未保存全文，无法定位行号。').waitFor();
  await panel.getByText('读取结果', { exact: true }).waitFor();
  assert.match(await panel.innerText(), /首条记录/);
  assert.equal(await panel.locator('.pv-jump, .pv-line').count(), 0);
  assert.equal(await panel.count(), 1);
  await page.mouse.move(2, 2);
  if (!cold) await shot('excerpt');
  await page.keyboard.press('Escape');
  assert.ok(await buttons.nth(2).evaluate(b => b === document.activeElement));
  if (!cold) return;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(680, 600));
  await page.locator('#themeToggleBtn').click();
  await buttons.nth(2).press('Enter');
  await page.locator('.pv-panel.is-overlay .pv-range-note').waitFor();
  assert.ok(await panel.locator('.pv-modes').evaluate(row => row.scrollWidth <= row.clientWidth));
  await shot('narrow-excerpt');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  await buttons.first().press('Enter');
  await page.locator('.pv-panel.is-overlay').waitFor();
  await image.evaluate(img => img.decode());
  await shot('narrow');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  assert.ok(await buttons.first().evaluate(b => b === document.activeElement));
  await rm(join(agent, 'blobs', imageRef.split(':').at(-1)));
  await buttons.first().click();
  await panel.getByText('图片快照不可用', { exact: true }).waitFor();
  assert.equal(await panel.locator('img').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
}

try {
  await Promise.all([output, workspace, agent, join(root, 'natives')].map(dir => mkdir(dir, { recursive: true })));
  await copyFile(join(assets, 'idle.webp'), join(workspace, picture));
  await writeFile(join(workspace, source), '主题：月面\n配色：深色\n状态：启用\n');
  await copyFile(resolve(import.meta.dirname, '../../../packages/worker/src/adapter', summary), join(workspace, summary));
  await writeFile(join(workspace, excerpt), '首条记录\n' + '其他记录\n'.repeat(40000));
  provider = await offlineProvider(agent);
  const modelsPath = join(agent, 'models.yml');
  const models = JSON.parse(await readFile(modelsPath, 'utf8'));
  const [text, vision] = models.providers.localtest.models;
  text.input = ['text'];
  vision.input = ['text', 'image'];
  vision.contextWindow = text.contextWindow;
  await writeFile(modelsPath, JSON.stringify(models));
  await run(async win => {
    const { page, events } = win;
    for (const path of [picture, `${source}:1-3:raw`, `${excerpt}:1`, summary]) provider.queue.push({ tool: 'read', args: { path } });
    provider.queue.push({ parts: [finished] });
    await send(page, title);
    await settled(page, finished);
    const results = events.filter(e => e.event?.type === 'tool_end').map(e => e.event);
    assert.deepEqual(results.map(e => [e.toolName, e.isError]), Array(4).fill(['read', false]));
    await inspect(win, false);
    imageRef = results[0].payload.image.ref;
    assert.match(imageRef, /^blob:sha256:[a-f0-9]{64}$/);
    assert.ok(JSON.stringify(results[0]).length < 4096, '图片内容不能挤入协议帧');
    assert.ok(!JSON.stringify(provider.calls.at(-1).messages).includes('data:image/'), '图片快照不得改变纯文本模型的输入');
    assert.equal(await page.evaluate(() => window.ompDesktop.cold.readImage('../config.yml')), null);
    await page.locator('#modelTrigger').click();
    await page.locator('#currentModel').click();
    await page.locator('[data-model="offline-fast"]').click();
    await page.keyboard.press('Escape');
    provider.queue.push({ tool: 'read', args: { path: '地形.png' } }, { parts: ['已核对地形。'] });
    await copyFile(join(assets, 'relief.png'), join(workspace, '地形.png'));
    await send(page, '再核对地形图');
    await settled(page, '已核对地形。');
    await page.locator(`${active} .stream-duration`).click();
    await page.locator(`${active} button.tool-file`).click();
    const png = page.getByRole('img', { name: '地形.png' });
    await png.evaluate(img => img.decode());
    assert.ok(await png.evaluate(img => img.naturalWidth < img.naturalHeight));
    assert.ok(JSON.stringify(provider.calls.at(-1).messages).includes('data:image/'), '视觉模型应收到 SDK 图片');
    await win.shot('vision');
  });
  await copyFile(join(assets, 'relief.png'), join(workspace, picture));
  await writeFile(join(workspace, excerpt), '已缩短');
  await rm(join(workspace, summary));
  await run(async win => {
    await win.page.locator('[data-session-row]').click();
    await inspect(win, true);
  });
  await rm(join(output, 'failure.png'), { force: true });
  console.log(`通过：图片、范围、超限及摘要提示，悬停、重开、窄窗、快照丢失。证据 ${output}`);
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
