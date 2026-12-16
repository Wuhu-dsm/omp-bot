import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { bash, isProcessAlive, reply, tool, toolOutput, until } from './verify-s15-jobs-runtime.mjs';

const row = (runtime, tab) => runtime.facade.listSessionJobs(tab);
const ended = (runtime, tab) => runtime.of(tab).filter(event => event.type === 'agent_end').length;
const waitStarted = (runtime, tab) => until('原生 wait 未进入工具执行', () => runtime.of(tab).some(event => event.type === 'tool_start' && event.toolName === 'wait'));
const matches = (jobs, ref) => jobs.find(job => job.ref.jobId === ref.jobId && job.ref.generation === ref.generation);
const exited = pid => until('探针进程未实际退出', () => !isProcessAlive(pid));

async function byPid(runtime, tab, pid) {
  return until('未找到真实 PID 关联的运行作业', async () => {
    for (const job of (await row(runtime, tab)).running) {
      const ref = runtime.ref(tab, job);
      if ((await runtime.facade.inspectSessionJob(ref)).pids?.includes(pid)) return ref;
    }
  });
}

async function checkDenied(facade, ref) {
  assert.deepEqual(await facade.inspectSessionJob(ref), { status: 'not_found' });
  assert.deepEqual(await facade.cancelSessionJob(ref), { outcome: 'not_found' });
}

async function promptAndWait(runtime) {
  const { facade, provider } = runtime;
  const tab = 'management';
  const peer = 'management-peer';
  const state = await runtime.addTab(tab);
  const peerCwd = join(runtime.root, 'management-cold');
  await mkdir(peerCwd);
  const cold = 'management-cold';
  facade.registerTab({ tabId: cold, cwd: peerCwd });
  const nonexistent = { tabId: cold, runtimeEpoch: 0, sessionInstanceId: state.sessionInstanceId, ownerId: state.sessionId,
    jobId: 'unissued', generation: 1 };
  assert.equal((await row(runtime, cold)).status, 'inactive');
  assert.equal((await facade.inspectSessionJob(nonexistent)).status, 'inactive');
  assert.equal((await facade.cancelSessionJob(nonexistent)).outcome, 'inactive');
  assert.equal(facade.getActiveWorkerCount(), 1);
  const active = await facade.activateTab(cold);
  const uninitialized = { ...nonexistent, runtimeEpoch: active.runtimeEpoch };
  assert.equal((await row(runtime, cold)).status, 'uninitialized');
  assert.equal((await facade.inspectSessionJob(uninitialized)).status, 'uninitialized');
  assert.equal((await facade.cancelSessionJob(uninitialized)).outcome, 'uninitialized');
  assert.equal(provider.calls.length, 0);
  await facade.closeTab(cold);
  await runtime.addTab(peer);

  const canceller = await runtime.make('prompt-cancel', { silent: true });
  const racer = await runtime.make('prompt-completion-race');
  const sibling = await runtime.make('prompt-sibling');
  const promptGate = runtime.gate();
  const prompt = runtime.send(tab, '保持模型请求打开，在本轮管理实际并行作业。', [
    bash([canceller, racer, sibling].map(fixture => `${fixture.command} &`).join('\n')), { ...reply(), waitFor: promptGate.promise },
  ]);
  const pids = (await Promise.all([canceller, racer, sibling].map(fixture => runtime.observe(fixture)))).map(hit => hit.pid);
  await runtime.requests(2, '长 prompt 尚未进入真实 HTTP 请求闸门');
  const start = performance.now();
  const listed = await facade.listSessionJobs(tab, { recentLimit: 0 });
  assert.deepEqual([listed.running.length, listed.recent.length], [3, 0]);
  assert.ok(listed.running.every(job => job.status === 'running' && job.origin === 'shellChild' && !job.resultConsumed && !job.holdsRun));
  assert.equal(new Set(listed.running.map(job => job.toolCallId)).size, 1, '真实一次工具调用对应三个派生结果');
  assert.ok(listed.running[0].toolCallId);
  const [cancelRef, raceRef, siblingRef] = await Promise.all(pids.map(pid => byPid(runtime, tab, pid)));
  for (const denied of [
    { ...cancelRef, tabId: peer, runtimeEpoch: runtime.tab(peer).runtimeEpoch }, { ...cancelRef, ownerId: 'different-owner' },
    { ...cancelRef, generation: cancelRef.generation + 1 }, { ...cancelRef, runtimeEpoch: cancelRef.runtimeEpoch + 1 },
    { ...cancelRef, sessionInstanceId: 'different-instance' },
  ]) await checkDenied(facade, denied);
  assert.ok(pids.every(isProcessAlive), '越权查询或取消不能发生副作用');

  const repeats = await Promise.all([facade.cancelSessionJob(cancelRef), facade.cancelSessionJob(cancelRef)]);
  assert.deepEqual(repeats.map(item => item.outcome).sort(), ['already_settled', 'cancel_requested']);
  await exited(pids[0]);
  const cancelled = await until('重复取消后没有真实终态', () => facade.inspectSessionJob(cancelRef), detail => detail.item?.endedAt);
  assert.equal(cancelled.item.status, 'cancelled');
  assert.ok(pids.slice(1).every(isProcessAlive));

  // 文件闸门与管道取消同时放行。回执和最终 SDK 状态须一致，第三项不参与竞争。
  const [, raced] = await Promise.all([racer.signal('release'), facade.cancelSessionJob(raceRef)]);
  await exited(pids[1]);
  const terminal = await until('完成竞态没有稳定终态', () => facade.inspectSessionJob(raceRef), detail => detail.item?.endedAt);
  assert.ok(['cancel_requested', 'already_settled'].includes(raced.outcome));
  if (raced.outcome === 'cancel_requested') assert.equal(terminal.item.status, 'cancelled');
  else assert.equal(terminal.item.status, 'completed');
  assert.equal((await facade.cancelSessionJob(raceRef)).outcome, 'already_settled');
  const limited = await facade.listSessionJobs(tab, { recentLimit: 1 });
  assert.equal(limited.recent.length, 1);
  assert.deepEqual(limited.running[0].ref.jobId, siblingRef.jobId);
  assert.equal(isProcessAlive(pids[2]), true);
  assert.equal(provider.calls.length, 2);
  assert.equal(ended(runtime, tab), 0, '门面操作必须在长 prompt 结算前完成');
  runtime.note('management_during_prompt', { elapsedMs: Math.round(performance.now() - start), cancelRef, raceRef, siblingRef,
    repeats: repeats.map(r => r.outcome), race: raced.outcome, raceTerminal: terminal.item.status, denied: 5, running: 3, recentLimit: 1 });
  promptGate.release();
  assert.equal((await prompt).completed, true);

  const waitTab = 'management-wait';
  await runtime.addTab(waitTab);
  const waiting = await runtime.make('wait-cancel', { silent: true });
  const pending = runtime.send(waitTab, '在原生 wait 未返回时执行管理操作。', [bash(`${waiting.command} &`, { timeout: 120 }), tool('wait'), reply()]);
  const { pid } = await runtime.observe(waiting);
  await waitStarted(runtime, waitTab);
  const waitRef = await byPid(runtime, waitTab, pid);
  const whileWaiting = await row(runtime, waitTab);
  assert.ok(matches(whileWaiting.running, waitRef)?.holdsRun);
  assert.equal((await facade.inspectSessionJob(waitRef)).item.resultConsumed, false);
  const callsAtWait = provider.calls.length;
  assert.equal(callsAtWait, 4);
  assert.equal(ended(runtime, waitTab), 0);
  assert.equal((await facade.cancelSessionJob(waitRef)).outcome, 'cancel_requested');
  await exited(pid);
  assert.equal((await pending).completed, true);
  assert.equal((await facade.cancelSessionJob(waitRef)).outcome, 'already_settled');
  assert.equal(isProcessAlive(pids[2]), true, '取消 wait 中单个作业不得停止兄弟 Tab 的作业');
  await sibling.signal('release');
  await exited(pids[2]);
  const siblingResult = await until('未观测到正常完成分支', () => facade.inspectSessionJob(siblingRef), detail => detail.item?.status === 'completed');
  assert.equal(siblingResult.exitCode, 0);
  assert.equal((await facade.cancelSessionJob(siblingRef)).outcome, 'already_settled');
  assert.equal(ended(runtime, tab), 1);
  assert.equal(ended(runtime, waitTab), 1);
  assert.equal(provider.calls.length, 5, '查询和已结算轮次的晚到结果不应唤起新请求');
  runtime.note('management_during_wait', { waitRef, waitRequestsBeforeCancel: callsAtWait,
    siblingAliveAfterCancel: true, completionWon: true, lateAdditionalRequests: 0, settlements: 2 });
}

/** 对照生产截断、门面尾部和可读的原生制品。 */
export async function longArtifact(runtime) {
  const { facade, provider } = runtime;
  const tab = 'artifact';
  await runtime.addTab(tab);
  const fixture = await runtime.make('long-artifact', { lines: 300 });
  const start = provider.calls.length;
  const promoted = runtime.gate();
  const pending = runtime.send(tab, '长 Bash 转后台后由 SDK 自动交付结果。', [
    bash(fixture.command, { timeout: 7 }), { ...reply(['保持原轮等待后台结果']), waitFor: promoted.promise }, reply(),
  ]);
  const { pid } = await runtime.observe(fixture);
  await until('长输出未实际生成', fixture.progress);
  await runtime.requests(start + 2, '长 Bash 未按真实前台窗口转后台');
  const { running: [job] } = await row(runtime, tab);
  assert.equal(job?.origin, 'command');
  assert.ok(job.holdsRun && job.toolCallId);
  const ref = runtime.ref(tab, job);
  const active = await facade.inspectSessionJob(ref);
  assert.equal(active.status, 'ok');
  assert.ok(active.commandSummary && active.cwd);
  assert.ok(active.outputTail?.includes(`${fixture.marker}_300:`), '详情缺少真实输出尾行');
  assert.ok(!active.outputTail.includes(`${fixture.marker}_1:`));
  assert.equal(active.outputTruncated, true);
  assert.ok(active.outputTail.length <= 16_384);
  assert.equal(active.item.resultConsumed, false);
  promoted.release();
  await fixture.signal('release');
  try {
    assert.equal((await pending).completed, true);
  } finally {
    runtime.note('artifact_model_requests', { requests: provider.calls.slice(start).map(request => {
      const last = request.messages.at(-1);
      const content = JSON.stringify(last?.content ?? '');
      return { lastRole: last?.role, lastTool: last?.tool_call_id, fixtureTail: content.includes(`${fixture.marker}_300:`),
        fixtureOutput: content.includes(fixture.marker), artifactUrl: /local:\/\/\d+\.log/.test(content) };
    }) });
  }
  await exited(pid);
  const complete = await facade.inspectSessionJob(ref);
  const artifact = complete.outputSources?.find(source => source.kind === 'artifact');
  assert.ok(artifact?.id, '超过原生输出预算的作业缺少 SDK 制品引用');
  assert.equal(complete.exitCode, 0);
  assert.equal(complete.outputTruncated, true);
  assert.ok(complete.outputTail.includes(`${fixture.marker}_300:`));
  assert.ok(!complete.outputTail.includes(`${fixture.marker}_1:`));
  const calls = provider.calls.length;
  assert.equal(calls - start, 3);
  const path = `local://${artifact.id}.log:raw:1-2`;
  assert.equal((await runtime.send(tab, '通过原生 Read 单独核对制品的最初输出。', [tool('read', { path }), reply()])).completed, true);
  const output = String(toolOutput(provider.calls.at(-1), calls + 1));
  assert.ok(output.includes(`${fixture.marker}_1:`), '制品必须包含被详情裁掉的首行');
  assert.ok(output.includes(`${fixture.marker}_2:`));
  assert.equal((await facade.inspectSessionJob(ref)).item.resultConsumed, true);
  const peer = 'artifact-peer';
  await runtime.addTab(peer);
  assert.equal((await runtime.send(peer, '从另一个会话验证制品引用不授予跨会话读取权。', [
    tool('read', { path }), reply(),
  ])).completed, true);
  const attempt = runtime.of(peer).find(event => event.type === 'tool_end' && event.toolName === 'read');
  assert.equal(attempt?.isError, true);
  assert.ok(!String(toolOutput(provider.calls.at(-1), calls + 3)).includes(fixture.marker));
  runtime.note('long_output_artifact', { ref, bytesEmittedAtLeast: 300 * 256, runningTailChars: active.outputTail.length,
    terminalTailChars: complete.outputTail.length, truncated: true, artifact, readBeginning: true, crossTabReadDenied: true,
    exitCode: complete.exitCode });
}

async function sameIdReplacement(runtime) {
  const { facade, provider } = runtime;
  const tab = 'same-id';
  const init = await runtime.addTab(tab);
  const fixture = await runtime.make('same-id-command');
  const command = bash(`${fixture.command} &`, { timeout: 120 });
  const original = runtime.send(tab, '实际消费旧作业后等待它自然过期。', [command, tool('wait'), reply()]);
  const first = await runtime.observe(fixture);
  await waitStarted(runtime, tab);
  const old = await byPid(runtime, tab, first.pid);
  await fixture.signal('release');
  await exited(first.pid);
  assert.equal((await original).completed, true);
  const settled = await facade.inspectSessionJob(old);
  assert.equal(settled.item.status, 'completed');
  assert.equal(settled.item.resultConsumed, true);
  const count = provider.calls.length;
  await Bun.sleep(Math.max(0, settled.item.endedAt + 30_100 - Date.now()));
  await until('旧作业没有自然过期', () => facade.inspectSessionJob(old), detail => detail.status === 'expired', 5_000);
  const expiredAfterMs = Date.now() - settled.item.endedAt;
  assert.equal(provider.calls.length, count);
  const rebuilt = await facade.initSession(tab, { sessionPath: init.sessionFile, provider: 'localtest', modelId: 'offline-chat', ephemeral: false });
  assert.equal(rebuilt.sessionId, init.sessionId);
  assert.equal(rebuilt.sessionFile, init.sessionFile);
  assert.notEqual(rebuilt.sessionInstanceId, old.sessionInstanceId);
  assert.equal(runtime.tab(tab).runtimeEpoch, old.runtimeEpoch, '必须在同一 Worker 代次内验证重建边界');
  assert.equal(provider.calls.length, count);
  await checkDenied(facade, old);
  await Promise.all(['starts', 'state', 'finished', 'release'].map(suffix => rm(join(runtime.root, `${fixture.label}.${suffix}`))));
  // 先执行一项前台命令，确保真实后继作业拿到不同的 SDK generation。
  await runtime.send(tab, '执行独立前台探针改变下一作业代次。', [bash('printf generation'), reply()]);
  await runtime.send(tab, '发起相同作业，保留应用实际分配的 ID。', [bash(`${fixture.command} &`), reply()]);
  const second = await runtime.observe(fixture);
  const current = await byPid(runtime, tab, second.pid);
  assert.equal(current.jobId, old.jobId, '须由 SDK 真实复用裸 ID');
  assert.notEqual(current.generation, old.generation, '须取得不同的真实 SDK 代次');
  await checkDenied(facade, old);
  await checkDenied(facade, { ...current, generation: old.generation });
  assert.equal(isProcessAlive(second.pid), true);
  assert.equal((await facade.inspectSessionJob(current)).item.status, 'running');
  assert.equal((await facade.cancelSessionJob(current)).outcome, 'cancel_requested');
  await exited(second.pid);
  runtime.note('same_id_new_generation', { old, current, expiredAfterMs, oldRefDenied: true, currentInstanceWithStaleGenerationDenied: true });
}

/** 收集门面的运行、详情、权限、取消和重建正反例。 */
export async function management(runtime) {
  await promptAndWait(runtime);
  await sameIdReplacement(runtime);
}
