import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertIsolated, bun, cleanup, eventually, fixture, graceMs, leaseFingerprint, readyLog, serveFixture, setup, terminal,
  unitSummary,
} from './lease-probe-runtime.mjs';
import { verifyLateOpen, verifyReconnect } from './lease-probe-transport.mjs';
import { verifyServiceOwnership } from './lease-probe-ownership.mjs';

// 运行：TEMP=D:/tmp TMP=D:/tmp C:/Users/Administrator/.bun/bin/bun.exe --no-env-file packages/worker/src/adapter/verification/lease-daemon-probe.mjs
const entry = process.argv[2];
if (entry === '--fixture') {
  assertIsolated();
  await serveFixture(...process.argv.slice(3));
} else if (entry === '__omp_worker_shell_process') {
  assertIsolated();
  const { runShellProcess } = await import('@oh-my-pi/pi-coding-agent/exec/shell-process-worker');
  await runShellProcess(process.argv.slice(3));
} else if (entry === '__omp_worker_daemon') {
  assertIsolated();
  const { startDaemonFromEnvironment } = await import('@oh-my-pi/pi-coding-agent/daemon/server');
  await startDaemonFromEnvironment();
} else if (entry === '--verify') {
  const root = process.argv[3];
  assert.match(root, /^D:[/\\]tmp[/\\]omp-lease-probe-[A-Za-z0-9]+$/i);
  await verify(root);
} else {
  assert.equal(entry, undefined, '未知专项入口');
  await supervise();
}

// Win32 会锁住已加载的 native DLL；仅由不导入 SDK 的父进程删除临时树。
async function supervise() {
  const output = fileURLToPath(new URL('../../../../../out/m2-s1.5/patch/lease-daemon.json', import.meta.url));
  await mkdir('D:/tmp', { recursive: true });
  const root = await mkdtemp('D:/tmp/omp-lease-probe-');
  let report;
  try {
    const child = Bun.spawn([bun, '--no-env-file', fileURLToPath(import.meta.url), '--verify', root],
      { cwd: root, env: { ...process.env }, stdin: 'ignore', stdout: 'inherit', stderr: 'inherit' });
    const exit = await child.exited;
    report = await Bun.file(path.join(root, 'report.json')).json();
    assert.equal(exit, report.passed ? 0 : 1);
  } finally {
    let removed = false;
    let removalError;
    try {
      await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      removed = true;
    } catch (error) {
      removalError = String(error);
    }
    if (report) {
      report.isolatedDirectoryRemoved = removed;
      if (removalError) report.cleanupErrors.push(removalError);
      report.passed &&= removed;
      await mkdir(path.dirname(output), { recursive: true });
      await Bun.write(output, JSON.stringify(report, null, 2) + '\n');
      console.log(JSON.stringify({ passed: report.passed, setupFailure: report.setupFailure,
        cleanupErrors: report.cleanupErrors, cases: report.cases.map(({ name, passed, error }) => ({ name, passed, error })) }, null, 2));
      if (!report.passed) process.exitCode = 1;
    }
  }
}

async function verify(root) {
  const runtime = { root };
  const wire = [];
  const report = { startedAt: new Date().toISOString(), bun: Bun.version, platform: process.platform,
    daemon: '独立锁定版原生守护进程，双客户端，真实回环 HTTP 子进程', wire, cases: [] };
  const empty = { known: true, starting: 0, heldLeases: 0 };
  const held = { ...empty, heldLeases: 1 };
  let api;
  let pkg;
  let BashTool;
  let toolWireSchema;
  let canonical;
  let mark = performance.now();
  try {
    await setup(runtime, wire);
    const { declareWorkerHostEntry } = await import('@oh-my-pi/pi-utils/worker-host');
    declareWorkerHostEntry();
    api = { ...(await import('@oh-my-pi/pi-coding-agent/launch/services')), ...(await import('../service-leases.ts')) };
    pkg = await import('@oh-my-pi/pi-coding-agent');
    ({ BashTool } = await import('@oh-my-pi/pi-coding-agent/tools/bash'));
    ({ toolWireSchema } = await import('@oh-my-pi/pi-ai/utils/schema'));
    const { LOCKED_OMP_VERSION } = await import('@omp-bot/protocol');
    assert.equal(pkg.VERSION, LOCKED_OMP_VERSION);
    report.sdk = pkg.VERSION;
    report.daemonPid = runtime.daemon.pid;
    canonical = await Promise.all(runtime.projects.map(runtime.clientApi.canonicalProjectDir));
    const transport = { api, check, describe, empty, isHeld, ref, runtime, session, stop, wire };

    await check('在途启动、冻结拒绝、快照无空窗', async result => {
      const s = session(result);
      const app = fixture(runtime, 'start-race');
      const blocked = fixture(runtime, 'start-rejected');
      assert.deepEqual(s.monitor.snapshot(), empty);
      const start = api.startService(s.tool, { ...app.params, ready: { log: readyLog, timeout: 8 } });
      start.catch(() => {});
      result.beforeFirstAwait = s.monitor.snapshot();
      try {
        const state = await app.up();
        const starting = s.monitor.snapshot();
        assert.deepEqual(starting, { ...empty, starting: 1 });
        assert.equal((await describe(app.name)).leases, 1);
        s.monitor.frozen = true;
        await s.monitor.refresh();
        assert.deepEqual(s.monitor.snapshot(), starting);
        await assert.rejects(api.startService(s.tool, blocked.params), /frozen/i);
        assert.equal(await blocked.state(), undefined);
        assert.equal(wire.some(frame => frame.op === 'open' && frame.key === blocked.name), false);
        s.monitor.frozen = false;
        result.http = state;
      } finally {
        await app.trigger('ready');
      }
      const launch = await start;
      assert.equal(launch.readyTimedOut, false);
      assert.ok(launch.daemon.readyAt);
      assert.deepEqual(s.monitor.snapshot(), held);
      assert.ok(result.transitions.length >= 2, '没有观测到启动和租约接续通知');
      assert.ok(result.transitions.every(({ known, starting, heldLeases }) => !known || starting + heldLeases !== 0),
        '在途归零早于租约入账');
      // 同时核对调用入口至第一处 await 的竞争窗口，而不只看守护进程已开始后的保护。
      assert.deepEqual(result.beforeFirstAwait, { ...empty, starting: 1 }, '启动入口同步保护缺失');
    });

    await check('显式释放与在途 ready 等待交错', async result => {
      const s = session(result);
      const app = fixture(runtime, 'close-race');
      const start = api.startService(s.tool, { ...app.params, ready: { log: readyLog, timeout: 8 } });
      start.catch(() => {});
      const state = await app.up();
      let closed = false;
      const closing = s.monitor.releaseSessionServiceLeases().then(() => { closed = true; });
      closing.catch(() => {});
      assert.equal(s.monitor.frozen, true);
      try {
        await runtime.control.request({ op: 'ping' });
        assert.equal(closed, false, '关闭未等在途启动移交租约');
        assert.equal(await app.reachable(state), true);
      } finally {
        await app.trigger('ready');
      }
      await start;
      await closing;
      assert.deepEqual(s.monitor.snapshot(), empty);
      await app.down(state);
    });

    await verifyLateOpen(transport);

    await check('真正就绪超时但 HTTP 服务仍活', async result => {
      const s = session(result);
      const app = fixture(runtime, 'ready-timeout');
      const launch = await api.startService(s.tool, { ...app.params, ready: { log: readyLog, timeout: 0.8 } });
      result.http = await app.up();
      result.unit = unitSummary(await describe(app.name));
      assert.equal(launch.readyTimedOut, true);
      assert.equal(launch.daemon.readyAt, undefined);
      assert.equal(result.unit.leases, 1);
      assert.deepEqual(s.monitor.snapshot(), held);
    });

    await check('同名替换与同名异项目不混用', async result => {
      const s = session(result);
      const old = fixture(runtime, 'same', 'same-old');
      const replacement = fixture(runtime, 'same', 'same-replacement');
      const other = fixture(runtime, 'same', 'same-other-project');
      const first = await api.startService(s.tool, old.params);
      const before = await old.up();
      const second = await api.startService(s.tool, replacement.params);
      const after = await replacement.up();
      await old.down(before);
      assert.notEqual(second.daemon.generation, first.daemon.generation);
      assert.deepEqual(s.monitor.snapshot(), held);
      assert.equal((await describe(old.name)).leases, 1);
      s.tool.cwd = runtime.projects[1];
      const third = await api.startService(s.tool, other.params);
      const independent = await other.up();
      assert.notEqual(third.daemon.id, second.daemon.id);
      assert.deepEqual(s.monitor.snapshot(), { ...held, heldLeases: 2 });
      await stop(other.name, 1);
      await other.down(independent);
      await eventually('异项目停止错误清除了替换后的租约', () => s.monitor.snapshot(), isHeld);
      assert.equal(await replacement.reachable(after), true);
      result.units = [first.daemon, second.daemon, third.daemon].map(unitSummary);
    });

    await check('无所有者时外部 stop、进程崩溃、切换 persist', async result => {
      const s = session(result);
      result.units = [];
      for (const action of ['stop', 'crash', 'persist']) {
        const app = fixture(runtime, `watch-${action}`);
        await api.startService(s.tool, app.params);
        const state = await app.up();
        assert.equal((await describe(app.name)).owner, undefined);
        assert.deepEqual(s.monitor.snapshot(), held);
        if (action === 'stop') await stop(app.name);
        if (action === 'crash') await app.trigger('crash');
        if (action === 'persist') await runtime.control.request({ op: 'mode', unit: ref(app.name), mode: 'persist' });
        // 不主动 refresh；只有真实 watch 事件能更新 A 快照。
        await eventually(`watch 未移除 ${action} 租约`, () => s.monitor.snapshot(), isEmpty);
        const final = await describe(app.name);
        if (action === 'persist') {
          assert.equal(final.policy.hold, 'persist');
          await s.monitor.releaseSessionServiceLeases();
          assert.equal(await app.reachable(state), true);
          await stop(app.name);
        } else {
          assert.ok(terminal(final));
          if (action === 'crash') assert.equal(final.exitCode, 37);
        }
        await app.down(state);
        result.units.push(unitSummary(final));
      }
      assert.deepEqual(s.notices, []);
      assert.ok(wire.some(frame => frame.op === 'watch' && frame.ok === true), 'A 未真实订阅 watch');
    });

    await check('显式 notify 覆盖关闭所有者通知', async result => {
      const s = session(result);
      const app = fixture(runtime, 'notify-override');
      const launch = await api.startService(s.tool, { ...app.params, notify: 'LEASE_PROBE_NOTIFICATION' });
      await app.up();
      assert.equal(launch.notifyArmed, true);
      assert.equal(launch.daemon.owner, s.tool.getSessionId());
      await app.trigger('notify');
      await eventually('显式订阅通知未到达', () => s.notices, records => records.some(row => row.lines?.includes('LEASE_PROBE_NOTIFICATION')));
      assert.deepEqual(s.monitor.snapshot(), held);
      result.notifications = s.notices;
    });

    await verifyReconnect(transport);
    await verifyServiceOwnership(transport);

    await check('两客户端按租约释放及最后一份立即停止', async result => {
      const s = session(result);
      const app = fixture(runtime, 'two-clients');
      const launch = await api.startService(s.tool, app.params);
      const state = await app.up();
      const extra = await runtime.control.open({ ...ref(app.name), awaitReady: false });
      assert.equal(extra.unit.id, launch.daemon.id);
      assert.equal(extra.unit.leases, 2);
      const aOpen = wire.find(frame => frame.op === 'open' && frame.key === app.name && frame.lease);
      assert.notEqual(aOpen.lease, leaseFingerprint(extra.lease));
      await runtime.control.release(extra.lease);
      assert.equal((await describe(app.name)).leases, 1);
      assert.equal(await app.reachable(state), true);
      const leaseB = await runtime.control.open({ ...ref(app.name), awaitReady: false });
      const releaseAt = wire.length;
      await s.monitor.releaseSessionServiceLeases();
      assert.ok(wire.slice(releaseAt).some(frame => frame.step === 'request' && frame.op === 'release' && frame.lease === aOpen.lease));
      assert.equal((await describe(app.name)).leases, 1);
      assert.equal(await app.reachable(state), true);
      const last = performance.now();
      await runtime.control.release(leaseB.lease);
      await app.down(state);
      const final = await eventually('最后一份释放后守护进程未发布退出终态', () => describe(app.name), terminal);
      result.elapsedMs = Math.round(performance.now() - last);
      result.graceMs = graceMs;
      result.final = unitSummary(final);
      assert.ok(result.elapsedMs < graceMs / 3, '最后显式释放不应等待断线宽限期');
      assert.equal(final.exitReason, 'idle');
    });

    await check('同连接的两个会话按租约隔离；旧 detach 不释放', async result => {
      const s = session(result);
      const other = session(result);
      const a = fixture(runtime, 'detach-a');
      const b = fixture(runtime, 'detach-b');
      await api.startService(s.tool, a.params);
      await api.startService(other.tool, b.params);
      const aState = await a.up();
      const bState = await b.up();
      const boundary = wire.length;
      s.dispose(); // 触发 SDK 自己登记的 detach，不等同于显式按会话释放。
      assert.equal((await describe(a.name)).leases, 1);
      assert.equal(await a.reachable(aState), true);
      assert.equal(wire.slice(boundary).some(frame => frame.op === 'release'), false);
      await s.monitor.releaseSessionServiceLeases();
      await a.down(aState);
      assert.deepEqual(other.monitor.snapshot(), held);
      assert.equal((await describe(b.name)).leases, 1);
      assert.equal(await b.reachable(bState), true);
      const last = performance.now();
      await other.monitor.releaseSessionServiceLeases();
      await b.down(bState);
      result.lastExplicitHostReleaseMs = Math.round(performance.now() - last);
      assert.ok(result.lastExplicitHostReleaseMs < graceMs / 3);
    });

    await check('关闭 launch 时原生 Bash 命名拒绝不退化', async result => {
      const s = session(result, { 'launch.enabled': false });
      const app = fixture(runtime, 'disabled');
      const bash = new BashTool(s.tool);
      assert.equal('name' in toolWireSchema(bash).properties, false);
      await assert.rejects(bash.execute('disabled-named', app.params), /Service launch is disabled/);
      assert.equal(wire.some(frame => frame.op === 'open' && frame.key === app.name), false);
      assert.equal(await app.state(), undefined);
      const plain = await bash.execute('ordinary-bash', { command: "printf '%s' LEASE_PROBE_PLAIN", timeout: 2 });
      assert.notEqual(plain.isError, true);
      assert.ok(plain.content.some(block => block.type === 'text' && block.text.includes('LEASE_PROBE_PLAIN')));
      assert.deepEqual(s.monitor.snapshot(), empty);
    });
  } catch (error) {
    report.setupFailure = String(error?.stack ?? error);
  } finally {
    report.cleanupErrors = (await cleanup(runtime)).map(error => String(error?.stack ?? error));
    report.passed = !report.setupFailure && !report.cleanupErrors.length && report.cases.every(row => row.passed);
    await Bun.write(path.join(root, 'report.json'), JSON.stringify(report));
    if (!report.passed) process.exitCode = 1;
  }

  function isHeld(value) { return value.known && value.starting === 0 && value.heldLeases === 1; }
  function isEmpty(value) { return value.known && value.starting === 0 && value.heldLeases === 0; }
  function ref(key, index = 0) { return { kind: 'proc', scope: { kind: 'project', dir: canonical[index] }, key }; }
  async function describe(key, index = 0) { return (await runtime.control.request({ op: 'describe', unit: ref(key, index) })).unit; }
  async function stop(key, index = 0) {
    const unit = await describe(key, index);
    return runtime.control.request({ op: 'stop', unit: unit.id, generation: unit.generation, timeoutMs: 2_000 });
  }

  function session(result, overrides = {}) {
    const disposal = new Set();
    const agentSession = {};
    const id = crypto.randomUUID();
    const notices = [];
    const tool = {
      cwd: runtime.projects[0], hasUI: false, backgroundLifecycle: 'externalHost',
      settings: pkg.Settings.isolated({ 'launch.ownerNotifications': false, 'launch.persist': false, ...overrides }),
      getAgentSession: () => agentSession,
      getSessionId: () => id,
      getSessionFile: () => null,
      registerDisposeCallback: callback => { disposal.add(callback); },
      queueLaunchCompletion: event => { notices.push({ completion: event.unit.state }); },
      queueServiceNotify: event => { notices.push({ lines: event.lines }); },
    };
    const monitor = new api.SessionServiceLeases(agentSession, () => {
      result.transitions.push({ ms: Math.round(performance.now() - mark), session: result.sessions.indexOf(record), ...monitor.snapshot() });
    });
    const record = { tool, monitor, notices, dispose() { for (const cb of disposal) cb(); disposal.clear(); } };
    result.sessions.push(record);
    return record;
  }

  async function check(name, run) {
    const result = { name, transitions: [], sessions: [] };
    mark = performance.now();
    try {
      await run(result);
      result.passed = true;
    } catch (error) {
      result.passed = false;
      result.error = String(error?.stack ?? error);
    } finally {
      try {
        for (const s of result.sessions) {
          await s.monitor.releaseSessionServiceLeases();
          s.dispose();
        }
      } catch (error) {
        result.passed = false;
        result.cleanupError = String(error?.stack ?? error);
      } finally {
        // 证据覆盖 teardown 之前的视图。扫描到无关条目绝不停止；这里的 daemon 从新建私有目录启动。
        const { units } = await runtime.control.request({ op: 'list', kind: 'proc' });
        for (const unit of units) {
          if (terminal(unit) || !canonical.includes(unit.scope.dir)) continue;
          await runtime.control.request({ op: 'stop', unit: unit.id, generation: unit.generation, timeoutMs: 2_000 });
        }
        delete result.sessions;
        report.cases.push(result);
      }
    }
  }
}
