/** 单元 D 长时门禁：跨真实默认十分钟，验证两类保活互不混淆。 */
import assert from 'node:assert/strict';
import { httpInstance } from './verify-s15-jobs-fixture.mjs';
import { bash, isProcessAlive, reply, tool, toolOutput, until } from './verify-s15-jobs-runtime.mjs';

const defaultIdleMs = 10 * 60_000;
const idlePollMs = 1_000;

async function verifyRetention(runtime) {
  const { facade, provider } = runtime;
  const job = await runtime.make('ordinary');
  const service = await runtime.make('http', { service: true, exitCode: 37 });
  await runtime.addTab('ordinary-tab');
  assert.equal((await runtime.send('ordinary-tab', '启动仅观察作业，立即结束主轮', [
    bash(`${job.command} &`, { timeout: 0 }), reply(),
  ])).completed, true);
  const ordinaryPid = (await runtime.observe(job)).pid;
  const jobs = await facade.listSessionJobs('ordinary-tab');
  assert.equal(jobs.running.length, 1);
  assert.equal(jobs.running[0].origin, 'shellChild');
  assert.equal(jobs.running[0].holdsRun, false);
  const ordinaryRef = runtime.ref('ordinary-tab', jobs.running[0]);
  assert.match(String(toolOutput(provider.calls[1], 1)), /do not keep your final answer open/i);
  assert.doesNotMatch(String(toolOutput(provider.calls[1], 1)), /nohup/i);

  const serviceBase = provider.calls.length;
  await runtime.addTab('http-tab');
  assert.equal((await runtime.send('http-tab', '启动独立 HTTP 服务，立即结束主轮', [
    bash(service.command, { name: 'm2-s15-http', ready: { log: '^S15_HTTP_READY$', timeout: 20 }, pty: false }), reply(),
  ])).completed, true);
  const http = await runtime.observe(service);
  assert.equal(await httpInstance(http, service.marker), true);
  assert.ok(provider.calls[serviceBase].tools.find(t => t.function.name === 'bash').function.parameters.properties.name);
  const ready = String(toolOutput(provider.calls[serviceBase + 1], serviceBase + 1));
  const launcher = /^m2-s15-http: ready pid=(\d+) ready\r?\nS15_HTTP_READY/m.exec(ready);
  assert.ok(launcher && isProcessAlive(Number(launcher[1])), '服务回执缺少有效启动器或就绪标志');
  const httpState = await facade.getSessionState('http-tab');
  assert.deepEqual(httpState.jobs, { known: true, running: 0, pendingDelivery: 0 });
  assert.deepEqual(httpState.services, { known: true, starting: 0, heldLeases: 1 });
  const ordinaryState = await facade.getSessionState('ordinary-tab');
  assert.deepEqual(ordinaryState.services, { known: true, starting: 0, heldLeases: 0 });

  // 对照 Tab 同池、同默认阈值，必须自动休眠；其余两 Tab 不发任何保活消息。
  await runtime.addTab('idle-control');
  const tabs = ['ordinary-tab', 'http-tab'];
  const protectedTabs = tabs.map(runtime.tab);
  const callCount = provider.calls.length;
  const lastActivity = Math.max(...tabs.concat('idle-control').map(id => runtime.tab(id).lastActiveAt));
  const started = performance.now();
  assert.equal(facade.getActiveWorkerCount(), 3, '两组阻塞都应使软上限放行');
  runtime.note('retention_begin', { ordinaryRef, workerPids: protectedTabs.map(tab => tab.pid), callCount,
    controlPid: runtime.tab('idle-control').pid, thresholdMs: defaultIdleMs });
  let httpSamples = 0;
  let oldestSleepAge;
  do {
    assert.equal(isProcessAlive(ordinaryPid), true, '仅观察作业在保活窗口内退出');
    assert.equal(await httpInstance(http, service.marker), true, '原 HTTP 实例在保活窗口内不可达或已更换');
    httpSamples++;
    assert.equal(provider.calls.length, callCount, '保活期间不应有模型请求');
    for (const tab of protectedTabs) {
      assert.equal(runtime.tab(tab.tabId).pid, tab.pid, `${tab.tabId} 已被回收或重启`);
      assert.equal(runtime.tab(tab.tabId).runtimeEpoch, tab.runtimeEpoch);
    }
    if (runtime.tab('idle-control').status === 'asleep') oldestSleepAge ??= Date.now() - lastActivity;
    await Bun.sleep(4_000);
  } while (performance.now() - started <= defaultIdleMs + 2 * idlePollMs ||
    (oldestSleepAge === undefined && performance.now() - started < defaultIdleMs + 8_000));
  assert.ok(oldestSleepAge >= defaultIdleMs, '同池空闲对照未跨过阈值后自动休眠');
  assert.equal(runtime.tab('idle-control').status, 'asleep');
  assert.deepEqual((await facade.listSessionJobs('http-tab')).summary, { known: true, running: 0, pendingDelivery: 0 });
  assert.equal((await facade.listSessionJobs('ordinary-tab')).running[0].ref.jobId, ordinaryRef.jobId);
  runtime.note('retention_crossed', { elapsedMs: Math.round(performance.now() - started), oldestSleepAge, httpSamples,
    callCount, instance: service.marker });

  // 跨阈值后再触发 LRU、手动休眠，两类忙状态都不能被当作空闲。
  await facade.activateTab('idle-control');
  assert.equal(facade.getActiveWorkerCount(), 3, 'LRU 全忙必须软放行');
  for (const tab of protectedTabs) {
    await assert.rejects(facade.sleepTab(tab.tabId), { code: 'TAB_BUSY' });
    assert.equal(runtime.tab(tab.tabId).pid, tab.pid);
    runtime.note('manual_busy', { tab: tab.tabId, epoch: tab.runtimeEpoch });
  }
  await runtime.addTab('lru-probe', { init: false });
  assert.equal(runtime.tab('idle-control').status, 'asleep', 'LRU 应回收真正空闲的控制 Tab');
  assert.equal(await httpInstance(http, service.marker), true);
  assert.equal(isProcessAlive(ordinaryPid), true);
  assert.deepEqual(await job.launches(), [ordinaryPid]);
  assert.deepEqual(await service.launches(), [http.pid]);

  // 进程显式结束后不触发补发；回看只能经用户下一轮可控的 proc 读取。
  const releasedAt = Date.now();
  await service.signal('release');
  await job.signal('release');
  await until('命名服务租约未解除', () => runtime.of('http-tab').findLast(e => e.services)?.services,
    snapshot => snapshot?.known && snapshot.starting === 0 && snapshot.heldLeases === 0);
  await until('普通作业退出后仍报告运行中', () => facade.listSessionJobs('ordinary-tab'),
    snapshot => snapshot.summary.running === 0 && snapshot.summary.pendingDelivery === 0);
  await until('HTTP 进程未实际退出', () => !isProcessAlive(http.pid));
  await until('普通作业进程未实际退出', () => !isProcessAlive(ordinaryPid));
  await Bun.sleep(2 * idlePollMs);
  assert.equal(provider.calls.length, callCount, '晚到结果或服务退出不得从空闲唤醒模型');
  for (const tab of protectedTabs) {
    assert.equal(runtime.tab(tab.tabId).pid, tab.pid, '解除最后阻塞后必须重新计时');
    assert.ok(runtime.tab(tab.tabId).lastActiveAt >= releasedAt, '未基于解除阻塞重置空闲时钟');
    assert.equal(runtime.of(tab.tabId).filter(e => e.type === 'agent_end').length, 1);
  }
  const inspection = await facade.inspectSessionJob(ordinaryRef);
  assert.equal(inspection.status, 'ok');
  assert.equal(inspection.item.status, 'completed');
  assert.equal(inspection.item.resultConsumed, false);
  assert.ok(inspection.outputTail?.includes(job.marker));
  assert.equal((await runtime.send('ordinary-tab', '分别读取前一轮作业的状态与标准输出', [
    tool('read', { path: `proc://${ordinaryRef.jobId}` }),
    tool('read', { path: `proc://${ordinaryRef.jobId}/streams/0` }), reply(),
  ])).completed, true);
  assert.equal(provider.calls.length, callCount + 3);
  assert.match(String(toolOutput(provider.calls[callCount + 1], callCount + 1)), /completed|exit 0/i);
  assert.ok(String(toolOutput(provider.calls[callCount + 2], callCount + 2)).includes(job.marker), '模型未收到 proc:// 晚到结果');
  assert.equal((await facade.inspectSessionJob(ordinaryRef)).item.resultConsumed, false, 'proc:// 读取不得消费结果');
  runtime.note('late_output', { ordinaryRef, status: inspection.item.status, exitCode: inspection.exitCode, marker: job.marker });
  for (const tab of protectedTabs) {
    await facade.sleepTab(tab.tabId);
    assert.equal(runtime.tab(tab.tabId).status, 'asleep');
    assert.equal(isProcessAlive(tab.pid), false);
    runtime.note('manual_sleep', { tab: tab.tabId, epoch: tab.runtimeEpoch });
  }
}

export const longCases = [['默认十分钟普通作业与独立 HTTP 双保活', verifyRetention,
  { host: { maxActiveWorkers: 2, idleCheckIntervalMs: idlePollMs } }]];
