/** E 通知及隐性费用专项，复用 D 的真实编译 Worker 与独立清理。 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { assertWorker, lockedOmpVersion, workerPath } from './verification-platform.mjs';
import { bashLate, bashNotifications, serviceNotifications } from './verify-s15-notify-cases.mjs';
import { cleanup, newRuntime, setup } from './verify-s15-jobs-runtime.mjs';
import { widgetCases } from './verify-s15-notify-widgets.mjs';

const [arg, filter, ...extra] = process.argv.slice(2);
assert.ok(!extra.length, '用法：bun --no-env-file scripts/verify-s15-notify.mjs [候选 Worker 绝对路径] [场景名称]');
assert.equal(Bun.version, '1.4.5');
const executable = assertWorker(arg ?? workerPath);
const hasher = new Bun.CryptoHasher('sha256');
for await (const bytes of Bun.file(executable).stream()) hasher.update(bytes);
const candidate = { directory: basename(dirname(executable)), sha256: hasher.digest('hex') };
const output = resolve(import.meta.dir, '../out/m2-s1.5/unit-e');
await mkdir(output, { recursive: true });
const entries = [
  ['notify-bash', bashNotifications, { settings: { wait: { idleTimeout: 'none' } } }],
  ['notify-bash-late', bashLate],
  ['notify-service', serviceNotifications, { settings: { wait: { idleTimeout: 'none' } } }],
  ...widgetCases,
].filter(([name]) => !filter || name === filter);
assert.ok(entries.length, '无匹配的专项用例');
for (const [name, run, options] of entries) {
  const evidence = { name, engine: name === 'notify-widgets-positive-control' ? 'native-sdk' : 'compiled-worker',
    sdk: lockedOmpVersion, bun: Bun.version, daemonCandidate: candidate, events: [] };
  const runtime = newRuntime(evidence);
  console.log(`开始 ${name}`);
  try {
    await setup(runtime, executable, options);
    await run(runtime);
    assert.equal(runtime.provider.queue.length, 0, '存在未使用的供应商步骤');
    evidence.passed = true;
  } catch (error) {
    evidence.passed = false;
    evidence.error = error.message;
    console.error(error);
  } finally {
    evidence.providerCalls = runtime.provider?.calls.length ?? 0;
    evidence.titleCalls = runtime.provider?.titleCalls.length ?? 0;
    try {
      evidence.cleanupErrors = (await cleanup(runtime)).map(error => error.message);
    } catch (error) {
      evidence.cleanupErrors = [error.message];
    }
    if (evidence.cleanupErrors.length) {
      evidence.passed = false;
      console.error(evidence.cleanupErrors);
    }
    await Bun.write(resolve(output, `${name}.json`), `${JSON.stringify(evidence, null, 2)}\n`);
  }
  if (!evidence.passed) process.exitCode = 1;
  console.log(`${evidence.passed ? '通过' : '失败'} ${name}`);
}
