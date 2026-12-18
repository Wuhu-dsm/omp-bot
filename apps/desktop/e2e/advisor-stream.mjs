/** 用隔离回环模型验证审阅请求、临时状态、原生意见及冷读，不保存原始请求。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-advisor-stream-'));
const output = resolve(import.meta.dirname, '../../../out/advisor-stream');
const agent = join(root, 'agent');
const workspace = join(root, 'workspace');
const historyTitle = '顾问原生意见验收';
const note = '请补充空列表的返回约定。';
const planNote = '计划需要指定演练窗口和回滚确认人。';
const ordinaryNote = '修订接口前应说明空输入的预期结果。';
const model = 'offline-fast';
const roster = '回环复核';
let stub;
let win;
let release;

try {
  await Promise.all([agent, workspace, output].map(path => mkdir(path, { recursive: true })));
  stub = await offlineProvider(agent, { advisorModel: model });
  await writeFile(join(agent, 'config.yml'), 'retry:\n  enabled: false\nadvisor:\n  enabled: true\n');
  await writeFile(join(agent, 'WATCHDOG.yml'), `advisors:\n  - name: ${roster}\n    model: localtest/${model}\n    reviewMode: turn\n`);
  stub.titleQueue.push({ parts: [`<title>${historyTitle}</title>`] });
  win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { page, shot } = win;
  const progress = page.locator('[data-advisor-progress]');
  const cards = page.locator('[data-advisor-card]');
  const overview = page.locator('[data-advisor-overview]');

  const noteStep = (text, severity = 'nit', waitFor) => ({
    waitFor, tool: 'advise', args: { note: text, severity },
  });
  function held() {
    const gate = Promise.withResolvers();
    release = gate.resolve;
    return gate.promise;
  }
  async function requests(count) {
    const deadline = Date.now() + 5000;
    while (stub.advisorCalls.length < count && Date.now() < deadline) await delay(20);
    assert.equal(stub.advisorCalls.length, count, '顾问模型实际收到的审阅请求数');
    assert.ok(stub.advisorCalls.every(call => call.model === model));
  }
  const openOverview = async () => {
    const trigger = page.locator('[data-overview-toggle]');
    if (await trigger.getAttribute('aria-pressed') !== 'true') await trigger.click();
    await overview.waitFor();
    const section = overview.locator('[data-advisor-overview-toggle]');
    if (await overview.getAttribute('open') === null) await section.click();
    await overview.getByText(roster, { exact: true }).waitFor();
    await overview.getByText(new RegExp(model)).waitFor();
  };

  stub.queue.push({ parts: ['第一条主回复。'] });
  stub.advisorQueue.push(noteStep(note, 'nit', held()));
  await send(page, '说明数字列表求和接口。', 'button');
  await requests(1);
  await progress.waitFor();
  await page.locator('.stream-turn[data-latest][data-stage="done"]').getByText('第一条主回复。').waitFor();
  assert.equal(await cards.count(), 0, '实际意见到达前不得预造卡片');
  await openOverview();
  await shot('01-advisor-reviewing-dark');
  await page.locator('[data-overview-toggle]').click();
  release();
  await cards.filter({ hasText: note }).waitFor();
  await progress.waitFor({ state: 'hidden' });
  assert.equal(await cards.count(), 1);
  const cardId = await cards.first().getAttribute('data-advisor-card');
  assert.ok(cardId, '卡片须保存原生记录标识');
  if (await page.locator('html').getAttribute('data-theme') !== 'light') await page.locator('#themeToggleBtn').click();
  await openOverview();
  await shot('02-advisor-note-light');
  await page.locator('[data-overview-toggle]').click();

  stub.queue.push({ parts: ['无需补充的主回复。'] });
  stub.advisorQueue.push({ waitFor: held(), parts: ['未发现问题。'] });
  await send(page, '复核中间值。', 'button');
  await requests(2);
  await progress.waitFor();
  release();
  await settled(page, '无需补充的主回复。');
  await progress.waitFor({ state: 'hidden' });
  assert.equal(await cards.count(), 1, '审阅无意见不能留下空卡片');

  stub.queue.push({ parts: ['普通模式待顾问复核。'] }, { parts: ['原生顾问续跑完成。'] });
  stub.advisorQueue.push(noteStep(ordinaryNote, 'concern'));
  await send(page, '输出需要复核的普通模式答复。', 'button');
  await requests(3);
  await cards.filter({ hasText: ordinaryNote }).waitFor();
  await page.getByText('原生顾问续跑完成。', { exact: true }).waitFor();
  assert.equal(stub.calls.length, 4, '普通模式只允许 OMP 发起一次续跑');
  await page.locator('#sendChatBtn[data-action="send"]').waitFor();
  assert.equal(await page.locator('.stream-user').count(), 3, '顾问续跑不能伪造新用户消息');

  // 在写入和提案之间卡住真实下一步；阻断意见必须保留，不能抢占当前规划请求。
  const proposal = held();
  stub.queue.push({ tool: 'write', args: { path: 'local://PLAN.md', content: '# 切流演练\n\n核对切换与回滚边界。\n' } },
    { waitFor: proposal, tool: 'propose', args: { title: '切流演练' } });
  stub.advisorQueue.push(noteStep(planNote, 'blocker'));
  await send(page, '/plan 请规划切流演练。', 'button');
  await page.locator('#planTrigger[data-plan-status="planning"]').waitFor();
  await requests(4);
  await cards.filter({ hasText: planNote }).waitFor();
  release();
  await page.locator('#planDrawer').waitFor({ timeout: 15000 });
  await progress.waitFor({ state: 'hidden' });
  const beforeReopen = stub.calls.length;
  assert.equal(beforeReopen, 6, 'PLAN 的意见不能主动触发新请求');
  await openOverview();
  await page.locator('[data-advisor-settings-shortcut]').click();
  const advisorSettings = page.locator('[data-advisor-settings]');
  const switcher = advisorSettings.locator('[data-advisor-toggle][aria-checked="true"]');
  await switcher.click();
  await advisorSettings.locator('[data-advisor-toggle][aria-checked="false"]').waitFor();
  await advisorSettings.getByRole('button', { name: '关闭设置' }).click();
  await page.locator('[data-advisor-overview]').waitFor({ state: 'hidden' });
  assert.equal(await cards.count(), 3, '关闭顾问不应删除已经写入的意见');
  await win.close();

  win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  await win.page.locator('[data-session-row]').getByText(historyTitle, { exact: true }).click();
  await win.page.locator(`[data-advisor-card=${JSON.stringify(cardId)}]`).waitFor();
  const cold = win.page.locator('[data-advisor-card]');
  for (const text of [note, ordinaryNote, planNote]) assert.equal(await cold.filter({ hasText: text }).count(), 1);
  assert.equal(await cold.count(), 3);
  assert.equal(await win.page.locator('[data-advisor-progress]').count(), 0);
  assert.equal(stub.calls.length, beforeReopen);
  assert.equal(win.pids.size, 0);
  await win.shot('03-advisor-cold-history');
  const earlier = win.page.locator('.stream-turn').filter({ has: win.page.getByText('无需补充的主回复。', { exact: true }) });
  await earlier.locator('[data-action="fork"]').click();
  await win.page.locator('.stream-parent').waitFor();
  await cold.filter({ hasText: note }).waitFor();
  assert.equal(await cold.count(), 1, '早期分支不得继承后续顾问意见');
  assert.equal(stub.calls.length, beforeReopen, '冷分支不应发出模型请求');
  await win.page.locator('[data-session-row]').getByText(historyTitle, { exact: true }).click();
  await cold.filter({ hasText: planNote }).waitFor();
  assert.equal(await cold.count(), 3, '切回原会话不得混入分支数据或重复意见');
  assert.equal(win.pids.size, 0);
  await win.close();
  console.log(JSON.stringify({ advisorRequests: 4, nativeCards: 3, noNoteReviews: 1, nativeContinuations: 1, planContinuations: 0 }));
} catch (error) {
  release?.();
  if (!win) throw error;
  await win.failure(error);
} finally {
  release?.();
  stub?.close();
  await rm(root, { recursive: true, force: true }).catch(error => {
    if (process.platform !== 'win32' || error.code !== 'EBUSY') throw error;
    console.warn('隔离测试目录仍被系统进程占用');
  });
}
if (process.platform === 'win32') process.exit(0);
