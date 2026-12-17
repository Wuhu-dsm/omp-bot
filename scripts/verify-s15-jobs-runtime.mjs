/** 编译态验收公共夹具：真实宿主门面、隔离守护进程、可控供应商与脱敏证据。 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createHostControlFacade, forceKillProcessTree, isProcessAlive } from '@omp-bot/host-core';
import { offlineProvider } from '../apps/desktop/e2e/provider.mjs';
import { assertExecutable, assertScratch, lockedOmpVersion, samePath, tempBase } from './verification-platform.mjs';
import { verificationEnv } from './verify-s15-environment.mjs';
import { bun, makeFixture } from './verify-s15-jobs-fixture.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const scratchPrefix = 'omp-bot-jobs-';
const loopback = '127.0.0.1';
const freshModel = { provider: 'localtest', modelId: 'offline-chat', ephemeral: false };
export { isProcessAlive, forceKillProcessTree };
export const bash = (command, opts = {}) => ({ tool: 'bash', args: { command, ...opts } });
export const tool = (name, args = {}) => ({ tool: name, args });
export const reply = (parts = ['本轮验收完成']) => ({ parts });
export const requestHasText = (request, text) => request.messages.some(message =>
  message.role !== 'system' && JSON.stringify(message.content).includes(text));
export const toolOutput = (request, id) => request.messages.find(message =>
  message.role === 'tool' && message.tool_call_id === `call_${id}`)?.content ?? '';

/** 仅用于有边界的外部见证；不会向模型或运行中的 Worker 投递保活命令。 */
export async function until(label, observe, accept = Boolean, ms = 10_000) {
  const end = performance.now() + ms;
  let current;
  do {
    current = await observe();
    if (accept(current)) return current;
    await Bun.sleep(30);
  } while (performance.now() < end);
  assert.fail(`${label}；末次观测：${JSON.stringify(current)}`);
}

/** 只向与当前运行 token、PID 同时匹配的隔离 daemon 发 IPC。 */
async function daemonSocket(port, token, child, cwd, executable) {
  const socket = createConnection({ host: loopback, port });
  const lines = createInterface({ input: socket, crlfDelay: Infinity });
  const iterator = lines[Symbol.asyncIterator]();
  socket.setTimeout(5_000, () => socket.destroy(new Error('隔离 daemon 控制端超时')));
  try {
    await once(socket, 'connect');
    socket.write(`${JSON.stringify({ v: 1, token, client: { pid: process.pid, build: lockedOmpVersion, exe: [executable], project: cwd } })}\n`);
    const { value } = await iterator.next();
    const welcome = JSON.parse(value);
    if (!welcome.daemon) throw new Error(`隔离 daemon 拒绝握手：${welcome.error ?? '未知回执'}`);
    assert.equal(welcome.daemon.pid, child.pid, '禁止借用其他守护进程');
    assert.ok(welcome.daemon.build === lockedOmpVersion || welcome.daemon.build.startsWith(`${lockedOmpVersion}+`));
    socket.setTimeout(0);
    return {
      async request(op) {
        const id = crypto.randomUUID();
        socket.setTimeout(5_000);
        try {
          socket.write(`${JSON.stringify({ id, ...op })}\n`);
          const response = JSON.parse((await iterator.next()).value);
          assert.equal(response.id, id);
          assert.equal(response.ok, true, response.error?.message);
          return response.result;
        } finally {
          socket.setTimeout(0);
        }
      },
      close() { lines.close(); socket.destroy(); },
    };
  } catch (error) {
    lines.close();
    socket.destroy();
    throw error;
  }
}

/** 在独立回环地址上运行候选 Worker 的真实 daemon 入口。 */
async function launchDaemon(runtime, executable, cwd) {
  const reservation = createServer().listen(0, loopback);
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  process.env.OMP_DAEMON_TCP = `${loopback}:${port}`;
  const stderr = Bun.file(join(runtime.root, 'daemon.stderr'));
  const token = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
  await mkdir(process.env.OMP_DAEMON_DIR, { mode: 0o700 });
  await writeFile(join(process.env.OMP_DAEMON_DIR, 'token'), token, { mode: 0o600, flag: 'wx' });
  const child = Bun.spawn([executable, '__omp_worker_daemon'], {
    cwd, env: { ...process.env }, stdin: 'ignore', stdout: 'ignore', stderr, windowsHide: true,
  });
  runtime.daemon = child;
  runtime.control = await until('候选 Worker 的隔离 daemon 未启动', async () => {
    if (child.exitCode !== null) throw new Error(`隔离 daemon 退出：${child.exitCode}\n${await stderr.text()}`);
    try {
      return await daemonSocket(port, token, child, cwd, executable);
    } catch (error) {
      if (error.code === 'ECONNREFUSED') return null;
      throw error;
    }
  });
  runtime.note('daemon_ready', { pid: child.pid, sdk: lockedOmpVersion });
}

function replaceEnvironment(env) {
  for (const name of Object.keys(process.env)) delete process.env[name];
  Object.assign(process.env, env);
}

/** 调度一次 UI 会话；Worker 握手必须具备 S1.5 的全部控制能力。 */
export async function setup(runtime, executable, { host = {}, settings = {} } = {}) {
  const target = `${process.platform}-${process.arch}`;
  assert.ok(['win32-x64', 'darwin-arm64', 'darwin-x64'].includes(target), `不支持的验收平台：${target}`);
  assert.ok(process.versions.bun && samePath(process.execPath, bun), '验收须由同一 Bun 执行');
  const interpreter = assertExecutable(process.env.OMP_S15_PYTHON);
  runtime.root = await mkdtemp(join(tempBase, scratchPrefix));
  const root = assertScratch(runtime.root, scratchPrefix);
  const env = await verificationEnv(root);
  const { PI_CODING_AGENT_DIR: agentDir, PI_NATIVES_DIR: nativesDir } = env;
  const controlCwd = join(root, 'control');
  await mkdir(controlCwd);
  // 门面创建的 Worker 读取当前进程环境；清理完本场进程后恢复外层驱动环境。
  const outerEnv = { ...process.env };
  runtime.restoreEnvironment = () => replaceEnvironment(outerEnv);
  replaceEnvironment(env);
  runtime.provider = await offlineProvider(agentDir);
  await Bun.write(join(agentDir, 'config.yml'), JSON.stringify({
    retry: { enabled: false }, skills: { enabled: false }, rules: { enabled: false },
    launch: { enabled: true, persist: false, ownerNotifications: false },
    ...settings,
    python: { ...settings.python, interpreter }, eval: { ...settings.eval, autoProvision: false },
  }));
  await launchDaemon(runtime, executable, controlCwd);
  const facade = createHostControlFacade({ requireS15: true, workerExecutable: executable,
    agentDir, nativesDir, tempDir: root, ...host });
  runtime.facade = facade;
  runtime.unsub = facade.subscribe(event => {
    runtime.events.push(event);
    if (event.kind === 'tab_status') {
      if (event.tab.pid) runtime.workerPids.add(event.tab.pid);
      runtime.note('tab', { id: event.tabId, epoch: event.tab.runtimeEpoch, status: event.tab.status, pid: event.tab.pid });
    } else if (event.kind === 'session_event') {
      const { type, jobs, services, settlement, toolCallId, toolName, isError, payload } = event.event;
      if (jobs || services || settlement || ['agent_start', 'agent_pause', 'agent_end', 'tool_start', 'tool_end'].includes(type)) {
        runtime.note(type, { tab: event.tabId, epoch: event.runtimeEpoch, jobs, services, toolCallId, toolName, isError,
          exitCode: type === 'tool_end' ? payload?.exitCode : undefined,
          settlement: settlement && { anchorId: settlement.anchorId, outcome: settlement.outcome } });
      }
    } else if (event.kind === 'tab_crashed') {
      runtime.note('crash', { tab: event.tabId, epoch: event.runtimeEpoch, exitCode: event.exitCode });
    }
  });
  return runtime;
}

/** 收集每个场景实际状态，失败也保留断言与已发生的事件。 */
export function newRuntime(evidence) {
  const t0 = performance.now();
  const runtime = { events: [], fixtures: [], workerPids: new Set(), pending: new Set(), gates: new Set(),
    note: (event, data) => evidence.events.push({ t: Math.round(performance.now() - t0), event, ...data }) };
  runtime.tab = id => runtime.facade.listTabs().find(tab => tab.tabId === id);
  runtime.of = id => runtime.events.filter(event => event.tabId === id && event.kind === 'session_event').map(row => row.event);
  runtime.ref = (id, job) => ({ ...job.ref, tabId: id, runtimeEpoch: runtime.tab(id).runtimeEpoch });
  runtime.make = async (id, config) => {
    const fixture = await makeFixture(runtime.root, id, config);
    runtime.fixtures.push(fixture);
    return fixture;
  };
  runtime.observe = async (fixture) => {
    const state = await until(`${fixture.label} 未实际启动`, fixture.state);
    assert.deepEqual(await fixture.launches(), [state.pid], `${fixture.label} 命令不应重复启动`);
    runtime.note('probe_started', { label: fixture.label, pid: state.pid });
    return state;
  };
  runtime.addTab = async (id, { init = true, ...params } = {}) => {
    const cwd = join(runtime.root, id);
    await mkdir(cwd);
    runtime.facade.registerTab({ tabId: id, cwd });
    if (!init) return runtime.facade.activateTab(id);
    const state = await runtime.facade.initSession(id, { ...freshModel, ...params });
    assert.equal(state.initialized, true);
    const sessionPath = relative(join(runtime.root, 'agent'), state.sessionFile);
    assert.ok(sessionPath && sessionPath !== '..' && !sessionPath.startsWith(`..${sep}`) && !isAbsolute(sessionPath),
      '会话文件必须留在当前隔离配置目录内');
    assert.equal(state.jobs?.known, true);
    assert.equal(state.services?.known, true);
    runtime.note('init', { tab: id, instance: state.sessionInstanceId, jobs: state.jobs, services: state.services });
    return state;
  };
  runtime.send = (tab, message, steps = [], params = {}) => {
    runtime.provider.queue.push(...steps);
    const pending = runtime.facade.sendPrompt(tab, { message, startedAt: Date.now(), ...params });
    runtime.pending.add(pending);
    void pending.then(() => runtime.pending.delete(pending), () => runtime.pending.delete(pending));
    return pending;
  };
  runtime.gate = () => {
    const { promise, resolve } = Promise.withResolvers();
    runtime.gates.add(resolve);
    return { promise, release() { runtime.gates.delete(resolve); resolve(); } };
  };
  runtime.requests = (count, label) => until(label, () => runtime.provider.calls.length, calls => calls >= count);
  return runtime;
}

/** 先证明生产清理，再回收验收自己的临时目录并恢复外层环境。 */
export async function cleanup(runtime) {
  try {
    return await cleanupProcesses(runtime);
  } finally {
    try {
      if (runtime.root) await rm(runtime.root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
    } finally {
      runtime.restoreEnvironment?.();
    }
  }
}

async function cleanupProcesses(runtime) {
  const errors = [];
  for (const resolve of runtime.gates) resolve();
  for (const tab of runtime.facade?.listTabs() ?? []) {
    try { await runtime.facade.abortSession(tab.tabId); } catch { /* 崩溃或已关闭无可中止请求。 */ }
  }
  try { await runtime.facade?.dispose(); } catch (error) { errors.push(error); }
  await Promise.allSettled(runtime.pending);
  runtime.unsub?.();
  runtime.provider?.close();
  for (const fixture of runtime.fixtures) {
    for (const pid of await fixture.launches()) {
      if (!isProcessAlive(pid)) continue;
      errors.push(new Error(`验收进程残留：${fixture.label} PID ${pid}`));
      await forceKillProcessTree(pid);
    }
  }
  for (const pid of runtime.workerPids) {
    if (!isProcessAlive(pid)) continue;
    errors.push(new Error(`候选 Worker 残留：PID ${pid}`));
    await forceKillProcessTree(pid);
  }
  if (runtime.daemon) {
    try {
      if (runtime.daemon.exitCode === null) {
        assert.ok(runtime.control, '隔离 daemon 未完成身份验证');
        await runtime.control.request({ op: 'shutdown' });
        await until('隔离 daemon 未正常退出', () => runtime.daemon.exitCode, code => code !== null, 5_000);
      }
      assert.equal(runtime.daemon.exitCode, 0);
    } catch (error) {
      errors.push(error);
      await forceKillProcessTree(runtime.daemon.pid);
      await runtime.daemon.exited;
    } finally {
      runtime.control?.close();
    }
  }
  runtime.note('cleanup', { fixtureCount: runtime.fixtures.length, workerCount: runtime.workerPids.size,
    daemonExit: runtime.daemon?.exitCode, errors: errors.length });
  return errors;
}

/** 执行相互隔离的场景，逐个输出真实结果，报告不保存供应商完整请求。 */
export async function runCases(executable, mode, cases) {
  const candidateHash = new Bun.CryptoHasher('sha256');
  for await (const chunk of Bun.file(executable).stream()) candidateHash.update(chunk);
  const report = { mode, bun: Bun.version, candidate: { name: basename(dirname(executable)), sha256: candidateHash.digest('hex') },
    startedAt: new Date().toISOString(), cases: [] };
  const file = join(repo, 'out', 'm2-s1.5', 'unit-d', `jobs-${mode}.json`);
  await mkdir(dirname(file), { recursive: true });
  for (const [name, execute, options] of cases) {
    const evidence = { name, events: [] };
    report.cases.push(evidence);
    const runtime = newRuntime(evidence);
    console.log(`开始 ${name}`);
    try {
      await setup(runtime, executable, options);
      await execute(runtime);
      assert.equal(runtime.provider.queue.length, 0, '存在未用的供应商步骤');
      evidence.passed = true;
    } catch (error) {
      evidence.passed = false;
      evidence.error = error.stack;
      console.error(error);
    } finally {
      evidence.providerCalls = runtime.provider?.calls.length ?? 0;
      evidence.titleCalls = runtime.provider?.titleCalls.length ?? 0;
      try {
        evidence.cleanupErrors = (await cleanup(runtime)).map(error => error.message);
      } catch (error) {
        evidence.cleanupErrors = [error.stack];
      }
      if (evidence.cleanupErrors.length) {
        evidence.passed = false;
        console.error(evidence.cleanupErrors);
      }
      await Bun.write(file, `${JSON.stringify(report, null, 2)}\n`);
    }
    console.log(`${evidence.passed ? '通过' : '失败'} ${name}`);
  }
  if (report.cases.some(row => !row.passed)) process.exitCode = 1;
}
