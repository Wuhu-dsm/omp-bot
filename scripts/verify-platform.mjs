/** 原生平台共同门禁。每项在独立进程和新用户目录运行，真服务不进此入口。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises';
import { release } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { assertExecutable, assertWorker, lockedOmpVersion, tempBase, workerPath } from './verification-platform.mjs';

const tag = `${process.platform}-${process.arch}`;
const targets = { 'win32-x64': 'bun-windows-x64-baseline', 'darwin-arm64': 'bun-darwin-arm64',
  'darwin-x64': 'bun-darwin-x64-baseline' };
const darwin = process.platform === 'darwin';
const output = resolve('out/platform', tag);
const started = Date.now();
const report = { tag, os: release(), sha: process.env.GITHUB_SHA, bun: Bun.version, started, steps: [] };
const V = 'packages/worker/src/adapter/verification';
const desktop = ['m1', 'offline', 'entries', 'providers', 'provider-usage', 'thinking', 'sidebar', 'tray', 'jobs-tray', 'notifications',
  'history', 'read', 'file-preview', 'image', 'title', 'stream', 'tool-scroll', 'message-edit', 'moon', 'permissions', 'visual'];
const compiled = ['capabilities', 'permissions', 'permissions-proc', 'history', 'code-tools', 'archive',
  'kernel-acceptance', 'kernel-auxiliary', 'rollback'];
const desktopSteps = desktop.map(name => `desktop:${name}`);
const stepAliases = {
  unit: ['arch:guard', 'typecheck', 'test', 'upgrade-tests'],
  compiled: ['verify:s15:upgrade', 'entries', ...compiled, 'subagent-settings-check', 'subagent-stop-check'],
  'jobs-all': ['jobs', 'passive-children', 'notify', 'jobs-long'],
  desktop: [...desktopSteps, 'screenshots', 'desktop:stress'],
};
const allStepNames = new Set([
  'arch:guard', 'typecheck', 'test', 'upgrade-tests', 'build:worker', 'worker-manifest', 'build:desktop', 'long-socket',
  'verify:s15:upgrade', 'entries', ...compiled, 'subagent-settings-check', 'subagent-stop-check',
  'jobs', 'passive-children', 'notify', ...desktopSteps, 'screenshots', 'jobs-long', 'desktop:stress',
]);
const workerRequiredSteps = new Set([
  'worker-manifest', 'long-socket', 'entries', ...compiled, 'jobs', 'passive-children', 'notify',
  'jobs-long', 'desktop:stress', ...desktopSteps,
]);
const desktopRequiredSteps = new Set([...desktopSteps, 'screenshots', 'desktop:stress']);

/** 解析按需验收清单；留空时返回 null，表示执行全量门禁。 */
function parseOnlyFilter() {
  const tokens = (process.env.OMP_VERIFY_ONLY ?? '').split(',').map(v => v.trim()).filter(Boolean);
  if (!tokens.length) return null;
  const selected = new Set();
  for (const token of tokens) {
    if (Object.hasOwn(stepAliases, token)) {
      for (const item of stepAliases[token]) selected.add(item);
    } else if (allStepNames.has(token)) {
      selected.add(token);
    } else {
      throw new Error(`未知的 OMP_VERIFY_ONLY 验收项：${token}`);
    }
  }
  return selected;
}
const text = (exe, ...args) => execFileSync(exe, args, { encoding: 'utf8', windowsHide: true }).trim();

/** 不允许复用上次的成功凭据；保留旧目录而不是删除本机文件。 */
async function prepare() {
  assert.ok(targets[tag], '不支持此原生平台');
  await mkdir(resolve('out/platform'), { recursive: true });
  try { await rename(output, `${output}-${crypto.randomUUID()}`); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await mkdir(output);
}

async function step(name, run) {
  const entry = { name, status: 'failed' };
  report.steps.push(entry);
  console.log(`[验收] ${name}`);
  const start = performance.now();
  try {
    await run(entry);
    entry.status = 'passed';
  } finally {
    entry.ms = Math.round(performance.now() - start);
    await Bun.write(join(output, 'report.json'), JSON.stringify(report, null, 2));
    console.log(`[${entry.status}] ${name} ${entry.ms}ms`);
  }
}

// Windows 输入法可能在控制台退出后短暂持有用户目录；不结束系统进程，收尾时仍须删除成功。
const pendingCleanup = [];
const removeRoot = root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

/** 子进程只接收运行工具所需的环境。每次都隔离 HOME，防止 SDK 自动发现个人配置。 */
async function command(name, args, longSocket = false) {
  await step(name, async entry => {
    const root = await mkdtemp(join(tempBase, 'v-'));
    try {
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        /^(?:SystemRoot|WINDIR|COMSPEC|PATHEXT|SystemDrive|PATH|LANG|LC_ALL|BUN_INSTALL_CACHE_DIR|OMP_S15_PYTHON|OMP_TEST_CHROME)$/i.test(key)));
      const tmp = longSocket ? join(root, '开发 工作区'.repeat(9)) : tempBase;
      if (longSocket) await mkdir(tmp);
      Object.assign(env, { TEMP: tmp, TMP: tmp, TMPDIR: tmp, HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
        XDG_CONFIG_HOME: join(root, 'config'), XDG_DATA_HOME: join(root, 'data'), XDG_CACHE_HOME: join(root, 'cache'),
        XDG_STATE_HOME: join(root, 'state'), XDG_RUNTIME_DIR: root, NO_COLOR: '1' });
      const child = Bun.spawn([process.execPath, ...args], { env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', windowsHide: true });
      const limitMs = ['desktop:visual', 'jobs-long', 'desktop:stress'].includes(name) ? 18 * 60_000 : 12 * 60_000;
      let timedOut = false;
      const watchdog = setTimeout(() => {
        timedOut = true;
        try { child.kill('SIGKILL'); } catch {}
      }, limitMs);
      const drain = stream => {
        const reader = stream.getReader();
        const decoder = new TextDecoder();
        let text = '';
        const done = (async () => {
          try {
            for (;;) {
              const { done: eof, value } = await reader.read();
              if (eof) break;
              text += decoder.decode(value, { stream: true });
            }
            text += decoder.decode();
          } catch {}
        })();
        return { done, cancel: () => reader.cancel().catch(() => {}), text: () => text };
      };
      const out = drain(child.stdout);
      const err = drain(child.stderr);
      let code;
      try {
        code = await child.exited;
      } finally {
        clearTimeout(watchdog);
      }
      // Windows 输入法子进程可能继承管道写端；子进程退出后短等输出刷盘再释放读端。
      await Promise.race([Promise.all([out.done, err.done]), Bun.sleep(500)]);
      await Promise.all([out.cancel(), err.cancel()]);
      const stdout = out.text();
      const stderr = err.text();
      entry.code = code;
      if (timedOut) entry.timedOut = true;
      const log = `${stdout}\n${stderr}`;
      if (timedOut || code !== 0) {
        // 公开作业只输出定位信息，不打印模型载荷、环境或会话内容。
        if (process.env.GITHUB_ACTIONS) {
          const locs = [...new Set(log.match(/[\w.-]+\.(?:mjs|tsx?|js):\d+(?::\d+)?/g))].slice(0, 10);
          const clean = line => line.trim().replace(/\/(?:Users|private\/tmp|tmp)\/[^\s'"]+/g, '<path>');
          const pattern = name === 'test' || name === 'upgrade-tests'
            ? /^\(fail\)|^error:|\b\d+ (?:pass|fail|skip)\b/
            : name === 'verify:s15:upgrade'
              ? /^(?:added|removed|modified|unclassified): |^隔离 SDK 探针|^补丁|^SDK /
              : /^(?:AssertionError|Error|TypeError|RangeError|error:|桌面验收失败|.*退出码 [1-9]|"(?:name|passed|error)":)/;
          const fails = log.split(/\r?\n/).map(clean).filter(l => pattern.test(l)).slice(0, 20);
          console.error(locs, fails);
        } else console.error(log.slice(-4000));
        throw new Error(timedOut ? `${name} 超时（${Math.round(limitMs / 60_000)} 分钟）` : `${name} 失败（退出码 ${code}）`);
      }
      if (name === 'test' || name === 'upgrade-tests') {
        entry.passed = Number(log.match(/\b(\d+) pass\b/)?.[1]);
        entry.skipped = Number(log.match(/\b(\d+) skip\b/)?.[1] ?? 0);
        assert.ok(entry.passed > 0);
        assert.equal(entry.skipped, darwin && name === 'test' ? 1 : 0, '存在意外跳过的测试');
      }
    } finally {
      try { await removeRoot(root); }
      catch (error) {
        if (process.platform !== 'win32' || error.code !== 'EBUSY') throw error;
        pendingCleanup.push(root);
      }
    }
  });
}

async function checkWorker() {
  const manifest = await Bun.file('dist/worker/build-manifest.json').json();
  assert.equal(manifest.target, targets[tag]);
  assert.equal(manifest.ompVersion, lockedOmpVersion);
  assert.equal(manifest.bunVersion, Bun.version);
  assert.equal(manifest.outfile, `dist/worker/${basename(workerPath)}`);
  assert.equal(manifest.exeBytes, (await stat(assertWorker(workerPath))).size);
  if (darwin) {
    const file = text('/usr/bin/file', '-b', workerPath);
    assert.match(file, /^Mach-O 64-bit executable/);
    assert.ok(file.includes(process.arch === 'arm64' ? 'arm64' : 'x86_64'));
  }
  const hash = new Bun.CryptoHasher('sha256');
  for await (const data of Bun.file(workerPath).stream()) hash.update(data);
  report.worker = { ...manifest, sha256: hash.digest('hex') };
  console.log(report.worker);
}

/** 真实触发长 TMPDIR 的套接字回退，分别检查正常退出和进程组被强制结束。 */
async function longSocketCheck() {
  assert.ok(darwin && Buffer.byteLength(tempBase) > 104 && tempBase.includes('开发 工作区'));
  const { spawnManagedWorker, stopManagedWorker, forceKillProcessTree, reapManagedWorker, isProcessAlive } = await import('@omp-bot/host-core');
  for (const runtimeEpoch of [1, 2]) {
    const cwd = await mkdtemp(join(tempBase, 'worker-'));
    const agentDir = join(cwd, 'agent');
    const nativesDir = join(cwd, 'natives');
    await Promise.all([mkdir(agentDir), mkdir(nativesDir)]);
    const events = [];
    const exits = [];
    const disconnected = Promise.withResolvers();
    let requests = 0;
    let reaped = false;
    const worker = await spawnManagedWorker({ config: { workerExecutable: workerPath, agentDir, nativesDir, tempDir: cwd },
      cwd, tabId: 'mac-socket', runtimeEpoch, onEvent: event => events.push(event.type), onUiRequest: () => { requests++; },
      onUnexpectedExit: (code, reason) => { exits.push({ code, reason }); disconnected.resolve(); } });
    try {
      assert.ok(worker.client.connected && Buffer.byteLength(worker.pipePath) < 104);
      const socket = await lstat(worker.pipePath);
      assert.ok(socket.isSocket() && (socket.mode & 0o777) === 0o600);
      if (runtimeEpoch === 1) {
        await stopManagedWorker(worker);
      } else {
        await forceKillProcessTree(worker.pid);
        const timeout = setTimeout(() => disconnected.reject(new Error('未收到断连事件')), 5000);
        try { await disconnected.promise; } finally { clearTimeout(timeout); }
        await reapManagedWorker(worker);
      }
      reaped = true;
      if (runtimeEpoch === 1) assert.equal(worker.child.exitCode, 0);
      else assert.equal(exits.length, 1);
      assert.ok(!isProcessAlive(worker.pid) && !worker.client.connected);
      await assert.rejects(lstat(worker.pipePath), { code: 'ENOENT' });
      assert.ok(!(await readdir(cwd)).some(name => name.startsWith('omp-tok-')));
      assert.equal(requests, 0);
      console.log({ runtimeEpoch, events: events.length, disconnects: exits.length });
    } finally {
      if (!reaped) await stopManagedWorker(worker);
    }
  }
}

async function collect() {
  for (const name of ['settings-light', 'settings-dark', 'resources-dark', 'tooltip-dark', 'restored']) {
    const file = `${name}.png`;
    const path = join(name === 'restored' ? 'out/m1-s1.1/tray' : 'out/m1-s1/offline', file);
    const info = await lstat(path);
    assert.ok(info.isFile() && info.mtimeMs >= started && info.size > 24, `${file} 缺少本轮证据`);
    assert.equal(Buffer.from(await Bun.file(path).slice(0, 8).arrayBuffer()).toString('hex'), '89504e470d0a1a0a');
    await copyFile(path, join(output, file));
  }
}

async function main() {
  const only = parseOnlyFilter();
  if (only) {
    report.partial = true;
    report.only = [...only];
  }
  const want = name => !only || only.has(name);
  const needWorker = !only || only.has('build:worker') || [...only].some(name => workerRequiredSteps.has(name));
  const needDesktop = !only || only.has('build:desktop') || [...only].some(name => desktopRequiredSteps.has(name));
  await prepare();
  await step('platform', () => {
    assert.equal(Bun.version, '1.4.5');
    report.node = text('node', '-p', 'process.version');
    assert.equal(text('node', '-p', 'process.platform+"-"+process.arch'), tag);
    report.python = text(assertExecutable(process.env.OMP_S15_PYTHON), '--version');
    if (darwin) assert.equal(text('/usr/bin/uname', '-m'), process.arch === 'arm64' ? 'arm64' : 'x86_64');
  });
  for (const script of ['arch:guard', 'typecheck', 'test']) {
    if (want(script)) await command(script, ['run', script]);
  }
  if (want('upgrade-tests')) await command('upgrade-tests', ['test', 'scripts/verify-s15-upgrade.test.mjs']);
  if (needWorker) {
    await command('build:worker', ['run', 'build:worker']);
    await step('worker-manifest', checkWorker);
  }
  if (needDesktop) await command('build:desktop', ['run', 'build:desktop']);
  if (darwin && want('long-socket')) await command('long-socket', ['--no-env-file', import.meta.path, '--long-socket'], true);
  if (want('verify:s15:upgrade')) await command('verify:s15:upgrade', ['run', 'verify:s15:upgrade']);
  const verify = (name, ...args) => command(name, ['--no-env-file', `${V}/${name}.mjs`, ...args]);
  if (want('entries')) await verify('entries', workerPath, 'dist/worker/build-manifest.json');
  for (const name of compiled) {
    if (want(name)) await verify(name, workerPath);
  }
  for (const name of ['subagent-settings-check', 'subagent-stop-check']) {
    if (want(name)) await verify(name);
  }
  const runDesktop = name => command(`desktop:${name}`, ['--no-env-file', `${V}/desktop.mjs`, name]);
  // 独立场景全部留证，失败项仍阻止放行，不因首个失败漏掉后续覆盖。
  const failures = [];
  async function record(run) {
    try { await run(); }
    catch (error) { failures.push(error); }
  }
  if (want('jobs')) await record(() => command('jobs', ['run', 'verify:s15:jobs']));
  for (const name of ['passive-children', 'notify']) {
    if (want(name)) await record(() => command(name, ['--no-env-file', `scripts/verify-s15-${name}.mjs`, workerPath]));
  }
  for (const name of desktop) {
    if (want(`desktop:${name}`)) await record(() => runDesktop(name));
  }
  if (want('screenshots')) await record(() => step('screenshots', collect));
  if (want('jobs-long')) await record(() => command('jobs-long', ['run', 'verify:s15:jobs', '--long']));
  if (want('desktop:stress')) await record(() => runDesktop('stress'));
  if (failures.length) throw new AggregateError(failures, '平台验收未通过');
}

if (process.argv[2] === '--long-socket') await longSocketCheck();
else {
  try { await main(); }
  finally {
    if (pendingCleanup.length) await step('cleanup', () => Promise.all(pendingCleanup.map(removeRoot)));
  }
}
