/** 只控制模型分块，经过真实 Worker、文件写入、工具组与差异预览。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-write-progress-'));
const workspace = join(root, '验收项目');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/write-progress');
const path = '记录.txt';
const lines = Array.from({ length: 13 }, (_, i) => `记录第 ${i + 1} 行`);
const content = lines.join('\n') + '\n';
const next = Promise.withResolvers();
const finish = Promise.withResolvers();
const reply = Promise.withResolvers();
const overwrite = Promise.withResolvers();
const confirm = Promise.withResolvers();
let provider, win;
try {
  await Promise.all([workspace, agent, output].map(dir => mkdir(dir, { recursive: true })));
  provider = await offlineProvider(agent);
  provider.queue.push({ tool: 'write', args: { path, content }, async *argChunks(json) {
    const first = json.indexOf('\\n') + 2;
    const last = json.lastIndexOf('\\n') + 2;
    yield json.slice(0, first);
    await next.promise;
    yield json.slice(first, last);
    await finish.promise;
    yield json.slice(last);
  } }, { waitFor: reply.promise, parts: ['记录已保存。'] });
  win = await openWindow(root, workspace, output, false, { initialSize: { width: 1080, height: 720 } });
  const { page, shot } = win;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await send(page, '请把 13 行记录写入记录.txt');
  const turn = page.locator('.stream-turn[data-latest]');
  const counter = turn.locator('.mixed-title').filter({ hasText: '正在生成写入内容' }).locator('b');
  await counter.filter({ hasText: /^\+1$/ }).waitFor();
  await shot('first', true);
  // 只读监听真实 DOM 变化，不用固定延时抽帧。
  await counter.evaluate(node => {
    window.writeValues = [node.textContent];
    new MutationObserver(() => window.writeValues.push(node.textContent)).observe(node,
      { characterData: true, childList: true, subtree: true });
  });
  next.resolve();
  await counter.filter({ hasText: /^\+13$/ }).waitFor();
  const values = await page.evaluate(() => window.writeValues);
  assert.deepEqual(values, lines.map((_, i) => `+${i + 1}`));
  assert.equal(await turn.locator('.tool-row').count(), 0);
  assert.ok(!win.events.some(e => e.event?.type === 'tool_start'));
  await shot('draft', true);
  finish.resolve();
  const diff = turn.getByRole('button', { name: /记录\.txt 的差异，新增 13 行，删除 0 行/ });
  await diff.waitFor();
  assert.equal(await counter.count(), 0);
  assert.equal((await readFile(join(workspace, path), 'utf8')).replaceAll('\r\n', '\n'), content);
  await shot('written');
  await diff.click();
  await page.getByRole('region', { name: /记录\.txt 差异/ }).filter({ hasText: lines.at(-1) }).waitFor();
  await shot('diff');
  await page.getByRole('button', { name: '收起右侧抽屉', exact: true }).last().click();
  reply.resolve();
  await settled(page, '记录已保存。');
  console.log('草稿行数', values.join(' → '), '真实差异 +13 -0');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#permissionTrigger').click();
  await page.locator('[data-choice=always-ask-cached]').click();
  provider.queue.push({ tool: 'write', args: { path, content: content.replace('第 7 行', '第七行') },
    async *argChunks(json) {
      yield json.slice(0, -1);
      await overwrite.promise;
      yield json.slice(-1);
    } }, { waitFor: confirm.promise, parts: ['第七行已更新。'] });
  await send(page, '把第 7 行改成中文序号');
  await counter.filter({ hasText: /^\+13$/ }).waitFor();
  await shot('overwrite', true);
  overwrite.resolve();
  await page.locator('.qa-card[data-prompt=approval]').waitFor();
  assert.equal(await counter.count(), 0);
  await page.locator('.qa-commit').click();
  await turn.getByRole('button', { name: /记录\.txt 的差异，新增 1 行，删除 1 行/ }).waitFor();
  await shot('updated');
  confirm.resolve();
  await settled(page, '第七行已更新。');
  console.log('覆盖 13 行草稿 → 审批 → 真实差异 +1 -1');
  await win.close();
} catch (error) {
  if (win) await win.failure(error);
  throw error;
} finally {
  next.resolve(); finish.resolve(); reply.resolve(); overwrite.resolve(); confirm.resolve();
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
