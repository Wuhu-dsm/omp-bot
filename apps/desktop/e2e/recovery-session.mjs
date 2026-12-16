/** 旧日志迁移、改发后模型失败、停止与未知结果。只终止本用例自己启动的内核。 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-edits-'));
const workspace = join(root, '旧记录项目');
const agent = join(root, 'agent');
const bucket = join(agent, 'sessions', 'legacy');
const output = resolve(import.meta.dirname, '../../../out/message-edit/recovery');
const title = '未索引的旧会话';
const stale = '已变化的旧会话';
const legacy = name => join(bucket, `${name}.jsonl`);
const prompt = '重复问题';
const retained = '保留甲的回答';
const discarded = '隐藏乙的回答';
const timestamp = Date.now() - 60000;
const iso = new Date(timestamp).toISOString();
const usage = { input: 1, output: 2, totalTokens: 3, cacheRead: 0, cacheWrite: 0,
  cost: { input: 0, output: 0, total: 0, cacheRead: 0, cacheWrite: 0 } };

async function seed(name) {
  const rows = [{ type: 'session', version: 1, id: randomUUID(), cwd: workspace, title: name, timestamp: iso }];
  for (const text of [retained, discarded]) {
    rows.push({ type: 'message', timestamp: iso, message: { role: 'user', content: prompt, timestamp: timestamp + rows.length } });
    rows.push({ type: 'message', timestamp: iso, message: { role: 'assistant', content: [{ type: 'text', text }],
      api: 'openai-completions', provider: 'localtest', model: 'offline-chat', timestamp: timestamp + rows.length, stopReason: 'stop', usage } });
  }
  await writeFile(legacy(name), rows.map(row => JSON.stringify(row)).join('\n') + '\n');
}

async function replace(page, text) {
  const bubble = page.locator('.user-message').last();
  await bubble.hover();
  await bubble.getByRole('button', { name: '编辑消息', exact: true }).click();
  const editor = page.getByRole('textbox', { name: '编辑已发送的消息' });
  await editor.fill(text);
  await editor.press('Enter');
  return editor;
}

let provider;
async function run(scenario) {
  const win = await openWindow(root, workspace, output);
  try {
    await scenario(win);
    await win.close();
  } catch (error) { await win.failure(error); }
}

try {
  await Promise.all([bucket, workspace, output, join(root, 'natives')].map(path => mkdir(path, { recursive: true })));
  await Promise.all([seed(title), seed(stale)]);
  provider = await offlineProvider(agent);
  const { queue, calls } = provider;
  await run(async ({ page, pids, shot }) => {
    const raw = await readFile(legacy(stale), 'utf8');
    await page.locator('[data-session-row]').getByText(stale, { exact: true }).click();
    await page.getByText(discarded, { exact: true }).waitFor();
    assert.equal(pids.size, 0);
    assert.equal(await readFile(legacy(stale), 'utf8'), raw);
    // 在用户看完、首次提交之前，由另一个写者追加一个有效条目。旧快照不能猜中任何一条同文消息。
    await appendFile(legacy(stale), JSON.stringify({ type: 'message', timestamp: iso,
      message: { role: 'user', content: prompt, timestamp: Date.now() } }) + '\n');
    const editor = await replace(page, '不能误发');
    await page.getByText(/改发失败/).first().waitFor();
    assert.equal(await editor.inputValue(), '不能误发');
    assert.ok(await page.getByText(discarded, { exact: true }).isVisible());
    assert.equal(calls.length, 0);
    await shot('stale');
    await editor.press('Escape');
    await editor.waitFor({ state: 'detached' });

    await page.locator('[data-session-row]').getByText(title, { exact: true }).click();
    await page.getByText(discarded, { exact: true }).waitFor();
    queue.push({ error: '故意拒绝模型调用' });
    await replace(page, '提交后模型报错');
    await settled(page, '模型请求失败');
    assert.deepEqual(await page.locator('.stream-user').allTextContents(), [prompt, '提交后模型报错']);
    assert.equal(calls.length, 1);
    const context = JSON.stringify(calls[0].messages);
    assert.ok(context.includes(retained) && !context.includes(discarded));
    const migrated = (await readFile(legacy(title), 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
    const users = migrated.filter(e => e.message?.role === 'user');
    assert.equal(users.length, 3);
    assert.ok(users.every(u => u.id));
    assert.equal(new Set(users.map(u => u.id)).size, 3);
    await shot('model-error');

    queue.push({ parts: ['停在这一段'], hold: true });
    await replace(page, '提交后停止');
    await page.locator('.stream-prose').getByText('停在这一段').waitFor();
    await page.locator('#sendChatBtn[data-action=stop]').click();
    await settled(page, '已停止');
    assert.deepEqual(await page.locator('.stream-user').allTextContents(), [prompt, '提交后停止']);
    await shot('stopped');

    queue.push({ parts: ['内核将在此时退出'], hold: true });
    await replace(page, '提交后断连');
    await page.locator('.stream-prose').getByText('内核将在此时退出').waitFor();
    const tabs = await page.evaluate(() => window.ompDesktop.host.listTabs());
    const { pid } = tabs.find(tab => tab.sessionPath === legacy(title));
    assert.ok(pid && pids.has(pid));
    process.kill(pid, 'SIGKILL');
    await page.locator('.dk-check input').waitFor();
    await page.locator('.stream-turn[data-latest][data-stage=done]').waitFor();
    assert.equal(await page.getByRole('button', { name: '编辑消息' }).count(), 0);
    assert.ok(await page.locator('#dockRequest .dk-primary').isDisabled());
    assert.deepEqual(await page.locator('.stream-user').allTextContents(), [prompt, '提交后断连']);
    await shot('unknown');
    await page.locator('.dk-check input').check();
    await page.locator('#dockRequest .dk-primary').click();
    await page.locator('#dockRequest').waitFor({ state: 'hidden' });
    assert.equal(calls.length, 3, '核对和解锁不能重放改发');
  });
  await run(async ({ page, pids }) => {
    await page.locator('[data-session-row]').getByText(title, { exact: true }).click();
    await page.locator('.stream-user').filter({ hasText: '提交后断连' }).waitFor();
    assert.equal(pids.size, 0);
    assert.deepEqual(await page.locator('.stream-user').allTextContents(), [prompt, '提交后断连']);
    queue.push({ parts: ['恢复后续问成功'] });
    await send(page, '恢复之后继续');
    await settled(page, '恢复后续问成功');
    const context = JSON.stringify(calls.at(-1).messages);
    for (const text of [retained, '提交后断连', '恢复之后继续']) assert.ok(context.includes(text), `上下文缺少${text}`);
    for (const text of [discarded, '提交后模型报错', '提交后停止']) assert.ok(!context.includes(text), `带入旧路径${text}`);
    assert.equal(calls.length, 4);
  });
  console.log('已验证：旧日志快照变化拒发留稿、同文迁移、提交后报错与停止、断连核对及冷重开续问');
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true });
}
