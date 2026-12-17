import { expect, test } from 'bun:test';
import type { EventBody, SubagentEvent } from '@omp-bot/protocol';
import type { Turn } from '../model';
import { segments } from '../stream/groups';
import { historyTurns, reduceEvents } from './reduce';
import { agentIntent, agentKey, collaboration, controlTarget, descendants, requestFor } from '../subagents/model';
import { dropRequest, originatingTurn } from './subagents';

const empty: Turn = { id: 'view-turn', started: 100, user: '核对文档', blocks: [] };

function fact(id: string, kind: SubagentEvent['kind'], patch: Partial<SubagentEvent> = {}): EventBody {
  return { type: 'subagent', subagent: {
    id, kind, at: 105, turnId: 'worker-turn', batchId: 'batch-a', agentId: 'agent-a', toolCallId: 'task', ...patch,
  } };
}

test('主时间线在热更新和冷重开中保留派发位置，不吞 Eval 原始调用或后方连续工具', () => {
  const events: EventBody[] = [
    { type: 'tool_start', toolName: 'read', toolCallId: 'read' },
    { type: 'tool_start', toolName: 'task', toolCallId: 'task' },
    fact('start-a', 'start', { text: '**核查**', canControl: true }),
    fact('start-b', 'start', { agentId: 'agent-b' }),
    { type: 'tool_end', toolName: 'task', toolCallId: 'task' },
    { type: 'tool_start', toolName: 'bash', toolCallId: 'bash' },
    { type: 'tool_start', toolName: 'write', toolCallId: 'write' },
    fact('end-b', 'finish', { agentId: 'agent-b', status: 'done', text: '完成了' }),
    { type: 'tool_start', toolName: 'eval', toolCallId: 'eval' },
    fact('start-c', 'start', { agentId: 'agent-c', batchId: 'batch-b', toolCallId: 'eval' }),
    fact('start-d', 'start', { agentId: 'agent-d', batchId: 'batch-c', toolCallId: 'eval' }),
    { type: 'tool_end', toolName: 'eval', toolCallId: 'eval', payload: { text: 'Eval 实际结果' } },
  ];
  const expected = [['read'], 'batch-a', ['bash', 'write', 'eval'], 'batch-b', 'batch-c'];
  const execution = (turn: Turn) => segments(turn.blocks).flatMap<string | string[]>(part => part.kind === 'group'
    ? [part.tools.map(tool => tool.name)] : part.block.kind === 'subagent-batch' ? [part.block.batchId] : []);
  const live = reduceEvents(reduceEvents(empty, events.slice(0, 2), 100), events.slice(2), 200);
  const [cold] = historyTurns([{ role: 'user', text: empty.user, messageCount: 1, recording: {
    anchorId: empty.id, started: 100, ended: 220, activities: events.map((event, i) => ({ event, at: 101 + i, after: 0 })),
  } }]);
  expect(execution(live)).toEqual(expected);
  expect(execution(cold)).toEqual(expected);
  expect(cold.blocks).toContainEqual(expect.objectContaining({ tool: expect.objectContaining({ name: 'eval', output: 'Eval 实际结果' }) }));
});

test('重试、重复结束和迟到消息保留同一实例；同名新轮不继承控制权', () => {
  const start = fact('birth', 'start', { name: '审阅', text: '**开始**', canControl: true });
  const reply = fact('reply', 'message', { from: 'child', text: '阶段汇报' });
  const finish = fact('end', 'finish', { status: 'done', text: '**已完成**', at: 140 });
  const old = reduceEvents(empty, [start, reply, reply, fact('retry', 'retry', { attempt: 1, limit: 2, delayMs: 1000 }),
    finish, fact('stale', 'stopping'), fact('duplicate-end', 'finish', { status: 'stopped' }),
    fact('handoff', 'handoff', { text: '已送达', at: 150 }),
  ], 150);
  const second = reduceEvents({ ...empty, id: 'view-turn-2' }, [
    fact('new', 'start', { turnId: 'worker-turn-2', name: '审阅', canControl: true }),
    fact('parallel', 'start', { turnId: 'worker-turn-2', agentId: 'child', parentId: 'agent-a', name: '审阅', canControl: true }),
  ], 160);
  const view = collaboration([old, second]);
  const prior = view.agents.get(agentKey('worker-turn', 'agent-a'))!;
  const current = view.agents.get(agentKey('worker-turn-2', 'agent-a'))!;
  expect(prior.status).toBe('done');
  expect(prior.events.map(event => event.id)).toEqual(['birth', 'reply', 'retry', 'end', 'handoff']);
  expect(descendants(view, current).map(agent => agent.id)).toEqual(['child']);
  const chat = { running: true, turns: [old, second], tab: { status: 'ready', runtimeEpoch: 6 } } as const;
  expect(controlTarget({ ...chat, turns: [old, second] }, prior)).toBeUndefined();
  expect(controlTarget({ ...chat, turns: [old, second] }, current)).toBe(6);
  expect(controlTarget({ ...chat, turns: [old, { ...second, ended: 200 }] }, current)).toBeUndefined();
});

test('撤销待处理请求只摘除匹配的身份；切换详情不消费队首', () => {
  const events = [fact('root', 'start', { name: '审阅' }), fact('nested', 'start', { agentId: 'child', parentId: 'agent-a' })];
  const view = collaboration([reduceEvents(empty, events, 105)]);
  const agent = view.agents.get(agentKey('worker-turn', 'child'))!;
  const queue = [
    { requestId: 'parent', request: { meta: { subagent: { agentId: 'agent-a', turnId: 'worker-turn', name: '审阅' } } } },
    { requestId: 'nested', request: { meta: { subagent: { agentId: 'child', turnId: 'worker-turn', name: '审阅' } } } },
    { requestId: 'same-name', request: { meta: { subagent: { agentId: 'child', turnId: 'old-round', name: '审阅' } } } },
  ] as const;
  expect(requestFor(queue, agent)?.requestId).toBe('nested');
  expect(requestFor(dropRequest([...queue], 'nested'), agent)).toBeUndefined();
  expect(queue[0].requestId).toBe('parent');
});

test('新轮运行时收到上轮子代理的结算，仍只回填上轮原派发', () => {
  const prior = { ...reduceEvents(empty, [fact('start', 'start')], 110), ended: 120 };
  const next = reduceEvents({ ...empty, id: 'new-view-turn' }, [fact('new', 'start', { turnId: 'new-worker-turn' })], 140);
  const late = fact('late', 'finish', { status: 'done', text: '另一个运行已完成' });
  const turns = [prior, next];
  const target = originatingTurn(turns, late.subagent!.turnId);
  expect(target).toBe(0);
  turns[target] = reduceEvents(turns[target], [late], 150);
  expect(collaboration(turns).agents.get(agentKey('worker-turn', 'agent-a'))?.status).toBe('done');
  expect(collaboration(turns).agents.get(agentKey('new-worker-turn', 'agent-a'))?.status).toBe('running');
});

test('审批回执和双向消息随活动序号原位冷读；不会重新赋予控制权', () => {
  const origin = { turnId: 'worker-turn', agentId: 'agent-a', name: '核对代理' };
  const initial = fact('start', 'start', { text: '校对第一节', canControl: true, avatar: 6 });
  const note = fact('note', 'message', { from: 'user', text: '也检查第二节' });
  const reply = fact('report', 'message', { from: 'child', text: '**第一节通过**' });
  const [cold] = historyTurns([
    { role: 'user', text: '校对文档', messageCount: 3, recording: { anchorId: 'record', started: 100, ended: 150, activities: [
      { event: initial, after: 0, at: 102 },
      { event: note, after: 1, at: 115 },
      { rows: [{ title: '命令审批', operation: '检查第二节', text: '拒绝' }], subagent: origin, after: 1, at: 120 },
      { event: reply, after: 2, at: 130 },
    ] } },
    { role: 'assistant', text: '先分派一位代理。' },
    { role: 'assistant', text: '我将另外检查格式。' },
  ]);
  expect(cold.blocks).toMatchObject([
    { kind: 'subagent-batch', batchId: 'batch-a' },
    { kind: 'subagent-event', event: { id: 'start', text: '校对第一节' } },
    { kind: 'text', text: '先分派一位代理。' },
    { kind: 'subagent-event', event: { id: 'note', from: 'user' } },
    { kind: 'answers', origin, rows: [{ text: '拒绝' }] },
    { kind: 'text', text: '我将另外检查格式。' },
    { kind: 'subagent-event', event: { id: 'report', from: 'child' } },
  ]);
  const view = collaboration([cold]);
  const agent = view.agents.get(agentKey(origin.turnId, origin.agentId))!;
  expect(agent).toMatchObject({ avatar: 6, status: 'unrecorded', replayed: true });
  expect(controlTarget({ running: true, turns: [cold], tab: { status: 'ready', runtimeEpoch: 8 } }, agent)).toBeUndefined();
});

test('异步子代理进度插在两个令牌之间时，主代理的末帧只补缺一次', () => {
  const events: EventBody[] = [
    fact('start', 'start'),
    { type: 'message_start', role: 'assistant' },
    { type: 'message_delta', deltaKind: 'text', delta: '我已读完' },
    fact('report', 'message', { from: 'child', text: '阶段回报' }),
    fact('activity', 'tool', { toolName: 'Read', text: '子代理在读文件' }),
    { type: 'message_delta', deltaKind: 'text', delta: '主文档' },
    { type: 'message_end', role: 'assistant', payload: { text: '我已读完主文档。' } },
  ];
  const live = reduceEvents(empty, events, 150);
  expect(live.blocks.flatMap(block => block.kind === 'text' ? [block.text] : [])).toEqual(['我已读完主文档。']);
  expect(segments(live.blocks).filter(part => part.kind === 'reply' && part.block.kind === 'subagent-event')
    .map(part => part.kind === 'reply' && part.block.kind === 'subagent-event' ? part.block.event.text : undefined)).toEqual(['阶段回报']);
});

test('同次调用的审批是单独事实，不把无正文间隔的 Bash 和 Write 切成两组', () => {
  const [turn] = historyTurns([{ role: 'user', text: '核对项目', messageCount: 1, recording: {
    anchorId: 'tool-approvals', started: 100, ended: 150, activities: [
      { after: 0, at: 100, event: { type: 'tool_start', toolName: 'bash', toolCallId: 'b' } },
      { after: 0, at: 110, toolCallId: 'b', rows: [{ title: '命令审批', text: '同意本次', operation: '检查目录' }] },
      { after: 0, at: 120, event: { type: 'tool_end', toolName: 'bash', toolCallId: 'b' } },
      { after: 0, at: 130, event: { type: 'tool_start', toolName: 'write', toolCallId: 'w' } },
      { after: 0, at: 150, event: { type: 'tool_end', toolName: 'write', toolCallId: 'w' } },
    ],
  } }]);
  const parts = segments(turn.blocks);
  expect(parts.map(part => part.kind === 'group' ? part.tools.map(tool => tool.name) : part.block.kind)).toEqual([
    ['bash', 'write'], 'answers',
  ]);
  expect(turn.blocks[1]).toMatchObject({ kind: 'answers', rows: [{ text: '同意本次' }] });
});

test('首条委派事件迟到时，按真实工具身份找到已结算的原轮', () => {
  const prior = reduceEvents(empty, [
    { type: 'tool_start', toolName: 'task', toolCallId: 'detached-dispatch' },
    { type: 'tool_end', toolName: 'task', toolCallId: 'detached-dispatch', payload: { text: '已移交' } },
    { type: 'agent_end' },
  ], 120);
  const next = { ...empty, id: 'new-visible-turn' };
  const event = fact('late-start', 'start', { toolCallId: 'detached-dispatch' });
  expect(originatingTurn([prior, next], event.subagent!.turnId, event.subagent!.toolCallId)).toBe(0);
  expect(originatingTurn([prior, next], event.subagent!.turnId, 'other-dispatch')).toBe(-1);
  const rootOnly = reduceEvents(empty, [{ type: 'agent_start', turnId: 'other-closed-turn' }, { type: 'agent_end' }], 120);
  expect(originatingTurn([rootOnly, next], 'other-closed-turn')).toBe(0);
});

test('迟到阶段消息保留主流位置，却不切断后续相邻的主工具', () => {
  const turn = reduceEvents(empty, [
    fact('start', 'start'),
    { type: 'tool_start', toolName: 'bash', toolCallId: 'b' },
    fact('report', 'message', { from: 'child', text: '子代理已看过文档' }),
    { type: 'tool_start', toolName: 'write', toolCallId: 'w' },
  ], 120);
  const parts = segments(turn.blocks);
  expect(parts.map(part => part.kind === 'group' ? part.tools.map(tool => tool.name) : part.block.kind)).toEqual([
    'subagent-batch', ['bash', 'write'], 'subagent-event',
  ]);
});

test('agentIntent 活跃时取最新工具或流式工具意图，结束或缺失时回退任务首行标题', () => {
  const activeTurn = reduceEvents(empty, [
    fact('s1', 'start', { text: '## 第 1 步\n核查协议定义\n详细说明第二行' }),
    fact('t1', 'tool', { toolName: 'read', text: '读取协议文件' }),
  ], 120);
  const activeAgent = collaboration([activeTurn]).agents.get(agentKey('worker-turn', 'agent-a'))!;
  expect(agentIntent(activeAgent)).toBe('读取协议文件');

  const streamToolTurn = reduceEvents(empty, [
    fact('s1', 'start', { text: '# 审查任务\n细节' }),
    fact('st1', 'stream', { stream: { type: 'tool_start', toolCallId: 'c1', toolName: 'bash', intent: '运行回归测试' } }),
  ], 120);
  const streamAgent = collaboration([streamToolTurn]).agents.get(agentKey('worker-turn', 'agent-a'))!;
  expect(agentIntent(streamAgent)).toBe('运行回归测试');

  const emptyToolTurn = reduceEvents(empty, [
    fact('s1', 'start', { text: '## 第 1 步\n核查协议定义\n详细说明第二行' }),
    fact('t1', 'tool', { toolName: 'read', text: '旧意图' }),
    fact('t2', 'tool', { toolName: 'bash' }),
  ], 120);
  expect(agentIntent(collaboration([emptyToolTurn]).agents.get(agentKey('worker-turn', 'agent-a'))!)).toBe('核查协议定义');

  const settledTurn = reduceEvents(activeTurn, [fact('f1', 'finish', { status: 'done', text: '最终输出', at: 150 })], 150);
  expect(agentIntent(collaboration([settledTurn]).agents.get(agentKey('worker-turn', 'agent-a'))!)).toBe('核查协议定义');

  const blankTurn = reduceEvents(empty, [fact('s1', 'start')], 120);
  expect(agentIntent(collaboration([blankTurn]).agents.get(agentKey('worker-turn', 'agent-a'))!)).toBeUndefined();
});

test('applySubagent 接收运行中的流式事件并在终态后拒绝迟到的流式增量', () => {
  const turn = reduceEvents(empty, [
    fact('s1', 'start', { text: '分析代码' }),
    fact('st1', 'stream', { stream: { type: 'tool_start', toolCallId: 'c1', toolName: 'read', payload: { path: 'a.ts' } } }),
    fact('f1', 'finish', { status: 'done', text: '完成', at: 200 }),
    fact('late-st', 'stream', { stream: { type: 'message_delta', role: 'assistant', deltaKind: 'text', delta: '迟到' } }),
  ], 210);
  const agent = collaboration([turn]).agents.get(agentKey('worker-turn', 'agent-a'))!;
  expect(agent.events.filter(e => e.kind === 'stream').map(e => e.id)).toEqual(['st1']);
});