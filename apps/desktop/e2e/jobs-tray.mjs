/** 从创建起隐藏的正式窗口。区分驻留与退出，不借助新渲染器权限或伪造页面事件。 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';
import { bun } from '../../../scripts/verify-s15-jobs-fixture.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-retain-tray-'));
const output = resolve(import.meta.dirname, '../../../out/m2-s1.5/unit-d/tray');
const workspace = join(root, 'workspace');
const agent = join(root, 'agent');
const file = join(workspace, 'tray.pid');
const tag = randomUUID();
const alive = pid => {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
};
const until = async fn => {
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await delay(50);
  }
  throw new Error('未在期限内观测到托盘作业状态');
};
let provider, pid, win;
try {
  assert.match(process.env.OMP_DAEMON_DIR ?? '', /omp-daemon-smoke-/, '请通过 verification/desktop.mjs 运行');
  await Promise.all([workspace, agent, output, join(root, 'natives')].map(dir => mkdir(dir, { recursive: true })));
  provider = await offlineProvider(agent);
  await appendFile(join(agent, 'config.yml'), 'launch:\n  enabled: false\nskills:\n  enabled: false\n');
  await writeFile(join(workspace, 'tray.mjs'), `
    await Bun.write('tray.pid', String(process.pid));
    const end = Date.now()+60000;
    while (Date.now()<end) {
      if (await Bun.file('prompt').exists()) await Bun.write('response', await Bun.file('prompt').text());
      await Bun.sleep(50);
    }
  `);
  win = await openWindow(root, workspace, output);
  const { page, app, events, shot } = win;
  const observe = () => app.evaluate(({ BrowserWindow }) => {
    const [w] = BrowserWindow.getAllWindows();
    return [w.isVisible(), w.isFocused(), w.webContents.isPainting()];
  });
  assert.deepEqual(await observe(), [false, false, true]);
  const final = '探针已在后台运行。';
  provider.queue.push({ tool: 'bash', args: { command: `'${bun}' --no-env-file tray.mjs &` } }, { parts: [final] });
  await send(page, '在后台启动本地探针，不等待结束。');
  await settled(page, final);
  pid = await until(async () => Number(await readFile(file, 'utf8').catch(() => '')));
  assert.equal(events.filter(e => e.event?.type === 'agent_end').length, 1);
  const [tab] = await page.evaluate(() => window.ompDesktop.host.listTabs());
  assert.ok(!tab.isStreaming && alive(tab.pid) && alive(pid));
  await shot('settled');
  await page.locator('.win-ctl-btn.close').click();
  assert.deepEqual(await observe(), [false, false, false]);
  await writeFile(join(workspace, 'prompt'), tag);
  await until(async () => (await readFile(join(workspace, 'response'), 'utf8').catch(() => '')) === tag);
  assert.ok(alive(tab.pid) && alive(pid));
  assert.equal(provider.calls.length, 2);
  await win.close();
  await until(() => !alive(pid));
  assert.equal(provider.calls.length, 2);
  await writeFile(join(output, 'evidence.json'), JSON.stringify({ worker: tab.pid, job: pid, answeredWhileResident: true,
    requests: provider.calls.length, quitReaped: true, epoch: tab.runtimeEpoch }, null, 2));
  console.log('通过：后台进程在关窗驻留后应答，明确退出后随 Worker 一起回收。');
} catch (error) {
  if (win && !win.page.isClosed()) await win.failure(error);
  throw error;
} finally {
  if (pid && alive(pid)) process.kill(pid);
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 6 });
}
