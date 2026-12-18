import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rename, unlink } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const bun = process.execPath.replaceAll('\\', '/');
const host = '127.0.0.1';

/** 为租约探针创建位于系统临时目录下的真实隔离目录，兼容 Windows 与 macOS。 */
export async function createLeaseProbeRoot() {
  const base = tmpdir();
  await mkdir(base, { recursive: true });
  return mkdtemp(path.join(await realpath(base), 'omp-lease-probe-'));
}

/** 校验租约探针根目录为临时目录直属的随机隔离目录，避免误触真实工作区。 */
export function assertLeaseProbeRoot(root) {
  assert.ok(typeof root === 'string' && path.isAbsolute(root), '隔离根目录必须是绝对路径');
  assert.match(path.basename(root), /^omp-lease-probe-[A-Za-z0-9_-]+$/);
}
const entry = fileURLToPath(new URL('./lease-daemon-probe.mjs', import.meta.url));
export const readyLog = '^LEASE_PROBE_READY$';
export const graceMs = 15_000;
export const terminal = unit => unit?.state === 'exited' || unit?.state === 'failed';
export const leaseFingerprint = lease => createHash('sha256').update(lease).digest('hex').slice(0, 16);

export async function eventually(label, observe, accept = Boolean, ms = 5_000) {
  const deadline = performance.now() + ms;
  let latest;
  do {
    latest = await observe();
    if (accept(latest)) return latest;
    await Bun.sleep(20);
  } while (performance.now() < deadline);
  assert.fail(`${label}；最后观测：${JSON.stringify(latest)}`);
}

export const pidAlive = pid => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
};

export function unitSummary(unit) {
  return unit && {
    id: unit.id, key: unit.key, generation: unit.generation, state: unit.state,
    hold: unit.policy.hold, leases: unit.leases, owner: unit.owner ?? null,
    pids: unit.pids, exitCode: unit.exitCode, exitReason: unit.exitReason,
  };
}

const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, host, () => {
    server.off('error', reject);
    resolve(server.address().port);
  });
});
const close = server => new Promise((resolve, reject) => {
  server.close(error => error ? reject(error) : resolve());
});

// 回环代理分析 NDJSON，不伪造响应。只切断 A 客户端传输，B 直连原守护进程。
async function relayTo(port, trace) {
  let suspended = false;
  let serial = 0;
  const links = new Set();
  const traceAt = performance.now();
  const record = entry => trace.push({ ms: Math.round(performance.now() - traceAt), ...entry });
  const server = createServer(inbound => {
    const conn = ++serial;
    const pending = new Map();
    let upstream;
    const link = { close: terminate, connect };
    links.add(link);
    inbound.on('error', terminate);
    inbound.on('close', terminate);
    record({ conn, step: 'connect' });
    if (!suspended) connect();

    function terminate() {
      if (!links.delete(link)) return;
      inbound.destroy();
      upstream?.destroy();
      record({ conn, step: 'disconnect' });
    }
    function connect() {
      if (!links.has(link) || upstream) return;
      upstream = createConnection({ host, port });
      upstream.on('error', terminate);
      upstream.on('close', terminate);
      scan(inbound, frame => {
        if (frame.op === undefined) return; // 握手令牌不进入证据。
        const key = frame.key ?? (typeof frame.unit === 'string' ? frame.unit : frame.unit?.key);
        pending.set(frame.id, { op: frame.op, key });
        record({ conn, step: 'request', op: frame.op, key, replace: frame.replace,
          lease: frame.op === 'release' ? leaseFingerprint(frame.lease) : undefined });
      });
      scan(upstream, frame => {
        if (frame.ev === 'unit' && frame.unit.kind === 'proc') {
          record({ conn, step: 'unit', unit: unitSummary(frame.unit), removed: frame.removed });
          return;
        }
        const req = pending.get(frame.id);
        if (!req) return;
        pending.delete(frame.id);
        const result = frame.result;
        record({ conn, step: 'response', ...req, ok: frame.ok,
          lease: result?.lease ? leaseFingerprint(result.lease) : undefined,
          unit: unitSummary(result?.unit), created: result?.created });
      });
      inbound.pipe(upstream);
      upstream.pipe(inbound);
    }
  });
  const relayPort = await listen(server);
  return {
    port: relayPort,
    cut({ suspend = false } = {}) {
      suspended = suspend;
      for (const link of links) link.close();
    },
    resume() {
      suspended = false;
      for (const link of links) link.connect();
    },
    close() {
      for (const link of links) link.close();
      return close(server);
    },
  };
}

function scan(socket, visit) {
  let buffer = '';
  socket.setEncoding('utf8');
  socket.on('data', chunk => {
    buffer += chunk;
    for (let end; (end = buffer.indexOf('\n')) !== -1;) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      visit(JSON.parse(line));
    }
  });
}

export function assertIsolated() {
  const root = process.env.OMP_LEASE_PROBE_ROOT;
  assertLeaseProbeRoot(root);
  assert.equal(process.env.OMP_DAEMON_DIR, path.join(root, 'daemon'));
  assert.equal(process.env.PI_CODING_AGENT_DIR, path.join(root, 'agent'));
  assert.equal(process.env.HOME, path.join(root, 'home'));
  assert.match(process.env.OMP_DAEMON_TCP ?? '', /^127\.0\.0\.1:\d+$/);
}

export async function setup(runtime, trace) {
  assert.equal(Bun.version, '1.4.5');
  assert.ok(['win32-x64', 'darwin-arm64', 'darwin-x64'].includes(`${process.platform}-${process.arch}`));
  const root = runtime.root;
  assertLeaseProbeRoot(root);
  const tmp = path.dirname(root);
  const home = path.join(root, 'home');
  const agentDir = path.join(root, 'agent');
  runtime.projects = [path.join(root, 'work-a'), path.join(root, 'work-b')];
  await Promise.all([home, agentDir, ...runtime.projects].map(dir => mkdir(dir, { recursive: true })));
  // 在第一次加载 SDK 前隔离目录与工作区，子进程同样不得扫描调用者的配置或 .env。
  for (const name of Object.keys(process.env)) {
    if (/^(OMP_|PI_|XDG_|GIT_|BUN_)/i.test(name)) delete process.env[name];
  }
  Object.assign(process.env, {
    TEMP: tmp, TMP: tmp, TMPDIR: tmp,
    HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    PI_CODING_AGENT_DIR: agentDir,
    OMP_LEASE_PROBE_ROOT: root,
    OMP_DAEMON_DIR: path.join(root, 'daemon'),
    OMP_DAEMON_IDLE_GRACE_MS: '60000',
  });
  process.chdir(runtime.projects[0]);

  const reservation = createServer();
  const upstream = await listen(reservation);
  await close(reservation);
  process.env.OMP_DAEMON_TCP = `${host}:${upstream}`;
  const stderr = Bun.file(path.join(root, 'daemon-stderr.txt'));
  assertIsolated();
  runtime.daemon = Bun.spawn([bun, '--no-env-file', entry, '__omp_worker_daemon'], {
    cwd: runtime.projects[0], env: { ...process.env }, stdin: 'ignore', stdout: 'ignore', stderr,
  });
  runtime.clientApi = await import('@oh-my-pi/pi-coding-agent/daemon/client');
  runtime.control = await eventually('独立守护进程未就绪', async () => {
    if (runtime.daemon.exitCode !== null) {
      throw new Error(`独立守护进程退出 ${runtime.daemon.exitCode}: ${await stderr.text()}`);
    }
    return runtime.clientApi.probeDaemon();
  });
  assert.equal(runtime.control.welcome.daemon.pid, runtime.daemon.pid);
  runtime.relay = await relayTo(upstream, trace);
  process.env.OMP_DAEMON_TCP = `${host}:${runtime.relay.port}`;
  runtime.client = await runtime.clientApi.daemonClient();
  assert.equal(runtime.client.welcome.daemon.pid, runtime.daemon.pid);
  runtime.fixtureList = [];
}

export async function cleanup(runtime) {
  const errors = [];
  try {
    await runtime.clientApi?.closeDaemonClient();
    if (runtime.control) {
      try {
        if (runtime.control.welcome.daemon.pid === runtime.daemon?.pid && runtime.daemon.exitCode === null) {
          await runtime.control.request({ op: 'shutdown' }, AbortSignal.timeout(5_000));
        }
      } finally {
        runtime.control.close();
      }
    }
  } catch (error) {
    errors.push(error);
  }
  try {
    if (runtime.daemon) {
      const finished = await Promise.race([runtime.daemon.exited.then(() => true), Bun.sleep(5_000).then(() => false)]);
      if (!finished) {
        runtime.daemon.kill('SIGKILL');
        await runtime.daemon.exited;
        errors.push(new Error('隔离守护进程未正常关闭，已强制终止'));
      }
      assert.equal(pidAlive(runtime.daemon.pid), false, '隔离守护进程 PID 残留');
    }
  } catch (error) {
    errors.push(error);
  }
  try {
    await runtime.relay?.close();
    for (const fixture of runtime.fixtureList ?? []) {
      const state = await fixture.state();
      if (!state) continue;
      if (await fixture.reachable(state)) {
        // 仅对本次生成、回包 nonce 匹配的进程请求退出，不仅凭 PID 杀进程。
        await fixture.trigger('crash');
        await eventually('隔离 HTTP 子进程残留', () => pidAlive(state.pid), alive => !alive);
        errors.push(new Error(`守护进程退出后仍有独立探针 ${fixture.name} 存活，已清理`));
      } else if (pidAlive(state.pid)) {
        errors.push(new Error(`探针 ${fixture.name} PID ${state.pid} 仍存活，但 HTTP 身份无法确认`));
      }
    }
  } catch (error) {
    errors.push(error);
  }
  return errors;
}

const shellArg = value => `'${value.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`;

export function fixture(runtime, name, label = name, logs = false) {
  const marker = randomUUID();
  const prefix = path.join(runtime.root, `http-${label}`);
  const command = [bun, '--no-env-file', entry, '--fixture', prefix, marker, ...(logs ? ['logs'] : [])].map(shellArg).join(' ');
  const probe = {
    name, marker, command,
    params: { name, command, pty: false },
    state: async () => {
      try {
        const state = JSON.parse(await readFile(`${prefix}.json`, 'utf8'));
        assert.equal(state.marker, marker);
        return state;
      } catch (error) {
        if (error.code === 'ENOENT' || error instanceof SyntaxError) return undefined;
        throw error;
      }
    },
    async reachable(state) {
      try {
        const response = await fetch(`http://${host}:${state.port}/`, { signal: AbortSignal.timeout(400) });
        return response.ok && await response.text() === marker;
      } catch (error) {
        if (error instanceof TypeError || error.name === 'TimeoutError' || error.name === 'AbortError') return false;
        throw error;
      }
    },
    async up() {
      const state = await eventually(`${label} 未写出 HTTP 标识`, probe.state);
      await eventually(`${label} 未返回自身标识`, () => probe.reachable(state));
      return state;
    },
    async down(state) {
      await eventually(`${label} HTTP/PID 未退出`, async () => pidAlive(state.pid) || await probe.reachable(state), alive => !alive);
    },
    trigger: kind => Bun.write(`${prefix}.${kind}`, '1'),
    async emit(text) {
      await Bun.write(`${prefix}.pending`, text);
      await rename(`${prefix}.pending`, `${prefix}.logs`);
    },
  };
  runtime.fixtureList.push(probe);
  return probe;
}

export async function serveFixture(prefix, marker, logs) {
  const server = Bun.serve({ port: 0, hostname: host, fetch: () => new Response(marker) });
  await Bun.write(`${prefix}.json`, JSON.stringify({ port: server.port, marker, pid: process.pid }));
  let ready = false;
  let notified = false;
  const output = `${prefix}.logs`;
  for (;;) {
    if (logs && await Bun.file(output).exists()) {
      const text = await readFile(output);
      await unlink(output);
      process.stdout.write(text);
    }
    if (!ready && await Bun.file(`${prefix}.ready`).exists()) {
      ready = true;
      console.log('LEASE_PROBE_READY');
    }
    if (!notified && await Bun.file(`${prefix}.notify`).exists()) {
      notified = true;
      console.log('LEASE_PROBE_NOTIFICATION');
    }
    if (await Bun.file(`${prefix}.crash`).exists()) process.exit(37);
    await Bun.sleep(20);
  }
}
