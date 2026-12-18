/** 桌面端计划模式操作绑定：涵盖冷态按需初始化、草案同步、另存与五动作结算。 */
import type { EventBody, SessionPlanReviewResolveParams, SessionPlanReviewResolveResult, SessionPlanSaveResult } from '@omp-bot/protocol';
import type { StoreApi } from 'zustand';
import type { Desktop } from '../../shared/desktop';
import { message } from '../components/ui';
import type { Chat, Draft, Project, Workbench } from '../model';
import { currentModel } from '../model-options';
import { effectivePlanDraft } from './plan-model';

/** 将 Worker 推送的计划模式实时事件投影为会话状态补丁。 */
export function applyPlanEvent(chat: Chat, event: EventBody): Partial<Chat> | undefined {
  if (event.type === 'plan_state' && event.plan) {
    const clearOverride = event.plan.status === 'inactive' && chat.draft.planModel;
    return {
      plan: event.plan,
      ...(clearOverride ? { draft: { ...chat.draft, planModel: undefined } } : {}),
    };
  }
  if (event.type === 'plan_review_requested' && event.planReview) {
    const review = event.planReview;
    return {
      plan: { ...(chat.plan ?? { status: 'reviewing' }), status: 'reviewing', planFilePath: review.planFilePath, title: review.title, review },
      planDrawerSeq: (chat.planDrawerSeq ?? 0) + 1,
    };
  }
  if (event.type === 'plan_review_resolved' && event.planReviewResolved) {
    if (!chat.plan) return {};
    const { approvedPlanFilePath } = event.planReviewResolved;
    return { plan: { ...chat.plan, review: undefined, ...(approvedPlanFilePath ? { approvedPlanFilePath } : {}) } };
  }
  return undefined;
}

interface PlanBindings {
  /** 受限宿主客户端。 */ client: Desktop;
  /** 读取最新窗口状态。 */ get: StoreApi<Workbench>['getState'];
  /** 更新窗口级导航。 */ set: StoreApi<Workbench>['setState'];
  /** 更新单个会话状态。 */ change(id: string, patch: Partial<Chat>): void;
  /** 记录最近使用目录。 */ remember(cwd: string): void;
  /** 发起普通用户轮次（用于 /plan <任务>）。 */ start(id: string, draft: Draft, editing?: unknown, queued?: unknown, displayPrefix?: string): Promise<void>;
  /** 接管由 Worker 触发的执行/修订轮次（流式投影至对话流）。 */
  runExternal<T extends { dispatched: boolean }>(id: string, label: string, launch: (startedAt: number) => Promise<T>): Promise<T>;
  /** 窄窗适配句柄。 */ narrow: MediaQueryList;
}

const strategyLabels: Record<Exclude<SessionPlanReviewResolveParams['choice'], 'refine'>, string> = {
  compact: '压缩上下文并执行',
  execute: '清空上下文并执行',
  keep: '保留上下文直接执行',
};

/** 绑定计划模式所有前端动作，保持 store.ts 精简。 */
export function bindPlanActions({ client, get, set, change, remember, start, runExternal, narrow }: PlanBindings) {
  const activeChat = () => {
    const state = get();
    return state.chats.find(c => c.id === state.active);
  };

  /** 确保目标会话已登记并完成 initSession，欢迎页开启 /plan 时首帧即带计划态避免二次跳变。 */
  async function ensureReadyChat(initialTitle?: string): Promise<{ /** 就绪会话。 */ chat: Chat; /** 是否为本次新建且带乐观计划态。 */ optimistic: boolean } | undefined> {
    const state = get();
    let chat = activeChat();
    let optimistic = false;
    if (!chat) {
      const target: Project = state.project;
      remember(target.cwd);
      const id = crypto.randomUUID();
      const model = currentModel(state.models, state.welcome.model);
      const draft: Draft = { ...state.welcome, model, text: '', files: [], imageAnchors: undefined, selection: undefined };
      const title = (initialTitle?.trim().split('\n')[0] || '计划模式会话').slice(0, 80);
      chat = {
        ...target, id, title, pinned: false, updated: Date.now(), turns: [],
        draft, requests: [], queue: [], running: false, paused: false,
        plan: { status: 'planning' },
      };
      optimistic = true;
      set(s => ({
        chats: [chat!, ...s.chats],
        active: id,
        welcome: { ...draft, permission: 'yolo' },
        collapsed: narrow.matches || s.collapsed,
      }));
      requestAnimationFrame(() => document.getElementById('chatInput')?.focus({ preventScroll: true }));
    }
    if (chat.blocked) {
      message.warning('当前会话连接不可用，请先恢复连接后再切换计划模式');
      return undefined;
    }
    if (!chat.turns) {
      message.info('正在读取会话，请稍候');
      return undefined;
    }
    try {
      if (!chat.tab) {
        const tab = await client.host.registerTab({ tabId: chat.id, cwd: chat.cwd, sessionPath: chat.path });
        change(chat.id, { tab });
        chat = get().chats.find(c => c.id === chat!.id) ?? chat;
      }
      if (chat.tab?.status !== 'ready' || !chat.tab.sessionPath) {
        const model = currentModel(get().models, chat.draft.model);
        const initState = await client.host.initSession(chat.id, {
          provider: model?.provider,
          modelId: model?.id,
          ephemeral: false,
          fork: chat.fork && { ...chat.fork, title: chat.title },
        });
        change(chat.id, {
          fork: undefined,
          path: initState.sessionFile ?? chat.path,
          advisors: get().chats.find(item => item.id === chat!.id)?.advisors ?? initState.advisors,
          jobs: chat.jobs ?? initState.jobs,
          services: chat.services ?? initState.services,
          ...(initState.plan && { plan: initState.plan }),
        });
        chat = get().chats.find(c => c.id === chat!.id) ?? chat;
      }
      return { chat, optimistic };
    } catch (error) {
      if (optimistic) change(chat.id, { plan: undefined });
      throw error;
    }
  }

  async function planEnter(task?: string): Promise<void> {
    if (get().worktreeBusy) return;
    if (get().goalCompose !== undefined) set({ goalCompose: undefined });
    let ready: { chat: Chat; optimistic: boolean } | undefined;
    try {
      ready = await ensureReadyChat(task);
      if (!ready) return;
      const { chat } = ready;
      const snapshot = await client.host.planEnter(chat.id);
      change(chat.id, { plan: snapshot });
      const text = task?.trim();
      if (text) {
        const latest = get().chats.find(c => c.id === chat.id) ?? chat;
        const effective = effectivePlanDraft(get().models, latest.draft, snapshot);
        const draft: Draft = { ...effective, text, files: [], imageAnchors: undefined, selection: undefined };
        if (latest.running || latest.requests.length) {
          change(chat.id, { queue: [...latest.queue, { ...draft, id: crypto.randomUUID(), mode: get().prefs.mode }] });
        } else {
          void start(chat.id, draft, undefined, undefined, '/plan');
        }
      }
    } catch (error) {
      if (ready?.optimistic) change(ready.chat.id, { plan: undefined });
      message.error(`无法进入计划模式：${(error as Error).message.replace(/^\w+: /, '')}`);
    }
  }

  async function planExit(): Promise<void> {
    const chat = activeChat();
    if (!chat || !chat.plan || chat.plan.status === 'inactive') return;
    try {
      const snapshot = await client.host.planExit(chat.id);
      const latest = get().chats.find(c => c.id === chat.id) ?? chat;
      change(chat.id, {
        plan: snapshot,
        ...(latest.draft.planModel ? { draft: { ...latest.draft, planModel: undefined } } : {}),
      });
      message.info('已退出计划模式');
    } catch (error) {
      message.error(`退出计划模式失败：${(error as Error).message.replace(/^\w+: /, '')}`);
    }
  }

  async function planToggle(task?: string): Promise<void> {
    const chat = activeChat();
    const active = Boolean(chat?.plan && chat.plan.status !== 'inactive');
    if (active && !task?.trim()) {
      await planExit();
    } else {
      await planEnter(task);
    }
  }

  function planOpenDrawer(): void {
    const chat = activeChat();
    if (!chat) return;
    change(chat.id, { planDrawerSeq: (chat.planDrawerSeq ?? 0) + 1 });
  }

  async function planUpdateDraft(content: string, reviewId?: string): Promise<void> {
    const chat = activeChat();
    if (!chat) return;
    await client.host.planUpdateDraft(chat.id, { content, reviewId });
    const latest = get().chats.find(c => c.id === chat.id);
    if (latest?.plan?.review && (!reviewId || latest.plan.review.reviewId === reviewId)) {
      change(chat.id, { plan: { ...latest.plan, review: { ...latest.plan.review, planContent: content } } });
    }
  }

  async function planResolveReview(params: SessionPlanReviewResolveParams): Promise<SessionPlanReviewResolveResult | undefined> {
    const chat = activeChat();
    if (!chat) return undefined;
    const label = params.choice === 'refine'
      ? (params.feedback?.trim() || '按修订意见继续细化计划')
      : `已批准计划（${strategyLabels[params.choice]}）`;
    try {
      const result = await runExternal(chat.id, label, (startedAt) =>
        client.host.planReviewResolve(chat.id, { ...params, startedAt }));
      const latest = get().chats.find(c => c.id === chat.id) ?? chat;
      const clearOverride = result.plan.status === 'inactive' && latest.draft.planModel;
      change(chat.id, {
        plan: result.plan,
        ...(clearOverride ? { draft: { ...latest.draft, planModel: undefined } } : {}),
      });
      if (result.notice) message.warning(result.notice);
      return result;
    } catch (error) {
      message.error(`处理计划审阅失败：${(error as Error).message.replace(/^\w+: /, '')}`);
      return undefined;
    }
  }

  async function planSave(options?: { targetPath?: string; content?: string; pickPath?: boolean }): Promise<SessionPlanSaveResult | null> {
    const chat = activeChat();
    if (!chat) return null;
    const title = chat.plan?.review?.title ?? chat.plan?.title ?? 'PLAN';
    const safeName = `${title.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'PLAN'}.md`;
    try {
      const saved = await client.host.planSave(chat.id, {
        targetPath: options?.targetPath,
        content: options?.content,
        pickPath: options?.pickPath ?? !options?.targetPath,
        suggestedName: safeName,
      });
      if (saved) message.success(`已另存计划至 ${saved.savedPath}`);
      return saved;
    } catch (error) {
      message.error(`另存计划失败：${(error as Error).message.replace(/^\w+: /, '')}`);
      return null;
    }
  }

  return { planEnter, planExit, planToggle, planOpenDrawer, planUpdateDraft, planResolveReview, planSave };
}
