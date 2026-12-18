import { expect, test } from 'bun:test';
import { DESKTOP_TURN, type AdvisorSummary } from '@omp-bot/protocol';
import { projectTranscript, readTranscriptText } from '../cold-transcript.ts';
import { createInitialTabSlot, getSleepBlocker, PoolCoordinationState, recordWorkerEvent } from '../pool-guards.ts';

test('顾问意见按活动父链原标识回放，隐藏、无效与旧分支意见不混入消息数', () => {
  const timestamp = '2026-12-18T12:00:00.000Z';
  const user = { type: 'message', id: 'u', parentId: null, message: { role: 'user', content: '输入' } };
  const assistant = { type: 'message', id: 'a', parentId: 'u', message: { role: 'assistant', content: '回复' } };
  const advise = (id: string, parentId: string, note: unknown, display = true) => ({ type: 'custom_message',
    customType: 'advisor', id, parentId, display, timestamp, content: '不能用模型注入正文代替意见',
    details: { notes: [{ advisor: '复核', severity: 'concern', note, internal: '不显示' }] } });
  const recording = { type: 'custom', customType: DESKTOP_TURN, id: 't', parentId: 'pre',
    data: { anchorId: 'u', started: 1, ended: 2, activities: [] } };
  const rows = [user, assistant, advise('old', 'a', '旧分支'), advise('pre', 'a', '轮内意见'), recording,
    advise('hidden', 't', '隐藏内容', false), advise('invalid', 'hidden', 1), advise('post', 'invalid', '轮后意见')];
  const raw = rows.map(row => JSON.stringify(row)).join('\n');
  const transcript = projectTranscript(raw);
  expect(transcript.map(({ role, text }) => [role, text])).toEqual([['user', '输入'], ['assistant', '回复']]);
  expect(transcript[0]?.messageCount).toBe(2);
  expect(transcript[1]?.advisorCards).toEqual(['pre', 'post'].map((id, i) => ({ id, at: Date.parse(timestamp),
    notes: [{ advisor: '复核', severity: 'concern', note: i === 0 ? '轮内意见' : '轮后意见' }] })));
  expect(readTranscriptText(raw)).not.toContain('轮后意见');
});

test('顾问开着但待命不保活，只有真实未完成审阅阻止休眠', () => {
  const slot = createInitialTabSlot('tab', '/project', null);
  const guards = new PoolCoordinationState();
  const state: AdvisorSummary = { enabled: true, catchingUp: false, advisors: [
    { name: '复核', status: 'running', reviewing: false, backlog: 0, noteCount: 0 },
  ] };
  const status = (patch: Partial<AdvisorSummary['advisors'][number]>) => recordWorkerEvent(slot, {
    type: 'advisor_state', advisors: { ...state, advisors: [{ ...state.advisors[0], ...patch }] },
  }, guards);
  status({});
  expect(getSleepBlocker(slot, guards, false)).toBeUndefined();
  status({ backlog: 1 });
  expect(getSleepBlocker(slot, guards, false)).toBe('advisor_review');
  status({ reviewing: true });
  expect(getSleepBlocker(slot, guards, false)).toBe('advisor_review');
  status({ backlog: 1, status: 'quota_exhausted' });
  expect(getSleepBlocker(slot, guards, false)).toBeUndefined();
});

test('主轮结算不会撤销顾问自己的未答请求，显式停止仍撤销全部', () => {
  const slot = createInitialTabSlot('tab', '/project', null);
  const guards = new PoolCoordinationState();
  guards.registerUiOrigin('primary', slot.tabId, slot.runtimeEpoch);
  guards.registerUiOrigin('advisor-1', slot.tabId, slot.runtimeEpoch, true);
  recordWorkerEvent(slot, { type: 'agent_end' }, guards);
  expect(guards.takeUiOrigin('primary')).toBeNull();
  expect(guards.takeUiOrigin('advisor-1')).toMatchObject({ tabId: slot.tabId, runtimeEpoch: slot.runtimeEpoch });
  guards.registerUiOrigin('advisor-2', slot.tabId, slot.runtimeEpoch, true);
  guards.clearTabUiOrigins(slot.tabId);
  expect(guards.takeUiOrigin('advisor-2')).toBeNull();
});
