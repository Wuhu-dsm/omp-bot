/** 真实 Worker 定时投递：流中跟进、接纳后模型失败、撤去隔离模型后的原文退回。 */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { send, settled } from './desktop.mjs';
import { readTabs } from './stress-sessions.mjs';

async function prepare(page, text) {
  await send(page, `/schedule 30m ${text}`);
  const row = page.locator('[data-schedule-item]').filter({ hasText: text });
  await row.waitFor();
  return { id: Number(await row.getAttribute('data-schedule-item')), button: row.locator('[data-schedule-run]') };
}

function sessionEvents(events, start, tab) {
  return events.slice(start).filter(e => e.kind === 'session_event' && e.tabId === tab.tabId && e.runtimeEpoch === tab.runtimeEpoch)
    .map(e => e.event);
}

/** 由响应流闸门固定发送时机，不依赖机器速度或 UI 轮询来猜模型何时完成。 */
async function checkFollowUp({ page, events, shot }, stub, tab, switchTheme) {
  const text = '定时跟进：复核第二项';
  const { id, button } = await prepare(page, text);
  const start = events.length, calls = stub.calls.length;
  const main = '先核对第一项';
  const done = '第二项也已核对。';
  const hold = Promise.withResolvers();
  async function* firstReply() {
    yield '第一项正在核对。';
    await hold.promise;
  }
  stub.queue.push({ parts: firstReply() }, { parts: [done] });
  const latest = page.locator('.stream-turn[data-latest]');
  await send(page, main);
  await latest.getByText('第一项正在核对。').waitFor();
  const turnId = await latest.getAttribute('data-turn');
  try {
    await button.click();
    await button.waitFor({ state: 'detached' });
    assert.equal(await latest.getAttribute('data-turn'), turnId);
    assert.deepEqual(await latest.locator('.stream-user').allTextContents(), [main]);
    assert.equal(stub.calls.length, calls + 1);
  } finally { hold.resolve(); }
  await settled(page, done);
  assert.equal(await latest.getAttribute('data-turn'), turnId);
  assert.deepEqual(await latest.locator('.stream-user').allTextContents(), [main, text]);
  assert.equal(stub.calls.length, calls + 2);
  assert.ok(JSON.stringify(stub.calls.at(-1).messages.findLast(m => m.role === 'user')?.content).includes(text));
  const rows = sessionEvents(events, start, tab);
  const fired = rows.filter(e => e.type === 'schedule_fired');
  assert.deepEqual(fired.map(e => [e.scheduleFired.item.id, e.scheduleFired.queued]), [[id, true]]);
  const users = rows.filter(e => e.type === 'message_end' && e.role === 'user');
  assert.deepEqual(users.map(e => e.payload.scheduleId), [undefined, id]);
  assert.ok(rows.indexOf(users[0]) < rows.indexOf(fired[0]) && rows.indexOf(fired[0]) < rows.indexOf(users[1]));
  assert.deepEqual(rows.filter(e => e.type === 'agent_end').map(e => e.settlement?.userEntryIds?.length), [2]);
  // 概览是浮层，收起后核验两条真实气泡都在同一轮内可读。
  const toggle = page.locator('[data-overview-toggle]');
  await toggle.click();
  await page.locator('[data-goal-overview-count]').waitFor({ state: 'detached' });
  await latest.locator('.stream-user').filter({ hasText: text }).waitFor();
  await shot('06-schedule-followup-dark');
  await switchTheme(page, 'light');
  await shot('06-schedule-followup-light');
  await switchTheme(page, 'dark');
  await toggle.click();
  console.log('[F2a] 真实流中立即派发：原轮两条用户消息、一次结算，模型请求 2 次');
}

async function checkModelError({ page, events }, stub, tab) {
  const text = '验证定时模型失败';
  const { button, id } = await prepare(page, text);
  const calls = stub.calls.length, start = events.length;
  stub.queue.push({ error: '定时请求被模型拒绝' });
  await button.click();
  const turn = page.locator('.stream-turn[data-latest][data-stage=done]').filter({ hasText: text });
  await turn.locator('.stream-error').waitFor();
  await button.waitFor({ state: 'detached' });
  assert.equal(stub.calls.length, calls + 1);
  assert.equal(await page.locator('#dockQueue').isVisible(), false);
  const rows = sessionEvents(events, start, tab);
  const fired = rows.findIndex(e => e.type === 'schedule_fired');
  assert.ok(fired >= 0 && fired < rows.findIndex(e => e.type === 'agent_start'));
  assert.deepEqual(rows.filter(e => e.type === 'schedule_fired').map(e => e.scheduleFired.item.id), [id]);
  assert.deepEqual(rows.filter(e => e.type === 'agent_end').map(e => e.settlement?.userEntryIds?.length), [1]);
  console.log('[F2a] 定时轮模型拒绝：失败可见，触发、请求、结算各 1 次，未回填或重发');
}

/** 仅改测试目录里的模型配置。通过休眠重建注册表，让原选择确实不可用。 */
async function checkReturn({ page, events, shot }, stub, tab, agent, switchTheme) {
  const text = '核对尚未发送的定时任务';
  const { button, id } = await prepare(page, text);
  const input = page.locator('#chatInput');
  const draft = '保留正在编写的草稿';
  await input.fill(draft);
  const calls = stub.calls.length, start = events.length;
  const previous = await page.locator('.stream-turn').evaluateAll(list => list.map(el => el.dataset.turn));
  await page.evaluate(key => window.ompDesktop.host.sleepTab(key), tab.tabId);
  await writeFile(join(agent, 'models.yml'), 'providers: {}\n');
  await button.click();
  const queue = page.locator('#dockQueue');
  await queue.getByText('已暂停').waitFor({ timeout: 20000 });
  await queue.getByText(text, { exact: true }).waitFor();
  await queue.locator('[data-queue=resume]').waitFor();
  await button.waitFor({ state: 'detached' });
  const [active] = await readTabs(page);
  assert.equal(active.runtimeEpoch, tab.runtimeEpoch + 1);
  assert.equal(active.sessionPath, tab.sessionPath);
  assert.equal(await input.inputValue(), draft);
  assert.deepEqual(await page.locator('.stream-turn').evaluateAll(list => list.map(el => el.dataset.turn)), previous);
  assert.deepEqual((await page.evaluate(key => window.ompDesktop.host.scheduleList(key), tab.tabId)).items, []);
  const returned = events.slice(start).filter(e => e.kind === 'ui_request' && e.tabId === tab.tabId && e.request.method === 'schedule_return');
  assert.deepEqual(returned.map(e => [e.runtimeEpoch, e.request.scheduleReturn.id]), [[active.runtimeEpoch, id]]);
  assert.match(returned[0].request.message, /模型/);
  assert.deepEqual(sessionEvents(events, start, active).filter(e => ['schedule_fired', 'agent_start', 'agent_end'].includes(e.type)), []);
  await shot('07-schedule-return-dark');
  await switchTheme(page, 'light');
  await shot('07-schedule-return-light');
  assert.equal(stub.calls.length, calls);
  console.log('[F2a/F2b] 模型移除后同会话退回：保留草稿，队列暂停，无新轮、无模型请求，确认后列表清空');
}

/** 接续真实唤醒后的同一会话，最后一个场景撤去隔离测试用模型。 */
export async function checkScheduledDelivery(win, stub, agent, switchTheme) {
  const [tab] = await readTabs(win.page);
  await checkFollowUp(win, stub, tab, switchTheme);
  await checkModelError(win, stub, tab);
  await checkReturn(win, stub, tab, agent, switchTheme);
}
