import { expect, test } from 'bun:test';
import { historyTurns, reduceEvents } from './reduce';
import type { Turn } from '../model';

const first: Turn = { id: 'r', user: '看看这个项目', started: 100, blocks: [] };

test('并行工具逆序结束，原位置回看；完成消息不重复正文，中间轮不结算', () => {
  const active = reduceEvents(first, [
    { type: 'message_delta', deltaKind: 'text', delta: '先看' },
    { type: 'message_end', role: 'assistant', payload: { text: '先看', usage: { input: 5, output: 1, cost: 0.1 } } },
    { type: 'tool_start', toolCallId: 'a', toolName: 'read', payload: { path: 'a.txt' } },
    { type: 'tool_start', toolCallId: 'b', toolName: 'bash', payload: { command: 'echo' } },
    { type: 'tool_update', toolCallId: 'b', payload: { delta: '运行' } },
    { type: 'tool_update', toolCallId: 'b', payload: { text: '运行结束' } },
    { type: 'tool_end', toolCallId: 'b', payload: { exitCode: 0 } },
    { type: 'tool_end', toolCallId: 'a', isError: true, payload: { text: '文件不存在' } },
    { type: 'turn_end' },
  ], 200);
  expect(active.ended).toBeUndefined();
  expect(active.blocks).toMatchObject([
    { kind: 'text', text: '先看' },
    { kind: 'tool', tool: { id: 'a', status: 'error', output: '文件不存在' } },
    { kind: 'tool', tool: { id: 'b', status: 'success', output: '运行结束', exitCode: 0 } },
  ]);
  const done = reduceEvents(active, [
    { type: 'message_delta', deltaKind: 'thinking', delta: '不可展示' },
    { type: 'message_end', role: 'assistant', payload: { text: '完整回答', usage: { input: 20, output: 4, cost: 0.4 } } },
    { type: 'agent_end' },
  ], 500);
  expect(done.ended).toBe(500);
  expect(done.usage).toEqual({ input: 25, output: 5, cost: 0.5 });
  expect(done.blocks.at(-1)).toEqual({ kind: 'text', text: '完整回答' });
  expect(JSON.stringify(done)).not.toContain('不可展示');
});

test('仅移除没有获准执行的活动，保留审批回显和并行工具的真实错误', () => {
  const rows = [{ title: '工具审批', text: '已拒绝', operation: '写入文件' }];
  const active = reduceEvents(first, [
    { type: 'tool_start', toolCallId: 'w', toolName: 'write' },
    { type: 'tool_start', toolCallId: 'r', toolName: 'read' },
  ], 100);
  active.blocks.push({ kind: 'answers', rows });
  const done = reduceEvents(active, [
    { type: 'tool_end', toolCallId: 'w', isError: true, payload: { denied: true } },
    { type: 'tool_end', toolCallId: 'r', isError: true, payload: { text: '文件不存在' } },
  ], 120);
  expect(done.blocks).toMatchObject([
    { kind: 'tool', tool: { id: 'r', status: 'error', output: '文件不存在' } },
    { kind: 'answers', rows },
  ]);
});

test('流中断保留已到达的正文与错误而不是补成成功', () => {
  const end = reduceEvents(first, [
    { type: 'message_delta', deltaKind: 'text', delta: '部分内容' },
    { type: 'message_end', role: 'assistant', payload: { error: '连接中断' } },
    { type: 'agent_end' },
  ], 300);
  expect(end.error).toBe('连接中断');
  expect(end.blocks).toEqual([{ kind: 'text', text: '部分内容' }]);
});

test('上游重试成功后不再显示中间失败提示', () => {
  const retried = reduceEvents(first, [
    { type: 'message_end', role: 'assistant', payload: { error: '模型请求失败' } },
    { type: 'message_end', role: 'assistant', payload: { text: '已恢复' } },
    { type: 'agent_end' },
  ], 300);
  expect(retried.error).toBeUndefined();
  expect(retried.blocks).toEqual([{ kind: 'text', text: '已恢复' }]);
});

test('冷读保留无正文工具用量和中止状态，不把断连时的提问标记成完成', () => {
  const turns = historyTurns([
    { role: 'user', text: '查看文件' },
    { role: 'assistant', text: '', usage: { input: 100, output: 10 } },
    { role: 'assistant', text: '部分内容', usage: { input: 130, output: 3 }, outcome: 'aborted' },
    { role: 'user', text: '错误请求' }, { role: 'assistant', text: '', outcome: 'error' },
    { role: 'user', text: '断连请求' },
  ]);
  expect(turns[0].usage).toMatchObject({ input: 230, output: 13 });
  expect(turns[0].blocks).toEqual([{ kind: 'text', text: '部分内容' }]);
  expect(turns.map(turn => turn.error)).toEqual(['已停止', '模型请求失败', '未收到回复']);
});

test('冷历史同一次提问的多次模型回复属于同一轮且原文缩进不丢', () => {
  const turns = historyTurns([
    { role: 'user', text: '代码' }, { role: 'assistant', text: '读取后' },
    { role: 'assistant', text: '    let a = 1;\n' }, { role: 'user', text: '再发一次' },
  ]);
  expect(turns.map(t => [t.user, t.blocks])).toEqual([
    ['代码', [{ kind: 'text', text: '读取后' }, { kind: 'text', text: '    let a = 1;\n' }]],
    ['再发一次', []],
  ]);
});
