import { expect, test } from 'bun:test';
import { activeDescendants, createChatDemo } from '../chat-state.js';

function approvals() {
  const state = createChatDemo('tree');
  state.step();
  state.step();
  return state;
}

function status(state, key) {
  return state.agents.get(`1-${key}`).status;
}

test('同名派发有各自的头像和首条委派，跨轮再分配不改变历史', () => {
  const state = createChatDemo('tree');
  const original = [...state.agents.values()].map(agent => [agent.id, agent.avatar]);
  for (const agent of state.agents.values()) {
    const first = state.events.find(event => event.agentId === agent.id && event.kind === 'message');
    expect(first.from).toBe('parent');
    expect(first.text).toStartWith(agent.task);
  }
  state.stop();
  state.sendMain('再来一轮');
  state.step();
  const faces = [...state.agents.values()].map(agent => agent.avatar);
  expect(new Set(faces.slice(0, 10)).size).toBe(10);
  expect(faces.slice(10).every(face => faces.slice(0, 10).includes(face))).toBe(true);
  for (const [id, face] of original) expect(state.agents.get(id).avatar).toBe(face);
});

test('单停只请求所选实例：审批随实际归属逐个结算，已移交下级继续', () => {
  const state = approvals();
  const [timing, render] = state.pending;
  expect(activeDescendants(state, '1-research')).toBe(2);

  expect(state.requestStop('1-research')).toBe(true);
  expect(state.requestStop('1-research')).toBe(false);
  expect(state.decide(timing.id, 'allow')).toBe(false);
  expect(status(state, 'timing')).toBe('running');
  expect(state.events.filter(event => event.kind === 'stop-request').map(event => event.agentId)).toEqual(['1-research']);

  state.flushStops();
  expect(status(state, 'research')).toBe('stopped');
  expect(status(state, 'timing')).toBe('running');
  expect(state.pending.map(req => req.id)).toEqual([timing.id, render.id]);

  state.flushStops();
  expect(status(state, 'timing')).toBe('stopped');
  expect(status(state, 'bridge')).toBe('running');
  expect(state.pending.map(req => req.id)).toEqual([render.id]);
  expect(state.decide(timing.id, 'allow')).toBe(false);
  expect(state.decide(render.id, 'skip')).toBe(true);
  while (state.step()) { /* 推进样例直至整轮结束。 */ }
  expect(status(state, 'bridge')).toBe('done');
  expect(status(state, 'render')).toBe('failed');
  expect(state.events.filter(event => event.agentId === timing.agentId && event.kind === 'finish').map(event => event.status)).toEqual(['stopped']);
  expect(state.events.filter(event => event.agentId === timing.agentId && event.kind === 'request').map(event => event.id)).toEqual([timing.id]);
});

test('等待审批的叶子可单停，不能代答审批或停止上级和同级', () => {
  const state = approvals();
  const [timing, render] = state.pending;
  expect(activeDescendants(state, timing.agentId)).toBe(0);
  expect(state.requestStop(timing.agentId)).toBe(true);
  expect(state.decide(timing.id, 'allow')).toBe(false);
  expect(state.pending.map(req => req.id)).toEqual([render.id]);
  expect(state.events.filter(event => event.agentId === timing.agentId && event.kind === 'decision').map(event => event.choice)).toEqual(['stop']);
  state.flushStops();
  expect(status(state, 'research')).toBe('running');
  expect(status(state, 'bridge')).toBe('running');
  expect(status(state, 'render')).toBe('running');
});

test('同名实例的派发独立结算，先提交的结果胜过停止', () => {
  const state = createChatDemo('tree');
  state.step();
  expect(state.agents.get('1-verify').name).toBe(state.agents.get('1-verify-again').name);
  expect(status(state, 'verify')).toBe('done');
  expect(status(state, 'verify-again')).toBe('running');
  expect(state.batches.get('1-coverage').map(event => event.kind)).toEqual(['start', 'finish']);
  expect(state.batches.get('1-restore').map(event => event.kind)).toEqual(['start']);
  expect(state.requestStop('1-verify-again')).toBe(true);
  state.flushStops();
  expect(state.batches.get('1-restore').filter(event => event.kind === 'finish').map(event => event.status)).toEqual(['done']);
  expect(state.running).toBe(true);
});

test('重试恢复不是完成，耗尽与从未启动分别保留真实记录', () => {
  const state = approvals();
  expect(status(state, 'timing')).toBe('running');
  expect(state.batches.get('1-measure').filter(event => event.agentId === '1-timing').map(event => event.kind)).toEqual(['start', 'retry', 'retry-recovered']);
  expect(state.batches.get('1-precheck').map(event => [event.kind, event.beforeStart])).toEqual([['finish', true]]);
  expect(state.events.filter(event => event.agentId === '1-research' && event.kind === 'message' && event.from === 'child')).toHaveLength(1);

  const [timing, render] = state.pending;
  state.decide(timing.id, 'deny');
  state.decide(render.id, 'skip');
  state.step();
  expect(status(state, 'timing')).toBe('done');
  expect(status(state, 'render')).toBe('failed');
  expect(state.batches.get('1-survey').filter(event => event.agentId === '1-render').map(event => event.kind)).toEqual(['start', 'retry', 'retry', 'retry-failed', 'finish']);
  expect(state.running).toBe(true);
});
