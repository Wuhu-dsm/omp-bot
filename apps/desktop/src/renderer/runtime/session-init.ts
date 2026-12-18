/** 登记和初始化只针对发起会话；就绪状态由宿主的标签快照决定。 */
import type { SessionInitParams, SessionStateSnapshot } from '@omp-bot/protocol';
import type { StoreApi } from 'zustand';
import type { Desktop } from '../../shared/desktop';
import { message } from '../components/ui';
import type { Chat, Draft, Workbench } from '../model';
import { currentModel } from '../model-options';
import { bindMigration } from './edit';

/** 已有工作台向计划与自主模式提供的操作。 */
export interface ModeBindings {
  /** 受限宿主客户端。 */ client: Desktop;
  /** 读取最新窗口状态。 */ get: StoreApi<Workbench>['getState'];
  /** 更新窗口级导航。 */ set: StoreApi<Workbench>['setState'];
  /** 更新单个会话状态。 */ change(id: string, patch: Partial<Chat>): void;
  /** 记录最近使用目录。 */ remember(cwd: string): void;
  /** 发起普通用户轮次。 */ start(id: string, draft: Draft, editing?: unknown, queued?: unknown, displayPrefix?: string): Promise<void>;
  /** 接管由 Worker 触发的执行、修订或访谈轮次。 */
  runExternal<T extends { /** 是否实际派发。 */ dispatched: boolean }>(id: string, label: string, launch: (startedAt: number) => Promise<T>): Promise<T>;
  /** 窄窗适配句柄。 */ narrow: MediaQueryList;
}

/** 从 initSession 快照提取计划与自主模式状态。 */
export function initWorkflowPatch(state: SessionStateSnapshot): Partial<Chat> {
  return {
    ...(state.plan ? { plan: state.plan } : {}),
    ...(state.precise ? { precise: state.precise } : {}),
    ...(state.goal ? { goal: state.goal } : {}),
    ...(state.pause ? { agentPause: state.pause } : {}),
    ...(state.schedule ? { schedules: state.schedule.items } : {}),
  };
}

/** 热态普通发送必须在本次调用内提交，否则同轮插话可能先于轮首到达。 */
export function needsSession(chat: Chat): boolean {
  return chat.tab?.status !== 'ready' || !chat.tab.sessionPath;
}

/** 普通发送使用提交快照，模式操作在登记后读取最新草稿。 */
export async function initializeChat({ host }: Desktop, get: () => Workbench, change: ModeBindings['change'], chat: Chat,
  submission?: Pick<SessionInitParams, 'provider' | 'modelId' | 'localOnly'>): Promise<void> {
  const { id, cwd } = chat;
  const current = () => get().chats.find(item => item.id === id) ?? chat;
  if (!chat.tab) {
    const tab = await host.registerTab({ tabId: id, cwd, sessionPath: chat.path });
    if (!current().tab) change(id, { tab });
    chat = current();
    if (!needsSession(chat)) return;
  }
  const model = submission ? undefined : currentModel(get().models, chat.draft.model);
  const state = await host.initSession(id, {
    ...(submission ?? { provider: model?.provider, modelId: model?.id }), ephemeral: false,
    fork: chat.fork && { ...chat.fork, title: chat.title },
  });
  const latest = current();
  change(id, {
    fork: undefined, path: state.sessionFile ?? latest.path, advisors: latest.advisors ?? state.advisors,
    jobs: latest.jobs ?? state.jobs, services: latest.services ?? state.services, ...initWorkflowPatch(state),
    ...submission && state.migratedUsers && bindMigration(latest, state.migratedUsers),
  });
}

/** 欢迎页首建时仅计划模式乐观进入；登记失败和模式命令失败分别撤销。 */
export async function prepareModeChat({ client, get, set, change, remember, narrow }: ModeBindings, title?: string, mode?: 'plan') {
  const state = get();
  let chat = state.chats.find(item => item.id === state.active);
  const optimistic = !chat && mode === 'plan';
  if (!chat) {
    remember(state.project.cwd);
    const id = crypto.randomUUID();
    const model = currentModel(state.models, state.welcome.model);
    const draft: Draft = { ...state.welcome, model, text: '', files: [], imageAnchors: undefined, selection: undefined };
    chat = {
      ...state.project, id, title: (title?.trim().split('\n')[0] || (optimistic ? '计划模式会话' : '新会话')).slice(0, 80),
      pinned: false, updated: Date.now(), turns: [], draft, requests: [], queue: [], running: false, paused: false,
      ...(optimistic && { plan: { status: 'planning' } }),
    };
    set(s => ({ chats: [chat!, ...s.chats], active: id, welcome: { ...draft, permission: 'yolo' }, collapsed: narrow.matches || s.collapsed }));
    requestAnimationFrame(() => document.getElementById('chatInput')?.focus({ preventScroll: true }));
  }
  if (chat.blocked) {
    message.warning(mode === 'plan' ? '当前会话连接不可用，请先恢复连接后再切换计划模式' : '当前会话连接不可用，请先恢复连接');
    return;
  }
  if (!chat.turns) {
    message.info('正在读取会话，请稍候');
    return;
  }
  try {
    if (!needsSession(chat)) return chat;
    await initializeChat(client, get, change, chat);
    return get().chats.find(item => item.id === chat.id);
  } catch (error) {
    if (optimistic) change(chat.id, { plan: undefined });
    throw error;
  }
}
