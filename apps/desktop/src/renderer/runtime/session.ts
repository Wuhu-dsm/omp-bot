/** 每个会话只有一个主请求。待发项在交付前归窗口所有，命令失败不得自动重放。 */
import type { EventBody, MessageEndPayload, SessionPromptParams } from '@omp-bot/protocol';
import type { Desktop, HostControlEvent } from '../../shared/desktop';
import type { Answer, Chat, Draft, MessageEdit, Request, Turn, UiResponseBody, Workbench } from '../model';
import { message } from '../components/ui';
import { bindMigration, commitEdit, reconcilePath } from './edit';
import { historyTurns, reduceEvents } from './reduce';

interface Run {
  /** 中止包括尚在初始化的首条命令。 */ stopped: boolean;
  /** 正在等待命令回执。 */ submitted: boolean;
  /** 未收到改发写入确认前，新事件不能覆盖原画面。 */ pending?: Turn;
  /** 已从 SDK 实际交付的主消息及插话数。 */ users: number;
  /** 交付与落盘边界不一致时重新读取活动路径。 */ reconcile?: boolean;
  /** 一次交付一条插话。 */ steering: boolean;
  /** 当前帧尚未渲染的增量。 */ batch: EventBody[];
  /** 合批窗口。 */ timer?: number;
}

function prompt(draft: Draft, editedText?: string) {
  const { provider, id, reasoning } = draft.model!;
  const text = editedText ?? [draft.text, ...draft.files.map(path => `附件路径：${path}`)].filter(Boolean).join('\n');
  return {
    message: text, provider, modelId: id,
    thinkingLevel: reasoning ? draft.levels[`${provider}/${id}`] ?? 'medium' : undefined,
    permission: draft.permission,
  } satisfies SessionPromptParams;
}

/** 统一处理宿主事件和命令回执，不依赖当前可见的会话投递。 */
export function createRuntime(client: Desktop, get: () => Workbench,
  change: (id: string, patch: Partial<Chat>) => void, publishModels: (models: Workbench['models']) => void,
  applyTitle: (id: string, title: string) => void) {
  const { host } = client;
  const runs = new Map<string, Run>();
  const sending = new Set<string>();
  const find = (id = get().active) => get().chats.find(c => c.id === id)!;

  function update(id: string, alter: (turn: Turn) => Turn) {
    const turns = find(id).turns!.slice();
    turns[turns.length - 1] = alter(turns.at(-1)!);
    change(id, { turns });
  }

  function flush(id: string, run: Run) {
    if (run.pending) return;
    window.clearTimeout(run.timer);
    run.timer = undefined;
    if (run.batch.length) {
      update(id, turn => reduceEvents(turn, run.batch, Date.now()));
      run.batch.length = 0;
    }
  }

  // 回显与请求出队共用一次状态提交，下一张卡片不会先于本条记录出现。
  function answer(id: string, requests: Request[], rows: Answer[]) {
    const turns = find(id).turns!.slice();
    const turn = turns.at(-1)!;
    if (rows.length) turns[turns.length - 1] = { ...turn, progress: undefined, blocks: [...turn.blocks, { kind: 'answers', rows }] };
    change(id, { turns, requests });
  }

  function next(id: string) {
    const chat = find(id);
    if (chat.running || chat.editing || chat.blocked || chat.paused || chat.requests.length || !chat.queue.length) return;
    const [item, ...queue] = chat.queue;
    change(id, { queue });
    void start(id, item);
  }

  async function steer(id: string, run: Run) {
    const chat = find(id);
    if (run.pending || run.steering || run.stopped || chat.blocked || chat.requests.length || chat.paused) return;
    const item = chat.queue.find(p => p.mode === 'steer');
    if (!item) return;
    run.steering = true;
    change(id, { queue: chat.queue.filter(p => p !== item) });
    const params = prompt(item);
    try {
      await host.sendPrompt(id, { ...params, streamingBehavior: 'steer' });
    } catch (error) {
      change(id, { queue: [item, ...find(id).queue], paused: true });
      message.error(`插话未送达，待发消息已暂停：${(error as Error).message}`);
    } finally {
      run.steering = false;
    }
  }

  function receive(ev: HostControlEvent) {
    const id = ev.tabId;
    const chat = find(id);
    if (!chat) return;
    if (ev.kind === 'tab_status') {
      const jobs = ev.tab.runtimeEpoch === chat.tab?.runtimeEpoch && ev.tab.status === 'ready' ? chat.jobs : undefined;
      change(id, { tab: ev.tab, path: ev.tab.sessionPath ?? chat.path, jobs });
      return;
    }
    if (ev.runtimeEpoch !== chat.tab?.runtimeEpoch) return;
    const run = runs.get(id);
    if (ev.kind === 'tab_crashed') {
      change(id, { requests: [], blocked: chat.blocked ?? 'offline', paused: !!chat.queue.length });
      return;
    }
    if (ev.kind === 'ui_request') {
      if (ev.request.fireAndForget) {
        if (ev.request.method === 'notify' && ev.request.message) message.info(ev.request.message);
      } else if (run && !run.stopped) {
        flush(id, run);
        change(id, { requests: [...chat.requests, ev] });
      }
      return;
    }
    const event = ev.event;
    // 拟题独立于主请求，结束后或切到其他会话也要更新原会话。
    if (event.type === 'session_title') {
      if (event.message) applyTitle(id, event.message);
      return;
    }
    if (event.type === 'jobs_changed') {
      change(id, { jobs: event.jobs });
      return;
    }
    if (!run) return;
    if (event.type === 'edit_committed') {
      if (!run.pending || !event.userEntryId) return;
      change(id, commitEdit(chat, run.pending, event));
      run.pending = undefined;
      if (get().preview?.chatId === id) get().inspect();
      flush(id, run);
      return;
    }
    if (event.type === 'notice') {
      if (event.message) message.warning(event.message);
      return;
    }
    if (event.type === 'turn_end' || event.type === 'agent_start') return;
    if (event.type === 'turn_start') void steer(id, run);
    // steer 的命令回执只表示入队；用户消息事件才给出实际交付位置。
    if (event.type === 'message_end' && event.role === 'user') {
      if (run.users++ > 0) {
        const text = (event.payload as MessageEndPayload).text;
        flush(id, run);
        if (text?.trim()) update(id, t => ({ ...t, progress: undefined, blocks: [...t.blocks, { kind: 'user', text }] }));
        else run.reconcile = true;
      }
      return;
    }
    run.batch.push(event);
    if (run.pending) return;
    if (event.type === 'message_start' || event.type === 'message_delta' || event.type === 'tool_update') {
      run.timer ??= window.setTimeout(() => {
        flush(id, run);
        if (find(id).queue.length) void steer(id, run);
      }, 32);
      return;
    }
    flush(id, run);
    if (event.type === 'tool_end') void steer(id, run);
    if (event.type === 'agent_end') {
      const ids = event.settlement?.userEntryIds;
      if (ids && ids.length !== run.users) run.reconcile = true;
      change(id, { requests: [] });
    }
  }
  const unsubscribe = host.onEvent(receive);
  window.addEventListener('pagehide', unsubscribe, { once: true });

  async function reloadPath(id: string) {
    const path = find(id).path!;
    const entries = await client.cold.readTranscript(path);
    change(id, reconcilePath(find(id), historyTurns(entries)));
  }

  async function start(id: string, draft: Draft, editing?: MessageEdit) {
    const chat = find(id);
    const params = prompt(draft, editing?.text);
    const started = Date.now();
    const turn: Turn = { id: crypto.randomUUID(), started, user: params.message, blocks: [] };
    const run: Run = { stopped: false, submitted: false, steering: false, batch: [], users: 0,
      pending: editing && turn, reconcile: editing?.blockIndex !== undefined || chat.fork?.answerIndex !== undefined };
    runs.set(id, run);
    change(id, editing ? { running: true } : { running: true, updated: started, turns: [...chat.turns!, turn] });
    try {
      if (!chat.tab) await host.registerTab({ tabId: id, cwd: chat.cwd, sessionPath: chat.path });
      if (chat.tab?.status !== 'ready' || !chat.tab.sessionPath) {
        const state = await host.initSession(id, { provider: params.provider, modelId: params.modelId, ephemeral: false,
          fork: chat.fork && { ...chat.fork, title: chat.title } });
        const current = find(id);
        change(id, { fork: undefined, jobs: current.jobs ?? state.jobs,
          ...state.migratedUsers && bindMigration(current, state.migratedUsers) });
        const models = await host.listModels(id);
        if (models.length) publishModels(models);
      }
      if (run.stopped) return;
      run.submitted = true;
      const request = { ...params, startedAt: started };
      await host.sendPrompt(id, editing ? { ...request, editTarget: editing.target } : request);
      flush(id, run);
      if (run.pending && !run.stopped) throw new Error('未能确认修改已写入');
      if (!run.pending && find(id).turns!.at(-1)?.error) change(id, { paused: !!find(id).queue.length });
    } catch (err) {
      flush(id, run);
      const detail = (err as Error).message;
      const failed = find(id);
      const unknown = detail.includes('WORKER_CRASHED_UNKNOWN_OUTCOME') || detail.includes('EDIT_RESULT_UNKNOWN');
      const offline = detail.includes('WORKER_DISCONNECTED');
      change(id, { blocked: unknown ? 'unknown' : offline ? 'offline' : failed.blocked, paused: !!failed.queue.length });
      if (run.pending) {
        if (!unknown && !offline && !run.stopped) message.error(`改发失败：${detail.replace(/^\w+: /, '')}`);
      } else {
        const error = unknown ? '操作结果未知，请核对后再继续' : offline ? '内核连接已断开'
          : failed.turns!.at(-1)?.error ?? `本轮失败：${detail.replace(/^\w+: /, '')}`;
        update(id, t => ({ ...t, error }));
      }
    } finally {
      flush(id, run);
      runs.delete(id);
      if (!run.pending) update(id, t => ({ ...t, ended: t.ended ?? Date.now(), progress: undefined,
        error: run.stopped ? '已停止' : t.error }));
      const current = find(id);
      if (current.path && ((run.reconcile && !run.pending) || (editing && current.blocked === 'unknown'))) {
        try { await reloadPath(id); }
        catch {
          change(id, { blocked: 'unknown' });
          message.error('无法核对会话记录，请检查本地历史');
        }
      }
      change(id, { running: false, requests: [] });
      next(id);
    }
  }

  async function respond(req: Request, response: UiResponseBody, rows: Answer[]) {
    const { tabId: id, runtimeEpoch, requestId } = req;
    const chat = find(id);
    if (sending.has(requestId) || chat.blocked || chat.requests[0] !== req) return false;
    sending.add(requestId);
    try {
      const sent = await host.respondUi(id, runtimeEpoch, requestId, { ...response, receipt: rows });
      const current = find(id);
      if (current.requests[0] !== req || current.tab?.runtimeEpoch !== runtimeEpoch) return false;
      const requests = current.requests.slice(1);
      if (!sent) {
        change(id, { requests });
        message.warning('请求已失效，答复未送达');
        return false;
      }
      answer(id, requests, rows);
      return true;
    } finally {
      sending.delete(requestId);
    }
  }

  async function stop() {
    const chat = find();
    const run = runs.get(chat.id);
    if (!run || run.stopped) return;
    run.stopped = true;
    flush(chat.id, run);
    if (chat.requests.length) {
      const rows = chat.requests.flatMap(({ request }) => {
        const questions = request.meta?.questions;
        if (Array.isArray(questions)) return questions.map(q => ({ title: q.title, text: '未作答' }));
        return [{ title: request.title || '等待确认', text: '未作答' }];
      });
      answer(chat.id, [], rows);
    }
    change(chat.id, { paused: !!chat.queue.length });
    if (run.submitted) await host.abortSession(chat.id);
  }

  async function reconnect() {
    const { id, blocked, running } = find();
    if (!blocked || running) return;
    try {
      // 写者仍在线但无法确认落盘时，只能经空闲裁决回收，不能复用旧的内存路径。
      if (blocked === 'unknown' && find(id).tab?.status === 'ready') await host.sleepTab(id);
      await host.activateTab(id);
      if (blocked === 'unknown' && find(id).path) await reloadPath(id);
      change(id, { blocked: undefined });
    } catch (error) {
      message.error(`未能恢复会话：${(error as Error).message.replace(/^\w+: /, '')}`);
    }
  }

  function resume() {
    const chat = find();
    if (chat.blocked || chat.editing) return;
    change(chat.id, { paused: false });
    next(chat.id);
  }
  return { start, stop, respond, reconnect, resume };
}
