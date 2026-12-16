/** 每个会话只有一个主请求。待发项在交付前归窗口所有，命令失败不得自动重放。 */
import type { EventBody, SessionPromptParams } from '@omp-bot/protocol';
import type { Desktop, HostControlEvent } from '../../shared/desktop';
import type { Answer, Chat, Draft, Request, Turn, UiResponseBody, Workbench } from '../model';
import { message } from '../components/ui';
import { reduceEvents } from './reduce';
import { currentModel, selectedOptions } from '../model-options';
import { isBlockingRequest, settledNotice } from './attention';

interface Run {
  /** 中止包括尚在初始化的首条命令。 */ stopped: boolean;
  /** 正在等待命令回执。 */ submitted: boolean;
  /** 一次交付一条插话。 */ steering: boolean;
  /** 当前帧尚未渲染的增量。 */ batch: EventBody[];
  /** 合批窗口。 */ timer?: number;
}

function prompt(draft: Draft, models: Workbench['models']): SessionPromptParams {
  const model = currentModel(models, draft.model)!;
  const files = draft.files.map(path => `附件路径：${path}`);
  return {
    message: [draft.text.trim(), ...files].filter(Boolean).join('\n'), provider: model.provider, modelId: model.id,
    ...selectedOptions(model, draft.choices),
    permission: draft.permission,
  };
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
    if (chat.running || chat.blocked || chat.paused || chat.requests.length || !chat.queue.length) return;
    const [item, ...queue] = chat.queue;
    change(id, { queue });
    void start(id, item);
  }

  async function steer(id: string, run: Run) {
    const chat = find(id);
    if (run.steering || run.stopped || chat.blocked || chat.requests.length || chat.paused) return;
    const item = chat.queue.find(p => p.mode === 'steer');
    if (!item) return;
    run.steering = true;
    change(id, { queue: chat.queue.filter(p => p !== item) });
    const params = prompt(item, get().models);
    try {
      await host.sendPrompt(id, { ...params, streamingBehavior: 'steer' });
      if (runs.get(id) === run) {
        flush(id, run);
        update(id, t => ({ ...t, progress: undefined, blocks: [...t.blocks, { kind: 'user', text: params.message }] }));
      }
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
      change(id, { tab: ev.tab, path: ev.tab.sessionPath ?? chat.path });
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
      } else if (run && !run.stopped && isBlockingRequest(ev) && !chat.requests.some(req => req.requestId === ev.requestId)) {
        flush(id, run);
        change(id, { requests: [...chat.requests, ev] });
        if (!chat.requests.length) get().notifySession(id, 'request');
      }
      return;
    }
    const event = ev.event;
    // 拟题独立于主请求，结束后或切到其他会话也要更新原会话。
    if (event.type === 'session_title') {
      if (event.message) applyTitle(id, event.message);
      return;
    }
    if (!run) return;
    if (event.type === 'notice') {
      const revised = event.modelUpdate;
      if (revised) {
        const models = get().models;
        const index = models.findIndex(m => m.provider === revised.provider && m.id === revised.id);
        if (index !== -1) publishModels(models.with(index, revised));
      }
      if (event.message) message.warning(event.message);
      return;
    }
    if (event.type === 'turn_end' || event.type === 'agent_start') return;
    if (event.type === 'turn_start') void steer(id, run);
    run.batch.push(event);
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
      change(id, { requests: [] });
    }
  }
  const unsubscribe = host.onEvent(receive);
  window.addEventListener('pagehide', unsubscribe, { once: true });

  async function start(id: string, draft: Draft) {
    const chat = find(id);
    const run: Run = { stopped: false, submitted: false, steering: false, batch: [] };
    runs.set(id, run);
    const params = prompt(draft, get().models);
    const started = Date.now();
    const turn = { id: crypto.randomUUID(), started, user: params.message, blocks: [] };
    change(id, { running: true, updated: started, turns: [...chat.turns!, turn] });
    try {
      if (!chat.tab) await host.registerTab({ tabId: id, cwd: chat.cwd, sessionPath: chat.path });
      if (chat.tab?.status !== 'ready' || !chat.tab.sessionPath) {
        await host.initSession(id, { provider: params.provider, modelId: params.modelId, ephemeral: false,
          fork: chat.fork && { ...chat.fork, title: chat.title } });
        if (chat.fork) change(id, { fork: undefined });
        const models = await host.listModels(id);
        if (models.length) {
          publishModels(models);
          // 以热态能力复核本条提交快照，不能让旧目录的过期选择透传。
          const { thinkingLevel, modelSpeed } = selectedOptions(currentModel(models, draft.model)!, draft.choices);
          params.thinkingLevel = thinkingLevel;
          params.modelSpeed = modelSpeed;
        }
      }
      if (run.stopped) return;
      run.submitted = true;
      await host.sendPrompt(id, { ...params, startedAt: started });
      flush(id, run);
      if (find(id).turns!.at(-1)?.error) change(id, { paused: !!find(id).queue.length });
    } catch (err) {
      flush(id, run);
      const detail = (err as Error).message;
      const failed = find(id);
      const unknown = detail.includes('WORKER_CRASHED_UNKNOWN_OUTCOME');
      const offline = detail.includes('WORKER_DISCONNECTED');
      const error = unknown ? '连接中断，操作结果未知，请核对后再继续' : offline ? '内核连接已断开'
        : failed.turns!.at(-1)?.error ?? `本轮失败：${detail.replace(/^\w+: /, '')}`;
      change(id, { blocked: unknown ? 'unknown' : offline ? 'offline' : failed.blocked, paused: !!failed.queue.length });
      update(id, t => ({ ...t, error }));
    } finally {
      flush(id, run);
      runs.delete(id);
      update(id, t => ({ ...t, ended: t.ended ?? Date.now(), progress: undefined,
        error: run.stopped ? '已停止' : t.error }));
      change(id, { running: false, requests: [] });
      // 下一条排队消息会同步追加新轮，先结算当前主请求。
      const final = find(id);
      const kind = settledNotice(run.stopped, final.blocked, final.turns!.at(-1)?.error);
      if (kind) get().notifySession(id, kind);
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
    await host.activateTab(id);
    change(id, { blocked: undefined });
  }

  function resume() {
    const chat = find();
    if (chat.blocked) return;
    change(chat.id, { paused: false });
    next(chat.id);
  }
  return { start, stop, respond, reconnect, resume };
}
