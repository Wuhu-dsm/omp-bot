/** G 单元升级门禁：先核对锁与补丁，再运行隔离的 SDK 回环协议探针。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { differences, observeStatic, repo } from './verify-s15-upgrade-static.mjs';

/** 子进程隔离用户目录、环境变量、守护进程、SQLite 和模型访问。 */
export async function runIsolatedRuntime() {
  assert.ok(Bun.semver.satisfies(Bun.version, '>=1.4.4'), 'SDK 升级门禁要求 Bun 1.4.4 或更高版本');
  const temp = tmpdir();
  const root = await mkdtemp(join(temp, 'omp-s15-upgrade-'));
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(systemroot|windir|comspec|pathext|systemdrive|processor_architecture|number_of_processors)$/i.test(key)));
    const systemRoot = Object.entries(env).find(([key]) => key.toLowerCase() === 'systemroot')?.[1];
    Object.assign(env, {
      PATH: [dirname(process.execPath), process.platform === 'win32' ? join(systemRoot, 'System32') : '/usr/bin'].join(delimiter),
      TEMP: temp, TMP: temp, TMPDIR: temp, PI_NO_PTY: '1', PI_NOTIFICATIONS: 'off', PI_NO_TITLE: '1',
    });
    for (const [key, name] of Object.entries({ HOME: 'home', USERPROFILE: 'home', APPDATA: 'appdata',
      LOCALAPPDATA: 'localappdata', XDG_CONFIG_HOME: 'config', XDG_CACHE_HOME: 'cache', XDG_DATA_HOME: 'data',
      XDG_STATE_HOME: 'state', XDG_RUNTIME_DIR: 'runtime', PI_CODING_AGENT_DIR: 'agent', OMP_DAEMON_DIR: 'daemon',
      PI_NATIVES_DIR: 'natives' })) {
      env[key] = join(root, name);
      await mkdir(env[key], { recursive: true });
    }
    const subprocess = Bun.spawn([process.execPath, '--no-env-file', import.meta.path, '--sdk-probe'], {
      cwd: root, env, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', signal: AbortSignal.timeout(25_000),
    });
    const exit = await subprocess.exited;
    const result = Bun.file(join(root, 'facts.json'));
    if (!await result.exists()) throw new Error(`隔离 SDK 探针未生成结果（退出码 ${exit}）`);
    const facts = await result.json();
    if (exit !== 0 || facts.failure) throw new Error(`隔离 SDK 探针失败：${facts.failure ?? '进程异常退出'}`);
    return facts;
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

/** 比较候选静态事实；没有批准处置的入口不能仅靠补入指纹而放行。 */
export function assessStatic(expected, actual) {
  const changes = differences(expected.static, actual, 'static');
  for (const selector of new Set([...Object.keys(actual.selectors.native), ...Object.keys(actual.selectors.desktop),
    ...Object.keys(expected.selectorDisposition)])) {
    const disposition = expected.selectorDisposition[selector];
    const native = Object.hasOwn(actual.selectors.native, selector);
    const status = actual.selectors.desktop[selector]?.status ?? null;
    if (!['existing', 'added', 'conditional', 'excluded'].includes(disposition) || !native ||
        status !== (disposition === 'excluded' ? 'excluded' : 'dispatched')) {
      changes.push({ path: `selectorDisposition/${selector}`, change: 'unclassified', expected: disposition ?? null, actual: { native, status } });
    }
  }
  return changes;
}

async function gate() {
  const expected = await Bun.file(new URL('./verify-s15-upgrade.allowlist.json', import.meta.url)).json();
  const out = join(repo, 'out/m2-s1.5/unit-g');
  const evidence = { gate: 'm2-s1.5-sdk-upgrade', bun: Bun.version, approvalVersion: expected.static.installedVersion };
  try {
    evidence.static = await observeStatic(expected.static);
    evidence.differences = assessStatic(expected, evidence.static);
    if (!evidence.differences.length) {
      evidence.runtime = await runIsolatedRuntime();
      evidence.differences = differences(expected.runtime, evidence.runtime, 'runtime');
    }
    evidence.passed = evidence.differences.length === 0;
  } catch (error) {
    evidence.passed = false;
    evidence.failure = error.message;
  }
  await mkdir(out, { recursive: true });
  await Bun.write(join(out, 'sdk-upgrade.json'), JSON.stringify(evidence, null, 2) + '\n');
  if (evidence.passed) {
    console.log(`SDK ${evidence.approvalVersion}：补丁、入口、运行时目录及供应商线协议无未审核差异`);
  } else {
    if (evidence.failure) console.error(evidence.failure);
    for (const { path, change } of evidence.differences ?? []) console.error(`${change}: ${path}`);
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  if (process.argv[2]?.startsWith('__omp_worker_')) {
    assert.ok(process.env.PI_CODING_AGENT_DIR && basenameMatchesRoot(dirname(process.env.PI_CODING_AGENT_DIR)),
      '内部入口只能从升级门禁的隔离根调用');
    const { maybeDispatchInternalWorker } = await import('../packages/worker/src/adapter/worker-host.ts');
    await maybeDispatchInternalWorker();
  } else if (process.argv[2] === '--sdk-probe') {
    const root = process.cwd();
    assert.ok(basenameMatchesRoot(root), 'SDK 探针必须从新建隔离根启动');
    const { declareWorkerHostEntry } = await import(Bun.resolveSync('@oh-my-pi/pi-utils/worker-host', join(repo, 'packages/worker')));
    declareWorkerHostEntry();
    const { observeRuntime } = await import('./verify-s15-upgrade-runtime.mjs');
    let result;
    try { result = await observeRuntime(root); }
    catch (error) {
      // 异常可能包含提示、配置或路径，只输出自有断言的首行和调用位置。
      const location = error.stack?.match(/verify-s15-upgrade-(?:runtime|wire)\.mjs:\d+:\d+/)?.[0];
      const label = error.code === 'ERR_ASSERTION' ? error.message.split('\n')[0] :
        /^[A-Z][A-Z_0-9]+$/.test(error.code ?? '') ? error.code : undefined;
      result = { failure: [error.name, label, location].filter(Boolean).join(' @ ') };
      process.exitCode = 1;
    }
    await Bun.write(join(root, 'facts.json'), JSON.stringify(result));
  } else {
    assert.equal(process.argv.length, 2, '升级门禁不接受跳过项或重写批准清单的参数');
    await gate();
  }
}

function basenameMatchesRoot(root) {
  return /^omp-s15-upgrade-[\w]+$/.test(root.split(/[\\/]/).at(-1)) && process.env.PI_CODING_AGENT_DIR === join(root, 'agent');
}
