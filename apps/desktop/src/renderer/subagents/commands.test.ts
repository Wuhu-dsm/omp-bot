import { expect, test } from 'bun:test';
import type { SubagentCommand } from '@omp-bot/protocol';
import type { Chat, Turn } from '../model';
import { reduceEvents } from '../runtime/reduce';
import { agentKey } from './model';
import { AgentCommands } from './commands';

const base: Turn = { id: 'visible', user: '检查', started: 100, blocks: [] };
const event = { turnId: 'worker-turn', batchId: 'batch', at: 100, kind: 'start', canControl: true } as const;
const turn = reduceEvents(base, [
  { type: 'subagent', subagent: { ...event, id: 'a-start', agentId: 'a' } },
  { type: 'subagent', subagent: { ...event, id: 'b-start', agentId: 'b' } },
], 100);
const agentA = agentKey('worker-turn', 'a');
const agentB = agentKey('worker-turn', 'b');
const current = () => ({ id: 'chat', running: true, turns: [turn], tab: { status: 'ready', runtimeEpoch: 2 } }) as Chat;

test('定向补充等待回执时允许另一实例存草稿；拒绝不清稿，成功不吞回执前的新稿', async () => {
  const result = Promise.withResolvers<boolean>();
  const calls: SubagentCommand[] = [];
  const controls = new AgentCommands(current, (_id, _epoch, command) => {
    calls.push(command);
    return calls.length === 1 ? result.promise : Promise.resolve(false);
  });
  controls.edit(agentA, { text: '给 A' });
  controls.edit(agentB, { text: '给 B' });
  const send = controls.run(agentA, 'send');
  controls.edit(agentA, { text: '给 A 的下一条' });
  await controls.run(agentA, 'send');
  result.resolve(true);
  expect(await send).toBe('accepted');
  expect(await controls.run(agentB, 'send')).toBe('rejected');
  expect(controls.draft(agentA).text).toBe('给 A 的下一条');
  expect(controls.draft(agentB).text).toBe('给 B');
  expect(calls).toEqual([
    { turnId: 'worker-turn', agentId: 'a', action: 'send', text: '给 A' },
    { turnId: 'worker-turn', agentId: 'b', action: 'send', text: '给 B' },
  ]);
});

test('重复停止只发所选实例；完成或冷重开后原按钮不能向宿主发控制', async () => {
  const result = Promise.withResolvers<boolean>();
  const calls: [string, number, SubagentCommand][] = [];
  let chat = current();
  const controls = new AgentCommands(() => chat, (id, epoch, command) => {
    calls.push([id, epoch, command]);
    return result.promise;
  });
  const stop = controls.run(agentA, 'stop');
  await controls.run(agentA, 'stop');
  chat = { ...chat, turns: [{ ...turn, ended: 120, replayed: true }] };
  result.resolve(true);
  await stop;
  await controls.run(agentA, 'stop');
  await controls.run(agentB, 'stop');
  expect(calls).toEqual([['chat', 2, { turnId: 'worker-turn', agentId: 'a', action: 'stop' }]]);
});