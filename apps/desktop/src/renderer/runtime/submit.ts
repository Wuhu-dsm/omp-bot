/** 消费按下发送时的草稿快照。新工作树准备成功前不登记标签，不清空输入。 */
import type { StoreApi } from 'zustand';
import type { Chat, Draft, Project, Workbench } from '../model';
import { message } from '../components/ui';
import { currentModel } from '../model-options';
import { routeSlash } from '../composer/actions/routing';
import { assetName, localIntent } from './input';
import { formatDeferredQueueNotice, runningConfigDiff } from './model-switch';
import { effectivePlanDraft } from './plan-model';

interface SubmitBindings {
  /** 读取最新的项目、模型和队列。 */ get: StoreApi<Workbench>['getState'];
  /** 只有登记首条会话才修改导航。 */ set: StoreApi<Workbench>['setState'];
  /** 已有会话的状态提交。 */ change(id: string, patch: Partial<Chat>): void;
  /** 记录最近一次实际使用的目录。 */ remember(cwd: string): void;
  /** 由会话运行时独占所有 Worker 写入。 */ start(id: string, draft: Draft): Promise<void>;
  /** 建树失败不调用 send。 */ firstSend(draft: Draft, send: (target: Project) => void): Promise<void>;
  /** 窄窗首发时收起侧栏。 */ narrow: MediaQueryList;
}

/** 本机操作早于普通模型门禁；排队、改发不继承用户的一次性执行许可。 */
export function bindSubmit({ get, set, change, remember, start, firstSend, narrow }: SubmitBindings) {
  return () => {
    const state = get();
    if (state.worktreeBusy) return;
    const chat = state.chats.find(item => item.id === state.active);
    const current = chat?.draft ?? state.welcome;
    if (chat?.editing || chat?.blocked || (!current.text.trim() && !current.files.length)) return;
    if (routeSlash(current.text, state)) return;
    const local = localIntent(current.text);
    if (local && current.files.length) return void message.warning('本地命令不能携带附件，请先移除附件');
    if (local && (chat?.running || chat?.requests.length)) return void message.info('请等当前任务结束后再运行本地命令');
    const baseModel = currentModel(state.models, current.model);
    const effective = effectivePlanDraft(state.models, current, chat?.plan);
    if (!local && !effective.model) return;
    if (chat && !chat.turns) return void message.info('正在读取会话，请稍候');
    const kept = current.model === baseModel ? current : { ...current, model: baseModel };
    const clear = { ...kept, files: [], text: '', imageAnchors: undefined, selection: undefined };
    const draft = effective;
    if (!chat) {
      const send = (target: Project) => {
        remember(target.cwd);
        const id = crypto.randomUUID();
        const title = local ? '本地命令' : draft.text.trim().split('\n')[0] || draft.files.map(assetName).join('、');
        const next: Chat = { ...target, id, title: title.slice(0, 80), pinned: false, updated: Date.now(), turns: [],
          draft: clear, requests: [], queue: [], running: false, paused: false };
        set(s => ({ chats: [next, ...s.chats], active: id, welcome: { ...clear, permission: 'yolo' }, collapsed: narrow.matches || s.collapsed }));
        requestAnimationFrame(() => document.getElementById('chatInput')?.focus());
        void start(id, draft);
      };
      return state.worktree ? void firstSend(draft, send) : send(state.project);
    }
    if (chat.running || chat.requests.length) {
      const diff = runningConfigDiff(chat.runningConfig, draft);
      const mode = state.prefs.mode === 'steer' && diff !== 'none' ? 'followUp' : state.prefs.mode;
      change(chat.id, { draft: clear, queue: [...chat.queue, { ...draft, id: crypto.randomUUID(), mode }] });
      if (state.prefs.mode === 'steer' && diff !== 'none') message.info(formatDeferredQueueNotice(diff, 'submit'));
    } else {
      change(chat.id, { draft: clear });
      void start(chat.id, draft);
    }
  };
}
