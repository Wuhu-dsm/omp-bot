import assert from 'node:assert/strict';
import { bash, reply, tool, until } from './verify-s15-jobs-runtime.mjs';

const records = async (facade, path) => (await facade.readColdTranscript(path)).flatMap(row => row.recording ? [row.recording] : []);
const settlements = (runtime, tab) => runtime.of(tab).filter(event => event.type === 'agent_end').length;
const waitUntil = time => Bun.sleep(Math.max(0, time - Date.now()));

async function observeExpiry(runtime, tab, ref, fixture, finished, ttl, consumed) {
  const { facade } = runtime;
  const { lastActiveAt, pid } = runtime.tab(tab);
  const samples = [];
  // 临近原生截止期重复查询；若查询续期，最后一次查询后不会按原截止期淘汰。
  for (const offset of [100, ttl - 5_000, ttl - 2_000]) {
    await waitUntil(finished + offset);
    const sample = await facade.inspectSessionJob(ref);
    assert.equal(sample.status, 'ok');
    assert.equal(sample.item.resultConsumed, consumed);
    assert.equal(sample.item.status, consumed ? 'completed' : 'failed');
    assert.ok(sample.outputTail?.includes(fixture.marker), '保留期内丢失实际输出');
    const list = await facade.listSessionJobs(tab);
    assert.ok(list.recent.some(row => row.ref.jobId === ref.jobId && row.ref.generation === ref.generation));
    samples.push({ ageMs: Date.now() - finished, status: sample.status, consumed: sample.item.resultConsumed });
  }
  await waitUntil(finished + ttl + 100);
  await until('原生保留期到达后没有按期淘汰', () => facade.inspectSessionJob(ref), row => row.status === 'expired', 10_000);
  const ageMs = Date.now() - finished;
  assert.equal((await facade.cancelSessionJob(ref)).outcome, 'expired');
  assert.equal((await facade.inspectSessionJob({ ...ref, ownerId: 'unrelated-owner' })).status, 'not_found');
  assert.equal((await facade.inspectSessionJob({ ...ref, generation: ref.generation + 1 })).status, 'not_found');
  assert.ok(!(await facade.listSessionJobs(tab)).recent.some(row => row.ref.jobId === ref.jobId));
  assert.equal(runtime.tab(tab).lastActiveAt, lastActiveAt);
  assert.equal(runtime.tab(tab).pid, pid, '真实保留期不能靠重启 Worker 实现');
  runtime.note('native_expiry', { ref, pid, consumed, ttl, samples, expiredAgeMs: ageMs, activityUnchanged: true });
  console.log(`原生过期：${consumed ? '已消费' : '未消费'} ${ageMs}ms`);
}

/** 先启动五分钟作业保留期，再用不同 Tab 并行验证已消费保留期。 */
export async function retention(runtime) {
  const { facade, provider } = runtime;
  const lateTab = 'unconsumed';
  const usedTab = 'consumed';
  const late = await runtime.addTab(lateTab);
  const used = await runtime.addTab(usedTab);
  const failure = await runtime.make('unconsumed-output', { exitCode: 23 });
  assert.equal((await runtime.send(lateTab, '立即结算，后台输出随后结束。', [bash(`${failure.command} &`), reply()])).completed, true);
  await runtime.observe(failure);
  const { running: [lateJob] } = await facade.listSessionJobs(lateTab);
  assert.ok(lateJob?.toolCallId && !lateJob.holdsRun);
  const lateRef = runtime.ref(lateTab, lateJob);
  const beforeEnd = (await records(facade, late.sessionFile))[0];
  assert.equal(beforeEnd.jobs[0].status, 'unknown');
  assert.equal(beforeEnd.jobs[0].toolCallId, lateJob.toolCallId);
  await failure.signal('release');
  const lateTerminal = await until('仅观察作业未结束', () => facade.inspectSessionJob(lateRef), row => row.item?.status === 'failed');
  assert.equal(lateTerminal.exitCode, 23);
  const lateCheck = observeExpiry(runtime, lateTab, lateRef, failure, lateTerminal.item.endedAt, 300_000, false);
  // 保留期任务提前起跑；失败时通知主任务，避免未处理拒绝。
  const rest = async () => {
    const success = await runtime.make('consumed-output');
    const baseline = provider.calls.length;
    assert.equal(baseline, 2, '观察作业的迟到结果不能自动唤醒');
    const pending = runtime.send(usedTab, '实际等待并消费后台结果。', [bash(`${success.command} &`, { timeout: 120 }), tool('wait'), reply()]);
    await runtime.observe(success);
    await until('预期的原生 wait 未开始', () => runtime.of(usedTab).some(event => event.type === 'tool_start' && event.toolName === 'wait'));
    const { running: [usedJob] } = await facade.listSessionJobs(usedTab);
    assert.ok(usedJob?.holdsRun);
    const usedRef = runtime.ref(usedTab, usedJob);
    await success.signal('release');
    assert.equal((await pending).completed, true);
    const consumed = await facade.inspectSessionJob(usedRef);
    assert.equal(consumed.item.resultConsumed, true);
    assert.equal(consumed.exitCode, 0);
    const carriers = provider.calls.at(-1).messages.filter(message => ['tool', 'user'].includes(message.role) &&
      JSON.stringify(message.content).includes(success.marker));
    assert.equal(carriers.length, 1, '实际工具输出只消费一次');
    const requests = provider.calls.length;
    assert.equal(requests, 5);
    await observeExpiry(runtime, usedTab, usedRef, success, consumed.item.endedAt, 30_000, true);
    return { usedRef, success, requests };
  };
  // 无论哪条保留期失败，都不必等完另一条才保留失败证据。
  const [, { usedRef, success, requests }] = await Promise.all([lateCheck, rest()]);
  assert.equal(provider.calls.length, requests);
  for (const tab of [lateTab, usedTab]) {
    assert.equal(settlements(runtime, tab), 1, '过期与迟到终态不得结算第二次');
    await facade.sleepTab(tab);
  }
  assert.equal(facade.getActiveWorkerCount(), 0);
  assert.equal((await facade.listSessionJobs(lateTab)).status, 'inactive');
  assert.equal((await facade.inspectSessionJob(lateRef)).status, 'inactive');
  assert.equal((await facade.cancelSessionJob(lateRef)).outcome, 'inactive');
  const [lateRows, usedRows] = await Promise.all([records(facade, late.sessionFile), records(facade, used.sessionFile)]);
  for (const [rows, ref, fixture, status, exitCode] of [
    [lateRows, lateRef, failure, 'failed', 23], [usedRows, usedRef, success, 'completed', 0],
  ]) {
    assert.equal(rows.length, 1);
    assert.equal(rows[0].jobs.length, 1);
    const [job] = rows[0].jobs;
    assert.deepEqual([job.jobId, job.generation, job.status, job.exitCode], [ref.jobId, ref.generation, status, exitCode]);
    assert.ok(job.endedAt >= job.startedAt);
    assert.ok(!JSON.stringify(job).includes(fixture.marker), '冷终态不得保存原始输出');
    runtime.note('post_expiry_cold', { ref, anchorId: job.anchorId, startedAt: job.startedAt, endedAt: job.endedAt,
      toolCallId: job.toolCallId, status, exitCode, sourceKinds: job.outputSources?.map(source => source.kind),
      workers: facade.getActiveWorkerCount(), settlements: 1 });
  }
  assert.equal(facade.getActiveWorkerCount(), 0);
  assert.equal(provider.calls.length, requests);
  const parentBeforeFork = await Bun.file(late.sessionFile).text();
  const fork = await runtime.addTab('pre-terminal-fork', { fork: { sourcePath: late.sessionFile, anchorId: beforeEnd.anchorId, title: '过期终态分支截断' } });
  const [onFork] = await records(facade, fork.sessionFile);
  assert.notEqual(fork.sessionFile, late.sessionFile);
  assert.deepEqual(onFork.jobs, beforeEnd.jobs, '分支不得越过所选锚点合并迟到终态');
  assert.equal(await Bun.file(late.sessionFile).text() === parentBeforeFork, true, '分支不得改写原会话');
  await facade.sleepTab('pre-terminal-fork');
  const reopened = await facade.activateTab(lateTab);
  const current = await facade.getSessionState(lateTab);
  assert.equal(current.sessionFile, late.sessionFile);
  assert.notEqual(current.sessionInstanceId, lateRef.sessionInstanceId);
  assert.ok(reopened.runtimeEpoch > lateRef.runtimeEpoch);
  const fakeCurrentEpoch = { ...lateRef, runtimeEpoch: reopened.runtimeEpoch };
  assert.equal((await facade.inspectSessionJob(lateRef)).status, 'not_found');
  assert.equal((await facade.inspectSessionJob(fakeCurrentEpoch)).status, 'not_found');
  assert.equal((await facade.cancelSessionJob(fakeCurrentEpoch)).outcome, 'not_found');
  assert.deepEqual((await facade.listSessionJobs(lateTab)).running, []);
  assert.deepEqual(await records(facade, late.sessionFile), lateRows);
  assert.equal(provider.calls.length, requests);
  runtime.note('post_expiry_branch_rebuild', { ref: lateRef, parentUnchanged: true, forkStatus: onFork.jobs[0].status,
    rebuiltEpoch: reopened.runtimeEpoch, rebuiltInstance: current.sessionInstanceId, additionalModelRequests: 0 });
}
