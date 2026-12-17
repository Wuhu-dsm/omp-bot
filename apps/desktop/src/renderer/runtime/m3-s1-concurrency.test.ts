/** 验证 M3-S1 渲染层嵌套子工具归约、冷读回放、压缩分隔块与多请求焦点选择规则。 */
import { describe, expect, test } from 'bun:test';
import type { Request, Turn } from '../model';
import { groupSummary, shortNames } from '../stream/groups';
import { selectNextRequestId } from './attention';
import { historyTurns, reduceEvents } from './reduce';

function makeRequest(requestId: string, toolCallId?: string): Request {
  return {
    kind: 'ui_request',
    tabId: 'chat-1',
    runtimeEpoch: 1,
    requestId,
    request: {
      method: 'select',
      title: `审批 ${requestId}`,
      options: ['仅允许这一次', '拒绝'],
      meta: { approval: true, scopes: ['once', 'deny'], ...(toolCallId && { toolCallId }) },
    },
  };
}

describe('M3-S1 渲染层状态归约与并发请求选择', () => {
  test('嵌套子工具归入父工具 nested 数组，不进入顶层块且不计入父工具组计数', () => {
    const base: Turn = { id: 't1', user: '检查仓库', started: 100, blocks: [] };
    const next = reduceEvents(base, [
      { type: 'tool_start', toolCallId: 'eval-1', toolName: 'eval', payload: { code: 'tool.read()' } },
      { type: 'tool_start', toolCallId: 'sub-read-1', parentToolCallId: 'eval-1', toolName: 'read', payload: { path: 'src/a.ts' } },
      { type: 'tool_end', toolCallId: 'sub-read-1', parentToolCallId: 'eval-1', toolName: 'read', payload: { text: 'hello', read: { source: 'file', result: 'file', target: 'src/a.ts' } } },
      { type: 'tool_start', toolCallId: 'sub-bash-2', parentToolCallId: 'eval-1', toolName: 'bash', payload: { command: 'rm -rf tmp' } },
      { type: 'tool_end', toolCallId: 'sub-bash-2', parentToolCallId: 'eval-1', toolName: 'bash', isError: true, payload: { denied: true } },
      { type: 'tool_start', toolCallId: 'sub-bash-3', parentToolCallId: 'eval-1', toolName: 'bash', payload: { command: 'echo ok' } },
      { type: 'tool_end', toolCallId: 'sub-bash-3', parentToolCallId: 'eval-1', toolName: 'bash', payload: { text: 'ok', exitCode: 0 } },
      { type: 'tool_end', toolCallId: 'eval-1', toolName: 'eval', payload: { text: 'done' } },
      { type: 'compaction', compaction: { tokensBefore: 98000 } },
    ], 200);

    // 顶层只有 1 个 eval 工具块 + 1 个压缩分隔块
    expect(next.blocks.length).toBe(2);
    expect(next.blocks[0]?.kind).toBe('tool');
    if (next.blocks[0]?.kind === 'tool') {
      const parent = next.blocks[0].tool;
      expect(parent.nested?.map(item => ({ id: item.id, status: item.status }))).toEqual([
        { id: 'sub-read-1', status: 'success' },
        { id: 'sub-bash-3', status: 'success' },
      ]);
      // 父工具组摘要严格只统计主工具（1 次代码），绝不计入嵌套子工具
      expect(groupSummary([parent], false)).toEqual({ text: '执行了 1 次代码', failures: 0 });
    }
    expect(next.blocks[1]).toEqual({ kind: 'compaction', tokensBefore: 98000, tokensAfter: undefined, reason: undefined });
  });

  test('冷读回放原样恢复嵌套子工具、短名消歧与上下文压缩分隔块', () => {
    const [turn] = historyTurns([
      {
        role: 'user',
        text: '重构模块',
        messageCount: 2,
        recording: {
          anchorId: 'u1',
          started: 100,
          ended: 300,
          activities: [
            { at: 110, after: 0, event: { type: 'tool_start', toolCallId: 'e1', toolName: 'eval', payload: { code: 'x' } } },
            { at: 120, after: 0, event: { type: 'tool_start', toolCallId: 'r1', parentToolCallId: 'e1', toolName: 'read', payload: { path: 'a/index.ts' } } },
            { at: 130, after: 0, event: { type: 'tool_end', toolCallId: 'r1', parentToolCallId: 'e1', toolName: 'read', payload: { text: '1', read: { source: 'file', result: 'file', target: 'a/index.ts' } } } },
            { at: 140, after: 0, event: { type: 'tool_start', toolCallId: 'r2', parentToolCallId: 'e1', toolName: 'read', payload: { path: 'b/index.ts' } } },
            { at: 150, after: 0, event: { type: 'tool_end', toolCallId: 'r2', parentToolCallId: 'e1', toolName: 'read', payload: { text: '2', read: { source: 'file', result: 'file', target: 'b/index.ts' } } } },
            { at: 160, after: 0, event: { type: 'tool_end', toolCallId: 'e1', toolName: 'eval', payload: { text: 'done' } } },
            { at: 180, after: 0, event: { type: 'compaction', compaction: { tokensBefore: 72000 } } },
          ],
        },
      },
      { role: 'assistant', text: '重构完成' },
    ]);

    expect(turn.blocks.map(b => b.kind)).toEqual(['tool', 'compaction', 'text']);
    if (turn.blocks[0]?.kind === 'tool') {
      expect(turn.blocks[0].tool.nested?.length).toBe(2);
    }
    const names = shortNames(turn.blocks);
    expect(names.get('r1')).toBe('a/index.ts');
    expect(names.get('r2')).toBe('b/index.ts');
  });

  test('selectNextRequestId 保持当前作答焦点，并在乱序完成后落到相邻剩余请求', () => {
    const req1 = makeRequest('r1', 'c1');
    const req2 = makeRequest('r2', 'c2');
    const req3 = makeRequest('r3', 'c3');

    // 第 2 个请求到达时，保留正在处理的 r1 焦点
    expect(selectNextRequestId([req1, req2], 'r1')).toBe('r1');
    // 乱序先答复 r2（索引 1）时，r1 仍存在则维持 r1；若当前选中的正是 r2 则落到同索引 r3
    expect(selectNextRequestId([req1, req3], 'r1', 1)).toBe('r1');
    expect(selectNextRequestId([req1, req3], undefined, 1)).toBe('r3');
    // 答复最后一项 r3（索引 1）后落到前一项 r1
    expect(selectNextRequestId([req1], undefined, 1)).toBe('r1');
    expect(selectNextRequestId([], undefined, 0)).toBeUndefined();
  });
});
