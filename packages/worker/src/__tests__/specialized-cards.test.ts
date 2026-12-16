import { expect, test } from 'bun:test';
import { join, resolve } from 'node:path';
import type { ToolEventPayload } from '@omp-bot/protocol';
import { SessionEvents } from '../adapter/session-events.ts';

const cwd = resolve('专项测试目录');

function run(name: string, details: object, args: object = {}, isError = false) {
  const events = new SessionEvents(cwd);
  const identity = { toolName: name, toolCallId: '专项调用' };
  const start = events.map({ type: 'tool_execution_start', ...identity, args });
  const end = events.map({ type: 'tool_execution_end', ...identity, isError, result: {
    content: [{ type: 'text', text: '真实工具输出' }], details,
  } });
  return { start: start?.payload as ToolEventPayload, end: end?.payload as ToolEventPayload, error: end?.isError };
}

test('原生补丁别名以逐文件的已核验版本为准，失败及裁剪项没有可审阅快照', () => {
  const moved = join(cwd, 'moved.ts');
  const from = join(cwd, 'from.ts');
  const rejected = join(cwd, 'failed.ts');
  const pruned = join(cwd, 'pruned.ts');
  const { end } = run('apply_patch', { perFileResults: [
    { path: moved, sourcePath: from, op: 'update', oldText: '旧行\n', newText: '新行\n另起一行\n' },
    { path: rejected, isError: true, oldText: '原文', newText: '不是已写入的数据' },
    { path: pruned, snapshotsPruned: true, diff: '+不能凭差异预览认定完整' },
  ] }, { input: '*** Begin Patch\n*** Delete File: not-executed.ts\n*** End Patch' });
  expect(end).toMatchObject({
    text: '真实工具输出', snapshots: [{ path: moved, before: '旧行\n', text: '新行\n另起一行\n' }],
    presentation: { kind: 'changes', files: [
      { path: moved, sourcePath: from, state: 'moved', snapshot: 0 },
      { path: rejected, state: 'failed' },
      { path: pruned, state: 'unverified' },
    ] },
  });
  expect(JSON.stringify(end)).not.toContain('not-executed.ts');
  expect(JSON.stringify(end)).not.toContain('不是已写入的数据');
});

test('凭证替换后同样的快照不能验证真实差异行数', () => {
  const path = join(cwd, 'config.ts');
  const { end } = run('edit', { path, oldText: 'password=original-value\n', newText: 'password=changed-value\n' });
  expect(end).toMatchObject({ snapshot: { path, before: 'password=[REDACTED]\n', text: 'password=[REDACTED]\n' },
    presentation: { kind: 'changes', files: [{ path, redacted: true }] } });
});

test('三种检索采用实际范围与计数，明确区分空页和部分结果', () => {
  const grep = run('grep', {
    scopePath: 'src', matchCount: 4, fileCount: 2, truncated: true,
    files: ['a.ts', 'b.ts'], fileMatches: [{ path: 'a.ts', count: 3 }, { path: 'b.ts', count: 1 }],
  }, { pattern: '已查询' });
  expect(grep.end).toMatchObject({ text: '真实工具输出', presentation: {
    kind: 'grep', scope: 'src', matches: 4, fileCount: 2, partial: true,
    files: [{ path: 'a.ts', matches: 3 }, { path: 'b.ts', matches: 1 }],
  } });
  expect(run('glob', { fileCount: 0, files: [] }).end.presentation)
    .toMatchObject({ kind: 'glob', fileCount: 0, files: [] });
  expect(run('glob', { fileCount: 0, files: [], timedOut: true }).end.presentation)
    .toMatchObject({ kind: 'glob', fileCount: 0, files: [], partial: true });
  expect(run('ast_grep', { matchCount: 0, fileCount: 0, parseErrorsTotal: 2 }).end.presentation)
    .toMatchObject({ kind: 'ast_grep', matches: 0, fileCount: 0, partial: true });
  expect(run('grep', {}, { pattern: '不存在的成功结果' }, true).end).not.toHaveProperty('presentation');
});

test('语言服务按原生 success 标志报告失败并保留真实请求位置', () => {
  const lsp = run('lsp', { action: 'definition', success: false, serverName: 'tsserver',
    request: { action: 'definition', file: 'module.ts', line: 17, symbol: 'readModule', payload: '不公开的请求体' } });
  expect(lsp.error).toBe(true);
  expect(lsp.end).toMatchObject({ text: '真实工具输出', presentation: {
    kind: 'lsp', action: 'definition', server: 'tsserver', file: 'module.ts', line: 17, symbol: 'readModule',
  } });
  expect(JSON.stringify(lsp.end)).not.toContain('不公开的请求体');
});

test('任务进度按返回的有效清单汇总，拒绝的任务请求不算作已完成', () => {
  const todo = run('todo', { op: 'done', uncommitted: 'refused', phases: [{ name: '核对',
    tasks: [{ content: '已核对', status: 'completed' }, { content: '待完成', status: 'pending', notes: ['不传输备注'] },
      { content: '取消', status: 'abandoned' }],
  }] }, { op: 'done', task: '待完成' }, true);
  expect(todo.error).toBe(true);
  expect(todo.end.presentation).toMatchObject({ kind: 'todo', total: 3, completed: 1, items: [
    { text: '已核对', state: 'completed', phase: '核对' },
    { text: '待完成', state: 'pending', phase: '核对' },
    { text: '取消', state: 'abandoned', phase: '核对' },
  ] });
  expect(JSON.stringify(todo.end.presentation)).not.toContain('不传输备注');
});

test('网页卡只显示真实有效的 HTTP 来源，供应商失败不会显示为无结果的成功', () => {
  const sources = run('web_search', { response: { provider: 'brave', sources: [
    { title: 'Moon article', url: 'https://moon.example/source?access_token=not-for-ipc', snippet: '不传输片段' },
    { title: 'Fake auth', url: 'https://trusted.example@other.example/fake' },
    { title: 'Cannot load', url: 'javascript:alert(7)' },
  ], citations: [
    { title: '相同来源', url: 'https://moon.example/source?access_token=not-for-ipc#heading' },
    { title: '实际引用', url: 'https://reference.example/' },
  ] } });
  expect(sources.end.presentation).toEqual({ kind: 'web_search', provider: 'brave', total: 2, sources: [
    { title: 'Moon article', host: 'moon.example' },
    { title: '实际引用', host: 'reference.example' },
  ] });
  expect(JSON.stringify(sources.end.presentation)).not.toContain('not-for-ipc');
  const failure = run('web_search', { response: { provider: 'none', sources: [] }, error: 'Search not configured' });
  expect(failure.error).toBe(true);
  expect(failure.end).not.toHaveProperty('presentation');
});
