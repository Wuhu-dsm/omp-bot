/** §5.3 真实 proc 地址：作业与服务分权、分页、拒绝和无副作用。 */
import assert from 'node:assert/strict';
import { httpInstance } from './verify-s15-jobs-fixture.mjs';
import { bash, isProcessAlive, reply, tool, toolOutput, until } from './verify-s15-jobs-runtime.mjs';

const read = path => tool('read', { path });
const write = (path, content = '') => tool('write', { path, content });

async function invoke(runtime, tab, step, description, scope, permission) {
  const start = runtime.provider.calls.length;
  const offset = runtime.events.length;
  const result = runtime.send(tab, description, [step, reply()], { permission });
  let prompt;
  if (scope) {
    const request = await until(`未收到 ${description} 的真实审批`, () => runtime.events.slice(offset).find(event =>
      event.kind === 'ui_request' && event.tabId === tab && event.request.meta?.approval));
    prompt = request.request;
    assert.equal(prompt.meta.toolName, 'write');
    const index = prompt.meta.scopes.indexOf(scope);
    assert.ok(index >= 0);
    assert.equal(runtime.facade.respondUi(request.requestId, { cancelled: false, value: prompt.options[index] }), true);
  }
  assert.equal((await result).completed, true);
  assert.equal(runtime.provider.calls.length, start + 2);
  const output = String(toolOutput(runtime.provider.calls[start + 1], start + 1));
  const end = runtime.of(tab).findLast(e => e.type === 'tool_end');
  assert.ok(output.length || end, '供应商请求未获工具回执');
  return { output, end, prompt };
}

async function procPagesAndKill(runtime) {
  const { facade } = runtime;
  const tab = 'proc-owner';
  await runtime.addTab(tab);
  const fixture = await runtime.make('capture', { lines: 300 });
  await runtime.send(tab, '启动重定向输出的普通作业', [bash(`${fixture.command} > capture.fixture.log &`, { timeout: 0 }), reply()]);
  const external = await runtime.observe(fixture);
  await until('流未产出测试内容', fixture.progress);
  const snapshot = await facade.listSessionJobs(tab);
  assert.equal(snapshot.running.length, 1);
  const ref = runtime.ref(tab, snapshot.running[0]);
  const path = `proc://${ref.jobId}`;
  const listing = await invoke(runtime, tab, read('proc://'), '查询本会话作业列表');
  assert.ok(listing.output.includes(ref.jobId));
  const job = await invoke(runtime, tab, read(path), '查询此作业的状态');
  assert.match(job.output, /running/i);
  const streams = await invoke(runtime, tab, read(`${path}/streams`), '列出实际重定向输出流');
  const stream = streams.output.match(/proc:\/\/[^\s`,]+\/streams\/\d+(?![\w/])[^\n]*capture\.fixture\.log/i)?.[0].split(/\s/)[0];
  assert.ok(stream, 'SDK 未列出指定的重定向输出源');
  const page = await invoke(runtime, tab, read(`${stream}:2-2`), '精确分段，只读第 2 行');
  assert.ok(page.output.includes(`${fixture.marker}_2:`));
  assert.ok(!page.output.includes(`${fixture.marker}_1:`) && !page.output.includes(`${fixture.marker}_3:`));
  const bounded = await invoke(runtime, tab, read(`${stream}:1-300`), '读取较大输出必须注明截断与续读');
  assert.match(bounded.output, /truncat|next|continue|clipped|续读|截断/i);
  assert.ok(bounded.output.includes(`${fixture.marker}_1:`));
  assert.ok(!bounded.output.includes(`${fixture.marker}_300:`));
  const missing = await invoke(runtime, tab, read(`${path}/streams/99999`), '缺失输出源不冒充空输出');
  assert.equal(missing.end?.isError, true);
  assert.match(missing.output, /not found|不存在/i);
  assert.equal((await facade.inspectSessionJob(ref)).item.resultConsumed, false);

  const file = await invoke(runtime, tab, write('allowed.fixture.txt', 'ordinary-file'), '批准普通文件目标', 'session', 'always-ask-cached');
  assert.ok(!file.end?.isError);
  const redirection = await invoke(runtime, tab, bash(`printf '' > '${path}/kill'`), 'Bash 重定向不得借普通文件授权停止作业');
  assert.equal(redirection.end?.isError, true);
  assert.equal(isProcessAlive(external.pid), true);
  const denied = await invoke(runtime, tab, write(`${path}/kill`), '明确拒绝当次停止', 'deny');
  assert.deepEqual(denied.prompt.meta.scopes, ['once', 'deny']);
  assert.equal(isProcessAlive(external.pid), true);
  const stopped = await invoke(runtime, tab, write(`${path}/kill`), '只允许当次停止该作业', 'once');
  assert.deepEqual(stopped.prompt.meta.scopes, ['once', 'deny']);
  await until('已批准的目标进程未退出', () => !isProcessAlive(external.pid));
  assert.equal((await facade.inspectSessionJob(ref)).item.status, 'cancelled');
  assert.deepEqual(await fixture.launches(), [external.pid]);
  runtime.note('proc_job', { ref, outputSource: stream, sampledLine: 2, truncation: true, blockedRead: true,
    deniedStop: true, approvedStop: true, pid: external.pid });
}

async function servicePermissions(runtime) {
  const { facade } = runtime;
  const tab = 'proc-service';
  await runtime.addTab(tab);
  const fixture = await runtime.make('permissions-http', { service: true });
  const name = 's15-proc-http';
  const address = `proc://${name}`;
  await runtime.send(tab, '仅启动 HTTP 服务并保留租约', [bash(fixture.command, { name, ready: {
    log: '^S15_HTTP_READY$', timeout: 15,
  }, pty: false }), reply()]);
  const state = await runtime.observe(fixture);
  assert.equal(await httpInstance(state, fixture.marker), true);
  const rejected = [write(address, 'should-not-reach-service'), write(`${address}/mode`, 'persist'),
    bash(`printf persist > '${address}/mode'`),
    tool('eval', { language: 'js', title: '使用真实工具桥尝试模式变更', code: `print(await tool.write({path:${JSON.stringify(`${address}/mode`)},content:'persist'}))` }),
    tool('eval', { language: 'js', title: '直接写入禁止的服务输入', code: `await write(${JSON.stringify(address)},'should-not-reach-service')` }),
  ];
  for (const [index, step] of rejected.entries()) {
    const denied = await invoke(runtime, tab, step, `未准入副作用入口 ${index + 1}`);
    assert.ok(denied.end?.isError || /deny|disabled|denied|ROFS|not allowed|不支持|拒绝|失败|不允许/i.test(denied.output),
      `未明确拒绝入口 ${index + 1}`);
    assert.equal(await httpInstance(state, fixture.marker), true);
    assert.equal((await facade.getSessionState(tab)).services.heldLeases, 1);
  }
  const stopped = await invoke(runtime, tab, write(`${address}/kill`), '确认停止有共享影响的当前服务', 'once');
  assert.match(stopped.prompt.message, /影响所有使用者/);
  assert.ok(stopped.prompt.message.includes(name));
  assert.deepEqual(stopped.prompt.meta.scopes, ['once', 'deny']);
  await until('明确批准停止后服务 HTTP 仍可达', () => httpInstance(state, fixture.marker), alive => !alive);
  await until('明确批准停止后服务 PID 仍存活', () => !isProcessAlive(state.pid));
  assert.equal((await facade.getSessionState(tab)).services.heldLeases, 0);
  assert.deepEqual(await fixture.launches(), [state.pid]);
  runtime.note('proc_service', { pid: state.pid, marker: fixture.marker, rejected: rejected.length, approved: true });
}

async function replacementDuringApproval(runtime) {
  const { facade, provider } = runtime;
  const owner = 'proc-old-owner';
  const peer = 'proc-new-owner';
  const name = 'approval-replacement';
  const address = `proc://${name}/kill`;
  const args = { name, ready: { log: '^S15_HTTP_READY$', timeout: 15 }, pty: false };
  await runtime.addTab(owner);
  const old = await runtime.make('old-http', { service: true });
  await runtime.send(owner, '启动旧服务实例', [bash(old.command, args), reply()]);
  const oldState = await runtime.observe(old);
  assert.equal(await httpInstance(oldState, old.marker), true);
  const stop = runtime.send(owner, '请求停止旧实例，暂不批准', [write(address)]);
  const request = await until('未出现旧服务的单次停止审批', () => runtime.events.find(event =>
    event.kind === 'ui_request' && event.tabId === owner && event.request.meta?.approval));
  const original = (await runtime.control.request({ op: 'list', kind: 'proc' })).units.find(unit => unit.key === name);
  assert.ok(original);
  await runtime.control.request({ op: 'stop', unit: original.id, generation: original.generation, timeoutMs: 2_000 });
  await until('待审批的旧服务 PID 未退出', () => !isProcessAlive(oldState.pid));
  const fresh = await runtime.make('new-http', { service: true });
  facade.registerTab({ tabId: peer, cwd: runtime.tab(owner).cwd });
  await facade.initSession(peer, { provider: 'localtest', modelId: 'offline-chat', ephemeral: false });
  await runtime.send(peer, '在相同项目同名启动新实例', [bash(fresh.command, args), reply()]);
  const freshState = await runtime.observe(fresh);
  assert.equal(await httpInstance(freshState, fresh.marker), true);
  const listed = await runtime.control.request({ op: 'list', kind: 'proc' });
  const replacement = listed.units.find(unit => unit.key === name && ['running', 'ready'].includes(unit.state));
  runtime.note('daemon_instance_change', { before: { id: original.id, generation: original.generation, state: original.state },
    after: listed.units.map(({ id, generation, state }) => ({ id, generation, state })) });
  assert.ok(replacement && (original.id !== replacement.id || original.generation !== replacement.generation));
  provider.queue.push(reply());
  const once = request.request.meta.scopes.indexOf('once');
  assert.ok(once >= 0);
  assert.equal(facade.respondUi(request.requestId, { cancelled: false, value: request.request.options[once] }), true);
  assert.equal((await stop).completed, true);
  assert.equal(runtime.of(owner).findLast(event => event.type === 'tool_end' && event.toolName === 'write')?.isError, true);
  assert.equal(await httpInstance(freshState, fresh.marker), true, '旧实例批准不得影响同名新服务');
  await facade.closeTab(owner);
  assert.equal(await httpInstance(freshState, fresh.marker), true, '关闭旧所有者不应释放其他会话租约');
  await facade.closeTab(peer);
  await until('关闭新所有者后最后租约未释放', () => !isProcessAlive(freshState.pid));
  runtime.note('proc_replaced', { originalId: original.id, newId: replacement.id, originalPid: oldState.pid,
    newPid: freshState.pid, oldApprovalDenied: true });
}

async function disabledNamedLaunch(runtime) {
  const { provider } = runtime;
  const tab = 'no-launch';
  await runtime.addTab(tab);
  const fixture = await runtime.make('forbidden-http', { service: true });
  const result = await invoke(runtime, tab, bash(fixture.command, {
    name: 'disabled-http', ready: { log: '^S15_HTTP_READY$', timeout: 1 }, pty: false,
  }), '尝试在禁用命名服务的会话启动探针');
  const schema = provider.calls[0].tools.find(entry => entry.function.name === 'bash').function.parameters.properties;
  assert.ok(!schema.name && !schema.ready);
  assert.match(result.output, /disabled|unexpected|not allowed|不允许|已禁用|未授权/i);
  assert.deepEqual(await fixture.launches(), [], '禁用服务不可降级为普通命令');
  assert.deepEqual((await runtime.facade.getSessionState(tab)).services, { known: true, starting: 0, heldLeases: 0 });
  const ordinary = await invoke(runtime, tab, bash('printf \"S15_ORDINARY_ALLOWED\\\\n\"'), '禁用服务不影响普通 Bash');
  assert.ok(ordinary.output.includes('S15_ORDINARY_ALLOWED'));
  runtime.note('named_launch_disabled', { declarationHidden: true, starts: 0, ordinaryBash: true });
}

export const procCases = [
  ['proc:// 作业输出流分页、截断、拒绝与逐次停止', procPagesAndKill],
  ['proc:// 三入口拒绝服务输入与模式，明确审批后停服务', servicePermissions],
  ['proc:// 停止审批等待期间同名换实例，批准旧目标也不影响新服务', replacementDuringApproval],
  ['命名服务禁用不能退化为普通 Bash，普通命令仍可用', disabledNamedLaunch, {
    settings: { launch: { enabled: false, persist: false, ownerNotifications: false } },
  }],
];
