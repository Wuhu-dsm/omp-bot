import assert from 'node:assert/strict';
import { eventually, fixture, terminal, unitSummary } from './lease-probe-runtime.mjs';

export async function verifyLateOpen({ api, check, empty, runtime, session, stop, wire }) {
  await check('外部停止先于 open 回执交给会话，不登记僵尸租约', async result => {
    const s = session(result);
    const app = fixture(runtime, 'stop-before-receipt');
    const nativeReceipt = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const restore = fault(runtime.client, 'open', async (original, op, signal) => {
      const actual = await original(op, signal);
      if (op.key === app.name && op.replace) {
        nativeReceipt.resolve(actual.unit);
        await resume.promise;
      }
      return actual;
    });
    const launch = api.startService(s.tool, app.params);
    launch.catch(() => {});
    try {
      const state = await app.up();
      const opened = await Promise.race([nativeReceipt.promise, Bun.sleep(4_000)]);
      assert.ok(opened, '原生 daemon 未确认启动');
      assert.equal(opened.leases, 1);
      await stop(app.name);
      await app.down(state);
      await runtime.client.request({ op: 'ping' }); // 同连接经过栅栏，前面的 watch 终态已到达。
      result.terminalEvent = wire.find(frame => frame.step === 'unit' && frame.unit.id === opened.id && terminal(frame.unit));
      assert.ok(result.terminalEvent, '真实 watch 终态未到达');
      assert.equal(s.monitor.snapshot().starting, 1);
    } finally {
      resume.resolve();
      restore();
    }
    await launch;
    assert.deepEqual(s.monitor.snapshot(), empty, '陈旧 open 回执复活了已终止实例的租约');
  });
}

export async function verifyReconnect({ api, check, describe, empty, isHeld, ref, runtime, session, stop, wire }) {
  await check('真实 TCP 重连更换 lease：有所有者与无所有者', async result => {
    const cases = [session(result), session(result, { 'launch.ownerNotifications': true })];
    const services = [];
    for (const [i, s] of cases.entries()) {
      const app = fixture(runtime, `reconnect-${i}`);
      const before = await api.startService(s.tool, app.params);
      const state = await app.up();
      const pin = await runtime.control.open({ ...ref(app.name), awaitReady: false });
      assert.equal(pin.unit.id, before.daemon.id);
      assert.equal(pin.unit.leases, 2);
      services.push({ s, app, before, state, pin });
    }
    const cutAt = wire.length;
    runtime.relay.cut();
    result.releases = [];
    for (const { s, app, before, state, pin } of services) {
      const initial = wire.slice(0, cutAt).find(frame => frame.op === 'open' && frame.key === app.name && frame.lease);
      const retaken = await eventually('断线后未重新打开原单位', () => wire.slice(cutAt).find(frame =>
        frame.op === 'open' && frame.key === app.name && frame.lease));
      await eventually('重连成功后状态未恢复为已知', () => s.monitor.snapshot(), isHeld);
      assert.notEqual(retaken.conn, initial.conn);
      assert.notEqual(retaken.lease, initial.lease);
      assert.equal(retaken.unit.id, before.daemon.id);
      assert.equal(retaken.unit.generation, before.daemon.generation);
      assert.equal(retaken.created, false);
      assert.equal(retaken.unit.owner, before.daemon.owner ?? null);
      assert.equal(await app.reachable(state), true);
      await s.monitor.releaseSessionServiceLeases();
      assert.equal((await describe(app.name)).leases, 1, '释放时未使用重连返回的新 lease');
      assert.ok(wire.slice(cutAt).some(frame => frame.step === 'request' && frame.op === 'release' && frame.lease === retaken.lease));
      assert.equal(await app.reachable(state), true);
      await runtime.control.release(pin.lease);
      result.releases.push({ key: app.name, before: initial.lease, after: retaken.lease, instance: retaken.unit.id });
    }
  });

  await check('重连与显式 refresh 并发只保留一份新租约', async result => {
    const s = session(result);
    const app = fixture(runtime, 'reconnect-refresh-race');
    const launch = await api.startService(s.tool, app.params);
    const state = await app.up();
    const pin = await runtime.control.open({ ...ref(app.name), awaitReady: false });
    const reached = Promise.withResolvers();
    const resume = Promise.withResolvers();
    let retakeCalls = 0;
    const restore = fault(runtime.client, 'open', async (original, op, signal) => {
      if (op.key === app.name && !op.replace) {
        ++retakeCalls;
        reached.resolve(true);
        await resume.promise;
      }
      return original(op, signal);
    });
    const boundary = wire.length;
    let explicit;
    try {
      runtime.relay.cut();
      assert.equal(await Promise.race([reached.promise, Bun.sleep(4_000).then(() => false)]), true, '未到达重连 open');
      explicit = s.monitor.refresh();
      explicit.catch(() => {});
      await runtime.client.request({ op: 'ping' }); // 给并发 refresh 发出 describe 的机会。
    } finally {
      resume.resolve();
      restore();
    }
    await explicit;
    await eventually('重连复核未完成', () => s.monitor.snapshot(), isHeld);
    result.newOpens = wire.slice(boundary).filter(frame => frame.op === 'open' && frame.key === app.name && frame.lease);
    result.retakesAtClient = retakeCalls;
    result.beforeRelease = unitSummary(await describe(app.name));
    assert.equal(result.beforeRelease.id, launch.daemon.id);
    assert.equal(await app.reachable(state), true);
    await s.monitor.releaseSessionServiceLeases();
    result.afterRelease = unitSummary(await describe(app.name));
    await runtime.control.release(pin.lease);
    assert.equal(result.beforeRelease.leases, 2, '同一会话/实例重连时并发取得重复租约');
    assert.equal(result.afterRelease.leases, 1, '宿主释放后仍留有重复租约');
  });

  await check('真正重连时 describe 被 daemon 拒绝，状态未知', async result => {
    const s = session(result);
    const app = fixture(runtime, 'reconnect-missing');
    await api.startService(s.tool, app.params);
    const state = await app.up();
    const boundary = wire.length;
    runtime.relay.cut({ suspend: true });
    try {
      const unit = await describe(app.name);
      await stop(app.name);
      await app.down(state);
      // 同身份的已停止条目会继续被 describe；以新实例替换后只会正常丢弃旧租约。
      // 使用真正缺失的隔离作用域模拟查询故障，不改 SDK：在 A RPC 入口只改该次 describe 的目标。
      const restore = fault(runtime.client, 'request', (original, op, signal) => {
        if (op.op === 'describe' && op.unit?.key === app.name) {
          return original({ ...op, unit: { ...op.unit, key: `${app.name}-absent` } }, signal);
        }
        return original(op, signal);
      });
      try {
        runtime.relay.resume();
        result.rejected = await eventually('预期守护进程真实拒绝 describe', () => wire.slice(boundary).find(frame =>
          frame.op === 'describe' && frame.key === `${app.name}-absent` && frame.ok === false));
        await eventually('失败重连没有显露未知状态', () => s.monitor.snapshot(), value => !value.known);
        result.queryFault = '仅替换 A 的 describe 查询目标；拒绝来自实际守护进程';
        result.unit = unitSummary(unit);
      } finally {
        restore();
      }
    } finally {
      runtime.relay.resume();
    }
    await s.monitor.refresh();
    assert.deepEqual(s.monitor.snapshot(), empty);
  });

  await check('实际启动 + 注入 DaemonTimeoutError + describe 复核', async result => {
    const s = session(result);
    const app = fixture(runtime, 'rpc-timeout');
    const entered = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const { DaemonTimeoutError } = runtime.clientApi;
    let pin;
    let timedOut = false;
    const restoreOpen = fault(runtime.client, 'open', async (original, op, signal) => {
      const actual = await original(op, signal);
      if (op.key !== app.name || !op.replace) return actual;
      pin = await runtime.control.open({ ...ref(app.name), awaitReady: false });
      // 与原生 late-open 路径一致：丢弃迟到确认的租约，由 B 确保真实进程保留供复核。
      await runtime.client.release(actual.lease);
      timedOut = true;
      throw new DaemonTimeoutError('验收注入：已在守护进程成功启动，但未把 open 回执交给调用方');
    });
    const restoreRequest = fault(runtime.client, 'request', async (original, op, signal) => {
      if (timedOut && op.op === 'describe' && op.unit?.key === app.name) {
        entered.resolve(true);
        await resume.promise;
      }
      return original(op, signal);
    });
    const boundary = wire.length;
    const launch = api.startService(s.tool, app.params);
    const rejected = assert.rejects(launch, /start request timed out/i);
    rejected.catch(() => {});
    try {
      result.http = await app.up();
      assert.equal(await Promise.race([entered.promise, Bun.sleep(4_000).then(() => false)]), true,
        'DaemonTimeoutError 后未对真实单位请求 describe');
      result.pendingDescribe = s.monitor.snapshot();
      assert.equal(result.pendingDescribe.starting, 1, '复核前提前解除启动保护');
    } finally {
      resume.resolve();
      restoreOpen();
      restoreRequest();
    }
    await rejected;
    assert.ok(wire.slice(boundary).some(frame => frame.op === 'describe' && frame.key === app.name && frame.ok === true));
    result.timeout = '在真实 client.open 方法边界注入；不是实际传输超时';
    result.unit = unitSummary(await describe(app.name));
    result.after = s.monitor.snapshot();
    assert.equal(result.after.starting, 0);
    assert.ok(!result.after.known || result.after.heldLeases === 1, '活实例复核后给出了可空闲快照');
    assert.equal(await app.reachable(result.http), true);
    await runtime.control.release(pin.lease);
  });
}

function fault(target, method, inject) {
  const original = target[method];
  const bound = original.bind(target);
  target[method] = (...args) => inject(bound, ...args);
  return () => { delete target[method]; };
}
