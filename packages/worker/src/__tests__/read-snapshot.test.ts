/** 以真实文件验证 SDK 展示行与源行之间的映射。 */
import { expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToolEventPayload } from '@omp-bot/protocol';
import { SessionEvents } from '../adapter/session-events.ts';

function sample(run: (read: (selector: string, displayContent: object, extra?: object) => ToolEventPayload) => void, text = '甲\r\n乙\r\n丙\r\n丁\r\n') {
  const cwd = mkdtempSync(join(tmpdir(), 'omp-read-'));
  const path = join(cwd, 'sample.ts');
  try {
    writeFileSync(path, text);
    const api = new SessionEvents(cwd);
    run((selector, displayContent, extra) => {
      const identity = { toolName: 'read', toolCallId: 'r' };
      api.map({ type: 'tool_execution_start', ...identity, args: { path: path + selector } });
      return api.map({ type: 'tool_execution_end', ...identity, result: { details: {
        meta: { source: { type: 'path', value: path } }, fileSize: Buffer.byteLength(text), displayContent, ...extra,
      } } })!.payload as ToolEventPayload;
    });
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

it('上下文和跳段以实际映射为准，不把省略号和未返回的中间行标成已读', () => sample(read => {
  const result = read(':2,4', { startLine: 1, text: '甲\n乙\n…\n丁', lineNumbers: [1, 2, null, 4] });
  expect(result.read).toMatchObject({ result: 'lines', ranges: [{ start: 1, end: 2 }, { start: 4, end: 4 }] });
  expect(result.snapshot?.start).toBeUndefined();
  expect(result.snapshot?.end).toBeUndefined();
  const raw = read(':1,3:raw', { startLine: 1, text: '甲\n乙' }, { raw: true });
  expect(raw.read?.ranges).toBeUndefined();
  expect(raw.snapshot).toBeUndefined();
}));

it('终止换行不额外计数；SDK 截断和结构概览均不得声称全文', () => sample(read => {
  const shown = { text: '甲\n乙\n丙\n丁\n', startLine: 1, lineNumbers: [1, 2, 3, 4] };
  expect(read('', shown).read).toMatchObject({ result: 'full', lines: 4 });
  expect(read('', shown, { truncation: { truncated: true } }).read).toMatchObject({ truncated: true, result: 'partial' });
  const summary = read('', shown, { summary: { lines: 4, elidedSpans: 2, elidedLines: 90 } });
  expect(summary.read).toMatchObject({ result: 'code', elidedSpans: 2, elidedLines: 90 });
  expect(summary.snapshot).toBeUndefined();
}));

it('空文件必须有零字节依据；空返回不臆造全文或范围', () => {
  sample(read => expect(read('', { text: '', startLine: 1, lineNumbers: [] }).read?.result).toBe('empty'), '');
  sample(read => {
    const missing = read(':100', { text: '', startLine: 100, lineNumbers: [] });
    expect(missing.read?.result).not.toBe('empty');
    expect(missing.snapshot).toBeUndefined();
  });
});

it('虚拟来源保留实际图文，但映射文件和临时截图不能成为展示目标或磁盘授权', () => {
  const api = new SessionEvents('.');
  const path = 'attachment://image';
  const hidden = join(tmpdir(), 'private-cache.png');
  const ref = 'blob:sha256:' + 'c'.repeat(64);
  api.map({ type: 'tool_execution_start', toolName: 'read', toolCallId: 'r', args: { path } });
  const end = api.map({ type: 'tool_execution_end', toolName: 'read', toolCallId: 'r', result: {
    details: { resolvedPath: hidden, mediaPath: hidden, meta: { source: { type: 'internal', value: path } } },
    content: [{ type: 'text', text: `说明：${hidden}` }, { type: 'image', data: ref, mimeType: 'image/png' }],
  } });
  expect(end?.payload).toMatchObject({ read: { source: 'attachment', target: path }, image: { ref }, text: `说明：${path}` });
  expect(JSON.stringify(end)).not.toContain('private-cache');
  expect(end?.payload).not.toHaveProperty('readPath');
  expect(end?.payload).not.toHaveProperty('snapshot');
});

it('错误和多目标保留单条合并输出，不把第一个目标变成快照或暴露查询参数', () => {
  const events = new SessionEvents('.');
  const path = 'https://example.org/data.json?q=secret-value';
  for (const isError of [false, true]) {
    const start = events.map({ type: 'tool_execution_start', toolName: 'read', toolCallId: 'r', args: { path } });
    const end = events.map({ type: 'tool_execution_end', toolName: 'read', toolCallId: 'r', isError, result: {
      details: { displayReadTargets: [path, 'docs'] }, content: [{ type: 'text', text: path },
        { type: 'image', data: 'blob:sha256:' + 'a'.repeat(64), mimeType: 'image/png' }],
    } });
    expect(JSON.stringify([start, end])).not.toContain('secret-value');
    expect(end?.payload).toMatchObject({ read: { result: isError ? 'error' : 'batch' } });
    expect(end?.payload).not.toHaveProperty('image');
  }
});
