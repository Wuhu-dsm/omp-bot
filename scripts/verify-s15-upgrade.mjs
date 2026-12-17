/** G 单元升级门禁：先核对锁与补丁，再运行隔离的 SDK 回环协议探针。 */
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { assertScratch, tempBase } from './verification-platform.mjs';
import { verificationEnv } from './verify-s15-environment.mjs';
import { differences, observeStatic, repo } from './verify-s15-upgrade-static.mjs';

const scratchPrefix = 'omp-s15-upgrade-';

/** 子进程隔离用户目录、环境变量、守护进程、SQLite 和模型访问。 */
export async function runIsolatedRuntime() {
  assert.ok(Bun.semver.satisfies(Bun.version, '>=1.4.4'), 'SDK 升级门禁要求 Bun 1.4.4 或更高版本');
  const root = await mkdtemp(join(tempBase, scratchPrefix));
  try {
    const env = await verificationEnv(assertScratch(root, scratchPrefix));
    Object.assign(env, { PI_NO_PTY: '1', PI_NOTIFICATIONS: 'off', PI_NO_TITLE: '1' });
    await mkdir(env.OMP_DAEMON_DIR, { mode: 0o700 });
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

/** 按当前平台合并已审核的运行时差异；只允许覆写既有标量字段，不得新增或改写结构。 */
export function expectedRuntime(expected, platform = process.platform) {
  const override = expected.platformOverrides?.[platform];
  if (!override) return expected.runtime;
  const apply = (base, patch, path) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new Error(`平台覆盖必须为对象：${path || platform}`);
    }
    const next = { ...base };
    for (const [key, value] of Object.entries(patch)) {
      const target = path ? `${path}/${key}` : key;
      if (!Object.hasOwn(base, key)) throw new Error(`平台覆盖不得新增字段：${target}`);
      const current = base[key];
      const bothObjects = current && value && typeof current === 'object' && typeof value === 'object'
        && !Array.isArray(current) && !Array.isArray(value);
      if (bothObjects) next[key] = apply(current, value, target);
      else if (typeof current === typeof value && (!current || typeof current !== 'object')) next[key] = value;
      else throw new Error(`平台覆盖类型不匹配：${target}`);
    }
    return next;
  };
  return apply(expected.runtime, override, '');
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
      evidence.differences = differences(expectedRuntime(expected), evidence.runtime, 'runtime');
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
    assertUpgradeRoot(dirname(process.env.PI_CODING_AGENT_DIR ?? ''));
    const { maybeDispatchInternalWorker } = await import('../packages/worker/src/adapter/worker-host.ts');
    await maybeDispatchInternalWorker();
  } else if (process.argv[2] === '--sdk-probe') {
    const root = assertUpgradeRoot(process.cwd());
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

/** 子入口必须使用同一隔离根下的真实配置目录。 */
function assertUpgradeRoot(path) {
  const root = assertScratch(path, scratchPrefix);
  const agent = process.env.PI_CODING_AGENT_DIR;
  assert.ok(agent && !relative(realpathSync(agent), join(realpathSync(root), 'agent')),
    'SDK 探针与内部入口必须使用本轮隔离配置目录');
  return root;
}
