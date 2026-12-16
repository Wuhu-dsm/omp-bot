/** 验证主进程在启动冷 Worker 前拒绝不可传输的设置请求。 */
import { expect, test } from 'bun:test';
import { runAgentSettings } from './agent-settings';

const cwd = process.cwd();

// 错误路径故意不用真实 Worker，若边界回归则会得到不同的内核启动错误。
test('不尝试为循环引用请求启动设置进程', async () => {
  const change = { type: 'read' as const, extra: {} };
  change.extra = change;
  await expect(runAgentSettings(process.execPath, cwd, cwd, change)).rejects.toThrow('设置请求无效。');
});
