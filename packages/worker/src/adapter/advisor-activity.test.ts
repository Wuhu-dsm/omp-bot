import { expect, it } from 'bun:test';
import { SessionManager, type AgentSession, type AgentSessionEvent } from '@oh-my-pi/pi-coding-agent';
import type { AdvisorStatusOverviewEntry } from '@oh-my-pi/pi-coding-agent/session/session-advisors';
import type { EventBody, UiRequestBody, UiResponseBody } from '@omp-bot/protocol';
import { advisorToolPolicy } from './advisor-approval.ts';
import { DesktopStream } from './desktop-stream.ts';
import { JobHistory } from './job-history.ts';
import { evaluateSleepIfIdle } from './session-diagnostics.ts';
import type { SessionRuntime } from './session-runtime.ts';

function fixture() {
  const sessionManager = SessionManager.inMemory();
  const listeners = new Set<(event: AgentSessionEvent) => void>();
  const rows: AdvisorStatusOverviewEntry[] = ['甲', '乙'].map((name, i) => ({
    name, model: `fixture/reviewer-${i}`, status: 'running', yielded: false, backlog: 0, reviewing: false, isPaused: false,
  }));
  const overview = { configured: true, advisors: rows };
  const flags = { catchingUp: false };
  const session = {
    sessionManager, getAgentId: () => 'advisor-test', getAdvisorStatusOverview: () => overview,
    get advisorCatchup() { return flags.catchingUp ? [] : undefined; },
    subscribe(listener: (event: AgentSessionEvent) => void) { listeners.add(listener); return () => listeners.delete(listener); },
    isAdvisorEnabled: () => overview.configured,
    asyncJobManager: { getRunningJobs: () => [], getDeliveryState: () => ({ queued: 0, pendingJobIds: [] }) },
  } as unknown as AgentSession;
  const events: EventBody[] = [];
  const runtime = { observe() {}, history: new JobHistory(session) } as unknown as SessionRuntime;
  const forward = (event: EventBody) => { events.push(event); };
  const stream = new DesktopStream(session, runtime, undefined, forward, forward);
  return { session, sessionManager, flags, rows, stream, events,
    emit(event: AgentSessionEvent) { for (const listener of listeners) listener(event); } };
}

const idleServices = { known: true, starting: 0, heldLeases: 0 };

it('顾问通知只刷新安全状态，不将供应商响应体或日志位置发给桌面', () => {
  const { stream, emit, rows, events } = fixture();
  try {
    rows[0].status = 'error';
    emit({ type: 'notice', level: 'warning', source: 'advisor', message: 'raw-http-request=private-fixture-path' });
    expect(events).toEqual([expect.objectContaining({ type: 'advisor_state', advisors: expect.objectContaining({
      advisors: [expect.objectContaining({ status: 'error', reason: '顾问审阅失败，请检查模型和连接。' }), expect.anything()],
    }) })]);
    expect(JSON.stringify(events)).not.toContain('private-fixture-path');
  } finally { stream.dispose(); }
});

it('原生不同顾问可以独立排队、执行或停止；主轮结束和 yielded=false 都不代表审阅在进行', () => {
  const { stream, session, emit, flags, rows, events } = fixture();
  try {
    expect(evaluateSleepIfIdle(session, false, idleServices).outcome).toBe('sleeping');
    emit({ type: 'agent_start' });
    expect(stream.advisors.snapshot.advisors.every(row => !row.reviewing)).toBe(true);
    rows[0].backlog = 1;
    flags.catchingUp = true;
    emit({ type: 'advisor_catchup_start', advisors: ['甲'] });
    expect(stream.advisors.snapshot).toMatchObject({ catchingUp: true, advisors: [
      { name: '甲', backlog: 1, reviewing: false }, { name: '乙', backlog: 0, reviewing: false },
    ] });
    expect(evaluateSleepIfIdle(session, false, idleServices)).toMatchObject({ outcome: 'busy', reasons: ['advisor_review'] });
    rows[0].reviewing = true;
    rows[1].status = 'no_model';
    emit({ type: 'advisor_review_changed' });
    flags.catchingUp = false;
    emit({ type: 'advisor_catchup_end' });
    emit({ type: 'agent_end', messages: [] });
    expect(stream.advisors.snapshot).toMatchObject({ catchingUp: false, advisors: [
      { name: '甲', reviewing: true }, { name: '乙', status: 'no_model', reviewing: false, reason: expect.any(String) },
    ] });
    const beforeUnchangedCost = events.length;
    emit({ type: 'advisor_cost_changed' });
    expect(events.slice(beforeUnchangedCost)).toEqual([]);
    rows[0].reviewing = false;
    rows[0].backlog = 0;
    emit({ type: 'advisor_yielded' });
    expect(evaluateSleepIfIdle(session, false, idleServices).outcome).toBe('sleeping');
  } finally { stream.dispose(); }
});

it('空闲时仅投影已保存的原生可见意见；校验字段并跨改发父链重算计数', () => {
  const { stream, sessionManager: manager, emit, events } = fixture();
  try {
    const parent = manager.appendMessage({ role: 'user', content: '审核', timestamp: 100 });
    const turnId = stream.begin(false);
    const details = { notes: [null, { note: '' }, { note: 10 },
      { note: '错误条件仍未覆盖', advisor: '甲', severity: 'concern', private: 'internal' },
      { note: '核对文案', advisor: '乙', severity: 'bad-level' }], private: 'internal' };
    emit({ type: 'message_end', message: { role: 'custom', customType: 'advisor', display: true,
      content: '原生正文不是意见载荷', timestamp: 120, details } });
    const hiddenId = manager.appendCustomMessageEntry('advisor', '隐藏', false, details);
    const invalidId = manager.appendCustomMessageEntry('advisor', '为空', true, { notes: [{ note: 1 }] });
    const id = manager.appendCustomMessageEntry('advisor', '可见', true, details, 'agent', 120);
    for (const entryId of [hiddenId, invalidId, id, id]) emit({ type: 'advisor_message_persisted', entryId });
    expect(events.filter(event => event.type === 'advisor_message' || event.type === 'message_end')).toEqual([
      { type: 'advisor_message', turnId, advisorCard: { id, at: 120, notes: [
        { note: '错误条件仍未覆盖', advisor: '甲', severity: 'concern' }, { note: '核对文案', advisor: '乙' },
      ] } },
    ]);
    expect(stream.advisors.snapshot.advisors.map(row => row.noteCount)).toEqual([1, 1]);
    manager.branch(parent);
    stream.advisors.branchChanged();
    expect(stream.advisors.snapshot.advisors.map(row => row.noteCount)).toEqual([0, 0]);
  } finally { stream.dispose(); }
});

it('只有独立启动的原生顾问续跑开新轮，不合成用户消息；实际结束可结算', () => {
  const { stream, emit, events } = fixture();
  try {
    const previous = stream.begin(false);
    emit({ type: 'agent_start' });
    emit({ type: 'agent_start', advisorContinuation: true });
    emit({ type: 'agent_end', messages: [] });
    emit({ type: 'agent_start', advisorContinuation: true });
    emit({ type: 'agent_end', messages: [] });
    const starts = events.filter(event => event.type === 'agent_start');
    expect(starts).toHaveLength(2);
    expect(starts[0]).toEqual({ type: 'agent_start', turnId: previous });
    expect(starts[1]).toMatchObject({ advisorContinuation: true, turnId: expect.any(String) });
    expect(starts[1].turnId).not.toBe(previous);
    expect(events.map(event => event.type)).toEqual(['agent_start', 'agent_end', 'agent_start', 'agent_end']);
  } finally { stream.dispose(); }
});

it('同名工具的顾问审批不接纳主轮缓存或取消后的迟到批准', async () => {
  const { session, stream } = fixture();
  const answers = [Promise.withResolvers<UiResponseBody>(), Promise.withResolvers<UiResponseBody>(),
    Promise.withResolvers<UiResponseBody>()];
  const requests: UiRequestBody[] = [];
  const policy = advisorToolPolicy(request => {
    requests.push(request);
    return answers[requests.length - 1].promise;
  }, () => session);
  const prompt = { full: 'Allow tool: write\nFile: reviewer.txt\nContent: advice', compact: '写入 reviewer.txt' };
  try {
    const a = policy.approve('甲', 'write');
    const b = policy.approve('乙', 'write');
    const live = new AbortController(), aborting = new AbortController();
    const first = a(prompt, { toolCallId: 'call-write', signal: live.signal });
    const cancelled = b(prompt, { toolCallId: 'call-write', signal: aborting.signal });
    const persistent = a(prompt, { toolCallId: 'call-write', signal: live.signal });
    expect(requests.map(request => request.meta?.advisor)).toEqual(['甲', '乙', '甲']);
    expect(requests.every(request => request.meta?.toolCallId === undefined && request.meta?.target === 'reviewer.txt')).toBe(true);
    aborting.abort();
    answers[0].resolve({ cancelled: false, value: '仅允许这一次' });
    answers[1].resolve({ cancelled: false, value: '仅允许这一次' });
    answers[2].resolve({ cancelled: false, value: '始终允许' });
    expect(await Promise.all([first, cancelled, persistent])).toEqual(['once', 'deny', 'deny']);
  } finally { stream.dispose(); }
});
