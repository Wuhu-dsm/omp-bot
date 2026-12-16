/** §5.2/5.5 编译态回归：派生作业的轮次与调用身份、后台 Eval 的退出事实。 */
import assert from 'node:assert/strict';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bun } from './verify-s15-jobs-fixture.mjs';
import { bash, reply, requestHasText, runCases, tool, toolOutput, until } from './verify-s15-jobs-runtime.mjs';

const quote = value => `'${value.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`;
const pattern = '^PASSIVE_S15_NOTIFY_';
const exists = path => Bun.file(path).exists();
const fixturePath = fileURLToPath(new URL('./verify-s15-passive-fixture.mjs', import.meta.url));

/** 由原生 Bash 执行，通知与退出分别由外部置闸；标记不进入模型发出的参数。 */
async function probe(runtime, label) {
  const root = join(runtime.root, label);
  const unique = crypto.randomUUID();
  const marker = { notify: `PASSIVE_S15_NOTIFY_${unique}`, result: `PASSIVE_S15_RESULT_${unique}` };
  await Bun.write(`${root}.input`, JSON.stringify(marker));
  const fixture = {
    label, marker,
    command: [bun, '--no-env-file', fixturePath, root].map(quote).join(' '),
    async state() { return await exists(`${root}.ready`) ? Bun.file(`${root}.ready`).json() : null; },
    async launches() {
      const file = Bun.file(`${root}.starts`);
      return await file.exists() ? (await file.text()).trim().split('\n').map(Number) : [];
    },
    async release(stage) {
      await Bun.write(`${root}.${stage}`, '1');
      await until(`${label} 未写入 ${stage} stdout`, () => exists(`${root}.${stage}.written`));
    },
  };
  runtime.fixtures.push(fixture);
  return fixture;
}

async function terminal(runtime, ref) {
  return until(`作业 ${ref.jobId} 未完成`, () => runtime.facade.inspectSessionJob(ref), row => row.exitCode === 23);
}

/** 正例与负例同处一轮、经过相同的网络和执行边界。 */
async function lateChild(runtime) {
  const { facade, provider } = runtime;
  const tab = 'passive-child';
  await runtime.addTab(tab);
  const late = await probe(runtime, 'late-child');
  const live = await probe(runtime, 'live-child');
  const parentGate = join(runtime.root, 'release-parent');
  const parentCommand = `(while [ ! -f ${quote(parentGate)} ]; do sleep 0.05; done; ${late.command} & ) &`;
  assert.equal((await runtime.send(tab, '让仅观察父作业暂不退出', [
    bash(parentCommand, { notify: pattern, timeout: 0 }), reply(),
  ])).completed, true);
  const initial = await facade.listSessionJobs(tab);
  assert.equal(initial.running.length, 1);
  const parent = initial.running[0];
  assert.equal(parent.origin, 'shellChild');
  assert.equal(parent.holdsRun, false);
  assert.deepEqual(await late.launches(), []);
  const start = provider.calls.length;
  assert.equal(start, 2);

  const notifyBoundary = runtime.gate();
  const resultBoundary = runtime.gate();
  const active = runtime.send(tab, '在新主轮继续其他工作，保留当前轮通知和自动交付', [
    bash(`${live.command} &`, { notify: pattern }),
    { ...bash("printf 'notification boundary\\n'"), waitFor: notifyBoundary.promise },
    { ...bash("printf 'result boundary\\n'"), waitFor: resultBoundary.promise },
    reply(),
  ]);
  await runtime.requests(start + 2, '当前轮没有进入第一道真实供应商边界');
  const before = await facade.listSessionJobs(tab);
  const current = before.running.find(job => job.ref.jobId !== parent.ref.jobId);
  assert.ok(current);
  assert.equal(current.holdsRun, false);
  const currentRef = runtime.ref(tab, current);
  await Bun.write(parentGate, '1');
  const childRow = await until('旧父作业未发布新的真实 Shell 子作业', async () => {
    const snapshot = await facade.listSessionJobs(tab);
    return [...snapshot.running, ...snapshot.recent].find(job => job.ref.jobId !== parent.ref.jobId && job.ref.jobId !== currentRef.jobId);
  });
  const ref = runtime.ref(tab, childRow);
  const [lateState, liveState] = await Promise.all([runtime.observe(late), runtime.observe(live)]).catch(async error => {
    const { outputTail, commandSummary, item } = await facade.inspectSessionJob(ref);
    throw new Error(`${error.message}；子作业：${JSON.stringify({ outputTail, commandSummary, item })}`, { cause: error });
  });
  assert.equal(childRow.origin, 'shellChild');
  assert.equal(childRow.holdsRun, false);
  assert.ok(parent.toolCallId);
  assert.equal(childRow.toolCallId, parent.toolCallId);
  assert.notEqual(current.toolCallId, parent.toolCallId);
  assert.ok(ref.generation > currentRef.generation && currentRef.generation > parent.ref.generation);
  assert.notEqual(lateState.pid, liveState.pid);
  await Promise.all([late.release('notify'), live.release('notify')]);
  // SDK 合并通知需 200 ms；给已实际写入 stdout 的两项共用一个批处理窗口。
  await Bun.sleep(450);
  notifyBoundary.release();
  await runtime.requests(start + 3, '当前轮没有进入第二道真实供应商边界');

  await Promise.all([late.release('result'), live.release('result')]);
  await terminal(runtime, ref);
  await until('同轮终态未进入真实待投递队列', () => facade.inspectSessionJob(currentRef), row => row.item?.pendingDelivery);
  resultBoundary.release();
  assert.equal((await active).completed, true);
  assert.equal(provider.calls.length, start + 4);
  const newRequests = provider.calls.slice(start);
  const currentResult = await until('同轮作业未被实际消费', () => facade.inspectSessionJob(currentRef), row => row.item?.resultConsumed);
  const oldResult = await terminal(runtime, ref);
  const evidence = {
    oldNotify: requestHasText(newRequests[2], late.marker.notify),
    oldResult: requestHasText(newRequests[3], late.marker.result),
    oldConsumed: oldResult.item.resultConsumed,
    currentNotify: requestHasText(newRequests[2], live.marker.notify),
    currentResult: requestHasText(newRequests[3], live.marker.result),
    currentConsumed: currentResult.item.resultConsumed,
  };
  assert.equal(oldResult.item.pendingDelivery, false);
  assert.ok(oldResult.outputTail?.includes(late.marker.result));

  const readStart = provider.calls.length;
  assert.equal((await runtime.send(tab, '显式读取上一轮遗留子作业的标准输出', [
    tool('read', { path: `proc://${ref.jobId}/streams/0` }), reply(),
  ])).completed, true);
  const output = String(toolOutput(provider.calls[readStart + 1], readStart + 1));
  const readRecovered = output.includes(late.marker.notify) && output.includes(late.marker.result);
  const readConsumed = (await facade.inspectSessionJob(ref)).item.resultConsumed;
  assert.equal(provider.calls.length, readStart + 2);
  const settlements = runtime.of(tab).filter(event => event.type === 'agent_end').length;
  assert.equal(settlements, 3);
  runtime.note('passive_child_delivery', { parent: parent.ref, current: current.ref, late: childRow.ref,
    parentCallId: parent.toolCallId, settlements, ...evidence, readRecovered, readConsumed });
  assert.equal(readRecovered, true, 'proc:// 须保留旧轮作业的真实标准输出');
  assert.deepEqual({ ...evidence, readConsumed }, { oldNotify: false, oldResult: false, oldConsumed: false,
    currentNotify: true, currentResult: true, currentConsumed: true, readConsumed: false });
}

/** 从所属用户轮的冷读记录复核作业，不重跑工具。 */
async function coldJobs(facade, sessionFile, prompt) {
  const rows = await facade.readColdTranscript(sessionFile);
  return rows.find(row => row.role === 'user' && row.text === prompt)?.recording?.jobs;
}

/** 一次真实 Eval sh 调用派生两项作业，列表与冷读均须保留同一个实际调用标识。 */
async function evalChildren(runtime) {
  const { facade, provider } = runtime;
  const tab = 'eval-children';
  const { sessionFile } = await runtime.addTab(tab);
  const fixtures = await Promise.all(['first', 'second'].map(id => runtime.make(`eval-sh-${id}`, { exitCode: 23 })));
  const command = fixtures.map(fixture => `${fixture.command} &`).join('\n');
  const prompt = '用一次 Eval sh 调用派生两个仅观察作业';
  assert.equal((await runtime.send(tab, prompt, [
    tool('eval', { language: 'js', title: '派生两个进程', code: `await sh(${JSON.stringify(command)});` }), reply(),
  ])).completed, true);
  await Promise.all(fixtures.map(fixture => runtime.observe(fixture)));
  const starts = runtime.of(tab).filter(event => event.type === 'tool_start' && event.toolName === 'eval');
  assert.equal(starts.length, 1);
  const { toolCallId } = starts[0];
  assert.ok(toolCallId);
  const { running } = await facade.listSessionJobs(tab);
  assert.equal(running.length, 2);
  const refs = running.map(job => runtime.ref(tab, job));
  assert.notEqual(refs[0].generation, refs[1].generation);
  for (const job of running) {
    assert.equal(job.origin, 'shellChild');
    assert.equal(job.holdsRun, false);
    assert.equal(job.toolCallId, toolCallId);
  }
  const initial = await coldJobs(facade, sessionFile, prompt);
  assert.equal(initial?.length, 2);
  for (const ref of refs) {
    const row = initial.find(job => job.jobId === ref.jobId && job.generation === ref.generation);
    assert.equal(row?.status, 'unknown');
    assert.equal(row.toolCallId, toolCallId);
  }
  await Promise.all(fixtures.map(fixture => fixture.signal('release')));
  const settled = await Promise.all(refs.map(ref => terminal(runtime, ref)));
  for (const fixture of fixtures) assert.ok(settled.some(row => row.outputTail?.includes(fixture.marker)));
  const persisted = await until('Eval sh 的派生终态未落盘', () => coldJobs(facade, sessionFile, prompt),
    rows => rows?.length === 2 && rows.every(row => row.endedAt));
  for (const ref of refs) {
    const row = persisted.find(job => job.jobId === ref.jobId && job.generation === ref.generation);
    assert.equal(row?.status, 'failed');
    assert.equal(row.toolCallId, toolCallId);
  }
  assert.equal(provider.calls.length, 2, '仅观察的派生终态不能唤醒已结算轮次');
  runtime.note('eval_sh_call_id', { toolCallId, refs });
}

/** 插话触发真实转后台后才让 JS 单元抛错，详情与冷读使用 SDK 单元退出码。 */
async function evalExit(runtime) {
  const { facade, provider } = runtime;
  const tab = 'eval-exit';
  const { sessionFile } = await runtime.addTab(tab);
  const cwd = runtime.tab(tab).cwd;
  const prompt = '保留实际后台 Eval 单元的退出码';
  const code = `await Bun.write('cell.started', '1');
while (!await Bun.file('cell.release').exists()) await Bun.sleep(30);
throw new Error('验收用错误，干扰文本 exit 23');`;
  const run = runtime.send(tab, prompt, [tool('eval', { language: 'js', title: '后台后抛错', timeout: 0, code })]);
  await until('Eval 单元未实际执行', () => exists(join(cwd, 'cell.started')));
  assert.equal((await facade.listSessionJobs(tab)).running.length, 0);
  const gate = runtime.gate();
  const steer = runtime.send(tab, '插话提前转后台', [{ ...reply(), waitFor: gate.promise }, reply()], { streamingBehavior: 'steer' });
  await runtime.requests(2, 'Eval 转后台后未进入供应商续步');
  const { running } = await facade.listSessionJobs(tab);
  assert.equal(running.length, 1);
  assert.equal(running[0].origin, 'eval');
  const ref = runtime.ref(tab, running[0]);
  assert.equal((await facade.inspectSessionJob(ref)).exitCode, undefined);
  await Bun.write(join(cwd, 'cell.release'), '1');
  const inspection = await until('后台 Eval 作业未失败结算', () => facade.inspectSessionJob(ref),
    row => row.item?.status === 'failed' && row.item.pendingDelivery);
  assert.equal(inspection.exitCode, 1, '需保留 JS 后端单元的数值退出码，而非错误文本中的数字');
  gate.release();
  assert.equal((await run).completed, true);
  await steer;
  assert.equal(provider.calls.length, 3);
  assert.ok(requestHasText(provider.calls[2], '干扰文本 exit 23'));
  const jobs = await coldJobs(facade, sessionFile, prompt);
  const row = jobs?.find(job => job.jobId === ref.jobId && job.generation === ref.generation);
  assert.equal(row?.status, 'failed');
  assert.equal(row.exitCode, 1);
  runtime.note('eval_cell_exit', { ref, status: row.status, exitCode: row.exitCode });
}

const [arg, option] = process.argv.slice(2);
assert.ok(isAbsolute(arg ?? '') && arg.toLowerCase().endsWith('.exe') && await exists(arg),
  '用法：bun --no-env-file scripts/verify-s15-passive-children.mjs <候选 Worker.exe 的绝对路径> [--baseline]');
assert.ok(!option || option === '--baseline');
await runCases(resolve(arg), option ? 'passive-children-baseline' : 'passive-children', [
  ['旧轮派生子作业不串入新主轮', lateChild],
  ['Eval sh 一对多派生保留真实工具调用标识', evalChildren],
  ['后台 Eval 单元真实退出码进入详情与冷读', evalExit],
]);
