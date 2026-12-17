/** 第三道交付门禁：实窗、编译 Worker、默认进程池和独立的短场景及长时证据。 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { openWindow } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';
import { coldStress, seedHistory } from './stress-history.mjs';
import { idleLifecycle, shortLifecycle } from './stress-lifecycle.mjs';
import { pidAlive, sessionRounds, stableTabs } from './stress-sessions.mjs';

const run = promisify(execFile);
const started = performance.now();
const runId = randomBytes(5).toString('hex');
const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/stress', runId);
const worker = resolve(import.meta.dirname, '../../../dist/worker', process.platform === 'win32' ? 'omp-bot-worker.exe' : 'omp-bot-worker');
const report = { status: '运行中', started, startedAt: new Date().toISOString(), compiledWorker: basename(worker),
  rounds: [], samples: [], errors: [] };
const abort = new AbortController();
const cancel = () => abort.abort(new Error('压力验收已取消'));
const electronPids = new Set();
const rendererErrors = [];
let phase = '准备';
let root;
let stub;
let win;
let driver;
let mainPid;

const elapsed = () => Math.round(performance.now() - started);
const redact = text => root ? text.replaceAll(root, '[临时目录]').replaceAll(root.replaceAll('\\', '/'), '[临时目录]') : text;
const save = () => writeFile(join(output, 'report.json'), `${JSON.stringify(report, (key, value) => key === 'started' ? undefined : value, 2)}\n`);

function fail(stage, error) {
  const message = redact(String(error?.message ?? error)).slice(0, 1600);
  report.errors.push({ phase: stage, atMs: elapsed(), message });
  console.error(`${stage}：${message}`);
}

async function checkpoint() {
  abort.signal.throwIfAborted();
  assert.deepEqual(rendererErrors, [], '页面出现运行时错误');
  assert.ok(!win?.events.some(event => event.kind === 'tab_crashed'), '内核异常退出');
  await save();
}

async function checkExecutable(pid) {
  let path;
  if (process.platform === 'win32') {
    const script = `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').ExecutablePath`;
    path = (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 5000, windowsHide: true })).stdout.trim();
  } else if (process.platform === 'linux') path = `/proc/${pid}/exe`;
  else path = (await run('ps', ['-p', String(pid), '-o', 'comm='], { timeout: 5000 })).stdout.trim();
  assert.ok(path, '操作系统未返回 Worker 的可执行文件');
  assert.equal(await realpath(path), await realpath(worker), '实窗没有运行编译 Worker');
  report.verifiedExecutablePid = pid;
}

const workerAssignments = tabs => tabs.filter(t => t.pid).map(t => `${t.tabId}:${t.pid}`).sort();
async function sample(label) {
  // 系统采样异步返回；与巡检撞上时重取稳定拓扑，不把正常交接记成串话或残留。
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await stableTabs(win.page);
    const sampleStarted = performance.now();
    const snapshot = await win.page.evaluate(() => window.ompDesktop.workspace.resources());
    const after = await stableTabs(win.page);
    const expected = workerAssignments(after);
    if (workerAssignments(before).join('|') !== expected.join('|')) continue;
    const processes = snapshot.processes.map(({ pid, group, tabId, bytes }) => ({ pid, group, tabId, bytes }));
    assert.ok(snapshot.total > 0);
    assert.equal(new Set(processes.map(p => p.pid)).size, processes.length, '资源统计重复计入 PID');
    assert.ok(processes.every(p => Number.isInteger(p.pid) && p.pid > 0
      && (p.bytes === null || (Number.isFinite(p.bytes) && p.bytes >= 0))));
    const workers = processes.filter(p => p.group === 'worker');
    assert.deepEqual(workers.map(p => `${p.tabId}:${p.pid}`).sort(), expected, '资源样本会话归属错误');
    assert.ok(processes.some(p => p.pid === mainPid && p.group === 'workbench'),
      `资源样本缺少 Electron 主进程 ${mainPid}：${JSON.stringify(processes)}`);
    if (process.platform === 'darwin') {
      if (attempt < 2 && (!processes.some(p => p.pid === mainPid && p.bytes > 0) || !workers.every(p => p.bytes > 0))) {
        await delay(300);
        continue;
      }
      assert.ok(processes.some(p => p.pid === mainPid && p.bytes > 0), '缺少主进程物理内存足迹');
      assert.ok(workers.every(p => p.bytes > 0), '缺少活跃内核物理内存足迹');
    }
    if (process.platform === 'win32' && workers.length) {
      if (attempt < 2 && !workers.some(p => p.bytes > 0)) {
        await delay(300);
        continue;
      }
      assert.ok(workers.some(p => p.bytes > 0), 'Windows 样本未采得任何 Worker 专用工作集');
    }
    for (const p of processes) if (p.group !== 'worker') electronPids.add(p.pid);
    const audited = await driver.auditProcesses(after);
    report.samples.push({ label, atMs: elapsed(), queryMs: Math.round(performance.now() - sampleStarted),
      physicalBytes: snapshot.total, processes, ...audited });
    return;
  }
  assert.fail('持续无法获得稳定的进程拓扑样本');
}

async function resourceWindow() {
  const { page, shot } = win;
  await page.locator('#workerPoolBtn').click();
  const workers = (await stableTabs(page)).filter(tab => tab.pid).map(tab => tab.pid).sort((a, b) => a - b);
  const ready = await page.waitForFunction(expected => {
    const panel = document.querySelector('#resource-view:popover-open');
    const actual = [...(panel?.querySelectorAll('details[data-group=worker] .pool-process .pool-pid') ?? [])]
      .map(node => Number(node.textContent)).sort((a, b) => a - b);
    return actual.length === expected.length && actual.every((pid, index) => pid === expected[index]);
  }, workers, { timeout: 10_000 });
  await ready.dispose();
  await shot('resources-active');
  await page.getByRole('button', { name: '关闭资源占用' }).click();
  await page.locator('#resource-view').waitFor({ state: 'hidden' });
}

async function closeWindow() {
  const { app, page, pids } = win;
  electronPids.add(app.process().pid);
  try {
    await win.close();
  } catch (error) {
    fail('退出应用', error);
    if (!page.isClosed()) await app.close();
  } finally {
    const tracked = [...new Set([...electronPids, ...pids])];
    const exitDeadline = performance.now() + 3000;
    let remaining = tracked.filter(pidAlive);
    while (remaining.length && performance.now() < exitDeadline) {
      await delay(100);
      remaining = remaining.filter(pidAlive);
    }
    const workerPids = [...new Set([...report.samples.flatMap(sample => sample.released), ...pids])];
    report.exit = { workerPids, electronPids: [...electronPids], remaining, startedWorkers: win.startups.length,
      rendererErrors: rendererErrors.length, atMs: elapsed() };
    assert.deepEqual(remaining, [], '桌面退出后存在 PID 残留');
  }
}

await mkdir(output, { recursive: true });
console.log(`压力验收证据：${output}`);
process.on('SIGINT', cancel);
process.on('SIGTERM', cancel);
try {
  await Promise.all([access(worker), access(resolve(import.meta.dirname, '../dist/main.cjs'))]);
  assert.ok(!process.argv.includes('--live'), '本压力验收只使用隔离的确定性模型端点');
  root = await mkdtemp(join(tmpdir(), 'omp-desktop-stress-'));
  const agent = join(root, 'agent');
  const workspace = join(root, '压力验收项目');
  await Promise.all([agent, workspace, join(root, 'natives')].map(path => mkdir(path)));
  const fixture = await seedHistory(agent, workspace);
  stub = await offlineProvider(agent);
  win = await openWindow(root, workspace, output);
  // Windows 启动器的 PID 不保证与实际持有 BrowserWindow 的主进程相同。
  mainPid = await win.app.evaluate(() => process.pid);
  electronPids.add(mainPid);
  win.page.on('pageerror', error => rendererErrors.push(redact(error.message).slice(0, 300)));
  win.page.on('console', message => {
    if (message.type() === 'error') rendererErrors.push(redact(message.text()).slice(0, 300));
  });
  win.page.on('request', request => {
    if (/^https?:/.test(request.url())) rendererErrors.push('渲染器发起了外部网络请求');
  });
  driver = sessionRounds(win, stub, agent, workspace, runId, report);

  phase = '长历史冷读与虚拟滚动';
  report.history = await coldStress(win, fixture);
  assert.equal(stub.calls.length, 0, '冷读意外调用模型');
  await sample('cold');
  await checkpoint();

  phase = '并发、隔离与 LRU';
  const state = await shortLifecycle(win, driver, stub, report, sample);
  await checkExecutable(state.observer.pid);
  await resourceWindow();
  await checkpoint();
  console.log('短场景通过；开始观测默认空闲阈值及真实巡检。');

  phase = '默认空闲巡检与唤醒';
  await idleLifecycle(win, driver, state, report, sample, checkpoint, abort.signal);
  assert.equal(stub.queue.length, 0);
  assert.equal(stub.calls.length, report.rounds.length, '存在未归档的模型调用');
  assert.ok(report.idle.observed.idleForMs >= 600_000 && elapsed() >= 600_000, '未持续运行一个默认空闲周期');
  await checkpoint();
} catch (error) {
  fail(phase, error);
  if (win && !win.page.isClosed()) await win.shot('failure', true).catch(e => fail('失败截图', e));
} finally {
  process.off('SIGINT', cancel);
  process.off('SIGTERM', cancel);
  if (win) {
    await closeWindow().catch(error => fail('退出回收', error));
    if (report.errors.length === 0) await driver.auditDisk().catch(error => fail('退出后落盘审计', error));
  }
  stub?.close();
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(error => fail('清理临时目录', error));
  report.durationMs = elapsed();
  report.status = report.errors.length ? '失败' : '通过';
  await save();
  if (report.errors.length) process.exitCode = 1;
  else console.log(`压力验收通过：${report.durationMs} ms，${report.rounds.length} 轮，${report.samples.length} 份采样，退出残留 0。`);
}
