import { expect, test } from 'bun:test';
import { historyTurns, reduceEvents } from './reduce';
import { generationRate, type Turn } from '../model';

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

test('正文后的思考按增量拼接，显式结束停表，切到工具和停止清除临时内容', () => {
  const active = reduceEvents(first, [
    { type: 'message_delta', deltaKind: 'text', delta: '先检查。' },
    { type: 'message_delta', deltaKind: 'thinking' },
    { type: 'message_delta', deltaKind: 'thinking', delta: '核对' },
  ], 120);
  const more = reduceEvents(active, [{ type: 'message_delta', deltaKind: 'thinking', delta: '结果' }], 180);
  expect(active.progress).toMatchObject({ text: '核对' });
  expect(more.progress).toEqual({ kind: 'thinking', started: 120, text: '核对结果' });
  expect(more.blocks).toEqual([{ kind: 'text', text: '先检查。' }]);
  expect(reduceEvents(more, [{ type: 'message_delta', deltaKind: 'thinking_end' }], 210).progress)
    .toMatchObject({ ended: 210, text: '核对结果' });
  expect(reduceEvents(more, [{ type: 'agent_end' }], 220).progress).toBeUndefined();
  const preparing = reduceEvents(more, [{ type: 'message_delta', deltaKind: 'tool_call', toolName: 'bash' }], 240);
  expect(preparing.progress).toMatchObject({ kind: 'tool', name: 'bash' });
  const running = reduceEvents(preparing, [
    { type: 'tool_start', toolName: 'bash', toolCallId: 'cmd', intent: '检查依赖', payload: { command: 'ls' } },
  ], 260);
  expect(running.progress).toBeUndefined();
  expect(running.blocks.at(-1)).toMatchObject({ kind: 'tool', tool: { intent: '检查依赖' } });
});

test('思考空等待、末帧补文及定性、延迟和重复帧不打乱新标题', () => {
  const start = { type: 'message_delta', deltaKind: 'thinking', thinkingId: 1 } as const;
  const waiting = reduceEvents(first, [start], 130);
  expect(waiting.progress).toEqual({ kind: 'thinking', started: 130, text: '', id: 1 });
  const end = { ...start, deltaKind: 'thinking_end', thinkingSummary: true, delta: '只在结束时到达。' } as const;
  const only = reduceEvents(waiting, [end], 180);
  expect(only.progress).toMatchObject({ summary: true, started: 130, ended: 180, text: end.delta });
  const early = reduceEvents(waiting, [{ ...start, delta: end.delta, thinkingSummary: false }], 150);
  expect(reduceEvents(early, [end], 180).progress).toEqual(only.progress);
  const late = reduceEvents(only, [end, { type: 'message_delta', delta: '  ' }, { type: 'turn_end' }], 200);
  expect(late.progress).toEqual(only.progress);
  const newMessage = reduceEvents(late, [{ type: 'message_start', role: 'assistant' }, { ...start, delta: '新消息' }], 220);
  expect(newMessage.progress).toEqual({ kind: 'thinking', id: 1, started: 220, text: '新消息' });
  const next = reduceEvents(late, [{ ...start, thinkingId: 2, delta: '下一段' }, end], 230);
  expect(next.progress).toMatchObject({ started: 230, text: '下一段' });
  expect(reduceEvents(next, [{ type: 'message_delta', delta: '开始正文' }, end], 250).progress).toBeUndefined();
  expect(reduceEvents(next, [{ type: 'message_end', role: 'assistant', payload: { error: '已中断' } }, end], 250).progress).toBeUndefined();
});

test('同消息末帧可补叙述，插话、空白消息、回执和实际读取在冷读时保持原序', () => {
  const live = reduceEvents(first, [{ type: 'message_delta', delta: '结论' },
    { type: 'message_end', role: 'assistant', payload: { text: '说明。结论' } }], 110);
  expect(live.blocks).toEqual([{ kind: 'text', text: '说明。结论' }]);
  const read = { source: 'directory', result: 'directory', target: 'docs' };
  const [turn] = historyTurns([
    { role: 'user', text: '原请求', recording: { anchorId: 'r', started: 100, ended: 180, activities: [
      { at: 102, after: 0, event: { type: 'tool_start', toolName: 'read', toolCallId: 'd' } },
      { at: 140, after: 1, rows: [{ title: '批准', text: '同意', operation: '写入' }] },
      { at: 150, after: 2, event: { type: 'tool_end', toolName: 'read', toolCallId: 'd', payload: { read, text: '清单' } } },
    ] }, messageCount: 4 },
    { role: 'assistant', text: ' \n', usage: { input: 2, output: 1 } },
    { role: 'user', text: '插话' }, { role: 'assistant', text: '说明。结论' },
  ]);
  expect(turn.blocks).toMatchObject([{ kind: 'tool', tool: { read, snapshot: { result: true, read, text: '清单' } } },
    { kind: 'user', text: '插话' }, { kind: 'answers' }, { kind: 'text', text: '说明。结论' }]);
});

test('同文用户条目按交付顺序独立定位，结算锚点和旧记录助手锚点不作编辑目标', () => {
  const user = { kind: 'user', text: '再来' } as const;
  const blocks = [user, { kind: 'text', text: '继续' } as const, user];
  const settlement = { anchorId: 'main', settlementId: 'record', started: 100, ended: 200,
    userEntryIds: ['main', 'firstSteer', 'secondSteer'] };
  const done = reduceEvents({ ...first, user: '再来', blocks }, [{ type: 'agent_end', settlement }], 200);
  expect(done).toMatchObject({ userEntry: 'main', settlementId: 'record', blocks: [
    { userEntry: 'firstSteer' }, { kind: 'text' }, { userEntry: 'secondSteer' },
  ] });
  const [old, current] = historyTurns([
    { role: 'user', text: '再来', entryId: 'old' },
    { role: 'assistant', text: '旧回答', entryId: 'assistant' },
    { role: 'user', text: '再来', entryId: 'main', settlementId: 'record', messageCount: 4,
      recording: { ...settlement, activities: [] } },
    { role: 'user', text: '再来', entryId: 'firstSteer' },
    { role: 'assistant', text: '继续' },
    { role: 'user', text: '再来', entryId: 'secondSteer' },
  ]);
  expect(old).toMatchObject({ userEntry: 'old', anchorId: 'assistant' });
  expect(current).toMatchObject({ userEntry: done.userEntry, settlementId: done.settlementId, blocks: done.blocks });
  const mismatch = reduceEvents({ ...first, blocks: [user] }, [{ type: 'agent_end', settlement }], 200);
  expect(mismatch.blocks[0]).not.toHaveProperty('userEntry');
});

test('无索引用户保留原始快照定位，插话前的半轮不显示旧结算费用或错误', () => {
  const legacyTarget = { snapshot: 'abc', messageIndex: 2 };
  const [legacy, prefix] = historyTurns([
    { role: 'user', text: '旧请求', legacyTarget },
    { role: 'user', text: '执行', entryId: 'start', messageCount: 2, settlementId: 'partial',
      recording: { anchorId: 'start', started: 100, ended: 100, partial: true, activities: [] } },
    { role: 'assistant', text: '已读取', usage: { input: 11, output: 22 }, outcome: 'error' },
  ]);
  expect(legacy.userEntry).toEqual(legacyTarget);
  expect(prefix).toMatchObject({ settlementId: 'partial', blocks: [{ kind: 'text', text: '已读取' }] });
  expect(prefix.usage).toBeUndefined();
  expect(prefix.error).toBeUndefined();
});

test('没有全文的 Read 保留实际返回值，旧记录、失败和空输出都有文件入口', () => {
  const run = reduceEvents(first, [
    { type: 'tool_start', toolName: 'read', toolCallId: 'a', payload: { path: '子目录/图像.jpg' } },
    { type: 'tool_start', toolName: 'read', toolCallId: 'b', payload: { path: '数据.dat' } },
    { type: 'tool_start', toolName: 'read', toolCallId: 'c', payload: { path: '大文件.txt:2' } },
    { type: 'tool_end', toolCallId: 'c', payload: { readPath: '/项目/大文件.txt', text: '节选' } },
    { type: 'tool_end', toolCallId: 'a', isError: true, payload: { text: '文件丢失' } },
    { type: 'tool_end', toolCallId: 'b', payload: {} },
  ], 120);
  expect(run.blocks).toMatchObject([
    { tool: { status: 'error', snapshot: { path: '子目录/图像.jpg', text: '文件丢失', result: true } } },
    { tool: { snapshot: { path: '数据.dat', text: '', result: true } } },
    { tool: { snapshot: { path: '/项目/大文件.txt', text: '节选', result: true } } },
  ]);
});

test('并行生图按调用位置保留多张结果，失败调用不复用图片，冷读不重放进度', () => {
  const images = [{ ref: 'a', mimeType: 'image/png' }, { ref: 'b', mimeType: 'image/webp' }];
  const events = [
    { type: 'tool_start', toolName: 'generate_image', toolCallId: 'a' },
    { type: 'tool_start', toolName: 'generate_image', toolCallId: 'b' },
    { type: 'tool_end', toolName: 'generate_image', toolCallId: 'b', isError: true, payload: { text: '生成失败' } },
    { type: 'tool_end', toolName: 'generate_image', toolCallId: 'a', payload: { generatedImages: images } },
  ] as const;
  const live = reduceEvents(first, [...events, { type: 'agent_end' }], 130);
  const [cold] = historyTurns([{
    role: 'user', text: first.user, messageCount: 1,
    recording: { anchorId: 'r', started: 100, ended: 130, activities: events.map(event => ({ event, at: 130, after: 0 })) },
  }]);
  expect(cold.blocks).toEqual(live.blocks);
  expect(live.blocks).toMatchObject([
    { kind: 'tool', tool: { id: 'a', status: 'success', generatedImages: images } },
    { kind: 'tool', tool: { id: 'b', status: 'error', output: '生成失败' } },
  ]);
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

test('实时与冷读的平均速度含无正文的工具调用和重试，只计模型时间', () => {
  const tool = { input: 10, output: 4, durationMs: 62.5, cost: 0.01 };
  const rejection = { input: 0, output: 0, durationMs: 900, cost: 0 };
  const retry = { input: 30, output: 0, durationMs: 40, cost: 0.02 };
  const reply = { input: 40, output: 21, durationMs: 397.5, cost: 0.03 };
  const start = { type: 'tool_start', toolName: 'read', toolCallId: 'a' } as const;
  const end = { type: 'tool_end', toolName: 'read', toolCallId: 'a' } as const;
  const active = reduceEvents(first, [
    { type: 'message_end', role: 'assistant', payload: { text: '', usage: tool } }, start,
  ], 200);
  const live = reduceEvents(active, [
    end, { type: 'turn_end' },
    { type: 'message_start', role: 'assistant' },
    { type: 'message_end', role: 'assistant', payload: { error: '无计量的拒绝' } },
    { type: 'message_end', role: 'assistant', payload: { error: '未计费的拒绝', usage: rejection } },
    { type: 'message_end', role: 'assistant', payload: { error: '连接中断', usage: retry } },
    { type: 'message_start', role: 'assistant' },
    { type: 'message_end', role: 'assistant', payload: { text: '已恢复', usage: reply } },
    { type: 'agent_end' },
  ], 40_100);
  const [cold] = historyTurns([
    { role: 'user', text: first.user, messageCount: 6, recording: { anchorId: 'r', started: 100, ended: 40_100,
      activities: [{ at: 200, after: 0, event: start }, { at: 39_500, after: 0, event: end }] } },
    { role: 'assistant', text: '', usage: tool },
    { role: 'assistant', text: '', outcome: 'error' },
    { role: 'assistant', text: '', outcome: 'error', usage: rejection },
    { role: 'assistant', text: '', outcome: 'error', usage: retry },
    { role: 'assistant', text: '已恢复', usage: reply },
  ]);
  expect(live.error).toBeUndefined();
  expect(cold.error).toBeUndefined();
  expect(live.usage).toMatchObject({ input: 80, output: 25, durationMs: 500, cost: 0.06 });
  expect(cold.usage).toEqual(live.usage);
  expect(generationRate(live)).toBe(50);
  expect(generationRate(cold)).toBe(50);
});

test('不足 100 毫秒或零输出不报速度，下限按全轮模型耗时合计', () => {
  const record = (output: number, durationMs: number) => ({
    type: 'message_end', role: 'assistant', payload: { usage: { input: 7, output, durationMs } },
  } as const);
  const brief = reduceEvents(first, [record(4, 45), record(6, 54)], 1000);
  expect(generationRate(brief)).toBeUndefined();
  const enough = reduceEvents(brief, [record(0, 1)], 1100);
  expect(generationRate(enough)).toBe(100);
  const noOutput = reduceEvents(first, [record(0, 200)], 1000);
  expect(generationRate(noOutput)).toBeUndefined();
});

test('中途缺词元、缺耗时或消息只到增量时不以已知子集冒充整轮', () => {
  const measured = { input: 10, output: 20, durationMs: 200 };
  const untimed = { input: 12, output: 3 };
  for (const missing of [undefined, untimed]) {
    for (const usages of [[missing, measured], [measured, missing]]) {
      const live = reduceEvents(first, usages.map(usage => ({
        type: 'message_end', role: 'assistant', payload: { usage },
      })), 1000);
      const [cold] = historyTurns([{ role: 'user', text: first.user },
        ...usages.map(usage => ({ role: 'assistant' as const, text: '部分内容', usage }))]);
      expect(live.usage?.output).toBe(missing ? 23 : 20);
      expect(live.usage).toEqual(cold.usage);
      expect(generationRate(live)).toBeUndefined();
      expect(generationRate(cold)).toBeUndefined();
    }
  }
  const partial = reduceEvents(first, [
    { type: 'message_end', role: 'assistant', payload: { usage: measured } },
    { type: 'message_start', role: 'assistant' },
    { type: 'message_delta', deltaKind: 'text', delta: '只收到一部分' },
  ], 1000);
  const interrupted = reduceEvents(partial, [{ type: 'agent_end' }], 1100);
  expect(interrupted.blocks).toEqual([{ kind: 'text', text: '只收到一部分' }]);
  expect(generationRate(interrupted)).toBeUndefined();
  const recovered = reduceEvents(partial, [
    { type: 'message_end', role: 'assistant', payload: { text: '', error: '连接中断' } },
    { type: 'message_end', role: 'assistant', payload: { text: '已恢复', usage: measured } },
    { type: 'agent_end' },
  ], 1500);
  expect(recovered.error).toBeUndefined();
  expect(generationRate(recovered)).toBeUndefined();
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

test('专业卡片与电脑操作只记录对应工具的真实结果；停止保留操作证据，冷读不再次执行', () => {
  const evalImages = [{ ref: 'screen', mimeType: 'image/png' }];
  const pending = [{ id: 1, action: 'screenshot', status: 'running', started: 2 }] as const;
  const computer = [{ ...pending[0], status: 'complete', ended: 3, images: evalImages }];
  const presentation = { kind: 'todo', total: 1, completed: 1, items: [{ text: '结束', state: 'completed', phase: '验收' }] };
  const events = [
    { type: 'tool_start', toolName: 'eval', toolCallId: 'e' },
    { type: 'tool_start', toolName: 'todo', toolCallId: 't' },
    { type: 'tool_update', toolName: 'eval', toolCallId: 'e', payload: { computer: pending } },
    { type: 'tool_end', toolName: 'todo', toolCallId: 't', payload: { presentation } },
    { type: 'tool_end', toolName: 'eval', toolCallId: 'e', payload: { computer, evalImages } },
  ] as const;
  const partial = reduceEvents(first, events.slice(0, 3), 2);
  expect(partial.blocks[0]).toMatchObject({ tool: { computer: pending } });
  const live = reduceEvents(partial, events.slice(3), 4);
  const [cold] = historyTurns([{ role: 'user', text: '查看截图', messageCount: 1, recording: {
    anchorId: 'u', started: 1, ended: 5, activities: events.filter(e => e.type !== 'tool_update').map(event => ({ at: 2, after: 0, event })),
  } }]);
  for (const turn of [live, cold]) {
    expect(turn.blocks).toMatchObject([{ tool: { computer, evalImages } }, { tool: { presentation } }]);
    expect(turn.blocks[1]).not.toHaveProperty('tool.evalImages');
  }
  const stopped = reduceEvents(partial, [{ ...events[4], isError: true, payload: { computer: [{ ...pending[0], status: 'stopped' }] } }], 4);
  expect(stopped.blocks[0]).toMatchObject({ tool: { status: 'error', computer: [{ status: 'stopped' }] } });
  expect(stopped.blocks[0]).not.toHaveProperty('tool.evalImages');
});

test('同一批编辑的多份可核验差异在冷热态保持顺序，不混入失败调用', () => {
  const snapshots = ['a', 'b'].map(path => ({ path, before: '旧', text: '新' }));
  const open = { type: 'tool_start', toolName: 'edit', toolCallId: 'e', payload: {} } as const;
  const end = { ...open, type: 'tool_end', payload: { snapshots } } as const;
  const [turn] = historyTurns([{ role: 'user', text: '批量修改', messageCount: 1,
    recording: { anchorId: 'u', started: 4, ended: 8, activities: [
      { after: 0, at: 5, event: open }, { after: 0, at: 7, event: end },
    ] } }]);
  const live = reduceEvents(first, [open, end], 7);
  expect(turn.blocks).toMatchObject([{ kind: 'tool', tool: { snapshots, status: 'success' } }]);
  expect(live.blocks).toMatchObject([{ kind: 'tool', tool: { snapshots, status: 'success' } }]);
  expect(reduceEvents(first, [open, { ...end, isError: true }], 7).blocks[0]).not.toHaveProperty('tool.snapshots');
});

test('完整结算、未结算的历史分别保留后台作业证据，不借用相邻轮次的终态', () => {
  const job = { anchorId: 'u', jobId: 'watch', generation: 1, type: 'bash', origin: 'shellChild', label: '检查',
    startedAt: 1, endedAt: 4, status: 'completed', exitCode: 0 } as const;
  const turns = historyTurns([
    { role: 'user', text: '第一轮', recording: { anchorId: 'u', started: 1, ended: 5, activities: [], jobs: [job] }, messageCount: 2 },
    { role: 'assistant', text: '结束' },
    { role: 'user', text: '第二轮', jobs: [{ ...job, anchorId: 'v', generation: 2, status: 'failed', exitCode: 3 }] },
    { role: 'user', text: '第三轮' },
  ]);
  expect(turns.map(t => t.jobs?.map(j => [j.generation, j.exitCode]))).toEqual([[[1, 0]], [[2, 3]], undefined]);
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

test('无后续工具调用的正文结束后立即允许展示改动卡，后台唤醒后先收起再更新', () => {
  const withTool = reduceEvents(first, [
    { type: 'message_start', role: 'assistant' },
    { type: 'message_delta', delta: '先修改文件' },
    { type: 'message_end', role: 'assistant', payload: { text: '先修改文件', toolUse: true } },
    { type: 'tool_start', toolCallId: 'w1', toolName: 'edit', payload: { path: 'a.ts' } },
    { type: 'tool_end', toolCallId: 'w1', toolName: 'edit', payload: { snapshot: { path: '/p/a.ts', before: '1\n', text: '2\n' } } },
    { type: 'turn_end' },
  ], 150);
  expect(withTool.diffReady).toBeUndefined();

  // 后台任务仍在运行（尚未收到 agent_end），但模型已输出无工具调用的最终正文。
  const paused = reduceEvents(withTool, [
    { type: 'message_start', role: 'assistant' },
    { type: 'message_delta', delta: '已改完 a.ts，后台测试运行中。' },
    { type: 'message_end', role: 'assistant', payload: { text: '已改完 a.ts，后台测试运行中。', toolUse: false } },
    { type: 'turn_end' },
  ], 200);
  expect(paused.ended).toBeUndefined();
  expect(paused.diffReady).toBe(true);

  // 后台任务唤醒模型继续推理时，在收到 turn_start 等待首字阶段即先暂收起改动卡，直到新一轮正文无工具调用结束。
  const waking = reduceEvents(paused, [{ type: 'turn_start' }], 250);
  expect(waking.diffReady).toBeUndefined();
  const resumed = reduceEvents(waking, [{ type: 'message_start', role: 'assistant' }], 260);
  expect(resumed.diffReady).toBeUndefined();

  const updated = reduceEvents(resumed, [
    { type: 'message_delta', delta: '后台任务通过，全部完成。' },
    { type: 'message_end', role: 'assistant', payload: { text: '后台任务通过，全部完成。', toolUse: false } },
  ], 300);
  expect(updated.diffReady).toBe(true);

  const settled = reduceEvents(updated, [{ type: 'agent_end' }], 340);
  expect(settled.ended).toBe(340);
  expect(settled.diffReady).toBeUndefined();

  // 仅空白正文或报错结束不得提前触发改动卡。
  const empty = reduceEvents(withTool, [
    { type: 'message_start', role: 'assistant' },
    { type: 'message_end', role: 'assistant', payload: { text: '   ', toolUse: false } },
  ], 360);
  expect(empty.diffReady).toBeUndefined();
  const errored = reduceEvents(withTool, [
    { type: 'message_start', role: 'assistant' },
    { type: 'message_end', role: 'assistant', payload: { text: '失败说明', toolUse: false, error: '请求失败' } },
  ], 380);
  expect(errored.diffReady).toBeUndefined();
});

test('turn_diff 实时事件、agent_end 结算携带以及冷读历史均正确保留本轮全树改动摘要', () => {
  const summary = {
    turnId: 'w-turn',
    anchorId: 'u1',
    source: 'journal' as const,
    files: [{
      path: '/repo/subagent-out.ts',
      state: 'created' as const,
      added: 4,
      removed: 0,
      tools: ['task', 'write'],
      snapshot: { path: '/repo/subagent-out.ts', before: '', text: 'a\nb\nc\nd\n' },
    }],
    totals: { added: 4, removed: 0 },
  };
  const live = reduceEvents(first, [
    { type: 'agent_start', turnId: 'w-turn' },
    { type: 'turn_diff', turnId: 'w-turn', turnDiff: summary },
  ], 120);
  expect(live.workerTurnId).toBe('w-turn');
  expect(live.turnDiff).toEqual(summary);

  const settledSummary = { ...summary, totals: { added: 6, removed: 1 } };
  const settled = reduceEvents(live, [
    { type: 'agent_end', settlement: { anchorId: 'u1', started: 100, ended: 200, turnDiff: settledSummary } },
  ], 200);
  expect(settled.turnDiff).toEqual(settledSummary);

  const [cold] = historyTurns([
    { role: 'user', text: '委托子代理', messageCount: 2, recording: {
      anchorId: 'u1', turnId: 'w-turn', started: 100, ended: 200, activities: [], turnDiff: settledSummary,
    } },
    { role: 'assistant', text: '全部子代理已完成。' },
  ]);
  expect(cold.turnDiff).toEqual(settledSummary);
});

test('缺失 thinking_end 时在 message_end、turn_end 与新 message_start 边界停表或清理空思考', () => {
  const withText = reduceEvents(first, [{ type: 'message_delta', deltaKind: 'thinking', thinkingId: 1, delta: '排查原因' }], 120);
  const emptyThought = reduceEvents(first, [{ type: 'message_delta', deltaKind: 'thinking', thinkingId: 1 }], 120);

  // 非错误空 message_end：有文本的思考补齐 ended 停表，无文本的空思考直接清理。
  expect(reduceEvents(withText, [{ type: 'message_end', role: 'assistant', payload: { text: '' } }], 220).progress)
    .toEqual({ kind: 'thinking', id: 1, started: 120, text: '排查原因', ended: 220 });
  expect(reduceEvents(emptyThought, [{ type: 'message_end', role: 'assistant', payload: { text: '  ' } }], 220).progress)
    .toBeUndefined();

  // turn_end 边界同样补齐停表或清理空思考。
  expect(reduceEvents(withText, [{ type: 'turn_end' }], 240).progress)
    .toEqual({ kind: 'thinking', id: 1, started: 120, text: '排查原因', ended: 240 });
  expect(reduceEvents(emptyThought, [{ type: 'turn_end' }], 240).progress)
    .toBeUndefined();

  // 新助手消息开始（message_start）时先收尾上一段未结束的思考，避免计时器跨消息继续走表。
  expect(reduceEvents(withText, [{ type: 'message_start', role: 'assistant' }], 260).progress)
    .toEqual({ kind: 'thinking', id: 1, started: 120, text: '排查原因', ended: 260 });
  expect(reduceEvents(emptyThought, [{ type: 'message_start', role: 'assistant' }], 260).progress)
    .toBeUndefined();

  // 正常已收到 thinking_end 的思考段在 message_end / turn_end 保持原始 ended 不被覆盖。
  const endedNormally = reduceEvents(withText, [{ type: 'message_delta', deltaKind: 'thinking_end', thinkingId: 1 }], 180);
  expect(reduceEvents(endedNormally, [{ type: 'message_end', role: 'assistant', payload: { text: '' } }, { type: 'turn_end' }], 250).progress)
    .toEqual({ kind: 'thinking', id: 1, started: 120, text: '排查原因', ended: 180 });
});
