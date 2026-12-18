/** 真实目标两轮后冷读、热重开；旧日志仅回看，不恢复或触发模型。 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { search } from './message-edit-ui.mjs';
import { offlineProvider } from './provider.mjs';
import { reclaimImeLogs, removeS2Root } from './s2-profile-cleanup.mjs';

// 重开两次时 Windows 输入法可能仍持有日志，只按既有白名单回收。
const temp = tmpdir();
await reclaimImeLogs(temp);
const root = await mkdtemp(join(temp, 'omp-s2-desktop-live-'));
const workspace = join(root, '工作区');
const agent = join(root, 'agent');
const bucket = join(agent, 'sessions', 'legacy');
const output = resolve(import.meta.dirname, '../../../out/goal-history');
const original = '交付记录核对';
const oldTitle = '已归档的核对记录';
const objective = '核对交付清单，标记尚未确认的项目';
const legacy = '整理旧项目的验收材料';
const tabs = page => page.evaluate(() => window.ompDesktop.host.listTabs());

/** 另存一份旧格式样本，不改写真实 SDK 会话。 */
async function seedLegacy() {
  const timestamp = new Date().toISOString();
  const path = join(bucket, 'legacy.jsonl');
  const rows = [
    { type: 'session', version: 3, id: randomUUID(), cwd: workspace, title: oldTitle, timestamp },
    { type: 'message', id: '00000001', parentId: null, timestamp, message: { role: 'user', content: '请列出需要归档的材料。', timestamp: Date.now() } },
    { type: 'mode_change', id: '00000002', parentId: '00000001', timestamp, mode: 'goal',
      data: { id: 'old', status: 'active', objective: legacy, tokensUsed: 360, timeUsedSeconds: 15 } },
    { type: 'message', id: '00000003', parentId: '00000002', timestamp, message: {
      role: 'assistant', content: [{ type: 'text', text: '验收清单与交付记录已整理。' }], timestamp: Date.now(),
      provider: 'localtest', model: 'offline-chat', api: 'openai-completions', stopReason: 'stop',
      usage: { input: 300, output: 60, cacheRead: 0, cacheWrite: 0, totalTokens: 360,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    } },
  ];
  const raw = rows.map(row => JSON.stringify(row)).join('\n') + '\n';
  await writeFile(path, raw);
  return { path, raw };
}

async function run(action) {
  const win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  try {
    const result = await action(win);
    await win.close();
    return result;
  } catch (error) { await win.failure(error); }
}

async function bothThemes({ page, shot }, name) {
  for (const theme of ['dark', 'light']) {
    if (await page.locator('html').getAttribute('data-theme') !== theme) await page.locator('#themeToggleBtn').click();
    await page.locator(`html[data-theme=${theme}]`).waitFor();
    await shot(`${name}-${theme}`);
  }
}

async function overviewGoal(page, text) {
  await page.locator('#chatInput').waitFor();
  const toggle = page.locator('[data-overview-toggle]');
  if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click();
  const row = page.locator('[data-overview-goal-item]').filter({ hasText: text });
  await row.waitFor();
  return row;
}

let stub;
try {
  await Promise.all([workspace, bucket, output].map(dir => mkdir(dir, { recursive: true })));
  stub = await offlineProvider(agent);
  const source = await run(async ({ page }) => {
    stub.titleQueue.push({ parts: [`<title>${original}</title>`] });
    stub.queue.push({ parts: ['已核对第一项。'] }, { parts: ['第二项待确认。'] });
    await send(page, `/goal ${objective}`);
    await settled(page, '第二项待确认。');
    await page.locator('#modeTrigger').filter({ hasText: /目标中 · 2轮/ }).waitFor();
    await page.getByText(original, { exact: true }).and(page.locator('.m2-crumb-title')).waitFor();
    assert.equal(stub.calls.length, 2);
    return (await tabs(page))[0].sessionPath;
  });
  const raw = await readFile(source, 'utf8');
  const lastMode = raw.trim().split('\n').map(line => JSON.parse(line)).findLast(row => row.type === 'mode_change');
  assert.equal(lastMode.mode, 'goal');
  const legacyFile = await seedLegacy();
  await run(async win => {
    const { page } = win;
    await search(page, '验收清单与交付记录', oldTitle, { open: true });
    await page.locator('.stream-turn').getByText('验收清单与交付记录已整理。').waitFor();
    const old = await overviewGoal(page, legacy);
    await old.getByText('仅历史', { exact: true }).waitFor();
    assert.equal(await old.locator('[data-goal-animated=true]').count(), 0);
    assert.equal(await page.locator('#modeTrigger').count(), 0);
    await bothThemes(win, '01-history-list');
    await old.click();
    const pane = page.locator('[data-goal-detail-pane][data-goal-detail-status=history]');
    await pane.getByText(legacy, { exact: true }).waitFor();
    await pane.getByText('仅历史', { exact: true }).waitFor();
    await pane.getByText('第 1 轮').waitFor();
    await pane.getByText('360').waitFor();
    assert.deepEqual(await pane.getByRole('button').allTextContents(), ['复制全文']);
    await bothThemes(win, '02-history-detail');
    assert.equal(await readFile(legacyFile.path, 'utf8'), legacyFile.raw);
    await page.locator('[data-session-row]').getByText(original, { exact: true }).click();
    const row = await overviewGoal(page, objective);
    const id = lastMode.data.goal.id;
    assert.equal(await row.getAttribute('data-overview-goal-item'), id);
    await row.getByText('2轮', { exact: true }).waitFor();
    assert.deepEqual(await tabs(page), []);
    assert.equal(win.pids.size, 0);
    assert.equal(await readFile(source, 'utf8'), raw);
    // 仅唤醒，不启动用户轮；正常恢复会写原生暂停条目，不应产生自动续跑请求。
    await send(page, '/schedule 1h 核对归档清单');
    await page.locator('#modeTrigger').filter({ hasText: /目标暂停 · 2轮/ }).waitFor();
    await page.locator(`[data-overview-goal-item="${id}"][data-goal-status=paused]`).click();
    const restored = page.locator('[data-goal-detail-pane][data-goal-detail-status=paused]');
    await restored.getByText(objective, { exact: true }).waitFor();
    await restored.getByText('第 2 轮').waitFor();
    await restored.getByRole('button', { name: '继续目标' }).waitFor();
    await page.getByText(/已排入定时任务/).waitFor({ state: 'hidden' });
    await bothThemes(win, '03-resumed');
    assert.equal(stub.calls.length, 2);
    assert.equal((await tabs(page))[0].sessionPath, source);
  });
  console.log('[F5] 旧记录只读、冷读零内核与原文不变、真实两轮同标识热重开暂停，无自动续跑');
} finally {
  stub?.close();
  const deferred = await removeS2Root(temp, root);
  if (deferred) console.log(`[F5] 已移交 ${deferred.files} 个输入法占用日志`);
}
