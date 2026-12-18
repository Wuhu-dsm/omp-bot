/** 桌面端核心会话运行时（createRuntime）单测：流式事件、纪元过滤、插话降级、外部轮次与断连恢复。 */
import { describe, expect, it } from 'bun:test';
import type { AdvisorCard, AdvisorSummary, EventBody, ModelSummary, SessionPromptParams, SessionStateSnapshot } from '@omp-bot/protocol';
import type { Desktop, HostControlEvent } from '../../shared/desktop';
import type { Chat, Draft, Request, Workbench } from '../model';
import type { WorkspaceModels } from '../provider-scope';
import { historyTurns } from './reduce';
import { createRuntime } from './session';

const MODEL_A: ModelSummary = {
  provider: 'openai', id: 'gpt-5', name: 'GPT-5', reasoning: true,
  efforts: ['low', 'medium', 'high'], speeds: ['std', 'fast'], contextWindow: 128_000,
};
const MODEL_B: ModelSummary = {
  provider: 'anthropic', id: 'claude-4', name: 'Claude 4', reasoning: true,
  efforts: ['low', 'medium', 'high'], speeds: ['std'], contextWindow: 200_000,
};

function makeDraft(overrides: Partial<Draft> = {}): Draft {
  return { model: MODEL_A, choices: {}, permission: 'always-ask-cached', files: [], text: '检查测试', ...overrides };
}

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: 'c1',
    cwd: '/ws/demo',
    name: 'demo',
    title: '主会话',
    pinned: false,
    updated: 1000,
    path: '/ws/demo/s1.jsonl',
    tab: { tabId: 'c1', cwd: '/ws/demo', status: 'ready', runtimeEpoch: 2, sessionPath: '/ws/demo/s1.jsonl', pid: 42, isStreaming: false, lastActiveAt: 1000 },
    turns: [],
    draft: makeDraft(),
    requests: [],
    queue: [],
    running: false,
    paused: false,
    ...overrides,
  };
}

function withWindowShim<T>(run: () => Promise<T>): Promise<T> {
  const prevWin = globalThis.window;
  (globalThis as Record<string, unknown>).window = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  return run().finally(() => {
    (globalThis as Record<string, unknown>).window = prevWin;
  });
}

function setupRuntime(initialChat: Chat, hostOverrides: Record<string, unknown> = {}, otherChats: Chat[] = []) {
  let listener: ((ev: HostControlEvent) => void) | undefined;
  let state = {
    active: initialChat.id,
    chats: [initialChat, ...otherChats],
    models: [MODEL_A, MODEL_B],
    prefs: { mode: 'steer' as const },
    notifySession: (id: string, kind: string) => notifications.push(`${id}:${kind}`),
    inspect: () => {},
  } as unknown as Workbench;

  const notifications: string[] = [];
  const titles: Array<[string, string]> = [];
  const prompts: Array<{ id: string; params: SessionPromptParams }> = [];
  const aborts: string[] = [];

  const change = (id: string, patch: Partial<Chat>) => {
    state = { ...state, chats: state.chats.map(c => (c.id === id ? { ...c, ...patch } : c)) };
  };

  const client = {
    cold: {
      readTranscript: async () => [],
    },
    host: {
      onEvent: (fn: (ev: HostControlEvent) => void) => { listener = fn; return () => { listener = undefined; }; },
      registerTab: async (req: { tabId: string; cwd: string }) => ({
        tabId: req.tabId, cwd: req.cwd, status: 'starting', runtimeEpoch: 2, sessionPath: null, pid: 42,
      }),
      initSession: async (): Promise<SessionStateSnapshot> => ({
        initialized: true, sessionId: 's1', sessionFile: '/ws/demo/s1.jsonl',
        provider: MODEL_A.provider, modelId: MODEL_A.id, isStreaming: false, eventCount: 0,
        goal: { status: 'active', id: 'g1', objective: '自动恢复', turns: 1, tokensUsed: 10 },
      }),
      listModels: async () => [MODEL_A, MODEL_B],
      sendPrompt: async (id: string, params: SessionPromptParams) => { prompts.push({ id, params }); },
      abortSession: async (id: string) => { aborts.push(id); },
      respondUi: async () => true,
      activateTab: async () => ({ tabId: 'c1', cwd: '/ws/demo', status: 'ready', runtimeEpoch: 3, sessionPath: '/ws/demo/s1.jsonl', pid: 43 }),
      sleepTab: async () => {},
      ...hostOverrides,
    },
  } as unknown as Desktop;

  const catalogs = {
    capture: () => () => {},
    read: async () => [MODEL_A, MODEL_B],
  } as unknown as WorkspaceModels;

  const runtime = createRuntime(client, () => state, change, catalogs, (id, title) => titles.push([id, title]));
  const emit = (ev: HostControlEvent) => listener?.(ev);
  const emitSession = (event: EventBody, runtimeEpoch = 2, tabId = initialChat.id) =>
    emit({ kind: 'session_event', tabId, runtimeEpoch, event });

  return {
    runtime, emit, emitSession, prompts, aborts, notifications, titles,
    chat: (id = initialChat.id) => state.chats.find(chat => chat.id === id)!,
    show: (id: string) => { state = { ...state, active: id }; },
    change,
  };
}

it('未交付图片消息失败后恢复原草稿，并按发生顺序重发已授权图片', async () => {
  await withWindowShim(async () => {
    const draft = makeDraft({
      text: ' 甲😀乙 ',
      files: [{ kind: 'image', id: 'again', name: '重发.png' }, { kind: 'file', id: 'report', name: '报告.md' }],
      imageAnchors: [{ assetId: 'again', offset: 0 }, { assetId: 'again', offset: 4 }, { assetId: 'again', offset: 6 }],
    });
    let attempts = 0;
    const h = setupRuntime(makeChat({ draft: makeDraft({ text: '' }) }), {
      async sendPrompt(tabId: string, params: SessionPromptParams) {
        h.prompts.push({ id: tabId, params });
        if (++attempts === 1) throw new Error('未能交付');
      },
    });
    await h.runtime.start('c1', draft);
    expect(h.chat().draft).toMatchObject({ text: draft.text, files: draft.files, imageAnchors: draft.imageAnchors });
    const [failed] = h.chat().turns!;
    expect(failed.error).toBe('本轮失败：未能交付');
    expect(failed.pendingInputs).toBeUndefined();
    await h.runtime.start('c1', h.chat().draft);
    const message = { message: '甲😀乙', imageAnchors: [
      { assetId: 'again', offset: 0 }, { assetId: 'again', offset: 3 }, { assetId: 'again', offset: 4 },
    ] };
    expect(h.prompts[0].params).toMatchObject(message);
    expect(h.prompts[1].params).toMatchObject(message);
    expect(h.chat().turns?.at(-1)?.pendingInputs?.map(input => input.offset)).toEqual([0, 3, 4, undefined]);
  });
});

const review: AdvisorSummary = { enabled: true, catchingUp: false,
  advisors: [{ name: '校对', status: 'running', model: 'review/test', reviewing: true, backlog: 1, noteCount: 0 }] };

function note(id: string): AdvisorCard {
  return { id, at: 1200, notes: [{ note: id, severity: 'concern', advisor: '校对' }] };
}

describe('原生顾问实时会话', () => {
  it('先接同纪元快照并保留自主清除状态，迟到意见不会伪造主轮次或重复展现', async () => {
    await withWindowShim(async () => {
      const old = note('旧记录'), late = note('迟到记录');
      const other = makeChat({ id: 'c2', tab: undefined });
      const h = setupRuntime(makeChat({ turns: historyTurns([
        { role: 'user', entryId: 'u1', text: '检查方案' },
        { role: 'assistant', entryId: 'a1', text: '第一版方案', advisorCards: [old] },
      ]) }), {}, [other]);
      const tab = h.chat().tab!;
      h.emit({ kind: 'tab_status', tabId: 'c1', tab: { ...tab, advisors: review } });
      expect(h.chat().advisors).toEqual(review);
      h.emitSession({ type: 'advisor_state', advisors: { ...review, enabled: false } });
      h.emit({ kind: 'tab_status', tabId: 'c1', tab });
      expect(h.chat().advisors?.enabled).toBe(false);
      h.show(other.id);
      h.emitSession({ type: 'advisor_message', advisorCard: old });
      h.emitSession({ type: 'advisor_message', advisorCard: late });
      h.emit({ kind: 'tab_status', tabId: 'c1', tab: { ...tab, runtimeEpoch: 3 } });
      h.emitSession({ type: 'advisor_state', advisors: review }, 2);
      h.emitSession({ type: 'advisor_message', advisorCard: note('不应显示') }, 2);
      h.emitSession({ type: 'advisor_message', advisorCard: late }, 3);
      expect(h.chat().advisors).toBeUndefined();
      expect(h.chat().running).toBe(false);
      expect(h.chat().turns).toHaveLength(1);
      expect(h.chat(other.id).turns).toEqual([]);
      expect(h.chat().turns?.[0]?.blocks).toEqual([
        { kind: 'text', text: '第一版方案' }, { kind: 'advisor', card: old }, { kind: 'advisor', card: late },
      ]);
    });
  });

  it('改发只保留原路径前缀，已离开分支的意见副本不污染新轮', async () => {
    await withWindowShim(async () => {
      const kept = note('分叉前'), removed = note('原分支'), fresh = note('新分支');
      const turns = historyTurns([
        { role: 'user', entryId: 'u1', text: '第一问', advisorCards: [kept] },
        { role: 'assistant', entryId: 'a1', text: '第一答' },
        { role: 'user', entryId: 'u2', text: '原问题' },
        { role: 'assistant', entryId: 'a2', text: '原回答', advisorCards: [removed] },
      ]);
      const editing = { turnId: turns[1].id, target: 'u2', text: '新问题' };
      const hold = Promise.withResolvers<void>();
      const h = setupRuntime(makeChat({ turns, editing }), { sendPrompt: () => hold.promise });
      const prompt = h.runtime.start('c1', makeDraft(), editing);
      h.emitSession({ type: 'edit_committed', userEntryId: 'u3' });
      h.emitSession({ type: 'advisor_message', advisorCard: removed });
      h.emitSession({ type: 'advisor_message', advisorCard: fresh });
      hold.resolve();
      await prompt;
      expect(h.chat().turns?.map(turn => turn.user)).toEqual(['第一问', '新问题']);
      expect(h.chat().turns?.flatMap(turn => turn.blocks.flatMap(block => block.kind === 'advisor' ? [block.card.id] : [])))
        .toEqual(['分叉前', '新分支']);
    });
  });

  it('只有 SDK 明示的续跑创建空用户轮，先前命令的 IPC 回执不结束新轮', async () => {
    await withWindowShim(async () => {
      const hold = Promise.withResolvers<void>();
      const h = setupRuntime(makeChat(), { sendPrompt: (id: string, params: SessionPromptParams) => {
        h.prompts.push({ id, params });
        return hold.promise;
      } });
      h.emitSession({ type: 'agent_start', turnId: 'not-advisor' });
      expect(h.chat().turns).toEqual([]);
      const prompt = h.runtime.start('c1', makeDraft({ text: '主问题' }));
      h.emitSession({ type: 'message_end', role: 'assistant', payload: { text: '主回答' } });
      h.emitSession({ type: 'agent_end' });
      h.emitSession({ type: 'advisor_message', advisorCard: note('复核意见') });
      h.emitSession({ type: 'agent_start', advisorContinuation: true, turnId: 'native' });
      hold.resolve();
      await prompt;
      expect(h.chat().running).toBe(true);
      h.emitSession({ type: 'message_end', role: 'assistant', payload: { text: '续跑的真实回答' } });
      h.emitSession({ type: 'agent_end' });
      expect(h.chat().running).toBe(false);
      expect(h.chat().turns?.map(turn => turn.user)).toEqual(['主问题', '']);
      expect(h.chat().turns?.[1]?.blocks).toEqual([{ kind: 'text', text: '续跑的真实回答' }]);
      expect(h.prompts.map(prompt => prompt.params.message)).toEqual(['主问题']);
    });
  });

  it('主轮结束时保留真实顾问审批，可答复或单独停止顾问活动', async () => {
    await withWindowShim(async () => {
      const h = setupRuntime(makeChat());
      const prompt = h.runtime.start('c1', makeDraft());
      h.emitSession({ type: 'advisor_state', advisors: review });
      const request: Request = { kind: 'ui_request', tabId: 'c1', runtimeEpoch: 2, requestId: 'advisor-read',
        request: { method: 'select', title: '允许读取？', options: ['仅允许这一次', '拒绝'], meta: { approval: true, advisor: '校对' } } };
      h.emit(request);
      h.emitSession({ type: 'agent_end' });
      await prompt;
      expect(h.chat().running).toBe(false);
      expect(h.chat().requests).toEqual([request]);
      await h.runtime.respond(request, { cancelled: false, value: '拒绝' }, [{ title: '读取', text: '拒绝' }]);
      h.emit(request);
      expect(h.chat().requests).toEqual([]);
      expect(h.chat().turns?.[0]?.blocks.at(-1)).toMatchObject({ kind: 'answers', rows: [{ title: '审阅顾问 · 校对 · 读取', text: '拒绝' }] });
      const later = { ...request, requestId: 'advisor-later' };
      h.emit({ ...request, requestId: 'main-later', request: { ...request.request, meta: { sourceLabel: '来自审阅顾问' } } });
      h.emit(later);
      expect(h.chat().requests).toEqual([later]);
      await h.runtime.stop();
      expect(h.chat().requests).toEqual([]);
      expect(h.aborts).toEqual(['c1']);
      expect(h.chat().advisors?.advisors[0]?.reviewing).toBe(false);
      expect(h.chat().turns?.[0]?.error).toBeUndefined();
    });
  });
});

describe('createRuntime 会话运行时状态机', () => {
  it('按 runtimeEpoch 过滤过期事件，支持外部目标轮次挂载、定时派发与 pause 解除后自动拉起队列', async () => {
    await withWindowShim(async () => {
      const h = setupRuntime(makeChat({
        goal: { status: 'active', id: 'g1', objective: '持续推进', turns: 1, tokensUsed: 100 },
        agentPause: { paused: true },
        queue: [{ ...makeDraft({ text: '排队任务' }), id: 'q1', mode: 'followUp' }],
      }));

      // 旧纪元事件必须被丢弃
      h.emitSession({ type: 'session_title', message: '旧纪元标题' }, 1);
      expect(h.titles).toEqual([]);
      h.emitSession({ type: 'session_title', message: '当前标题' }, 2);
      expect(h.titles).toEqual([['c1', '当前标题']]);

      // 目标活跃态收到 Worker 自动续跑的 agent_start，应自动挂载 external run 并投影正文至 agent_end 结算
      h.emitSession({ type: 'agent_start', turnId: 'goal-t2' });
      expect(h.chat().running).toBe(true);
      expect(h.chat().turns).toHaveLength(1);
      h.emitSession({ type: 'message_delta', role: 'assistant', deltaKind: 'text', delta: '自动续跑结果' });
      h.emitSession({ type: 'agent_end' });
      expect(h.chat().running).toBe(false);
      expect(h.chat().turns?.[0]?.blocks).toEqual([{ kind: 'text', text: '自动续跑结果' }]);
      // 全局仍处于 paused，队列暂不拉起
      expect(h.prompts).toHaveLength(0);

      // 解除全局暂停后自动触发 next() 拉起排队任务
      h.emitSession({ type: 'pause_state', pause: { paused: false } });
      await new Promise(r => setTimeout(r, 20));
      expect(h.prompts.map(p => p.params.message)).toEqual(['排队任务']);
    });
  });

  it('运行中插话配置冲突自动降级为 followUp；UI 审批按序回执并支持 ui_cancelled 精确撤销与 stop 未作答回显', async () => {
    await withWindowShim(async () => {
      const hold = Promise.withResolvers<void>();
      const h = setupRuntime(makeChat({
        queue: [{ ...makeDraft({ model: MODEL_B, text: '切模插话' }), id: 'q-diff', mode: 'steer' }],
      }), {
        sendPrompt: async (_id: string, params: SessionPromptParams) => {
          if (!params.streamingBehavior) await hold.promise;
        },
      });

      const running = h.runtime.start('c1', makeDraft({ text: '主请求' }));
      await Promise.resolve();
      expect(h.chat().running).toBe(true);

      // turn_start 尝试 steer：因待发项换了模型 MODEL_B，应降级为 followUp 不发送 steer 请求
      h.emitSession({ type: 'turn_start' });
      await Promise.resolve();
      expect(h.chat().queue[0]?.mode).toBe('followUp');

      // 收到两个阻塞审批请求，撤销第二个，再对第一个回执
      const req1: Request = {
        kind: 'ui_request', tabId: 'c1', runtimeEpoch: 2, requestId: 'ui-1',
        request: { method: 'select', title: '允许写入？', options: ['仅允许这一次', '拒绝'], meta: { approval: true, toolCallId: 'tc-1' } },
      };
      const req2: Request = {
        kind: 'ui_request', tabId: 'c1', runtimeEpoch: 2, requestId: 'ui-2',
        request: { method: 'select', title: '允许执行？', options: ['仅允许这一次', '拒绝'], meta: { approval: true, toolCallId: 'tc-2' } },
      };
      h.emit(req1);
      h.emit(req2);
      expect(h.chat().requests.map(r => r.requestId)).toEqual(['ui-1', 'ui-2']);

      h.emitSession({ type: 'ui_cancelled', requestId: 'ui-2' });
      expect(h.chat().requests.map(r => r.requestId)).toEqual(['ui-1']);

      // 回执 ui-1 后，向当前轮写入回显块并清空 requests
      const ok = await h.runtime.respond(req1, { cancelled: false, value: '仅允许这一次' }, [{ title: '写入', text: '仅允许这一次' }]);
      expect(ok).toBe(true);
      expect(h.chat().requests).toEqual([]);
      expect(h.chat().turns?.[0]?.blocks.some(b => b.kind === 'answers')).toBe(true);

      // 再来一个待答请求时点击 stop：自动记为「未作答」、暂停队列并调用 abortSession
      const req3: Request = {
        kind: 'ui_request', tabId: 'c1', runtimeEpoch: 2, requestId: 'ui-3',
        request: { method: 'form', title: '提问', meta: { questions: [{ title: '选分支', options: ['A', 'B'] }] } },
      };
      h.emit(req3);
      await h.runtime.stop();
      expect(h.aborts).toEqual(['c1']);
      expect(h.chat().paused).toBe(true);
      expect(h.chat().requests).toEqual([]);
      expect(JSON.stringify(h.chat().turns?.[0]?.blocks)).toContain('未作答');

      hold.resolve();
      await running;
      expect(h.chat().running).toBe(false);
      expect(h.chat().turns?.[0]?.error).toBe('已停止');
    });
  });

  it('区分 WORKER_CRASHED_UNKNOWN_OUTCOME 与 WORKER_DISCONNECTED 写保护，并支持 reconnect 与 resume', async () => {
    await withWindowShim(async () => {
      let mode: 'unknown' | 'offline' | 'ok' = 'unknown';
      const h = setupRuntime(makeChat({
        queue: [{ ...makeDraft({ text: '后续消息' }), id: 'q-next', mode: 'followUp' }],
      }), {
        sendPrompt: async (id: string, params: SessionPromptParams) => {
          if (mode === 'unknown') throw new Error('WORKER_CRASHED_UNKNOWN_OUTCOME: 进程崩溃');
          if (mode === 'offline') throw new Error('WORKER_DISCONNECTED: 管道断开');
          h.prompts.push({ id, params });
        },
      });

      await h.runtime.start('c1', makeDraft({ text: '危险命令' }));
      expect(h.chat().blocked).toBe('unknown');
      expect(h.chat().paused).toBe(true);
      expect(h.chat().turns?.[0]?.error).toContain('操作结果未知');

      // 显式 reconnect 解除 blocked；再 resume 拉起暂停队列
      mode = 'ok';
      await h.runtime.reconnect();
      expect(h.chat().blocked).toBeUndefined();
      h.runtime.resume();
      await new Promise(r => setTimeout(r, 20));
      expect(h.prompts.map(p => p.params.message)).toEqual(['后续消息']);

      // 断连故障触发 blocked = 'offline'
      mode = 'offline';
      await h.runtime.start('c1', makeDraft({ text: '断连请求' }));
      expect(h.chat().blocked).toBe('offline');
      expect(h.chat().turns?.at(-1)?.error).toContain('内核连接已断开');
    });
  });
});
