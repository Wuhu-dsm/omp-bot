/** §5.4–5.5：真实等待中崩溃的同轮启动与终态证据、冷读和分支边界。 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DESKTOP_JOB, DESKTOP_TURN } from '@omp-bot/protocol';
import { bash, forceKillProcessTree, isProcessAlive, reply, runCases, tool, toolOutput, until } from './verify-s15-jobs-runtime.mjs';

const of = (jobs, { jobId, generation }) => jobs.find(row => row.jobId === jobId && row.generation === generation);
const rows = raw => raw.toString().trimEnd().split(/\r?\n/).map(line => JSON.parse(line));
const anchored = (raw, anchor) => rows(raw).filter(row => row.customType === DESKTOP_JOB && row.data.anchorId === anchor);
const count = (runtime, tab, type, toolName) => runtime.of(tab).filter(event =>
  event.type === type && (!toolName || event.toolName === toolName)).length;

async function crash(runtime) {
  const { facade, provider } = runtime;
  const tab = 'crash-in-wait';
  const original = await runtime.addTab(tab);
  const prior = '同一个文件中的已结算轮';
  assert.equal((await runtime.send(tab, prior, [reply()])).completed, true);
  const failed = await runtime.make('failed-sibling', { exitCode: 37 });
  const pending = await runtime.make('pending-sibling');
  const prompt = '两个派生作业，已知第一个失败，等待另一个时强杀';
  const accepted = runtime.send(tab, prompt, [
    bash(`${failed.command} &\n${pending.command} &`, { timeout: 30 }), tool('wait'), tool('wait'),
  ]);
  const [failedProcess, pendingProcess] = await Promise.all([runtime.observe(failed), runtime.observe(pending)]);
  await until('第一个原生 wait 未开始', () => count(runtime, tab, 'tool_start', 'wait'));
  const live = (await facade.listSessionJobs(tab)).running;
  assert.equal(live.length, 2);
  assert.equal(new Set(live.map(job => job.toolCallId)).size, 1);
  assert.ok(live[0].toolCallId);
  await failed.signal('release');
  await until('第二个原生 wait 未开始', () => count(runtime, tab, 'tool_start', 'wait'), n => n === 2);
  assert.match(String(toolOutput(provider.calls[3], 3)), new RegExp(failed.marker), '首个 wait 必须实际收到失败结果');
  const jobs = await facade.listSessionJobs(tab);
  assert.equal(jobs.recent.length, 1);
  assert.equal(jobs.recent[0].status, 'failed');
  assert.equal(jobs.running.length, 1);
  const known = runtime.ref(tab, jobs.recent[0]);
  const unknown = runtime.ref(tab, jobs.running[0]);
  assert.equal(count(runtime, tab, 'tool_end', 'wait'), 1);
  assert.equal(count(runtime, tab, 'agent_end'), 1);
  assert.equal(isProcessAlive(pendingProcess.pid), true);
  const calls = provider.calls.length;
  const worker = runtime.tab(tab);
  assert.ok(worker.pid);
  const disconnected = assert.rejects(accepted, { code: 'WORKER_CRASHED_UNKNOWN_OUTCOME' });
  await forceKillProcessTree(worker.pid);
  await disconnected;
  await until('宿主尚未释放旧 Worker', () => runtime.tab(tab).status === 'crashed' && runtime.tab(tab).pid === null);
  await until('强杀没有回收作业进程', () => isProcessAlive(pendingProcess.pid), alive => !alive);

  const raw = await readFile(original.sessionFile);
  const cold = await facade.readColdTranscript(original.sessionFile);
  const anchor = cold.find(row => row.role === 'user' && row.text === prompt);
  const settled = cold.find(row => row.role === 'user' && row.text === prior);
  assert.ok(settled?.recording, '旧轮结算必须保留');
  assert.ok(anchor?.entryId, '崩溃轮没有保留真实 SDK 用户锚点');
  assert.equal(anchor.recording, undefined, '不能伪造结算记录');
  assert.equal(anchor.messageCount, undefined);
  assert.equal(anchor.jobs?.length, 2, '未结算的同轮兄弟作业未从冷历史恢复');
  const terminal = of(anchor.jobs, known);
  const unresolved = of(anchor.jobs, unknown);
  assert.equal(terminal?.status, 'failed');
  assert.equal(terminal.exitCode, 37);
  assert.ok(terminal.endedAt >= terminal.startedAt);
  assert.equal(unresolved?.status, 'unknown');
  assert.equal(unresolved.endedAt, undefined);
  assert.equal(unresolved.exitCode, undefined);
  assert.equal(terminal.toolCallId, live[0].toolCallId);
  assert.equal(unresolved.toolCallId, live[0].toolCallId);
  const journal = anchored(raw, anchor.entryId);
  for (const job of [terminal, unresolved]) {
    const first = journal.find(row => row.data.jobId === job.jobId && row.data.generation === job.generation);
    assert.equal(first?.data?.status, 'unknown', '作业第一次落盘只能是可见的启动事实');
    assert.equal(first.data.endedAt, undefined);
    assert.equal(first.data.exitCode, undefined);
  }
  assert.equal(journal.filter(row => row.data.endedAt !== undefined).length, 1);
  assert.ok(!rows(raw).some(row => row.customType === DESKTOP_TURN && row.data.anchorId === anchor.entryId));
  assert.ok(!JSON.stringify(journal).includes(failed.marker), '桌面作业记录不能存原始输出');
  assert.deepEqual(await readFile(original.sessionFile), raw, '冷读不能修改原始字节');
  assert.equal(facade.getActiveWorkerCount(), 0, '冷读不能启动 Worker');
  assert.equal(provider.calls.length, calls);

  const reopened = await facade.activateTab(tab);
  assert.ok(reopened.runtimeEpoch > worker.runtimeEpoch);
  assert.equal((await facade.getSessionState(tab)).sessionFile, original.sessionFile);
  assert.equal((await facade.inspectSessionJob(unknown)).status, 'not_found');
  assert.equal((await facade.listSessionJobs(tab)).running.length, 0);
  assert.equal(count(runtime, tab, 'agent_end'), 1);
  assert.equal(provider.calls.length, calls, '重开不能重放模型调用');
  const restored = await readFile(original.sessionFile);
  assert.ok(restored.subarray(0, raw.length).equals(raw), '重开不能改写崩溃前的原始字节');
  const recoveredAnchor = (await facade.readColdTranscript(original.sessionFile)).find(row => row.entryId === anchor.entryId);
  assert.equal(recoveredAnchor.recording, undefined);
  assert.deepEqual(recoveredAnchor.jobs, anchor.jobs);
  assert.deepEqual(await failed.launches(), [failedProcess.pid]);
  assert.deepEqual(await pending.launches(), [pendingProcess.pid]);
  runtime.note('cold_crash_anchor', { anchorId: anchor.entryId, terminal, unresolved, journalRows: journal.length,
    callsBeforeKill: calls, replayedRequests: 0, extraSettlements: 0, coldReadPreservedBytes: true });
}

async function branch(runtime) {
  const { facade, provider } = runtime;
  const tab = 'late-branch';
  const { sessionFile } = await runtime.addTab(tab);
  const fixture = await runtime.make('late', { exitCode: 23 });
  const prompt = '本轮正常结算，尚未结束的作业在原轮晚到';
  assert.equal((await runtime.send(tab, prompt, [bash(`${fixture.command} &`), reply()])).completed, true);
  await runtime.observe(fixture);
  const turn = async (path, text = prompt) => (await facade.readColdTranscript(path)).find(row => row.text === text);
  const first = await turn(sessionFile);
  assert.equal(first.jobs, undefined);
  assert.equal(first.recording.jobs.length, 1);
  const initial = first.recording.jobs[0];
  assert.equal(first.recording.anchorId, first.entryId);
  assert.equal(initial.status, 'unknown');
  assert.ok(initial.toolCallId);
  // SDK 异步拟题会更新文件头固定槽，不与作业只追加的断言竞争。
  await until('原生初始拟题尚未落盘', () => runtime.of(tab).some(event => event.type === 'session_title'));
  const before = await readFile(sessionFile);
  const baseline = rows(before).find(row => row.customType === DESKTOP_TURN && row.data.anchorId === first.entryId);
  assert.deepEqual(baseline.data.jobs, [initial]);
  await fixture.signal('release');
  const after = await until('没有合并原轮迟到终态', () => turn(sessionFile), row => row?.recording?.jobs[0]?.status === 'failed');
  const terminal = of(after.recording.jobs, initial);
  assert.equal(terminal.exitCode, 23);
  assert.equal(after.recording.jobs.length, 1);
  const finished = await readFile(sessionFile);
  assert.ok(finished.subarray(0, before.length).equals(before), '终态只能追加，不得改写原轮');
  assert.equal(count(runtime, tab, 'agent_end'), 1);
  assert.equal(provider.calls.length, 2, '迟到终态不能唤醒模型');

  const secondPrompt = '在晚到终态之后结算另一轮，用于对照分支继承';
  assert.equal((await runtime.send(tab, secondPrompt, [reply()])).completed, true);
  const second = await turn(sessionFile, secondPrompt);
  await facade.sleepTab(tab);
  for (const [index, anchor, expected] of [[0, first, initial], [1, second, terminal]]) {
    const fork = await runtime.addTab(`branch-${index}`, { fork: {
      sourcePath: sessionFile, anchorId: anchor.entryId, title: `后台作业分支 ${index}`,
    } });
    assert.deepEqual((await turn(fork.sessionFile)).recording.jobs, [expected]);
  }
  assert.equal(provider.calls.length, 3);
  runtime.note('late_branch_anchor', { initial, terminal, forks: ['unknown', 'failed'], lateRequests: 0 });
}

async function promotion(runtime) {
  const { facade, provider } = runtime;
  const tab = 'promoted-anchor';
  const { sessionFile } = await runtime.addTab(tab);
  const foreground = '仅前台完成的调用';
  assert.equal((await runtime.send(tab, foreground, [bash('printf foreground'), reply()])).completed, true);
  const history = async text => (await facade.readColdTranscript(sessionFile)).find(row => row.text === text);
  assert.equal((await history(foreground)).recording.jobs, undefined);
  const fixture = await runtime.make('promoted');
  const prompt = '长命令先留在前台，插话后才转后台';
  const run = runtime.send(tab, prompt, [bash(fixture.command)]);
  const { pid } = await runtime.observe(fixture);
  assert.equal((await facade.listSessionJobs(tab)).running.length, 0);
  assert.equal(rows(await readFile(sessionFile)).some(row => row.customType === DESKTOP_JOB), false);
  const gate = runtime.gate();
  const steer = runtime.send(tab, '插话不换主轮锚点', [{ ...reply(), waitFor: gate.promise }], { streamingBehavior: 'steer' });
  await runtime.requests(4, '插话未触发真正的转后台');
  const promoted = (await facade.listSessionJobs(tab)).running[0];
  assert.equal(promoted?.origin, 'command');
  assert.equal(promoted.holdsRun, true);
  const unclosed = await until('真正转后台后尚无早期证据', () => history(prompt), row => row?.jobs?.some(job => job.toolCallId));
  assert.equal(unclosed.recording, undefined);
  const initial = of(unclosed.jobs, promoted.ref);
  assert.equal(initial.status, 'unknown');
  assert.equal(initial.toolCallId, promoted.toolCallId);
  assert.equal((await history('插话不换主轮锚点'))?.jobs, undefined);
  assert.equal((await facade.abortSession(tab)).aborted, true);
  gate.release();
  await Promise.allSettled([run, steer]);
  await until('已停止的后台进程没有退出', () => isProcessAlive(pid), alive => !alive);
  const terminal = of((await history(prompt)).recording.jobs, promoted.ref);
  assert.equal(terminal.status, 'cancelled');
  assert.ok(terminal.endedAt >= initial.startedAt);
  assert.deepEqual(await fixture.launches(), [pid]);
  assert.equal(count(runtime, tab, 'agent_end'), 2);
  assert.equal(provider.calls.length, 4);
  runtime.note('promotion_anchor', { initial, terminal, foregroundRecorded: false, extraTurns: 0 });
}

await runCases(resolve(process.argv[2]), 'anchor', [
  ['真实 wait 中强杀：冷读未结算轮的已知失败与未知兄弟，重开不重放', crash, { settings: { wait: { idleTimeout: 'none' } } }],
  ['正常主轮、迟到终态、分支切点', branch],
  ['前台不记作业，插话实际转后台后才写原轮锚点', promotion],
]);
