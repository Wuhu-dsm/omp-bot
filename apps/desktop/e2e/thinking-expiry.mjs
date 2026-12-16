/** 用隔离目录的真实探测缓存验证同一热会话跨过部分结果的重试窗口。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-thinking-'));
const agent = join(root, 'agent');
const workspace = join(root, '探测验收');
const output = resolve(import.meta.dirname, '../../../out/m2-s1/thinking-expiry');

// 只推进本次部分探测记录的年龄，不重启内核、不修改页面选择和系统时钟。
function expireProbe() {
  const db = new DatabaseSync(join(agent, 'models.db'));
  try {
    const result = db.prepare(`UPDATE thinking_capability SET capability = json_set(capability, '$.enable.checkedAt', ?)
      WHERE provider_id = 'localtest' AND wire_model_id = 'offline-probe' AND json_extract(capability, '$.enable.partial') = 1`)
      .run(Date.now() - 31 * 60000);
    assert.equal(result.changes, 1, '首轮应当持久化部分探测结果');
  } finally { db.close(); }
}

async function verify(win, provider) {
  const { page, shot } = win;
  const $ = selector => page.locator(selector);
  async function turn(name) {
    await page.keyboard.press('Escape');
    const reply = `${name}完成`;
    provider.queue.push({ parts: [reply] });
    await send(page, name);
    await settled(page, reply);
    await $('#modelTrigger').click();
  }
  await $('#modelTrigger').click();
  await $('#currentModel').click();
  await $('[data-model="offline-probe"]').click();
  assert.equal(await $('[data-mode], [data-speed], #effortSlider').count(), 0);
  provider.unavailableEfforts.add('low');
  await turn('初次探测');
  assert.equal(await $('[data-level=low]').count(), 0);
  await $('[data-level=minimal]').click();
  await turn('继续使用已确认档位');
  assert.equal(provider.calls.at(-1).reasoning_effort, 'minimal');
  expireProbe();
  provider.unavailableEfforts.clear();
  provider.unavailableEfforts.add('minimal');
  await turn('重新探测');
  assert.equal(provider.calls.at(-1).reasoning_effort, 'high');
  assert.equal(await $('[data-level=minimal]').count(), 0);
  assert.equal(await $('#effortSlider').getAttribute('aria-valuetext'), '高');
  await shot('recovered');
  await $('[data-level=low]').click();
  await turn('使用恢复的档位');
  assert.deepEqual(provider.calls.map(body => body.reasoning_effort), ['high', 'minimal', 'high', 'low']);
  assert.equal(win.pids.size, 1);
}

let provider;
try {
  await Promise.all([workspace, agent, output, join(root, 'natives')].map(dir => mkdir(dir, { recursive: true })));
  provider = await offlineProvider(agent);
  const win = await openWindow(root, workspace, output);
  try { await verify(win, provider); } catch (error) { await win.failure(error); }
  await win.close();
  console.log('同一会话跨探测缓存过期后恢复原生默认、重新探测、刷新档位及继续发送通过');
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
}
