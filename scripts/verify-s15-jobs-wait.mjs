/** §5.2 等待、结果唯一交付、运行中暂停及结算后不唤醒。 */
import assert from 'node:assert/strict';
import { bash, isProcessAlive, reply, tool, toolOutput, until } from './verify-s15-jobs-runtime.mjs';

const carriers = (request, marker) => request.messages.filter(message =>
  ['tool', 'user'].includes(message.role) && JSON.stringify(message.content).includes(marker));
const text = (request, call) => String(toolOutput(request, call));
const count = (runtime, tab, type, toolName) => runtime.of(tab).filter(event =>
  event.type === type && (!toolName || event.toolName === toolName)).length;
const jobs = (runtime, tab) => runtime.facade.listSessionJobs(tab);

async function emptyAndPartial(runtime) {
  const { provider } = runtime;
  const tab = 'wait-idle';
  await runtime.addTab(tab);
  const empty = performance.now();
  assert.equal((await runtime.send(tab, '当前没有后台作业', [tool('wait'), reply()])).completed, true);
  const declarations = provider.calls[0].tools.map(item => item.function.name);
  assert.ok(declarations.includes('wait'));
  assert.ok(!declarations.includes('task'));
  assert.match(text(provider.calls[1], 1), /nothing|no (?:running|background|active|jobs)/i);
  runtime.note('empty_wait', { elapsedMs: Math.round(performance.now() - empty), requests: 2 });

  const fixture = await runtime.make('partial', { partial: true });
  const finalWait = runtime.gate();
  const base = provider.calls.length;
  const result = runtime.send(tab, '等两轮，只交付新增完整行', [
    bash(`${fixture.command} &`, { timeout: 30 }), tool('wait'), tool('wait'),
    { ...tool('wait'), waitFor: finalWait.promise }, reply(),
  ]);
  const { pid } = await runtime.observe(fixture);
  await runtime.requests(base + 4, '两次无结果等待未结束');
  const first = text(provider.calls[base + 2], base + 2);
  const second = text(provider.calls[base + 3], base + 3);
  assert.match(first, /still running|no job finished|elapsed/i);
  assert.ok(first.includes(`${fixture.marker}_FIRST`), '超时必须返回首批完整行');
  assert.ok(!first.includes(`${fixture.marker}_INCOMPLETE`), '超时不得泄露未完成行');
  assert.ok(!second.includes(`${fixture.marker}_FIRST`), '第二次超时不得重复已读完整行');
  assert.ok(!second.includes(`${fixture.marker}_INCOMPLETE`));
  assert.equal(isProcessAlive(pid), true);
  finalWait.release();
  await until('最终 wait 未开始', () => count(runtime, tab, 'tool_start', 'wait'), n => n >= 4);
  await fixture.signal('release');
  assert.equal((await result).completed, true);
  const final = text(provider.calls.at(-1), base + 4);
  assert.ok(final.includes(`${fixture.marker}_INCOMPLETE_NOW_COMPLETE`), '完整的晚到行未到达模型');
  assert.equal(count(runtime, tab, 'agent_end'), 2);
  assert.deepEqual(await fixture.launches(), [pid]);
  runtime.note('wait_complete_lines', { marker: fixture.marker, first: true, partialExcluded: true, repeatExcluded: true });
}

async function resultRaces(runtime) {
  const { facade, provider } = runtime;
  const tab = 'wait-races';
  await runtime.addTab(tab);
  const first = await runtime.make('failing', { exitCode: 37 });
  const second = await runtime.make('successful');
  const lateWait = runtime.gate();
  const finish = runtime.gate();
  const result = runtime.send(tab, '两个并行作业，先收失败再处理成功', [
    bash(`${first.command} &\n${second.command} &`, { timeout: 30 }), tool('wait'),
    { ...tool('wait'), waitFor: lateWait.promise }, { ...reply(), waitFor: finish.promise },
  ]);
  const [childA, childB] = await Promise.all([runtime.observe(first), runtime.observe(second)]);
  await until('第一个 wait 未开始', () => count(runtime, tab, 'tool_start', 'wait'));
  const start = await jobs(runtime, tab);
  assert.equal(start.running.length, 2);
  for (const job of start.running) assert.ok(job.origin === 'shellChild' && job.holdsRun);
  assert.equal(new Set(start.running.map(job => job.toolCallId)).size, 1, '一次 Bash 调用应关联两个派生作业');
  const receipt = text(provider.calls[1], 1);
  assert.match(receipt, /results? (?:will (?:arrive|be)|auto-deliver)|automatically/i);
  assert.doesNotMatch(receipt, /do not keep your final answer open|nohup/i);
  await first.signal('release');
  await runtime.requests(3, '先完成的失败作业没有到达模型');
  assert.equal(carriers(provider.calls[2], first.marker).length, 1);
  assert.match(text(provider.calls[2], 2), /fail|37|exit code/i);
  assert.equal(carriers(provider.calls[2], second.marker).length, 0);
  assert.equal(isProcessAlive(childB.pid), true);
  const failed = (await jobs(runtime, tab)).recent.find(job => job.status === 'failed');
  assert.ok(failed?.resultConsumed);
  const failedDetail = await facade.inspectSessionJob(runtime.ref(tab, failed));

  // 第二项在模型准备下一次 wait 期间落地，让 SDK 自行决定交付先后。
  await second.signal('release');
  await until('应出现没有运行作业但仍有待交付项的窗口', () => runtime.of(tab).find(event =>
    event.jobs?.running === 0 && event.jobs.pendingDelivery > 0));
  await assert.rejects(facade.sleepTab(tab), { code: 'TAB_BUSY' });
  const epoch = runtime.tab(tab).runtimeEpoch;
  await runtime.addTab('lru-pending', { init: false });
  assert.equal(facade.getActiveWorkerCount(), 2, '待交付项必须参与 LRU 软放行');
  assert.equal(runtime.tab(tab).runtimeEpoch, epoch);
  lateWait.release();
  await runtime.requests(4, '竞争后的请求未到达供应商');
  finish.release();
  assert.equal((await result).completed, true);
  assert.equal(carriers(provider.calls.at(-1), first.marker).length, 1, '主动 wait 消费后不得再次推送失败');
  assert.equal(carriers(provider.calls.at(-1), second.marker).length, 1, '竞争中的成功结果不得丢失或重复');
  assert.equal(count(runtime, tab, 'agent_end'), 1);
  assert.deepEqual(await first.launches(), [childA.pid]);
  assert.deepEqual(await second.launches(), [childB.pid]);
  runtime.note('wait_race', { failedRef: runtime.ref(tab, failed), failedMarker: first.marker, successMarker: second.marker,
    failedCarriers: 1, successCarriers: 1, failedExitCode: failedDetail.exitCode });
  assert.equal(failedDetail.exitCode, 37);
}

async function steerAndObserve(runtime) {
  const { facade, provider } = runtime;
  const tab = 'wait-interrupt';
  await runtime.addTab(tab);
  const fixture = await runtime.make('interrupted-wait');
  const result = runtime.send(tab, '开始可被插话打断的等待', [bash(`${fixture.command} &`), tool('wait')]);
  const { pid } = await runtime.observe(fixture);
  await until('wait 未进入运行状态', () => count(runtime, tab, 'tool_start', 'wait'));
  const original = (await jobs(runtime, tab)).running[0];
  assert.equal(original.holdsRun, false);
  assert.match(text(provider.calls[1], 1), /do not keep your final answer open/i);
  assert.doesNotMatch(text(provider.calls[1], 1), /nohup/i);
  const line = `steer-${crypto.randomUUID()}`;
  const steer = runtime.send(tab, line, [reply()], { streamingBehavior: 'steer' });
  await Promise.all([result, steer]);
  assert.match(text(provider.calls.at(-1), 2), /interrupted by message/i);
  assert.equal(carriers(provider.calls.at(-1), line).length, 1);
  assert.equal(count(runtime, tab, 'agent_end'), 1);
  assert.equal(isProcessAlive(pid), true, '中断 wait 不得取消作业');
  const before = provider.calls.length;
  await fixture.signal('release');
  await until('仅观察作业未结算', () => jobs(runtime, tab), snapshot => snapshot.summary.running === 0);
  await Bun.sleep(350);
  assert.equal(provider.calls.length, before);
  assert.equal(count(runtime, tab, 'agent_end'), 1);
  assert.equal((await facade.inspectSessionJob(runtime.ref(tab, original))).item.resultConsumed, false);
  runtime.note('wait_steer', { ref: runtime.ref(tab, original), requestsAfterExit: provider.calls.length - before });
}

async function interruptedDelivery(runtime) {
  const { provider } = runtime;
  const tab = 'interrupt-delivery';
  await runtime.addTab(tab);
  const fixture = await runtime.make('unwatched-result');
  const result = runtime.send(tab, '显式 wait 遇到新消息后，仍可由 SDK 交付结果', [
    bash(`${fixture.command} &`, { timeout: 30 }), tool('wait'),
  ]);
  await runtime.observe(fixture);
  await until('打断前 wait 未启动', () => count(runtime, tab, 'tool_start', 'wait'));
  const heldResponse = runtime.gate();
  const steer = runtime.send(tab, `待收结果-${crypto.randomUUID()}`, [
    { ...reply(['先处理插话']), waitFor: heldResponse.promise }, reply(['收到前一项仍未消费的结果']),
  ], { streamingBehavior: 'steer' });
  await runtime.requests(3, '插话未打断 wait');
  assert.match(text(provider.calls[2], 2), /interrupted by message/i);
  assert.equal(carriers(provider.calls[2], fixture.marker).length, 0);
  await fixture.signal('release');
  await until('wait 退出后 SDK 未恢复交付', () => runtime.of(tab).find(event =>
    event.jobs?.running === 0 && event.jobs.pendingDelivery > 0));
  heldResponse.release();
  await Promise.all([result, steer]);
  assert.equal(provider.calls.length, 4);
  assert.equal(carriers(provider.calls[3], fixture.marker).length, 1);
  assert.equal(count(runtime, tab, 'agent_end'), 1);
  runtime.note('interrupted_delivery', { marker: fixture.marker, carriers: 1, settlements: 1 });
}

async function automaticDelivery(runtime) {
  const { provider } = runtime;
  const tab = 'automatic';
  await runtime.addTab(tab);
  const fixture = await runtime.make('automatic-job');
  const result = runtime.send(tab, '先做独立工作，再自动恢复本轮', [
    bash(`${fixture.command} &`, { timeout: 30 }), bash('printf "独立工作完成\\n"'),
    reply(['先完成其他工作']), tool('wait'), reply(['已自动收到结果，晚调用 wait 不再重复交付']),
  ]);
  await runtime.observe(fixture);
  await runtime.requests(3, '模型未继续做独立工作');
  assert.ok(text(provider.calls[2], 2).includes('独立工作完成'));
  await until('本轮未进入暂停状态', async () => count(runtime, tab, 'agent_start') >= 1 &&
    !(await runtime.facade.getSessionState(tab)).isStreaming && count(runtime, tab, 'agent_end') === 0);
  await fixture.signal('release');
  assert.equal((await result).completed, true);
  assert.equal(provider.calls.length, 5);
  assert.equal(carriers(provider.calls[3], fixture.marker).length, 1);
  assert.equal(carriers(provider.calls[4], fixture.marker).length, 1);
  assert.ok(!text(provider.calls[4], 4).includes(fixture.marker), '自动送达后晚调用 wait 不得重复交付');
  assert.equal(count(runtime, tab, 'agent_end'), 1);
  runtime.note('pause_resume', { marker: fixture.marker, requests: provider.calls.length, settlements: 1, lateWaitSpurious: false });
}

async function serviceExit(runtime) {
  const { facade, provider } = runtime;
  const tab = 'service-wait';
  await runtime.addTab(tab);
  const fixture = await runtime.make('service-owned', { service: true, silent: true, exitCode: 37 });
  const serviceArgs = name => ({ name, ready: { log: '^S15_HTTP_READY$', timeout: 15 }, notify: '^S15_', pty: false });
  const result = runtime.send(tab, '等待拥有的命名服务结束', [
    bash(fixture.command, serviceArgs('owned-wait')), tool('wait'), reply(),
  ]);
  const state = await runtime.observe(fixture);
  await until('有归属的服务未进入 wait', () => count(runtime, tab, 'tool_start', 'wait'));
  await fixture.signal('release');
  assert.equal((await result).completed, true);
  assert.match(text(provider.calls.at(-1), 2), /service finished|completion/i);
  await until('已等待的服务 PID 残留', () => !isProcessAlive(state.pid));
  const late = await runtime.make('service-late', { service: true, exitCode: 37 });
  assert.equal((await runtime.send(tab, '本轮先结算，服务稍后输出通知并退出', [
    bash(late.command, serviceArgs('owned-late')), reply(),
  ])).completed, true);
  const { pid } = await runtime.observe(late);
  const calls = provider.calls.length;
  await late.signal('release');
  await until('迟到服务 PID 残留', () => !isProcessAlive(pid));
  await until('迟到服务没有解除租约', () => runtime.of(tab).findLast(event => event.services)?.services?.heldLeases === 0);
  await Bun.sleep(350);
  assert.equal(provider.calls.length, calls);
  assert.equal(count(runtime, tab, 'agent_end'), 2);
  assert.ok(!runtime.events.some(event => event.kind === 'ui_request' && event.tabId === tab));
  await facade.sleepTab(tab);
  runtime.note('service_no_idle_wake', { lateMarker: late.marker, requestsAfterExit: provider.calls.length - calls });
}

async function quietAndExpired(runtime) {
  const { facade, provider } = runtime;
  const tab = 'quiet-expiry';
  await runtime.addTab(tab);
  const quiet = await runtime.make('fast-silent', { silent: true });
  const prompt = runtime.send(tab, '快速静默成功不要求额外模型交付', [bash(`${quiet.command} &`), reply()]);
  await runtime.observe(quiet);
  await quiet.signal('release');
  assert.equal((await prompt).completed, true);
  const quietResult = await until('缺少静默成功的已知终态', async () => (await jobs(runtime, tab)).recent.find(job => job.status === 'completed'));
  assert.ok(quietResult.endedAt - quietResult.startedAt < 1_000);
  assert.equal(quietResult.resultConsumed, false);
  await Bun.sleep(350);
  assert.equal(provider.calls.length, 2, '短静默成功不能多发模型请求');

  const expiryTab = 'expiry-only';
  await runtime.addTab(expiryTab);
  const output = await runtime.make('consumed-expiry');
  const pending = runtime.send(expiryTab, '实际消费有输出作业，然后检查已过期的引用', [
    bash(`${output.command} &`, { timeout: 30 }), tool('wait'), reply(),
  ]);
  await runtime.observe(output);
  await until('过期探针未进入 wait', () => count(runtime, expiryTab, 'tool_start', 'wait'));
  const ref = runtime.ref(expiryTab, (await jobs(runtime, expiryTab)).running[0]);
  await output.signal('release');
  assert.equal((await pending).completed, true);
  const consumed = await facade.inspectSessionJob(ref);
  assert.ok(consumed.item.resultConsumed && carriers(provider.calls.at(-1), output.marker).length === 1);
  const begin = performance.now();
  const lastActive = runtime.tab(expiryTab).lastActiveAt;
  // 走 SDK 原生已消费保留期，不改 TTL，不发送续期指令。
  await Bun.sleep(30_100);
  await until('已消费作业未过期', () => facade.inspectSessionJob(ref), state => state.status === 'expired', 4_000);
  assert.equal((await facade.cancelSessionJob(ref)).outcome, 'expired');
  assert.equal(runtime.tab(expiryTab).lastActiveAt, lastActive, '按需查询不应变更最后活跃时间');
  assert.equal(provider.calls.length, 5);
  assert.equal((await runtime.send(expiryTab, '读取已过期的独立进程地址', [
    tool('read', { path: `proc://${ref.jobId}` }), reply(),
  ])).completed, true);
  assert.match(text(provider.calls.at(-1), 6), /expired|no longer retained|evicted/i);
  runtime.note('quiet_and_expired', { quietRef: runtime.ref(tab, quietResult), consumedRef: ref,
    elapsedMs: Math.round(performance.now() - begin), whileQuietRequests: 2 });
}

export const waitCases = [
  ['无事可等、两次空闲超时只取新增完整行', emptyAndPartial, { settings: { wait: { idleTimeout: '1s' } } }],
  ['先消费失败、与自动交付竞争、待交付阻止休眠', resultRaces, { host: { maxActiveWorkers: 1 } }],
  ['消息只打断 wait、不取消作业、晚到结果不唤醒', steerAndObserve, { settings: { wait: { idleTimeout: 'none' } } }],
  ['打断 wait 后 SDK 恢复未消费结果交付', interruptedDelivery, { settings: { wait: { idleTimeout: 'none' } } }],
  ['本轮先做独立工作，暂停并恢复、晚 wait 不重复、只结算一次', automaticDelivery],
  ['快速静默成功不唤醒、已消费结果按真实保留期过期', quietAndExpired],
  ['wait 等待有归属服务，结算后通知和退出不唤醒', serviceExit, { settings: { wait: { idleTimeout: 'none' },
    launch: { enabled: true, persist: false, ownerNotifications: true } } }],
];
