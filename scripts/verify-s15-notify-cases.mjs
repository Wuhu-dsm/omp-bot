/** 断言只读真实 SDK 历史、编译 Worker 事件、守护进程状态与回环供应商请求。 */
import assert from 'node:assert/strict';
import { bash, isProcessAlive, reply, requestHasText, tool, toolOutput, until } from './verify-s15-jobs-runtime.mjs';
import { notificationFixture } from './verify-s15-notify-fixture.mjs';

const countEnds = (runtime, tab) => runtime.of(tab).filter(event => event.type === 'agent_end').length;
const pattern = '^MATCH_';
const timeout = 55;
const serviceArgs = name => ({ name, ready: { log: '^S15_NOTIFY_READY$', timeout: 15 }, pty: false });
const batchSize = 65;
const batchLimit = 50;
const burst = 30;

async function entries(path) {
  const file = Bun.file(path);
  if (!await file.exists()) return [];
  const data = await file.text();
  return data.split('\n').slice(0, -1).filter(Boolean).map(line => JSON.parse(line));
}

async function reports(path, id) {
  return (await entries(path)).flatMap((entry, index) => entry.customType === 'async-notify'
    ? entry.details.reports.filter(report => id === undefined || report.id === id).map(data => ({ index, ...data }))
    : []);
}

async function launchCompletion(path, name) {
  return (await entries(path)).flatMap((entry, index) => entry.customType === 'launch-completion'
    ? entry.details.daemons.filter(unit => unit.key === name).map(({ state, exitCode }) => ({ index, state, exitCode }))
    : []);
}

const observeNotices = (path, id, n) => until(`没有收到 ${n} 个原生通知批次`, () => reports(path, id), rows => rows.length >= n);
const killed = pid => until('外部进程仍然存活', () => !isProcessAlive(pid));
const noApproval = runtime => assert.ok(!runtime.events.some(event => event.kind === 'ui_request'));

async function firstBatch(runtime, fixture, path, id, type) {
  // 前半秒只写不匹配行，不能自己触发新请求；随后验证同批过滤、行截断和遗漏计数。
  const calls = runtime.provider.calls.length;
  const noise = `NO_${fixture.marker}`;
  await fixture.emit([noise]);
  await Bun.sleep(400);
  assert.equal((await reports(path, id)).length, 0);
  assert.equal(runtime.provider.calls.length, calls);
  const expected = Array.from({ length: batchSize }, (_, index) => `${fixture.marker}_B${String(index + 1).padStart(2, '0')}`);
  await fixture.emit([`${expected[0]} ${'X'.repeat(600)} CROP_TAIL`, noise, ...expected.slice(1)]);
  const rows = await observeNotices(path, id, 1);
  const [first] = rows;
  assert.equal(rows.length, 1);
  assert.equal(first.type, type);
  assert.equal(first.pattern, pattern);
  assert.equal(first.running, true);
  assert.equal(first.stopped, false);
  assert.equal(first.lines.length, batchLimit);
  assert.equal(first.omitted, batchSize - batchLimit);
  assert.ok(first.lines[0].startsWith(expected[0]));
  assert.ok(first.lines[0].length >= 390 && first.lines[0].length <= 401 && !first.lines[0].includes('CROP_TAIL'));
  assert.deepEqual(first.lines.slice(1), expected.slice(1, batchLimit));
  runtime.note('notify_batch', { id, type, matched: first.lines.length + first.omitted,
    lines: first.lines.length, omitted: first.omitted, clippedLineChars: first.lines[0].length, noiseMatched: false,
    running: first.running, index: first.index });
  return rows;
}

async function exhaust(runtime, fixture, path, id, beforeEach = async () => {}) {
  // 下一批只在上一批真的落盘后写，避免把连续输出错误地当成 30 个批次。
  let rows;
  for (let n = 2; n <= burst; n++) {
    await beforeEach(n);
    const mark = `${fixture.marker}_P${n}`;
    await fixture.emit([mark]);
    rows = await observeNotices(path, id, n);
    assert.equal(rows.length, n);
    const notice = rows.at(-1);
    assert.deepEqual(notice.lines, [mark]);
    assert.equal(notice.omitted, 0);
    assert.equal(notice.running, true);
    assert.equal(notice.stopped, n === burst);
    assert.ok(notice.index > rows.at(-2).index);
  }
  runtime.note('notify_rate_stop', { id, batches: rows.length, stopIndex: rows.at(-1).index,
    stoppedNotices: rows.filter(row => row.stopped).length, stillRunning: rows.at(-1).running });
}

async function withhold(runtime, fixture, path, id) {
  const after = `${fixture.marker}_POST_LIMIT`;
  await fixture.emit([after]);
  await Bun.sleep(450);
  assert.equal((await reports(path, id)).length, burst);
  runtime.note('notify_after_rate_stop', { id, emitted: true, delivered: false });
  return after;
}

/** 有限 Bash 派生作业实际通知、原生 wait 中断、限流及硬停止。 */
export async function bashNotifications(runtime) {
  const tab = 'bash-notify';
  const peer = 'bash-peer';
  const { sessionFile } = await runtime.addTab(tab);
  runtime.facade.registerTab({ tabId: peer, cwd: runtime.tab(tab).cwd });
  const peerSession = await runtime.facade.initSession(peer, { provider: 'localtest', modelId: 'offline-chat', ephemeral: false });
  const fixture = notificationFixture(runtime, 'notify-bash-child');
  const prompt = runtime.send(tab, '等待 Bash 派生作业输出通知，直到宿主停止。', [
    bash(`${fixture.command} &`, { timeout, notify: pattern }), ...Array.from({ length: burst + 1 }, () => tool('wait')),
  ]);
  const { pid } = await runtime.observe(fixture);
  const waits = () => runtime.of(tab).filter(event => event.type === 'tool_start' && event.toolName === 'wait').length;
  const nextWait = n => until(`未进入第 ${n} 次原生等待`, waits, count => count >= n);
  await nextWait(1);
  const jobs = await runtime.facade.listSessionJobs(tab);
  assert.equal(jobs.running.length, 1);
  const ref = runtime.ref(tab, jobs.running[0]);
  assert.equal(jobs.running[0].holdsRun, true);
  assert.equal(jobs.running[0].origin, 'shellChild');
  await firstBatch(runtime, fixture, sessionFile, ref.jobId, 'bash');
  await nextWait(2);
  assert.ok(requestHasText(runtime.provider.calls[2], `${fixture.marker}_B02`));
  await exhaust(runtime, fixture, sessionFile, ref.jobId, nextWait);
  await nextWait(burst + 1);
  const beforePeer = runtime.provider.calls.length;
  const postLimit = await withhold(runtime, fixture, sessionFile, ref.jobId);
  assert.equal(runtime.provider.calls.length, beforePeer);
  assert.equal((await runtime.send(peer, '同工作区另一个会话不应收到当前 Bash 通知。', [reply()])).completed, true);
  const calls = runtime.provider.calls.length;
  assert.equal(calls, beforePeer + 1);
  assert.ok(!requestHasText(runtime.provider.calls.at(-1), fixture.marker));
  assert.equal(countEnds(runtime, tab), 0, '输出通知与作业/轮次终态不得混淆');
  assert.equal((await runtime.facade.inspectSessionJob(ref)).item.status, 'running');
  assert.ok(isProcessAlive(pid));
  assert.equal((await runtime.facade.abortSession(tab)).aborted, true);
  await Promise.allSettled([prompt]);
  await killed(pid);
  const terminal = await until('Bash 停止后未结算作业', () => runtime.facade.inspectSessionJob(ref),
    state => state.item?.status === 'cancelled');
  await Bun.sleep(350);
  assert.equal(runtime.provider.calls.length, calls);
  assert.equal((await reports(sessionFile, ref.jobId)).length, burst);
  assert.equal(countEnds(runtime, tab), 1);
  assert.ok(!runtime.provider.calls.some(request => requestHasText(request, postLimit)));
  assert.equal((await reports(peerSession.sessionFile)).length, 0);
  assert.deepEqual(await fixture.launches(), [pid]);
  noApproval(runtime);
  runtime.note('bash_abort', { ref, status: terminal.item.status, requestCount: calls, requestsAfterAbort: 0,
    sameProjectPeerIsolated: true, settlements: 1 });

  const armed = notificationFixture(runtime, 'notify-bash-still-armed');
  const armedRun = runtime.send(tab, '在订阅仍正常时直接停止另一项作业。', [
    bash(`${armed.command} &`, { timeout, notify: pattern }), tool('wait'), tool('wait'),
  ]);
  const armedPid = (await runtime.observe(armed)).pid;
  await nextWait(burst + 2);
  const armedJob = (await runtime.facade.listSessionJobs(tab)).running[0];
  assert.ok(armedJob);
  const armedRef = runtime.ref(tab, armedJob);
  const line = `${armed.marker}_BEFORE_ABORT`;
  await armed.emit([line]);
  const [notice] = await observeNotices(sessionFile, armedRef.jobId, 1);
  assert.deepEqual(notice.lines, [line]);
  assert.equal(notice.stopped, false);
  await nextWait(burst + 3);
  const armedCalls = runtime.provider.calls.length;
  assert.equal((await runtime.facade.abortSession(tab)).aborted, true);
  await Promise.allSettled([armedRun]);
  await killed(armedPid);
  const cancelled = await until('启用订阅的 Bash 未取消', () => runtime.facade.inspectSessionJob(armedRef),
    state => state.item?.status === 'cancelled');
  await Bun.sleep(350);
  assert.equal(runtime.provider.calls.length, armedCalls);
  assert.equal((await reports(sessionFile, armedRef.jobId)).length, 1);
  assert.equal(countEnds(runtime, tab), 2);
  noApproval(runtime);
  runtime.note('bash_abort_while_subscribed', { ref: armedRef, status: cancelled.item.status,
    noticesBeforeStop: 1, noticesAfterStop: 0, requestsAfterStop: 0, settlements: 2 });
}

/** 同一 Bash 入口证明 notify 不会触发转后台，以及仅观察任务晚到后不会发模型请求。 */
export async function bashLate(runtime) {
  const tab = 'bash-late';
  const { sessionFile } = await runtime.addTab(tab);
  const foreground = notificationFixture(runtime, 'notify-foreground');
  const run = runtime.send(tab, '验证 notify 不会触发 Bash 转后台。', [bash(foreground.command, { notify: pattern }), reply()]);
  const front = await runtime.observe(foreground);
  await foreground.emit([`${foreground.marker}_FOREGROUND`]);
  await Bun.sleep(450);
  assert.equal(runtime.provider.calls.length, 1);
  assert.equal((await runtime.facade.listSessionJobs(tab)).running.length, 0);
  assert.equal((await reports(sessionFile)).length, 0);
  await foreground.emit([], { exit: true });
  assert.equal((await run).completed, true);
  assert.ok(String(toolOutput(runtime.provider.calls[1], 1)).includes(`${foreground.marker}_FOREGROUND`));
  assert.equal(runtime.of(tab).find(event => event.type === 'tool_end' && event.toolName === 'bash')?.isError, false);
  await killed(front.pid);

  const fixture = notificationFixture(runtime, 'notify-observe', { exitCode: 23 });
  assert.equal((await runtime.send(tab, '结算后才让仅观察 Bash 作业输出。', [
    bash(`${fixture.command} &`, { notify: pattern }), reply(),
  ])).completed, true);
  const { pid } = await runtime.observe(fixture);
  const active = (await runtime.facade.listSessionJobs(tab)).running[0];
  assert.ok(active);
  assert.equal(active.holdsRun, false);
  const ref = runtime.ref(tab, active);
  const calls = runtime.provider.calls.length;
  await fixture.emit([`${fixture.marker}_LATE`]);
  await Bun.sleep(420);
  assert.equal(runtime.provider.calls.length, calls);
  await fixture.emit([], { exit: true });
  await killed(pid);
  const terminal = await until('晚到 Bash 作业未在原引用结算', () => runtime.facade.inspectSessionJob(ref), state => state.exitCode === 23);
  assert.match(terminal.outputTail ?? '', new RegExp(`${fixture.marker}_LATE`));
  await Bun.sleep(400);
  assert.equal(runtime.provider.calls.length, calls);
  assert.equal(countEnds(runtime, tab), 2);
  assert.equal((await reports(sessionFile, ref.jobId)).length, 0);
  noApproval(runtime);
  runtime.note('bash_foreground_and_late', { foregroundPromoted: false, ref, status: terminal.item.status,
    exitCode: terminal.exitCode, outputRetained: true, lateRequests: 0, settlements: 2 });
}

async function daemonUnit(runtime, name) {
  const { units } = await runtime.control.request({ op: 'list', kind: 'proc' });
  return units.find(unit => unit.key === name);
}

/** ownerNotifications:false 仍真实交付显式 notify；分别验证限流、显式停止与自然退出迟到。 */
export async function serviceNotifications(runtime) {
  const tab = 'service-notify';
  const peer = 'service-peer';
  const { sessionFile } = await runtime.addTab(tab);
  runtime.facade.registerTab({ tabId: peer, cwd: runtime.tab(tab).cwd });
  const sibling = await runtime.facade.initSession(peer, { provider: 'localtest', modelId: 'offline-chat', ephemeral: false });
  const name = 's15-notify-service';
  const fixture = notificationFixture(runtime, 'notify-service-probe', { service: true });
  const active = runtime.send(tab, '从有归属服务接收一批通知后完成本轮。', [
    bash(fixture.command, { ...serviceArgs(name), notify: pattern }), tool('wait'), reply(),
  ]);
  const { pid, port } = await runtime.observe(fixture);
  await until('服务未进入原生等待', () => runtime.of(tab).some(event => event.type === 'tool_start' && event.toolName === 'wait'));
  assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), 'notify-probe');
  const unit = await daemonUnit(runtime, name);
  assert.ok(unit);
  assert.equal(unit.owner, (await runtime.facade.getSessionState(tab)).sessionId);
  await firstBatch(runtime, fixture, sessionFile, name, 'service');
  assert.equal((await active).completed, true);
  assert.ok(requestHasText(runtime.provider.calls.at(-1), `${fixture.marker}_B02`));
  assert.equal((await launchCompletion(sessionFile, name)).length, 0);
  assert.equal((await runtime.facade.getSessionState(tab)).services.heldLeases, 1);
  const beforeRate = runtime.provider.calls.length;
  await exhaust(runtime, fixture, sessionFile, name);
  const postLimit = await withhold(runtime, fixture, sessionFile, name);
  assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), 'notify-probe');
  assert.equal(runtime.provider.calls.length, beforeRate);
  await runtime.control.request({ op: 'stop', unit: unit.id, generation: unit.generation, timeoutMs: 2_000 });
  await killed(pid);
  const stopped = await until('停止后守护进程未记录独立服务终态', () => daemonUnit(runtime, name),
    row => row?.state === 'exited');
  assert.equal(stopped.exitReason, 'stopped');
  assert.equal((await launchCompletion(sessionFile, name)).length, 0, '主动停止不是自然退出的所有者通知');
  assert.ok(!(await reports(sessionFile, name)).some(row => row.lines.includes(postLimit)));
  assert.equal(runtime.provider.calls.length, beforeRate);

  const armedName = 's15-notify-service-still-armed';
  const armed = notificationFixture(runtime, 'notify-service-still-armed', { service: true });
  assert.equal((await runtime.send(tab, '在服务订阅仍正常时主动停止。', [
    bash(armed.command, { ...serviceArgs(armedName), notify: pattern }), reply(),
  ])).completed, true);
  const armedPid = (await runtime.observe(armed)).pid;
  await armed.emit([`${armed.marker}_BEFORE_STOP`]);
  const [armedNotice] = await observeNotices(sessionFile, armedName, 1);
  assert.equal(armedNotice.stopped, false);
  const armedUnit = await daemonUnit(runtime, armedName);
  const armedCalls = runtime.provider.calls.length;
  await runtime.control.request({ op: 'stop', unit: armedUnit.id, generation: armedUnit.generation, timeoutMs: 2_000 });
  await killed(armedPid);
  const stoppedArmed = await until('仍启用订阅的服务未结束', () => daemonUnit(runtime, armedName), row => row?.state === 'exited');
  assert.equal(stoppedArmed.exitReason, 'stopped');
  await Bun.sleep(350);
  assert.equal(runtime.provider.calls.length, armedCalls);
  assert.equal((await reports(sessionFile, armedName)).length, 1);
  assert.equal((await launchCompletion(sessionFile, armedName)).length, 0);
  runtime.note('service_stop_while_subscribed', { noticesBeforeStop: 1, noticesAfterStop: 0, launchCompletions: 0, requestsAfterStop: 0 });

  const lateName = 's15-notify-service-late';
  const late = notificationFixture(runtime, 'notify-service-late', { service: true, exitCode: 37 });
  assert.equal((await runtime.send(tab, '服务输出和退出均晚于本轮结算。', [
    bash(late.command, { ...serviceArgs(lateName), notify: pattern }), reply(),
  ])).completed, true);
  const latePid = (await runtime.observe(late)).pid;
  const beforeLate = runtime.provider.calls.length;
  const lateLine = `${late.marker}_LATE`;
  await late.emit([lateLine]);
  const [lateNotice] = await observeNotices(sessionFile, lateName, 1);
  assert.deepEqual(lateNotice.lines, [lateLine]);
  assert.equal(lateNotice.running, true);
  assert.equal((await launchCompletion(sessionFile, lateName)).length, 0);
  const finalLine = `${late.marker}_AT_EXIT`;
  await late.emit([finalLine], { exit: true, newline: false });
  await killed(latePid);
  const [finish] = await until('晚到自然退出未落盘', () => launchCompletion(sessionFile, lateName), rows => rows.length === 1);
  const lateReports = await reports(sessionFile, lateName);
  assert.equal(lateReports.length, 2);
  assert.deepEqual(lateReports[1].lines, [finalLine]);
  assert.equal(finish.exitCode, 37);
  assert.ok(lateReports[1].index > lateNotice.index && finish.index > lateReports[1].index);
  assert.equal(runtime.provider.calls.length, beforeLate);
  assert.equal(countEnds(runtime, tab), 3);

  const quietName = 's15-notify-service-no-owner';
  const quiet = notificationFixture(runtime, 'without-explicit-notify', { service: true, exitCode: 38 });
  assert.equal((await runtime.send(tab, '所有者通知关闭且未指定 notify。', [bash(quiet.command, serviceArgs(quietName)), reply()])).completed, true);
  assert.equal((await daemonUnit(runtime, quietName)).owner, undefined);
  const quietPid = (await runtime.observe(quiet)).pid;
  await quiet.emit([`${quiet.marker}_NO_OWNER`], { exit: true });
  await killed(quietPid);
  const calls = runtime.provider.calls.length;
  assert.equal((await runtime.send(peer, '隔离兄弟会话不得收到另一个所有者的通知。', [reply()])).completed, true);
  assert.equal(runtime.provider.calls.length, calls + 1);
  assert.ok(![fixture, armed, late, quiet].some(probe => requestHasText(runtime.provider.calls.at(-1), probe.marker)));
  assert.equal((await reports(sibling.sessionFile)).length, 0);
  assert.equal((await launchCompletion(sibling.sessionFile, name)).length, 0);
  assert.equal((await launchCompletion(sibling.sessionFile, lateName)).length, 0);
  assert.equal((await reports(sessionFile, quietName)).length, 0);
  assert.equal((await launchCompletion(sessionFile, quietName)).length, 0);
  assert.equal((await reports(sessionFile, name)).length, burst);
  assert.equal(countEnds(runtime, tab), 4);
  noApproval(runtime);
  runtime.note('service_no_idle_wake', { ownerNotifications: false, explicitNotifyKeptOwner: true, sameProjectPeerIsolated: true,
    rateStoppedThenServiceStopped: { state: stopped.state, exitReason: stopped.exitReason, launchCompletions: 0 },
    late: { noticeIndexes: lateReports.map(row => row.index), completion: finish, finalUnterminatedLineDelivered: true },
    implicitOwner: false, quietCompletions: 0, idleRequests: 0, settlements: 4 });
}
