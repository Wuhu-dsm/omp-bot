/** 离屏验证真实 SDK 拟题、晚到事件、用户改名优先和冷态搜索。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-title-'));
const workspace = join(root, '拟题验收');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/title');
const top = '.m2-crumb-title';
const active = '[data-session-row][aria-current=true]';
const generated = '梳理迁移风险';
const manual = '用户编辑的复盘标题';
const ignored = '迟到的自动复盘标题';
const fallback = '请汇总这次备份核验涉及的三个检查项';
let provider;

async function run(action) {
  const win = await openWindow(root, workspace, output);
  try {
    const result = await action(win);
    await win.close();
    return result;
  } catch (error) { return win.failure(error); }
}

async function waitFor(read, description) {
  const deadline = performance.now() + 8000;
  for (;;) {
    const value = read();
    if (value) return value;
    assert.ok(performance.now() < deadline, description);
    await delay(25);
  }
}

async function expectTitle(page, name) {
  const visible = page.locator(`${active} .m2-session-title`);
  await visible.filter({ hasText: name }).waitFor();
  assert.equal(await visible.textContent(), name);
  assert.equal(await page.locator(top).textContent(), name);
  return page.locator(active).getAttribute('data-session-row');
}

async function openFromSearch(page, name) {
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.locator('.search-input');
  await input.fill(name);
  const rows = page.locator('.search-group[data-kind=sessions] .search-title strong');
  await rows.filter({ hasText: name }).waitFor();
  assert.deepEqual(await rows.allTextContents(), [name]);
  await input.press('Enter');
  await input.waitFor({ state: 'hidden' });
  return expectTitle(page, name);
}

async function first({ page, events, shot }) {
  const original = '请核对数据库迁移三个阶段各自的风险';
  const lateTitle = Promise.withResolvers();
  provider.titleQueue.push({ parts: [`<title>${generated}</title>`], waitFor: lateTitle.promise });
  provider.queue.push({ parts: ['迁移检查已经完成'] });
  await send(page, original);
  await settled(page, '迁移检查已经完成');
  const id = await expectTitle(page, original);
  const matching = type => events.findIndex(e => e.tabId === id && e.event?.type === type);
  assert.ok(id);
  await waitFor(() => matching('agent_end') >= 0, '主请求未独立于拟题结束');
  lateTitle.resolve();
  assert.equal(await expectTitle(page, generated), id);
  await waitFor(() => matching('session_title') >= 0, '未收到原会话的标题事件');
  assert.ok(matching('session_title') > matching('agent_end'));
  assert.equal(events[matching('session_title')].event.message, generated);
  assert.equal(await openFromSearch(page, generated), id);
  await shot('generated');

  const renameGate = Promise.withResolvers();
  provider.titleQueue.push({ parts: [`<title>${ignored}</title>`], waitFor: renameGate.promise });
  provider.queue.push({ parts: ['复盘材料已汇总'] });
  await page.locator('#newChatBtn').click();
  await send(page, '请汇总发布值班交接中的风险和未结束事项');
  await settled(page, '复盘材料已汇总');
  const row = page.locator(active);
  await row.hover();
  await row.locator('[data-session-more]').click();
  await page.locator('[data-act=rename]').click();
  const edit = page.getByRole('textbox', { name: '重命名会话' });
  await edit.fill(manual);
  await edit.press('Enter');
  const renamed = await expectTitle(page, manual);
  renameGate.resolve();
  await waitFor(() => events.some(e => e.tabId === renamed && e.event?.type === 'session_title'
    && e.event.message === ignored), '未覆盖改名后的晚到事件');
  assert.equal(await openFromSearch(page, manual), renamed);
  assert.equal(await page.locator(`[data-session-row=${JSON.stringify(id)}] .m2-session-title`).textContent(), generated);
  await shot('manual');

  provider.titleQueue.push({ error: '回归端点拒绝拟题' });
  provider.queue.push({ parts: ['备份核验已完成'] });
  await page.locator('#newChatBtn').click();
  await send(page, fallback);
  await settled(page, '备份核验已完成');
  assert.ok(await expectTitle(page, fallback));
  const request = await waitFor(() => provider.titleCalls.find(body => JSON.stringify(body.messages).includes(fallback)),
    '没有真正发出失败场景的 SDK 拟题请求');
  assert.match(JSON.stringify(request.messages.at(-1).content), /<title-request>/);
  assert.equal(await page.locator('.stream-error').count(), 0);
  assert.deepEqual(provider.titleQueue, []);
  const tabs = await page.evaluate(() => window.ompDesktop.host.listTabs());
  const tab = tabs.find(entry => entry.tabId === id);
  assert.ok(tab?.sessionPath);
  const hits = await page.evaluate(title => window.ompDesktop.cold.searchSessions(title), generated);
  assert.equal(hits.find(hit => hit.session.sessionPath === tab.sessionPath)?.session.title, generated);
  return tab.sessionPath;
}

async function reopen({ page, shot, events }) {
  for (const name of [manual, fallback, generated]) await openFromSearch(page, name);
  await page.locator('.stream-prose').getByText('迁移检查已经完成').waitFor();
  assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
  await shot('reopened');
  const titleCalls = provider.titleCalls.length;
  provider.queue.push({ parts: ['迁移复查已完成'] });
  await send(page, '请继续复核第三阶段的数据一致性');
  await settled(page, '迁移复查已完成');
  await expectTitle(page, generated);
  assert.equal(provider.titleCalls.length, titleCalls, '已命名历史不应再次拟题');
  assert.ok(!events.some(e => e.event?.type === 'session_title'));
}

async function disabled({ page, events }) {
  const question = '请检查停用拟题时发送普通问题的流程';
  const titleCalls = provider.titleCalls.length;
  provider.queue.push({ parts: ['普通回复已完成'] });
  await send(page, question);
  await settled(page, '普通回复已完成');
  await expectTitle(page, question);
  assert.equal(provider.titleCalls.length, titleCalls, 'PI_NO_TITLE 必须阻止新的拟题请求');
  assert.ok(!events.some(e => e.event?.type === 'session_title'));
}

try {
  // 独立用例必须启用拟题；不修改开发者或正式桌面的环境。
  delete process.env.PI_NO_TITLE;
  await Promise.all([workspace, agent, join(root, 'natives'), output].map(path => mkdir(path, { recursive: true })));
  provider = await offlineProvider(agent);
  const path = await run(first);
  const entries = (await readFile(path, 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
  const changes = entries.filter(e => e.type === 'title_change');
  assert.deepEqual(changes.map(e => [e.title, e.source]), [[generated, 'auto']]);
  await run(reopen);
  process.env.PI_NO_TITLE = '1';
  await run(disabled);
  console.log('异步 SDK 拟题、手动标题优先、失败不中断、历史标题不改写、冷态一致性及 PI_NO_TITLE 通过');
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
