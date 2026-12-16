/** 编译态独立用例：验证仅观察作业不会唤醒模型，终态可追溯，禁用服务不能回退成普通命令。 */
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { bash, reply, runCases, tool, toolOutput, until } from './verify-s15-jobs-runtime.mjs';

async function disabled(runtime) {
  const tab = 'disabled';
  const { facade, provider } = runtime;
  await runtime.addTab(tab);
  const marker = crypto.randomUUID();
  const forbidden = join(runtime.root, tab, 'wrong.txt');
  await runtime.send(tab, '明确不允许启动服务', [bash('echo wrong > wrong.txt', { name: 'no-launch' }), reply()]);
  const declaration = provider.calls[0].tools.find(t => t.function.name === 'bash');
  assert.ok(!declaration.function.parameters.properties.name);
  assert.equal(await Bun.file(forbidden).exists(), false);
  assert.match(String(toolOutput(provider.calls[1], 1)), /name|service|disabled/i);
  assert.deepEqual((await facade.getSessionState(tab)).services, { known: true, starting: 0, heldLeases: 0 });
  await runtime.send(tab, '普通命令仍允许执行', [bash(`printf '${marker}'`), reply()]);
  assert.ok(toolOutput(provider.calls[3], 3).includes(marker));
  assert.equal(await Bun.file(forbidden).exists(), false);
}

async function late(runtime) {
  const { facade, provider } = runtime;
  const tab = 'observed';
  const state = await runtime.addTab(tab);
  const fixture = await runtime.make('late-failure', { exitCode: 23 });
  await runtime.send(tab, '立即结算，进程在后台运行', [bash(`${fixture.command} &`), reply()]);
  await runtime.observe(fixture);
  const { running: [job] } = await facade.listSessionJobs(tab);
  const ref = runtime.ref(tab, job);
  const transcript = async file => (await facade.readColdTranscript(file)).find(entry => entry.recording)?.recording;
  const initial = await transcript(state.sessionFile);
  assert.ok(job.toolCallId);
  assert.equal(initial.jobs[0].status, 'unknown');
  assert.equal(initial.jobs[0].toolCallId, job.toolCallId);
  assert.equal(initial.jobs[0].exitCode, undefined);
  assert.equal((await facade.inspectSessionJob({ ...ref, generation: ref.generation + 1 })).status, 'not_found');
  assert.equal((await facade.cancelSessionJob({ ...ref, ownerId: 'other' })).outcome, 'not_found');
  await fixture.signal('release');
  const row = await until('原轮迟到终态未持久化', () => transcript(state.sessionFile), turn => turn?.jobs[0]?.endedAt);
  assert.equal(row.jobs.length, 1);
  assert.equal(row.jobs[0].status, 'failed');
  assert.equal(row.jobs[0].exitCode, 23);
  assert.equal(row.jobs[0].generation, ref.generation);
  assert.equal(runtime.of(tab).filter(e => e.type === 'agent_end').length, 1);
  assert.equal(provider.calls.length, 2);
  const inspection = await facade.inspectSessionJob(ref);
  assert.equal(inspection.item.resultConsumed, false);
  assert.ok(inspection.outputTail?.includes(fixture.marker));
  assert.equal(inspection.exitCode, 23);
  assert.ok(!JSON.stringify(row.jobs).includes(fixture.marker));
  await runtime.send(tab, '下一轮分别回看失败状态和输出流', [
    tool('read', { path: `proc://${ref.jobId}` }), tool('read', { path: `proc://${ref.jobId}/streams/0` }), reply()]);
  assert.match(String(toolOutput(provider.calls[3], 3)), /failed|exit 23/i);
  assert.ok(String(toolOutput(provider.calls[4], 4)).includes(fixture.marker), '原生进程流未返回输出');
  assert.equal((await facade.inspectSessionJob(ref)).item.resultConsumed, false);
  const second = (await facade.readColdTranscript(state.sessionFile)).filter(entry => entry.recording)[1].recording;
  await facade.sleepTab(tab);
  assert.equal((await facade.inspectSessionJob(ref)).status, 'inactive');
  assert.deepEqual((await transcript(state.sessionFile)).jobs, row.jobs);
  assert.equal(facade.getActiveWorkerCount(), 0);
  for (const [index, cut] of [initial, second].entries()) {
    const fork = await runtime.addTab(`branch-${index}`, { fork: { sourcePath: state.sessionFile, anchorId: cut.anchorId, title: '终态分支' } });
    assert.deepEqual((await transcript(fork.sessionFile)).jobs, index === 0 ? initial.jobs : row.jobs);
  }
  assert.equal(provider.calls.length, 5);
  runtime.note('cold', { ref, terminal: row.jobs[0].status, exitCode: row.jobs[0].exitCode, forks: ['unknown', 'failed'] });
}

await runCases(resolve(process.argv[2]), 'recovery', [
  ['禁用命名服务不产生普通命令副作用', disabled, { settings: { launch: { enabled: false } } }],
  ['未决到失败、原生晚到输出、冷重开与分支截止', late],
]);
