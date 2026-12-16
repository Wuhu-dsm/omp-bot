/** 对接真实守护进程的第二条控制连接。验收只保留 PID、代次变化及计数，不保存租约。 */
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { httpInstance } from './verify-s15-jobs-fixture.mjs';
import { bash, isProcessAlive, reply, runCases, until } from './verify-s15-jobs-runtime.mjs';

const tab = 'service';
const name = 'shared-server';
const empty = { known: true, heldLeases: 0, starting: 0 };
const held = { ...empty, heldLeases: 1 };

async function start(runtime, label) {
  const probe = await runtime.make(label, { service: true });
  const before = runtime.events.length;
  const started = await runtime.send(tab, '在本地启动回环服务', [
    bash(probe.command, { name, pty: false, ready: { log: '^S15_HTTP_READY$', timeout: 10 } }), reply(),
  ]);
  assert.ok(started.completed);
  const transitions = runtime.events.slice(before).flatMap(e => e.event?.services ? [e.event.services] : []);
  assert.equal(transitions[0].starting, 1);
  assert.deepEqual(transitions.at(-1), held);
  assert.ok(transitions.every(s => !s.known || s.starting + s.heldLeases > 0));
  const state = await runtime.observe(probe);
  const { units } = await runtime.control.request({ op: 'list', kind: 'proc' });
  const unit = units.find(row => row.key === name);
  assert.equal(unit.leases, 1);
  assert.equal(unit.owner, undefined);
  assert.equal(await httpInstance(state, probe.marker), true);
  return { unit, probe, state };
}

async function shared(runtime) {
  const { facade, control } = runtime;
  await runtime.addTab(tab);
  const { unit, state, probe } = await start(runtime, 'shared');
  const extra = await control.request({ op: 'open', kind: 'proc', scope: unit.scope, key: name, awaitReady: false });
  assert.equal(extra.unit.id, unit.id);
  assert.equal(extra.unit.leases, 2);
  const closedAt = performance.now();
  await facade.closeTab(tab);
  assert.equal((await control.request({ op: 'describe', unit: unit.id })).unit.leases, 1);
  assert.equal(await httpInstance(state, probe.marker), true);
  const lastRelease = performance.now();
  await control.request({ op: 'release', lease: extra.lease });
  await until('最后的显式租约释放后非持久实例仍活着', () => !isProcessAlive(state.pid), Boolean, 5_000);
  assert.ok(performance.now() - closedAt < 5000, '不得依赖断线宽限期');
  runtime.note('shared_lease', { leases: [2, 1, 0], stopMs: Math.round(performance.now() - lastRelease) });
}

async function replaceAndPersist(runtime) {
  const { facade, control, provider } = runtime;
  await runtime.addTab(tab);
  const first = await start(runtime, 'first');
  const second = await start(runtime, 'second');
  assert.notEqual(first.unit.generation, second.unit.generation);
  await until('替换后旧进程仍存在', () => !isProcessAlive(first.state.pid));
  await assert.rejects(facade.sleepTab(tab), { code: 'TAB_BUSY' });
  await control.request({ op: 'mode', unit: second.unit.id, mode: 'persist' });
  await until('未收到服务切为独立持久化的通知', () => runtime.of(tab).findLast(e => e.services)?.services,
    s => s?.known && !s.heldLeases && !s.starting);
  assert.deepEqual((await facade.getSessionState(tab)).services, empty);
  await facade.sleepTab(tab);
  assert.equal(await httpInstance(second.state, second.probe.marker), true);
  assert.equal(provider.calls.length, 4);
  await control.request({ op: 'stop', unit: second.unit.id, generation: second.unit.generation, timeoutMs: 3000 });
  await until('持久实例未按显式指令退出', () => !isProcessAlive(second.state.pid));
  runtime.note('persist', { sameName: true, externalStop: true, retainedAfterSleep: true });
}

async function externalStop(runtime) {
  await runtime.addTab(tab);
  const { unit, state } = await start(runtime, 'external');
  await runtime.control.request({ op: 'stop', unit: unit.id, generation: unit.generation, timeoutMs: 3000 });
  await until('外部停止的通知未释放保护', () => runtime.of(tab).findLast(e => e.services)?.services,
    s => s?.known && !s.heldLeases && !s.starting);
  await until('外部停止后进程仍存在', () => !isProcessAlive(state.pid));
  await runtime.facade.sleepTab(tab);
  assert.equal(runtime.provider.calls.length, 2);
  assert.equal(runtime.tab(tab).status, 'asleep');
}

await runCases(resolve(process.argv[2]), 'services', [
  ['关闭一个 Worker 不影响另一客户端，最后归还立即退出', shared],
  ['替换同名服务，外部切持久后允许休眠但不杀服务', replaceAndPersist],
  ['所有者通知关闭时外部停止不唤醒模型', externalStop],
]);
