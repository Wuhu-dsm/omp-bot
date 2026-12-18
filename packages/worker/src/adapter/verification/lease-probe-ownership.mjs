/** 非所有者通知场景：真正启动者身份不由项目内可复用的名字决定。 */
import assert from 'node:assert/strict';
import { eventually, fixture, graceMs, pidAlive, readyLog, unitSummary } from './lease-probe-runtime.mjs';

export async function verifyServiceOwnership({ api, check, describe, empty, isHeld, runtime, session, stop, wire }) {
  await check('外部重启不丢同实例租约，切持久后实际归还', async result => {
    const s = session(result);
    const app = fixture(runtime, 'externally-restarted');
    const { daemon } = await api.startService(s.tool, app.params);
    const before = await app.up();
    const offset = result.transitions.length;
    const boundary = wire.length;
    await runtime.control.request({ op: 'restart', unit: daemon.id });
    const restarting = await eventually('重启未观察到原代次的短暂终态', () => wire.slice(boundary).find(frame =>
      frame.step === 'unit' && frame.unit.id === daemon.id &&
      frame.unit.generation === daemon.generation && frame.unit.state === 'exited' &&
      frame.unit.exitReason === 'restarting'));
    assert.equal(restarting.unit.leases, 1);
    await eventually('未观察到新一代进程', app.state, state => state && state.pid !== before.pid);
    const replacement = await app.up();
    await s.monitor.refresh();
    const current = await describe(app.name);
    assert.equal(current.id, daemon.id);
    assert.notEqual(current.generation, daemon.generation);
    assert.ok(isHeld(s.monitor.snapshot()));
    assert.ok(result.transitions.slice(offset).every(s => !s.known || s.heldLeases === 1));
    await runtime.control.request({ op: 'mode', unit: current.id, mode: 'persist' });
    await eventually('改为持久模式后仍持有原租约', () => describe(app.name), unit => unit.leases === 0);
    await eventually('归还未反映在摘要', () => s.monitor.snapshot(), state => state.known && !state.heldLeases);
    assert.equal(await app.reachable(replacement), true);
    result.restarted = unitSummary(current);
    await stop(app.name);
  });

  await check('建连前取消不取得同名外部服务的租约，也不留未知行', async result => {
    const original = session(result);
    const other = session(result);
    const app = fixture(runtime, 'existing-foreign');
    await api.startService(original.tool, app.params);
    const state = await app.up();
    for (const name of [app.name, 'no-previous-unit']) {
      const boundary = wire.length;
      const controller = new AbortController();
      const start = api.startService(other.tool, { ...app.params, name }, controller.signal);
      controller.abort();
      await assert.rejects(start);
      assert.deepEqual(other.monitor.snapshot(), empty);
      assert.equal(wire.slice(boundary).some(f => f.key === name && f.op === 'open'), false);
    }
    assert.equal((await describe(app.name)).leases, 1);
    await original.monitor.releaseSessionServiceLeases();
    await app.down(state);
  });

  await check('打开在途真实断线后按启动实例恢复，不以裸名取得租约', async result => {
    const s = session(result);
    const app = fixture(runtime, 'open-lost-connection');
    const attempt = api.startService(s.tool, { ...app.params, ready: { log: readyLog, timeout: 20 } });
    const rejected = assert.rejects(attempt, /connection closed/i);
    rejected.catch(() => {});
    const state = await app.up();
    const unit = await describe(app.name);
    assert.equal(unit.leases, 1);
    runtime.relay.cut();
    await rejected;
    await eventually('断线后未重新取得启动实例', () => s.monitor.snapshot(), isHeld);
    await app.trigger('ready');
    assert.equal(await app.reachable(state), true);
    const after = await describe(app.name);
    assert.equal(after.id, unit.id);
    assert.equal(after.leases, 1);
    result.recovered = unitSummary(after);
    await s.monitor.releaseSessionServiceLeases();
    const released = await describe(app.name);
    assert.equal(released.leases, 0);
    // 真实断线发生在 starting，守护进程保留丢失连接的宽限。正常双客户端显式释放另验立即停止。
    const start = performance.now();
    await eventually('断线宽限期结束后实例仍存活', () => !pidAlive(state.pid), Boolean, graceMs + 5000);
    result.exitAfterDisconnectionMs = Math.round(performance.now() - start);
    assert.equal(await app.reachable(state), false);
  });
}
