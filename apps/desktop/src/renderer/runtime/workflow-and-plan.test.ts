/** 桌面端工作流（Goal/Precise/Pause/Schedule）与计划模式（Plan）动作绑定和事件投影单测。 */
import { describe, expect, it } from 'bun:test';
import type { EventBody, ModelSummary, SessionScheduleCancelParams, SessionStateSnapshot } from '@omp-bot/protocol';
import type { Desktop } from '../../shared/desktop';
import type { Chat, Draft, Workbench } from '../model';
import { applyPlanEvent, bindPlanActions } from './plan';
import { applyWorkflowEvent, bindWorkflowActions, extractColdWorkflowPatch } from './workflow';
import { initWorkflowPatch } from './session-init';

const MODEL: ModelSummary = {
  provider: 'openai',
  id: 'gpt-5',
  name: 'GPT-5',
  reasoning: true,
  efforts: ['low', 'medium', 'high'],
  speeds: ['std', 'fast'],
  contextWindow: 128_000,
};

function makeDraft(text = ''): Draft {
  return { model: MODEL, choices: {}, permission: 'always-ask-cached', files: [], text };
}

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: 'chat-1',
    cwd: '/ws/demo',
    name: 'demo',
    title: '默认会话',
    pinned: false,
    updated: 1000,
    turns: [],
    draft: makeDraft(),
    requests: [],
    queue: [],
    running: false,
    paused: false,
    ...overrides,
  };
}

function withDomShim<T>(run: () => Promise<T>): Promise<T> {
  const prevRaf = globalThis.requestAnimationFrame;
  const prevDoc = globalThis.document;
  (globalThis as Record<string, unknown>).requestAnimationFrame = () => 0;
  (globalThis as Record<string, unknown>).document = { getElementById: () => null };
  return run().finally(() => {
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
    (globalThis as Record<string, unknown>).document = prevDoc;
  });
}

function createHarness(initialChats: Chat[], active?: string) {
  let state = {
    chats: initialChats,
    active,
    project: { cwd: '/ws/demo', name: 'demo' },
    welcome: makeDraft(),
    models: [MODEL],
    prefs: { mode: 'steer' as const },
    collapsed: false,
    worktreeBusy: false,
  } as unknown as Workbench;

  const remembered: string[] = [];
  const started: Array<{ id: string; text: string; prefix?: string }> = [];
  const externals: Array<{ id: string; label: string }> = [];
  const calls: string[] = [];

  const get = () => state;
  const set = (patch: Partial<Workbench> | ((s: Workbench) => Partial<Workbench>)) => {
    const delta = typeof patch === 'function' ? patch(state) : patch;
    state = { ...state, ...delta };
  };
  const change = (id: string, patch: Partial<Chat>) => {
    state = { ...state, chats: state.chats.map(c => (c.id === id ? { ...c, ...patch } : c)) };
  };

  const client = {
    host: {
      registerTab: async (req: { tabId: string; cwd: string }) => {
        calls.push(`registerTab:${req.tabId}`);
        return { tabId: req.tabId, cwd: req.cwd, status: 'starting', runtimeEpoch: 1, sessionPath: null, pid: 100 };
      },
      initSession: async (id: string): Promise<SessionStateSnapshot> => {
        calls.push(`initSession:${id}`);
        return {
          initialized: true, sessionId: 's1', sessionFile: '/ws/demo/s1.jsonl',
          provider: MODEL.provider, modelId: MODEL.id, isStreaming: false, eventCount: 0,
          precise: { enabled: false },
          goal: { status: 'inactive', turns: 0, tokensUsed: 0 },
          pause: { paused: false },
          schedule: { items: [] },
        };
      },
      preciseToggle: async (id: string, params?: { enabled?: boolean }) => {
        calls.push(`preciseToggle:${id}:${params?.enabled}`);
        return { enabled: params?.enabled ?? true };
      },
      goalAction: async (id: string, params: { op: string; objective?: string; tokenBudget?: number }) => {
        calls.push(`goalAction:${id}:${params.op}`);
        if (params.op === 'create') return { status: 'active', id: 'g1', objective: params.objective, turns: 0, tokensUsed: 0, tokenBudget: params.tokenBudget };
        if (params.op === 'guided') return { status: 'guided', turns: 0, tokensUsed: 0 };
        if (params.op === 'pause') return { status: 'paused', id: 'g1', objective: 'obj', turns: 1, tokensUsed: 10 };
        if (params.op === 'resume') return { status: 'active', id: 'g1', objective: 'obj', turns: 1, tokensUsed: 10 };
        return { status: 'inactive', turns: 0, tokensUsed: 0 };
      },
      pauseSet: async (id: string, params: { paused: boolean }) => {
        calls.push(`pauseSet:${id}:${params.paused}`);
        return { paused: params.paused };
      },
      scheduleAdd: async (id: string, params: { when: string; text: string }) => {
        calls.push(`scheduleAdd:${id}:${params.when}`);
        const item = { id: 1, text: params.text, dueAt: Date.now() + 60_000, createdAt: Date.now() };
        return { item, snapshot: { items: [item] } };
      },
      scheduleCancel: async (id: string, params: SessionScheduleCancelParams) => {
        calls.push(`scheduleCancel:${id}:${params.all ? 'all' : params.id}`);
        return { cancelled: 1, snapshot: { items: [] } };
      },
      scheduleRunNow: async (id: string, params: { id: number }) => {
        calls.push(`scheduleRunNow:${id}:${params.id}`);
        return { fired: true, snapshot: { items: [] } };
      },
      planEnter: async (id: string) => {
        calls.push(`planEnter:${id}`);
        return { status: 'planning', planFilePath: 'local://PLAN.md' };
      },
      planExit: async (id: string) => {
        calls.push(`planExit:${id}`);
        return { status: 'inactive' };
      },
      planUpdateDraft: async (id: string, params: { content: string }) => {
        calls.push(`planUpdateDraft:${id}:${params.content.length}`);
        return { planFilePath: 'local://PLAN.md', bytes: params.content.length };
      },
      planReviewResolve: async (id: string, params: { choice: string }) => {
        calls.push(`planReviewResolve:${id}:${params.choice}`);
        return { accepted: true, dispatched: true, plan: { status: params.choice === 'refine' ? 'planning' : 'inactive' } };
      },
      planSave: async (id: string, params: { suggestedName?: string }) => {
        calls.push(`planSave:${id}:${params.suggestedName}`);
        return { savedPath: '/ws/demo/plan.md', bytes: 20 };
      },
    },
  } as unknown as Desktop;

  const narrow = { matches: false } as MediaQueryList;
  const common = {
    client, get, set, change,
    remember: (cwd: string) => remembered.push(cwd),
    start: async (id: string, draft: Draft, _e?: unknown, _q?: unknown, prefix?: string) => {
      started.push({ id, text: draft.text, prefix });
    },
    runExternal: async <T extends { dispatched: boolean }>(id: string, label: string, launch: (startedAt: number) => Promise<T>) => {
      externals.push({ id, label });
      return launch(Date.now());
    },
    narrow,
  };

  return {
    get, set, change, client, calls, remembered, started, externals,
    workflow: bindWorkflowActions(common),
    plan: bindPlanActions(common),
  };
}

describe('冷读/初始化补丁与事件投影', () => {
  it('欢迎页首建失败撤销计划态；重试后迟到的会话快照只作用于发起方', () => withDomShim(async () => {
    const h = createHarness([]);
    const init = h.client.host.initSession;
    h.client.host.initSession = async () => { throw new Error('初始化失败'); };
    await h.plan.planEnter();
    const first = h.get().chats[0]!;
    expect(first.plan).toBeUndefined();
    expect(h.calls.filter(call => call.startsWith('planEnter:'))).toEqual([]);
    const pending = Promise.withResolvers<SessionStateSnapshot>();
    h.client.host.initSession = () => pending.promise;
    const retry = h.plan.planEnter();
    const other = makeChat({ id: 'other', path: '/other.jsonl' });
    const advisors = { enabled: true, catchingUp: false, advisors: [] };
    h.change(first.id, { advisors });
    h.set({ active: other.id, chats: [other, ...h.get().chats] });
    pending.resolve(await init(first.id, { ephemeral: false }));
    await retry;
    expect(h.get().active).toBe(other.id);
    expect(h.get().chats[0]).toEqual(other);
    expect(h.get().chats[1]).toMatchObject({ id: first.id, path: '/ws/demo/s1.jsonl', plan: { status: 'planning' }, advisors });
    expect(h.calls.filter(call => call.startsWith('registerTab:'))).toEqual([`registerTab:${first.id}`]);
  }));
  it('extractColdWorkflowPatch 不覆盖已有实时态；initWorkflowPatch、applyWorkflowEvent、applyPlanEvent 精确映射', () => {
    const existing = makeChat({ precise: { enabled: true } });
    const coldPatch = extractColdWorkflowPatch([
      {
        role: 'assistant', text: 'ok',
        plan: { status: 'planning', planFilePath: 'local://PLAN.md' },
        precise: { enabled: false },
        goal: { status: 'active', id: 'g1', objective: '测试', turns: 2, tokensUsed: 100 },
        schedule: { items: [{ id: 1, text: '巡检', dueAt: 5000, createdAt: 1000 }] },
      },
    ], existing);

    expect(coldPatch.precise).toBeUndefined();
    expect(coldPatch.plan?.status).toBe('planning');
    expect(coldPatch.goal?.objective).toBe('测试');
    expect(coldPatch.schedules).toHaveLength(1);

    const initPatch = initWorkflowPatch({
      initialized: true, sessionId: 's', sessionFile: null, provider: null, modelId: null, isStreaming: false, eventCount: 0,
      pause: { paused: true }, goal: { status: 'paused', turns: 1, tokensUsed: 5 },
    });
    expect(initPatch).toMatchObject({ agentPause: { paused: true }, goal: { status: 'paused' } });

    expect(applyWorkflowEvent({ type: 'precise_state', precise: { enabled: true } })).toEqual({ precise: { enabled: true } });
    expect(applyWorkflowEvent({ type: 'pause_state', pause: { paused: true } })).toEqual({ agentPause: { paused: true } });
    expect(applyWorkflowEvent({ type: 'notice', message: 'hi' })).toBeUndefined();

    // applyPlanEvent：审阅请求递增 planDrawerSeq，审阅结算清空 review 并记录 approvedPlanFilePath
    const requested = applyPlanEvent(existing, {
      type: 'plan_review_requested',
      planReview: { reviewId: 'r1', title: '架构方案', planFilePath: 'local://PLAN.md', planContent: '# 方案', options: [] },
    } as EventBody);
    expect(requested?.planDrawerSeq).toBe(1);
    expect(requested?.plan?.status).toBe('reviewing');

    const resolved = applyPlanEvent({ ...existing, ...requested }, {
      type: 'plan_review_resolved',
      planReviewResolved: { reviewId: 'r1', choice: 'keep', approvedPlanFilePath: 'local://PLAN.md' },
    });
    expect(resolved?.plan?.review).toBeUndefined();
    expect(resolved?.plan?.approvedPlanFilePath).toBe('local://PLAN.md');
  });
});

describe('bindWorkflowActions 与 bindPlanActions 状态机动作', () => {
  it('欢迎页发起 /goal 自动建会话并初始化，支持 guided/pause/resume/drop/precise/schedule 完整链路', async () => {
    await withDomShim(async () => {
      const h = createHarness([], undefined);

      // 空目标被拦住不建会话
      await h.workflow.goalCreate('   ');
      expect(h.get().chats).toHaveLength(0);

      // 欢迎页 /goal 自动建立新会话、初始化并派发 /goal 首轮
      await h.workflow.goalCreate('补齐所有单测', 80_000);
      expect(h.get().chats).toHaveLength(1);
      const id = h.get().active!;
      expect(h.remembered).toEqual(['/ws/demo']);
      expect(h.calls).toContain(`registerTab:${id}`);
      expect(h.calls).toContain(`initSession:${id}`);
      expect(h.calls).toContain(`goalAction:${id}:create`);
      expect(h.started).toEqual([{ id, text: '补齐所有单测', prefix: '/goal' }]);
      expect(h.get().chats[0]?.goal?.status).toBe('active');

      // 暂停 / 恢复 / 放弃目标
      await h.workflow.goalPause();
      expect(h.get().chats[0]?.goal?.status).toBe('paused');
      await h.workflow.goalResume();
      expect(h.get().chats[0]?.goal?.status).toBe('active');
      await h.workflow.goalDrop();
      expect(h.get().chats[0]?.goal?.status).toBe('inactive');

      // Guided Goal 通过 runExternal 接管
      await h.workflow.goalGuided('梳理重构方案');
      expect(h.externals.at(-1)).toEqual({ id, label: '/guided-goal 梳理重构方案' });

      // Precise 带任务时开启并派发 /precise
      await h.workflow.preciseToggle(undefined, '精确修改边界');
      expect(h.get().chats[0]?.precise?.enabled).toBe(true);
      expect(h.started.at(-1)).toEqual({ id, text: '精确修改边界', prefix: '/precise' });

      // 全局暂停切换
      await h.workflow.pauseToggle();
      expect(h.get().chats[0]?.agentPause?.paused).toBe(true);

      // 定时任务新增、立即派发、取消
      await h.workflow.scheduleAdd('10m', '检查 CI');
      expect(h.get().chats[0]?.schedules).toHaveLength(1);
      await h.workflow.scheduleRunNow(1);
      expect(h.calls.at(-1)).toBe(`scheduleRunNow:${id}:1`);
      expect(h.externals).toEqual([{ id, label: '/guided-goal 梳理重构方案' }]);
      expect(h.get().chats[0]?.schedules?.map(item => item.text)).toEqual(['检查 CI']);
      await h.workflow.scheduleCancel({ all: true });
      expect(h.get().chats[0]?.schedules).toEqual([]);
    });
  });

  it('bindPlanActions 覆盖 enter/toggle/exit、草案同步、审阅结算与安全文件名另存', async () => {
    await withDomShim(async () => {
      const readyTab = { tabId: 'c1', cwd: '/ws/demo', status: 'ready' as const, runtimeEpoch: 1, sessionPath: '/ws/demo/s.jsonl', pid: 1, isStreaming: false, lastActiveAt: 1000 };
      const h = createHarness([makeChat({ id: 'c1', path: '/ws/demo/s.jsonl', tab: readyTab })], 'c1');

      await h.plan.planToggle('设计单测体系');
      expect(h.get().chats[0]?.plan?.status).toBe('planning');
      expect(h.started).toEqual([{ id: 'c1', text: '设计单测体系', prefix: '/plan' }]);

      // 模拟审阅卡片打开后更新草案并另存
      h.get().chats[0]!.plan = {
        status: 'reviewing',
        title: '核心/模块:方案!',
        planFilePath: 'local://PLAN.md',
        review: { reviewId: 'rev-1', title: '核心/模块:方案!', planFilePath: 'local://PLAN.md', planContent: '# 旧', options: [] },
      };
      await h.plan.planUpdateDraft('# 新正文', 'rev-1');
      expect(h.get().chats[0]?.plan?.review?.planContent).toBe('# 新正文');

      const saved = await h.plan.planSave({ pickPath: false });
      expect(saved?.savedPath).toBe('/ws/demo/plan.md');
      expect(h.calls.some(c => c === 'planSave:c1:核心-模块-方案.md')).toBe(true);

      // 批准执行通过 runExternal 接管并更新计划状态
      const resolved = await h.plan.planResolveReview({ reviewId: 'rev-1', choice: 'keep' });
      expect(resolved?.accepted).toBe(true);
      expect(h.externals.at(-1)).toEqual({ id: 'c1', label: '已批准计划（保留上下文直接执行）' });
      expect(h.get().chats[0]?.plan?.status).toBe('inactive');

      // 再次进入后无任务 planToggle 执行退出
      await h.plan.planEnter();
      await h.plan.planToggle();
      expect(h.get().chats[0]?.plan?.status).toBe('inactive');
    });
  });
});

const READY_TAB = { tabId: 'c1', cwd: '/ws/demo', status: 'ready' as const, runtimeEpoch: 1, sessionPath: '/ws/demo/s.jsonl', pid: 1, isStreaming: false, lastActiveAt: 1000 };

function readyChat(overrides: Partial<Chat> = {}): Chat {
  return makeChat({ id: 'c1', path: '/ws/demo/s.jsonl', tab: READY_TAB, ...overrides });
}

describe('模式两两互斥：切换时自动退出旧模式并清除残留界面状态', () => {
  it('计划模式激活时进入目标撰写，自动退出计划模式并只保留目标撰写态', async () => {
    await withDomShim(async () => {
      const h = createHarness([readyChat({
        plan: { status: 'planning', planFilePath: 'local://PLAN.md' },
        draft: { ...makeDraft(), planModel: MODEL },
      })], 'c1');
      await h.workflow.beginGoalCompose();
      expect(h.calls).toContain('planExit:c1');
      expect(h.get().chats[0]?.plan?.status).toBe('inactive');
      expect(h.get().chats[0]?.draft.planModel).toBeUndefined();
      expect(h.get().goalCompose).toBe('c1');
    });
  });

  it('精准模式激活时进入目标撰写，自动关闭精准模式', async () => {
    await withDomShim(async () => {
      const h = createHarness([readyChat({ precise: { enabled: true } })], 'c1');
      await h.workflow.beginGoalCompose();
      expect(h.calls).toContain('preciseToggle:c1:false');
      expect(h.get().chats[0]?.precise?.enabled).toBe(false);
      expect(h.get().goalCompose).toBe('c1');
    });
  });

  it('目标撰写态切入计划、精准或引导目标时清除撰写态', async () => {
    await withDomShim(async () => {
      const h = createHarness([readyChat()], 'c1');
      await h.workflow.beginGoalCompose();
      expect(h.get().goalCompose).toBe('c1');
      await h.plan.planEnter();
      expect(h.get().goalCompose).toBeUndefined();

      await h.workflow.beginGoalCompose();
      await h.workflow.preciseToggle(true);
      expect(h.get().goalCompose).toBeUndefined();

      await h.workflow.beginGoalCompose();
      await h.workflow.goalGuided('澄清目标');
      expect(h.get().goalCompose).toBeUndefined();
    });
  });
});
