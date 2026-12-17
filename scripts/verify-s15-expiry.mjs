/** 使用真实编译 Worker 和原生时钟，验证作业保留期与宿主门面。 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { cleanup, newRuntime, setup } from './verify-s15-jobs-runtime.mjs';
import { lockedOmpVersion } from './verification-platform.mjs';
import { batch } from './verify-s15-expiry-batch.mjs';
import { disconnect } from './verify-s15-expiry-disconnect.mjs';
import { longArtifact, management } from './verify-s15-expiry-facade.mjs';
import { retention } from './verify-s15-expiry-retention.mjs';

const executable = resolve(process.argv[2]);
const mode = process.argv[3] ?? 'retention';
const cases = { retention, management, artifact: longArtifact, disconnect, batch };
assert.ok(Object.hasOwn(cases, mode), '未知作业管理验收场景');
const file = new URL(`../out/m2-s1.5/unit-e/jobs-${mode}.json`, import.meta.url);
const hash = new Bun.CryptoHasher('sha256');
for await (const chunk of Bun.file(executable).stream()) hash.update(chunk);
const evidence = { mode, bun: Bun.version, sdk: lockedOmpVersion, candidate: { name: basename(dirname(executable)),
  sha256: hash.digest('hex') }, startedAt: new Date().toISOString(), events: [] };
const runtime = newRuntime(evidence);
try {
  await setup(runtime, executable, { settings: { wait: { idleTimeout: 'none' } } });
  await cases[mode](runtime);
  assert.equal(runtime.provider.queue.length, 0, '存在未用的供应商步骤');
  evidence.passed = true;
} catch (error) {
  evidence.passed = false;
  evidence.error = { name: error.name, code: error.code, message: error.message.split('\n', 1)[0] };
  console.error(error);
} finally {
  evidence.providerCalls = runtime.provider?.calls.length ?? 0;
  try {
    evidence.cleanupErrors = (await cleanup(runtime)).map(error => error.message);
  } catch (error) {
    evidence.cleanupErrors = [error.message.split('\n', 1)[0]];
  }
  if (evidence.cleanupErrors.length) evidence.passed = false;
  await mkdir(new URL('.', file), { recursive: true });
  await Bun.write(file, `${JSON.stringify(evidence, null, 2)}\n`);
}
console.log(`${evidence.passed ? '通过' : '失败'} ${mode}`);
if (!evidence.passed) process.exitCode = 1;
