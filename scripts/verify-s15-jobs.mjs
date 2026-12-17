/** 单元 D 编译态联合验收。可传入候选 Worker 绝对路径；--long 独立跨默认十分钟。 */
import assert from 'node:assert/strict';
import { assertWorker, workerPath } from './verification-platform.mjs';
import { runCases } from './verify-s15-jobs-runtime.mjs';

const args = process.argv.slice(2);
const executableArg = args[0]?.startsWith('--') ? undefined : args.shift();
const executable = assertWorker(executableArg ?? workerPath);
const [mode, filter, ...rest] = args;
assert.ok(!rest.length && (mode === undefined || (mode === '--long' && !filter) || (mode === '--case' && filter)),
  '用法：bun --no-env-file scripts/verify-s15-jobs.mjs [候选 Worker 绝对路径] [--long | --case 场景名称]');
if (mode === '--long') {
  const { longCases } = await import('./verify-s15-jobs-long.mjs');
  await runCases(executable, 'long', longCases);
} else {
  const { shortCases } = await import('./verify-s15-jobs-short.mjs');
  const selected = filter ? shortCases.filter(([name]) => name.includes(filter)) : shortCases;
  assert.ok(selected.length, `没有匹配的验收场景：${filter}`);
  await runCases(executable, filter ? 'targeted' : 'short', selected);
}
