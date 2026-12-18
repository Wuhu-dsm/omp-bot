/** 桌面端 M3-S4 自主模式与全局控制操作绑定（Precise / Goal & Guided Goal / Pause / Schedule）。 */
import type { EventBody, SessionScheduleCancelParams } from '@omp-bot/protocol';
import type { ColdTranscriptEntry } from '../../shared/desktop';
import { type ModeBindings, prepareModeChat } from './session-init';
import type { ComposerAsset } from '../../shared/input';
import { message } from '../components/ui';
import type { Chat, Draft } from '../model';
import { currentModel } from '../model-options';
import { useRightDrawerStore } from '../right-drawer/store';
import { goalTab, sessionGoal } from '../workflow/goals';
import { assetTickets } from './input';

/** 从冷读历史条目提取 M3-S2/S4 状态补丁（不覆盖已有的实时态）。 */
export function extractColdWorkflowPatch(entries: readonly ColdTranscriptEntry[], current: Chat): Partial<Chat> {
  const coldPlan = entries.findLast(e => e.plan)?.plan;
  const coldPrecise = entries.findLast(e => e.precise)?.precise;
  const coldGoal = entries.findLast(e => e.goal)?.goal;
  const coldSchedule = entries.findLast(e => e.schedule)?.schedule;
  return {
    ...(coldPlan && !current.plan ? { plan: coldPlan } : {}),
    ...(coldPrecise && !current.precise ? { precise: coldPrecise } : {}),
    ...(coldGoal && !current.goal ? { goal: coldGoal } : {}),
    ...(coldSchedule && !current.schedules ? { schedules: coldSchedule.items } : {}),
  };
}

/** 将 Worker 推送的 M3-S4 实时事件投影为会话状态补丁。 */
export function applyWorkflowEvent(event: EventBody): Partial<Chat> | undefined {
  if (event.type === 'precise_state' && event.precise) return { precise: event.precise };
  if (event.type === 'goal_state' && event.goal) return { goal: event.goal };
  if (event.type === 'pause_state' && event.pause) return { agentPause: event.pause };
  if (event.type === 'schedule_state' && event.schedule) return { schedules: event.schedule.items };
  return undefined;
}

/** 绑定精准、目标、暂停及定时操作。 */
export function bindWorkflowActions(bindings: ModeBindings) {
  const { client, get, set, change, start, runExternal } = bindings;
  const activeChat = () => {
    const state = get();
    return state.chats.find(c => c.id === state.active);
  };

  function dispatchWithPrefix(chat: Chat, prefix: '/goal' | '/precise', bodyText: string) {
    const latest = get().chats.find(c => c.id === chat.id) ?? chat;
    const model = currentModel(get().models, latest.draft.model);
    const draft: Draft = { ...latest.draft, model, text: bodyText, files: [], imageAnchors: undefined, selection: undefined };
    if (latest.running || latest.requests.length) {
      const item = {
        id: crypto.randomUUID(), text: bodyText, files: [],
        model, choices: latest.draft.choices, permission: latest.draft.permission,
        mode: 'followUp' as const, queued: true,
      };
      change(chat.id, { queue: [...latest.queue, item] });
    } else {
      void start(chat.id, draft, undefined, undefined, prefix);
    }
  }

  async function preciseToggle(enabled?: boolean, task?: string): Promise<void> {
    if (get().worktreeBusy) return;
    try {
      const chat = await prepareModeChat(bindings, task || '精准模式会话');
      if (!chat) return;
      const target = task ? true : enabled;
      if (target !== false) cancelGoalCompose();
      const snap = await client.host.preciseToggle(chat.id, target !== undefined ? { enabled: target } : undefined);
      change(chat.id, { precise: snap });
      const body = task?.trim();
      if (body && snap.enabled) dispatchWithPrefix(chat, '/precise', body);
    } catch (error) {
      message.warning(error instanceof Error ? error.message : '无法切换精准模式');
    }
  }

  /** 取消尚未发送的目标撰写态。 */
  function cancelGoalCompose(): void {
    if (get().goalCompose !== undefined) set({ goalCompose: undefined });
  }

  /** 进入目标撰写前按互斥契约退出计划或精准模式，确保底栏只呈现目标胶囊。 */
  async function beginGoalCompose(): Promise<void> {
    if (get().worktreeBusy) return;
    set({ goalCompose: get().active ?? '' });
    const chat = activeChat();
    if (!chat) return;
    try {
      if (chat.plan && chat.plan.status !== 'inactive') {
        const plan = await client.host.planExit(chat.id);
        const latest = get().chats.find(c => c.id === chat.id) ?? chat;
        change(chat.id, { plan, ...(latest.draft.planModel ? { draft: { ...latest.draft, planModel: undefined } } : {}) });
      }
      if (chat.precise?.enabled) change(chat.id, { precise: await client.host.preciseToggle(chat.id, { enabled: false }) });
    } catch (error) {
      cancelGoalCompose();
      message.warning(error instanceof Error ? error.message : '无法切换至目标模式');
    }
  }

  async function goalCreate(objective: string, tokenBudget?: number): Promise<void> {
    if (get().worktreeBusy) return;
    cancelGoalCompose();
    const text = objective.trim();
    if (!text) return void message.warning('请输入目标描述，例如 /goal 补齐全部单测');
    try {
      const chat = await prepareModeChat(bindings, text);
      if (!chat) return;
      const snap = await client.host.goalAction(chat.id, { op: 'create', objective: text, ...(tokenBudget ? { tokenBudget } : {}) });
      change(chat.id, { goal: snap });
      dispatchWithPrefix(chat, '/goal', text);
    } catch (error) {
      message.warning(error instanceof Error ? error.message : '无法开启目标模式');
    }
  }

  async function goalGuided(initialPrompt?: string, files?: ComposerAsset[], imageAnchors?: Draft['imageAnchors']): Promise<void> {
    if (get().worktreeBusy) return;
    cancelGoalCompose();
    try {
      const chat = await prepareModeChat(bindings, initialPrompt || '引导目标会话');
      if (!chat) return;
      const assets = assetTickets(files);
      const label = initialPrompt?.trim() ? `/guided-goal ${initialPrompt.trim()}` : '/guided-goal';
      await runExternal(chat.id, label, async () => {
        const snap = await client.host.goalAction(chat.id, {
          op: 'guided',
          initialPrompt: initialPrompt?.trim() || undefined,
          ...(assets && { assets }), ...(imageAnchors && { imageAnchors }),
        });
        change(chat.id, { goal: snap });
        return { dispatched: true };
      });
    } catch (error) {
      message.warning(error instanceof Error ? error.message : '无法开启引导目标');
    }
  }

  async function goalPause(): Promise<void> {
    const chat = activeChat();
    if (!chat) return;
    try {
      const snap = await client.host.goalAction(chat.id, { op: 'pause' });
      change(chat.id, { goal: snap });
    } catch (error) {
      message.warning(error instanceof Error ? error.message : '无法暂停目标');
    }
  }

  async function goalResume(): Promise<void> {
    const chat = activeChat();
    if (!chat) return;
    try {
      const snap = await client.host.goalAction(chat.id, { op: 'resume' });
      change(chat.id, { goal: snap });
    } catch (error) {
      message.warning(error instanceof Error ? error.message : '无法继续目标');
    }
  }

  async function goalDrop(): Promise<void> {
    const chat = activeChat();
    if (!chat) return;
    try {
      const snap = await client.host.goalAction(chat.id, { op: 'drop' });
      change(chat.id, { goal: snap });
    } catch (error) {
      message.warning(error instanceof Error ? error.message : '无法放弃目标');
    }
  }

  async function goalBudget(tokenBudget: number | null): Promise<void> {
    const chat = activeChat();
    if (!chat) return;
    const status = chat.goal?.status;
    if (!status || status === 'inactive' || status === 'guided' || status === 'complete' || status === 'dropped') {
      message.warning('当前没有可调整预算的目标');
      return;
    }
    try {
      const snap = await client.host.goalAction(chat.id, { op: 'budget', tokenBudget });
      change(chat.id, { goal: snap });
      message.success(tokenBudget ? `已更新目标词元预算为 ${tokenBudget.toLocaleString('zh-CN')}` : '已清除目标词元预算上限');
    } catch (error) {
      message.warning(error instanceof Error ? error.message : '无法调整目标预算');
    }
  }

  function goalShow(): void {
    const chat = activeChat();
    const item = chat && sessionGoal(chat);
    if (!chat || !item) {
      message.info('当前会话尚未设置目标');
      return;
    }
    useRightDrawerStore.getState().openTab(chat.id, goalTab(item));
  }

  async function pauseToggle(paused?: boolean): Promise<void> {
    const chat = activeChat();
    if (!chat) return;
    const next = typeof paused === 'boolean' ? paused : !chat.agentPause?.paused;
    try {
      const snap = await client.host.pauseSet(chat.id, { paused: next });
      change(chat.id, { agentPause: snap });
    } catch (error) {
      message.warning(error instanceof Error ? error.message : '无法切换全局暂停状态');
    }
  }

  async function scheduleAdd(when: string, text: string): Promise<void> {
    if (get().worktreeBusy) return;
    try {
      const chat = await prepareModeChat(bindings, text);
      if (!chat) return;
      const result = await client.host.scheduleAdd(chat.id, { when, text });
      change(chat.id, { schedules: result.snapshot.items });
      const hh = String(new Date(result.item.dueAt).getHours()).padStart(2, '0');
      const mm = String(new Date(result.item.dueAt).getMinutes()).padStart(2, '0');
      message.success(`已排入定时任务 #${result.item.id}（${hh}:${mm}），可在右侧概览管理`);
    } catch (error) {
      message.warning(error instanceof Error ? error.message : '无法添加定时任务');
    }
  }

  async function scheduleCancel(params: SessionScheduleCancelParams): Promise<void> {
    const chat = activeChat();
    if (!chat) return;
    try {
      const result = await client.host.scheduleCancel(chat.id, params);
      change(chat.id, { schedules: result.snapshot.items });
      if (result.cancelled > 0) message.success(params.all ? `已取消 ${result.cancelled} 条定时任务` : `已取消定时任务 #${params.id}`);
    } catch (error) {
      message.warning(error instanceof Error ? error.message : '无法取消定时任务');
    }
  }

  async function scheduleRunNow(id: number): Promise<void> {
    const chat = activeChat();
    if (!chat?.schedules?.some(item => item.id === id)) return;
    try {
      // 轮次、列表只认有序事件；命令回执可能晚于下一次列表变更。
      await client.host.scheduleRunNow(chat.id, { id });
    } catch (error) {
      message.warning(error instanceof Error ? error.message : '无法立即派发定时任务');
    }
  }

  return {
    preciseToggle, beginGoalCompose, cancelGoalCompose, goalCreate, goalGuided, goalPause, goalResume, goalDrop, goalBudget, goalShow,
    pauseToggle, scheduleAdd, scheduleCancel, scheduleRunNow,
  };
}
