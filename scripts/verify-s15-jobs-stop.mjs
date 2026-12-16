/** §5.2/5.4 用户交互、单项取消、本轮停止、休眠与异常恢复。 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { bash, forceKillProcessTree, isProcessAlive, reply, requestHasText, tool, until } from './verify-s15-jobs-runtime.mjs';

const rows = (runtime, tab) => runtime.facade.listSessionJobs(tab);
const ends = (runtime, tab) => runtime.of(tab).filter(event => event.type === 'agent_end').length;
const approval = (runtime, tab, from = 0) => until('未收到当前 Tab 的真实审批', () => runtime.events.slice(from).find(event =>
  event.kind === 'ui_request' && event.tabId === tab && event.request.meta?.approval === true));
const done = (runtime, state) => until(`外部 PID ${state.pid} 未退出`, () => !isProcessAlive(state.pid));

async function priorAndPeers(runtime) {
  const { facade, provider } = runtime;
  const tab = 'stop-owner';
  await runtime.addTab(tab);
  await runtime.addTab('stop-peer');
  const previous = await runtime.make('previous-turn');
  const peer = await runtime.make('peer-tab');
  const cancelled = await runtime.make('single-cancel', { silent: true });
  const stopped = await runtime.make('current-stop', { silent: true });
  await runtime.send(tab, '保留先前轮次的仅观察作业', [bash(`${previous.command} &`), reply()]);
  const previousState = await runtime.observe(previous);
  await runtime.send('stop-peer', '保留兄弟 Tab 的作业', [bash(`${peer.command} &`), reply()]);
  const peerState = await runtime.observe(peer);
  const baseline = provider.calls.length;
  const response = runtime.send(tab, '单项取消，然后停止本轮，不影响旧作业及兄弟 Tab', [
    bash(`${cancelled.command} &\n${stopped.command} &`, { timeout: 120 }), tool('wait'), tool('wait'),
  ]);
  const [cancelState, stopState] = await Promise.all([runtime.observe(cancelled), runtime.observe(stopped)]);
  await until('wait 未启动', () => runtime.of(tab).some(e => e.type === 'tool_start' && e.toolName === 'wait'));
  const active = await rows(runtime, tab);
  assert.equal(active.running.length, 3);
  let cancelJob;
  let stopJob;
  for (const job of active.running) {
    const ref = runtime.ref(tab, job);
    const detail = await facade.inspectSessionJob(ref);
    if (detail.pids?.includes(cancelState.pid)) cancelJob = ref;
    if (detail.pids?.includes(stopState.pid)) stopJob = ref;
  }
  assert.ok(cancelJob && stopJob, '无法按实际执行实例核对两个派生作业');
  assert.equal((await facade.cancelSessionJob({ ...cancelJob, tabId: 'stop-peer' })).outcome, 'not_found');
  assert.equal((await facade.cancelSessionJob(cancelJob)).outcome, 'cancel_requested');
  await done(runtime, cancelState);
  assert.equal((await facade.inspectSessionJob(cancelJob)).item.status, 'cancelled');
  assert.equal((await facade.cancelSessionJob(cancelJob)).outcome, 'already_settled');
  assert.equal(isProcessAlive(stopState.pid), true);
  assert.equal(isProcessAlive(previousState.pid), true);
  assert.equal(isProcessAlive(peerState.pid), true);
  await until('取消后本轮没有继续第二次 wait', () => runtime.of(tab).filter(e => e.type === 'tool_start' && e.toolName === 'wait').length === 2);
  assert.equal((await facade.abortSession(tab)).aborted, true);
  await Promise.allSettled([response]);
  await done(runtime, stopState);
  await Bun.sleep(350);
  assert.equal(provider.calls.length, baseline + 3, '停止后不能产生迟到的供应商请求');
  assert.equal(ends(runtime, tab), 2);
  assert.equal(isProcessAlive(previousState.pid), true);
  assert.equal(isProcessAlive(peerState.pid), true);
  const remaining = await rows(runtime, tab);
  assert.equal(remaining.running.length, 1);
  assert.equal(remaining.running[0].holdsRun, false);
  runtime.note('scope_stop', { cancelJob, stopJob, previous: runtime.ref(tab, remaining.running[0]), requestsAfterStop: 0 });
  await facade.closeTab(tab);
  await done(runtime, previousState);
  assert.equal(isProcessAlive(peerState.pid), true);
  await facade.closeTab('stop-peer');
  await done(runtime, peerState);
}

async function approvalQueueAndAbort(runtime) {
  const { facade, provider } = runtime;
  const tab = 'approval-queue';
  await runtime.addTab(tab);
  const probe = await runtime.make('approval-command');
  const run = runtime.send(tab, '只在准确批准后执行前台命令', [bash(probe.command, { timeout: 2 }), reply()], { permission: 'always-ask-cached' });
  const request = await approval(runtime, tab);
  assert.equal(request.request.meta.toolName, 'bash');
  const once = request.request.meta.scopes.indexOf('once');
  assert.ok(once >= 0);
  assert.deepEqual(await probe.launches(), []);
  assert.equal((await rows(runtime, tab)).running.length, 0);
  const followup = `queued-${crypto.randomUUID()}`;
  const follow = runtime.send(tab, followup, [reply()], { streamingBehavior: 'followUp' });
  await Bun.sleep(2_150);
  assert.equal(provider.calls.length, 1, '审批停驻不可按命令期限到期或提前投递排队消息');
  assert.deepEqual(await probe.launches(), []);
  await assert.rejects(facade.sleepTab(tab), { code: 'TAB_BUSY' });
  assert.equal(facade.respondUi(request.requestId, { cancelled: false, value: request.request.options[once] }), true);
  const { pid } = await runtime.observe(probe);
  await probe.signal('release');
  await Promise.all([run, follow]);
  await until('排队消息未送到模型', () => provider.calls.at(-1) && requestHasText(provider.calls.at(-1), followup));
  assert.equal(provider.calls.filter(call => requestHasText(call, followup)).length, 1);
  assert.deepEqual(await probe.launches(), [pid]);

  const blocked = await runtime.make('abort-pending-approval');
  const offset = runtime.events.length;
  const initialCount = provider.calls.length;
  const stop = runtime.send(tab, '尚未批准即硬停止', [bash(blocked.command)], { permission: 'always-ask-cached' });
  const old = await approval(runtime, tab, offset);
  assert.equal((await facade.abortSession(tab)).aborted, true);
  await Promise.allSettled([stop]);
  assert.equal(facade.respondUi(old.requestId, { cancelled: false, value: old.request.options[0] }), false);
  assert.deepEqual(await blocked.launches(), []);
  await Bun.sleep(350);
  assert.equal(provider.calls.length, initialCount + 1);
  runtime.note('approval_lifecycle', { queuedDeliveries: 1, stoppedApprovalAccepted: false });
}

async function earlyPromotion(runtime, language) {
  const { facade, provider } = runtime;
  const tab = 'steer-promote';
  await runtime.addTab(tab);
  const cwd = runtime.tab(tab).cwd;
  const started = Bun.file(join(cwd, 'steer.started'));
  const finished = Bun.file(join(cwd, 'steer.finished'));
  const fixture = language === 'bash' ? await runtime.make('steered-bash') : null;
  const code = language === 'js'
    ? `await Bun.write('steer.started','1'); while (!await Bun.file('steer.release').exists()) await new Promise(r=>setTimeout(r,30)); await Bun.write('steer.finished','1');`
    : `import pathlib, time\npathlib.Path('steer.started').write_text('1')\nwhile not pathlib.Path('steer.release').exists(): time.sleep(0.03)\npathlib.Path('steer.finished').write_text('1')`;
  const action = fixture ? bash(fixture.command) : tool('eval', { language, code, timeout: 0, title: '保持前台直至插话' });
  const run = runtime.send(tab, `${language} 尚在前台`, [action]);
  const state = fixture ? await runtime.observe(fixture) : await until('Eval 尚未实际运行', () => started.exists());
  assert.equal((await rows(runtime, tab)).running.length, 0);
  const tag = `早期插话-${crypto.randomUUID()}`;
  const messages = runtime.gate();
  const steer = runtime.send(tab, tag, [{ ...reply(), waitFor: messages.promise }], { streamingBehavior: 'steer' });
  await runtime.requests(2, '插话未进入供应商请求');
  assert.ok(requestHasText(provider.calls[1], tag));
  const promoted = (await rows(runtime, tab)).running[0];
  assert.equal(promoted?.origin, fixture ? 'command' : 'eval');
  assert.equal(promoted.holdsRun, true);
  if (fixture) assert.equal(isProcessAlive(state.pid), true);
  assert.equal((await facade.abortSession(tab)).aborted, true);
  messages.release();
  await Promise.allSettled([run, steer]);
  if (fixture) {
    await done(runtime, state);
    assert.deepEqual(await fixture.launches(), [state.pid]);
  } else {
    await Bun.write(join(cwd, 'steer.release'), '1');
    await until('Eval 停止后未结算', () => rows(runtime, tab), snapshot => snapshot.summary.running === 0);
    await Bun.sleep(150);
    assert.equal(await finished.exists(), false, '已停止 Eval 单元继续产生副作用');
  }
  assert.equal(provider.calls.length, 2);
  assert.equal(ends(runtime, tab), 1);
  runtime.note('steer_promotion', { language, ref: runtime.ref(tab, promoted), settlements: 1 });
}

async function sleepDecision(runtime) {
  const { facade, provider } = runtime;
  const uninitialized = await runtime.addTab('uninitialized', { init: false });
  assert.equal((await rows(runtime, 'uninitialized')).status, 'uninitialized');
  const emptyState = await facade.getSessionState('uninitialized');
  assert.equal(emptyState.initialized, false);
  assert.deepEqual(emptyState.jobs, { known: true, running: 0, pendingDelivery: 0 });
  assert.deepEqual(emptyState.services, { known: true, starting: 0, heldLeases: 0 });
  await facade.sleepTab('uninitialized');
  assert.equal(runtime.tab('uninitialized').status, 'asleep');
  assert.equal(isProcessAlive(uninitialized.pid), false);
  assert.equal((await rows(runtime, 'uninitialized')).status, 'inactive');
  assert.equal(provider.calls.length, 0);
  await facade.activateTab('uninitialized');
  const tab = 'sleep-race';
  const initial = await runtime.addTab(tab);
  const seeded = `休眠前落盘-${crypto.randomUUID()}`;
  assert.equal((await runtime.send(tab, seeded, [reply()])).completed, true);
  const previous = runtime.tab(tab);
  const closing = facade.sleepTab(tab);
  const message = `休眠期间投递-${crypto.randomUUID()}`;
  const racingPrompt = runtime.send(tab, message, [reply()]);
  await closing;
  assert.equal((await racingPrompt).completed, true);
  assert.ok(runtime.tab(tab).runtimeEpoch > previous.runtimeEpoch);
  assert.equal(isProcessAlive(previous.pid), false);
  const after = await facade.getSessionState(tab);
  assert.equal(after.sessionFile, initial.sessionFile);
  assert.notEqual(after.sessionInstanceId, initial.sessionInstanceId);
  assert.equal(provider.calls.filter(call => requestHasText(call, message)).length, 1);
  assert.ok(requestHasText(provider.calls.at(-1), seeded), '休眠唤醒须实际恢复已落盘上下文');
  const fixture = await runtime.make('last-blocker');
  await runtime.send(tab, '后台结束前不能停机，结束后从零计时', [bash(`${fixture.command} &`), reply()]);
  const external = await runtime.observe(fixture);
  const active = runtime.tab(tab);
  await Bun.sleep(1_250);
  assert.equal(runtime.tab(tab).pid, active.pid);
  const releasedAt = Date.now();
  await fixture.signal('release');
  await until('作业结束状态未交付', () => runtime.of(tab).findLast(event => event.jobs)?.jobs?.running === 0);
  assert.ok(runtime.tab(tab).lastActiveAt >= releasedAt);
  assert.equal(runtime.tab(tab).pid, active.pid);
  await until('释放最后阻塞后未定时休眠', () => runtime.tab(tab).status === 'asleep');
  assert.ok(Date.now() - releasedAt >= 1_000);
  await done(runtime, external);
  assert.equal(runtime.tab('uninitialized').status, 'asleep', '没有会话及作业来源的已知空 Worker 应能定时回收');
  runtime.note('sleep_race', { oldEpoch: previous.runtimeEpoch, newEpoch: active.runtimeEpoch, messageDeliveries: 1,
    idleAfterReleaseMs: Date.now() - releasedAt });
}

async function descendants(runtime, tab, prefix) {
  const direct = await runtime.make(`${prefix}-direct`);
  const nested = await runtime.make(`${prefix}-nested`);
  const nohup = await runtime.make(`${prefix}-nohup`);
  assert.equal((await runtime.send(tab, '启动普通、嵌套与 nohup 三种探针', [
    bash(`${direct.command} &\n(${nested.command} & )\nnohup ${nohup.command} > nohup.fixture.log 2>&1 &`, { timeout: 0 }), reply(),
  ])).completed, true);
  const probes = [direct, nested, nohup];
  const states = await Promise.all(probes.map(fixture => runtime.observe(fixture)));
  return { probes, states };
}

async function graceful(runtime) {
  const { facade } = runtime;
  for (const [tab, close] of [['close-tab', () => facade.closeTab('close-tab')], ['dispose-host', () => facade.dispose()]]) {
    await runtime.addTab(tab);
    const { states, probes } = await descendants(runtime, tab, tab);
    const worker = runtime.tab(tab).pid;
    // 不关闭、不发送消息等价于继续驻留；此脚本不驱动前端托盘。
    assert.equal(facade.getActiveWorkerCount(), 1);
    await assert.rejects(facade.sleepTab(tab), { code: 'TAB_BUSY' });
    assert.ok(states.every(state => isProcessAlive(state.pid)));
    await close();
    await Promise.all(states.map(state => done(runtime, state)));
    assert.equal(isProcessAlive(worker), false);
    for (const [index, probe] of probes.entries()) assert.deepEqual(await probe.launches(), [states[index].pid]);
    runtime.note('descendants_reaped', { tab, worker, pids: states.map(state => state.pid) });
  }
}

async function crashed(runtime, killTree) {
  const { facade, provider } = runtime;
  const tab = 'crash';
  const original = await runtime.addTab(tab);
  const failedFixture = await runtime.make('known-before-crash', { exitCode: 37 });
  const settled = runtime.send(tab, '记录会话崩溃前已知失败的后台作业', [
    bash(`${failedFixture.command} &`, { timeout: 30 }), tool('wait'), reply(),
  ]);
  await runtime.observe(failedFixture);
  await until('确定失败前必须捕获真实等待', () => runtime.of(tab).some(e => e.type === 'tool_start' && e.toolName === 'wait'));
  const started = (await rows(runtime, tab)).running[0];
  assert.ok(started);
  await failedFixture.signal('release');
  assert.equal((await settled).completed, true);
  const known = runtime.ref(tab, started);
  assert.equal((await facade.inspectSessionJob(known)).item.status, 'failed');
  const { states, probes } = await descendants(runtime, tab, killTree ? 'forced' : 'disconnect');
  const { cwd, pid, runtimeEpoch } = runtime.tab(tab);
  const before = await rows(runtime, tab);
  assert.ok(before.running.length >= 1);
  const old = runtime.ref(tab, before.running[0]);
  assert.throws(() => facade.registerTab({ tabId: 'locked', cwd, sessionPath: original.sessionFile }), { code: 'SESSION_LOCKED' });
  const offset = runtime.events.length;
  const gated = await runtime.make('crash-unapproved');
  const accepted = runtime.send(tab, '受理后断连，不得重放命令', [bash(gated.command)], { permission: 'always-ask-cached' });
  const pending = await approval(runtime, tab, offset);
  const calls = provider.calls.length;
  if (killTree) await forceKillProcessTree(pid);
  else process.kill(pid, 'SIGKILL');
  await assert.rejects(accepted, { code: 'WORKER_CRASHED_UNKNOWN_OUTCOME' });
  await until('崩溃未回收进程和路由', () => runtime.tab(tab).status === 'crashed' && runtime.tab(tab).pid === null);
  assert.equal(facade.respondUi(pending.requestId, { cancelled: false, value: pending.request.options[0] }), false);
  await Promise.all(states.map(state => done(runtime, state)));
  const reopened = await facade.activateTab(tab);
  assert.ok(reopened.runtimeEpoch > runtimeEpoch);
  assert.equal((await facade.getSessionState(tab)).sessionFile, original.sessionFile);
  assert.equal((await facade.inspectSessionJob(old)).status, 'not_found');
  assert.equal((await facade.cancelSessionJob(old)).outcome, 'not_found');
  assert.equal((await rows(runtime, tab)).running.length, 0);
  assert.equal(provider.calls.length, calls);
  assert.deepEqual(await gated.launches(), []);
  for (const [index, probe] of probes.entries()) assert.deepEqual(await probe.launches(), [states[index].pid]);
  runtime.note('reopen', { old, runtimeEpoch: reopened.runtimeEpoch, requestsAfterCrash: 0, acceptedOutcome: 'unknown' });
  const transcript = await facade.readColdTranscript(original.sessionFile);
  const history = transcript.flatMap(turn => turn.recording?.jobs ?? []);
  const recorded = ({ jobId, generation }) => history.find(job => job.jobId === jobId && job.generation === generation);
  const knownOutcome = recorded(known);
  const unknownOutcome = recorded(old);
  assert.equal(knownOutcome?.status, 'failed', '冷读取不得改写已知失败');
  assert.equal(knownOutcome.exitCode, 37, '冷读取丢失已知退出码');
  assert.equal(unknownOutcome?.status, 'unknown', '已真实启动但断连缺少终态，不得标记已经停止');
  assert.equal(unknownOutcome.endedAt, undefined);
  assert.equal(unknownOutcome.exitCode, undefined);
  assert.equal(provider.calls.length, calls, '冷读不触发模型');
  runtime.note('recovery_history', { known: knownOutcome, unknown: unknownOutcome });
}

export const stopCases = [
  ['单项取消、本轮停止与原轮/兄弟隔离', priorAndPeers, { settings: { wait: { idleTimeout: 'none' } } }],
  ['审批期间排队，停止后拒绝过期授权', approvalQueueAndAbort],
  ...['bash', 'js', 'py'].map(language => [`${language} 插话提前转后台；硬停止无遗留副作用`, runtime => earlyPromotion(runtime, language)]),
  ['未初始化、休眠竞态与解除最后阻塞后重新计时', sleepDecision, { host: { idleSleepMs: 1_000, idleCheckIntervalMs: 150 } }],
  ['明确关会话与正常退出清理普通、嵌套、nohup 派生', graceful],
  ['强制退出与恢复：写者锁、旧引用、未决授权与不重放', runtime => crashed(runtime, true)],
  ['单进程异常断开与恢复：外部探针检查普通、嵌套、nohup', runtime => crashed(runtime, false)],
];
