/** 真实并行顾问：一个严格追赶后交付，另一个独立额度耗尽，同时保留停用与缺模型的差异。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-advisor-health-'));
const output = resolve(import.meta.dirname, '../../../out/advisor-health');
const agent = join(root, 'agent');
const workspace = join(root, 'workspace');
const gate = Promise.withResolvers();
const note = '需要明确列表为空时返回零。';
const names = {
  healthy: 'healthy-等待复核', quota: 'quota-额度受限', failed: 'failed-请求失败',
  missing: 'missing-尚未绑定', paused: 'paused-手动停用',
};
let stub;
let win;

try {
  await Promise.all([agent, workspace, output].map(path => mkdir(path, { recursive: true })));
  stub = await offlineProvider(agent, { advisorSteps: new Map([
    ['offline-fast', [{ waitFor: gate.promise, tool: 'advise', args: { note, severity: 'nit' } }]],
    ['gpt-5.4', Array.from({ length: 3 }, () => ({ status: 402, code: 'insufficient_quota',
      error: 'Insufficient credits. Please check your plan and billing details. (type=insufficient_quota)' }))],
    ['offline-probe', [{ status: 400, code: 'invalid_request_error', error: '受控的请求格式失败' }]],
  ]) });
  await writeFile(join(agent, 'config.yml'), 'retry:\n  enabled: false\nadvisor:\n  enabled: true\n');
  await writeFile(join(agent, 'WATCHDOG.yml'), JSON.stringify({ advisors: [
    { name: names.healthy, model: 'localtest/offline-fast', syncBacklog: 'strict' },
    { name: names.quota, model: 'localtest/gpt-5.4' },
    { name: names.failed, model: 'localtest/offline-probe' },
    { name: names.missing, model: 'localtest/not-available' },
    { name: names.paused, model: 'localtest/offline-fast', enabled: false },
  ] }));
  win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { page, shot, events } = win;
  async function state(predicate) {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const found = events.findLast(entry => entry.kind === 'session_event' && entry.event.type === 'advisor_state' &&
        entry.event.advisors && predicate(entry.event.advisors));
      if (found) return found.event.advisors;
      await delay(20);
    }
    const latest = events.findLast(entry => entry.kind === 'session_event' && entry.event.type === 'advisor_state')?.event.advisors;
    throw new Error(`未观察到预期原生顾问状态；实际状态：${JSON.stringify(latest)}；请求模型：${stub.advisorCalls.map(row => row.model)}`);
  }
  stub.queue.push({ parts: ['主模型答复已经生成。'] });
  await send(page, '描述列表求和的输入边界。', 'button');
  await state(value => value.catchingUp && value.advisors.some(row => row.name === names.healthy && row.reviewing));
  const progress = page.locator('[data-advisor-progress]');
  await progress.waitFor();
  const data = await state(value => value.advisors.some(row => row.name === names.quota && row.status === 'quota_exhausted') &&
    value.advisors.some(row => row.name === names.failed && row.status === 'error'));
  assert.equal(data.advisors.find(row => row.name === names.missing)?.status, 'no_model');
  assert.equal(data.advisors.find(row => row.name === names.paused)?.status, 'paused');
  assert.equal(stub.calls.length, 1);
  const modelRequests = stub.advisorCalls.map(row => row.model);
  assert.deepEqual([...new Set(modelRequests)].sort(), ['gpt-5.4', 'offline-fast', 'offline-probe']);
  assert.equal(modelRequests.filter(id => id === 'offline-fast').length, 1);
  const trigger = page.locator('[data-overview-toggle]');
  if (await trigger.getAttribute('aria-pressed') !== 'true') await trigger.click();
  const overview = page.locator('[data-advisor-overview]');
  await overview.waitFor();
  if (await overview.getAttribute('open') === null) await overview.locator('[data-advisor-overview-toggle]').click();
  for (const name of Object.values(names)) await overview.getByText(name, { exact: true }).waitFor();
  await shot('01-advisor-mixed-health');
  gate.resolve();
  await settled(page, '主模型答复已经生成。');
  await page.locator('[data-advisor-card]').filter({ hasText: note }).waitFor();
  await progress.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('[data-advisor-card]').count(), 1);
  await overview.locator('[data-advisor-settings-shortcut]').click();
  const settings = page.locator('[data-advisor-settings]');
  await settings.waitFor();
  await settings.getByRole('button', { name: '关闭设置', exact: true }).click();
  await win.close();
  console.log(JSON.stringify({ advisorRequests: modelRequests.length, quotaExhausted: 1, error: 1, noModel: 1, disabled: 1, notes: 1, strictCatchUp: true }));
} catch (error) {
  gate.resolve();
  if (!win) throw error;
  await win.failure(error);
} finally {
  gate.resolve();
  stub?.close();
  await rm(root, { recursive: true, force: true }).catch(error => {
    if (process.platform !== 'win32' || error.code !== 'EBUSY') throw error;
    console.warn('隔离测试目录仍被系统进程占用');
  });
}
if (process.platform === 'win32') process.exit(0);
