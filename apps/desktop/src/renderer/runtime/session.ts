/** 每个会话只有一个主请求。待发项在交付前归窗口所有，命令失败不得自动重放。 */
import type { EventBody, MessageEndPayload, SubagentOrigin } from '@omp-bot/protocol';
import { isLocalQueueItem, sendInput, trimTrailingBlankLines } from './input';
import type { Desktop, HostControlEvent } from '../../shared/desktop';
import type { Answer, Chat, Draft, MessageEdit, PendingInput, Request, RunningConfig, Turn, UiResponseBody, Workbench } from '../model';
import { message } from '../components/ui';
import { currentModel, selectedOptions } from '../model-options';
import type { WorkspaceModels } from '../provider-scope';
import { isBlockingRequest, selectNextRequestId, settledNotice } from './attention';
import { bindMigration, commitEdit, reconcilePath } from './edit';
import { pendingInputsFromDraft, pendingInputsFromReceipts } from './pending-inputs';
import {
  classifySteerError, convertItemToFollowUp, formatDeferredQueueNotice,
  runningConfigDiff, runningConfigFromParams,
} from './model-switch';
import { historyTurns, reduceEvents } from './reduce';
import { applyPlanEvent } from './plan';
import { applyWorkflowEvent, initWorkflowPatch } from './workflow';
import { dropRequest, originatingTurn } from './subagents';

interface Run {
  /** 中止包括尚在初始化的首条命令。 */ stopped: boolean;
  /** 正在等待命令回执。 */ submitted: boolean;
  /** 未收到改发写入确认前，新事件不能覆盖原画面。 */ pending?: Turn;
  /** 已从 SDK 实际交付的主消息及插话数。 */ users: number;
  /** 交付与落盘边界不一致时重新读取活动路径。 */ reconcile?: boolean;
  /** 一次交付一条插话。 */ steering: boolean;
  /** 当前帧尚未渲染的增量。 */ batch: EventBody[];
  /** 合批窗口。 */ timer?: number;
  /** 本轮开始时捕获的项目和目录版本。 */ publish(models: Workbench['models']): void;
  /** 已结算或撤销的请求不因迟到副本重新停驻。 */ closedRequests?: Set<string>;
  /** 已提交宿主、待同轮用户消息事件领取的插话乐观附件队列。 */ steerInputs?: Array<{ /** 对应插话待发项。 */ id: string; /** 乐观附件快照。 */ inputs?: PendingInput[] }>;
  /** 由计划审阅结算触发的外部轮次（由 agent_end 自动收尾）。 */ external?: boolean;
  /** 本轮已锁定的模型与参数快照。 */ config?: RunningConfig;
}

/** 统一处理宿主事件和命令回执，不依赖当前可见的会话投递。 */
export function createRuntime(client: Desktop, get: () => Workbench,
  change: (id: string, patch: Partial<Chat>) => void, catalogs: WorkspaceModels,
  applyTitle: (id: string, title: string) => void) {
  const { host } = client;
  const runs = new Map<string, Run>();
  const sending = new Set<Request>();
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
  function answer(id: string, requests: Request[], rows: Answer[], origin?: SubagentOrigin, toolCallId?: string, activeRequestId?: string) {
    const turns = find(id).turns!;
    const index = origin ? originatingTurn(turns, origin.turnId) : turns.length - 1;
    const turn = turns[index];
    change(id, !rows.length || !turn ? { requests, activeRequestId } : {
      requests, activeRequestId, turns: turns.with(index, { ...turn, progress: undefined,
        blocks: [...turn.blocks, { kind: 'answers', rows, ...(origin && { origin }), ...(toolCallId && { toolCallId }) }] }),
    });
  }

  async function next(id: string) {
    const chat = find(id);
    if (chat.running || chat.editing || chat.blocked || chat.paused || chat.agentPause?.paused || chat.requests.length || !chat.queue.length) return;
    const models = await catalogs.read(chat);
    const latest = find(id);
    if (!latest || latest.queue !== chat.queue || latest.running || latest.paused || latest.agentPause?.paused || latest.blocked || latest.editing || latest.requests.length) return;
    const [item, ...queue] = chat.queue;
    if (isLocalQueueItem(item)) {
      change(id, { paused: true });
      return void message.info('待发队列已暂停，请撤回到主输入框后再执行本地操作');
    }
    const model = currentModel(models, item.model);
    if (!model) { change(id, { paused: true }); return void message.warning('待发消息的模型已不可用，请恢复供应商或撤回后重新选模'); }
    if (item.mode === 'steer' && get().active === id) message.info('上一轮已结束，插话改为新一轮发送');
    change(id, { queue });
    void start(id, { ...item, model }, undefined, item);
  }

  async function steer(id: string, run: Run) {
    const chat = find(id);
    if (run.pending || run.steering || run.stopped || chat.blocked || chat.requests.length || chat.paused) return;
    const item = chat.queue.find(p => p.mode === 'steer');
    if (!item || isLocalQueueItem(item) || chat.turns?.at(-1)?.localShell) return;
    const diff = runningConfigDiff(run.config, item);
    if (diff !== 'none') {
      change(id, { queue: convertItemToFollowUp(chat.queue, item) });
      if (get().active === id) message.info(formatDeferredQueueNotice(diff, 'steer'));
      return;
    }
    run.steering = true;
    change(id, { queue: chat.queue.filter(p => p !== item), pendingSteers: (chat.pendingSteers ?? 0) + 1 });
    const steerTicket = { id: item.id, inputs: pendingInputsFromDraft(item.files) };
    (run.steerInputs ??= []).push(steerTicket);
    try {
      await host.sendPrompt(id, { ...sendInput(item), streamingBehavior: 'steer' });
    } catch (error) {
      const idx = run.steerInputs.indexOf(steerTicket);
      if (idx >= 0) run.steerInputs.splice(idx, 1);
      const current = find(id), { defer, notice } = classifySteerError(error);
      const pendingPatch = runs.get(id) === run ? { pendingSteers: Math.max(0, (current.pendingSteers ?? 0) - 1) } : {};
      change(id, { queue: [defer ? { ...item, mode: 'followUp' } : item, ...current.queue], ...(defer ? {} : { paused: true }), ...pendingPatch });
      if (defer) { if (get().active === id) message.info(notice); } else message.error(notice);
    } finally { run.steering = false; }
  }

  function receive(ev: HostControlEvent) {
    const id = ev.tabId;
    const chat = find(id);
    if (!chat) return;
    if (ev.kind === 'tab_status') {
      const sameRuntime = ev.tab.runtimeEpoch === chat.tab?.runtimeEpoch && ev.tab.status === 'ready';
      change(id, { tab: ev.tab, path: ev.tab.sessionPath ?? chat.path, jobs: sameRuntime ? chat.jobs : undefined,
        services: sameRuntime ? chat.services : undefined,
        ...(!sameRuntime && { ...(chat.requests.length && { requests: [] }), activeRequestId: undefined, warming: false }) });
      return;
    }
    if (ev.runtimeEpoch !== chat.tab?.runtimeEpoch) return;
    let run = runs.get(id);
    if (ev.kind === 'tab_crashed') {
      change(id, { requests: [], activeRequestId: undefined, warming: false, blocked: chat.blocked ?? 'offline', paused: !!chat.queue.length });
      return;
    }
    if (ev.kind === 'ui_request') {
      if (ev.request.fireAndForget) {
        if (ev.request.method === 'notify' && ev.request.message) message.info(ev.request.message);
      } else if (run && !run.stopped && !run.closedRequests?.has(ev.requestId) &&
        isBlockingRequest(ev) && !chat.requests.some(req => req.requestId === ev.requestId)) {
        flush(id, run);
        const requests = [...chat.requests, ev];
        change(id, { requests, activeRequestId: selectNextRequestId(requests, chat.activeRequestId) });
        if (!chat.requests.length) get().notifySession(id, 'request');
      }
      return;
    }
    const event = ev.event;
    // 拟题、作业与服务独立于主请求，结束后或切到其他会话也要更新原会话。
    if (event.type === 'session_title') { if (event.message) applyTitle(id, event.message); return; }
    if (event.type === 'jobs_changed') { change(id, { jobs: event.jobs }); return; }
    if (event.type === 'services_changed') { change(id, { services: event.services }); return; }
    if (event.type === 'ui_cancelled') {
      if (event.requestId) {
        if (run) (run.closedRequests ??= new Set()).add(event.requestId);
        const requests = dropRequest(chat.requests, event.requestId);
        if (requests !== chat.requests) change(id, { requests, activeRequestId: selectNextRequestId(requests, chat.activeRequestId) });
      }
      return;
    }
    if (event.type === 'cache_warming') { change(id, { warming: Boolean(run && !run.stopped) && event.cacheWarming?.phase === 'start' }); return; }
    const planPatch = applyPlanEvent(chat, event);
    if (planPatch) { if (Object.keys(planPatch).length) change(id, planPatch); return; }
    const wfPatch = applyWorkflowEvent(event);
    if (wfPatch) {
      change(id, wfPatch);
      if (event.type === 'pause_state' && event.pause && !event.pause.paused) void next(id);
      return;
    }
    if (event.type === 'schedule_fired' && event.scheduleFired && !run) { attachExternalRun(id, chat, event.scheduleFired.item.text); return; }
    if (event.type === 'agent_start' && !run && (chat.goal?.status === 'active' || chat.goal?.status === 'guided')) run = attachExternalRun(id, chat, '');
    if (event.type === 'subagent' && event.subagent) {
      const turns = chat.turns, index = originatingTurn(turns, event.subagent.turnId, event.subagent.toolCallId);
      if (turns && index >= 0 && (!run || run.pending || index < turns.length - 1 || turns[index].ended !== undefined)) {
        change(id, { turns: turns.with(index, reduceEvents(turns[index], [event], Date.now())) });
        return;
      }
    }
    if (event.type === 'turn_diff' && event.turnDiff) {
      const turns = chat.turns, targetId = event.turnId ?? event.turnDiff.turnId;
      const index = turns && targetId ? turns.findLastIndex(t => t.workerTurnId === targetId) : -1;
      if (turns && index >= 0 && (!run || run.pending || index < turns.length - 1 || turns[index].ended !== undefined)) {
        change(id, { turns: turns.with(index, reduceEvents(turns[index], [event], Date.now())) });
        return;
      }
    }
    if (!run) return;
    if (event.type === 'edit_committed') {
      if (!run.pending || !event.userEntryId) return;
      change(id, commitEdit(chat, run.pending, event));
      run.pending = undefined;
      if (get().preview?.chatId === id) get().inspect();
      return flush(id, run);
    }
    if (event.type === 'notice') {
      const revised = event.modelUpdate;
      if (revised && get().active === id) {
        const models = get().models, index = models.findIndex(m => m.provider === revised.provider && m.id === revised.id);
        if (index !== -1) run.publish(models.with(index, revised));
      }
      if (event.message) message.warning(event.message);
      return;
    }
    if (event.type === 'terminal_opened' || event.type === 'terminal_data' || event.type === 'terminal_closed') return;
    if (event.type === 'turn_end' || (event.type === 'agent_start' && !event.turnId)) return;
    if (event.type === 'turn_start') void steer(id, run);
    // steer 的命令回执只表示入队；用户消息事件才给出实际交付位置。
    if (event.type === 'message_end' && event.role === 'user') {
      if (run.users++ > 0) {
        if (chat.pendingSteers) change(id, { pendingSteers: chat.pendingSteers - 1 });
        const raw = (event.payload as MessageEndPayload).text, text = raw === undefined ? undefined : trimTrailingBlankLines(raw);
        const pendingInputs = run.steerInputs?.shift()?.inputs;
        flush(id, run);
        if (text?.trim() || pendingInputs?.length) {
          update(id, t => ({ ...t, progress: undefined, blocks: [...t.blocks, { kind: 'user', text: text ?? '', ...(pendingInputs && { pendingInputs }) }] }));
        } else run.reconcile = true;
      }
      return;
    }
    run.batch.push(event);
    if (run.pending) return;
    if (event.type === 'message_start' || event.type === 'message_delta' || event.type === 'tool_update') {
      run.timer ??= window.setTimeout(() => { flush(id, run); if (find(id).queue.length) void steer(id, run); }, 32);
      return;
    }
    flush(id, run);
    if (event.type === 'tool_end') void steer(id, run);
    if (event.type === 'agent_end') {
      const ids = event.settlement?.userEntryIds;
      if (ids && ids.length !== run.users) run.reconcile = true;
      change(id, { requests: [], activeRequestId: undefined, warming: false, locatedCall: undefined });
      if (run.external) settleExternal(id, run);
    }
  }
  const unsubscribe = host.onEvent(receive);
  window.addEventListener('pagehide', unsubscribe, { once: true });

  function settleExternal(id: string, run: Run) {
    flush(id, run); runs.delete(id);
    update(id, t => ({ ...t, ended: t.ended ?? Date.now(), progress: undefined, error: run.stopped ? '已停止' : t.error }));
    change(id, { running: false, runningConfig: undefined, requests: [], activeRequestId: undefined, warming: false, locatedCall: undefined, pendingSteers: undefined });
    const kind = settledNotice(run.stopped, find(id).blocked, find(id).turns?.at(-1)?.error);
    if (kind) get().notifySession(id, kind);
    void next(id);
  }
  function attachExternalRun(id: string, chat: Chat, label: string): Run {
    const started = Date.now(), turn: Turn = { id: crypto.randomUUID(), started, user: label, blocks: [] };
    const run: Run = { stopped: false, submitted: true, steering: false, batch: [], users: 0, external: true, publish: catalogs.capture(chat) };
    runs.set(id, run); change(id, { running: true, updated: started, turns: [...(chat.turns ?? []), turn] });
    return run;
  }
  async function runExternal<T extends { dispatched: boolean }>(id: string, label: string, launch: (startedAt: number) => Promise<T>): Promise<T> {
    const chat = find(id), started = Date.now(), run = attachExternalRun(id, chat, label);
    const turnId = find(id).turns!.at(-1)!.id;
    const rollback = () => { if (runs.get(id) === run) { runs.delete(id); change(id, { running: false, turns: (find(id).turns ?? []).filter(t => t.id !== turnId) }); } };
    try { const result = await launch(started); if (!result.dispatched) rollback(); return result; }
    catch (error) { rollback(); throw error; }
  }

  async function reloadPath(id: string) {
    const path = find(id).path!;
    const entries = await client.cold.readTranscript(path);
    change(id, reconcilePath(find(id), historyTurns(entries)));
  }

  async function start(id: string, draft: Draft, editing?: MessageEdit, queued?: Chat['queue'][number], displayPrefix?: string) {
    const chat = find(id);
    const params = sendInput(draft, editing?.text);
    const started = Date.now();
    const pendingInputs = editing ? pendingInputsFromReceipts(editing.inputs)
      : params.localBash ? undefined : pendingInputsFromDraft(draft.files);
    const userText = params.localBash ? '' : trimTrailingBlankLines(params.message);
    const turn: Turn = { id: crypto.randomUUID(), started, user: displayPrefix && userText ? `${displayPrefix} ${userText}` : userText,
      ...(pendingInputs && { pendingInputs }), blocks: [] };
    if (params.localBash) turn.localShell = { id: turn.id, started, mode: params.localBash, status: 'running',
      cwd: chat.cwd, command: '', output: '' };
    const config = runningConfigFromParams(params);
    const run: Run = { stopped: false, submitted: false, steering: false, batch: [], users: 0, publish: catalogs.capture(chat),
      pending: editing && turn, reconcile: editing?.blockIndex !== undefined || chat.fork?.answerIndex !== undefined, config };
    runs.set(id, run);
    change(id, editing ? { running: true, runningConfig: config } : { running: true, runningConfig: config, updated: started, turns: [...chat.turns!, turn] });
    try {
      if (!chat.tab) await host.registerTab({ tabId: id, cwd: chat.cwd, sessionPath: chat.path });
      if (chat.tab?.status !== 'ready' || !chat.tab.sessionPath) {
        const state = await host.initSession(id, { provider: params.provider, modelId: params.modelId, ephemeral: false,
          localOnly: !!params.localBash, fork: chat.fork && { ...chat.fork, title: chat.title } });
        const current = find(id);
        change(id, { fork: undefined, jobs: current.jobs ?? state.jobs, services: current.services ?? state.services,
          ...initWorkflowPatch(state), ...state.migratedUsers && bindMigration(current, state.migratedUsers) });
        const models = params.localBash ? undefined : await host.listModels(id);
        if (models?.length) {
          run.publish(models);
          // 以热态能力复核本条提交快照，不能让旧目录的过期选择透传。
          const resolved = currentModel(models, draft.model);
          if (!resolved) throw new Error('模型已不可用，请重新选择');
          const { thinkingLevel, modelSpeed } = selectedOptions(resolved, draft.choices);
          params.thinkingLevel = thinkingLevel;
          params.modelSpeed = modelSpeed;
          run.config = runningConfigFromParams(params);
          change(id, { runningConfig: run.config });
        }
      }
      if (run.stopped) return;
      run.submitted = true;
      const request = { ...params, startedAt: started };
      await host.sendPrompt(id, editing ? { ...request, editTarget: editing.target } : request);
      flush(id, run);
      if (run.pending && !run.stopped) throw new Error('EDIT_RESULT_UNKNOWN: 未能确认修改已写入');
      if (!run.pending && find(id).turns!.at(-1)?.error) change(id, { paused: !!find(id).queue.length });
    } catch (err) {
      flush(id, run);
      const detail = (err as Error).message;
      const failed = find(id);
      const unknown = detail.includes('WORKER_CRASHED_UNKNOWN_OUTCOME') || detail.includes('EDIT_RESULT_UNKNOWN');
      const offline = detail.includes('WORKER_DISCONNECTED');
      const retained = queued && !unknown && (!run.submitted || /TAB_BUSY|请重新选择/.test(detail));
      change(id, { blocked: unknown ? 'unknown' : offline ? 'offline' : failed.blocked,
        ...(!queued && !editing && !unknown && !run.users && params.assets && !failed.draft.files.length &&
          !failed.draft.text && { draft }),
        ...(retained ? { queue: [queued, ...failed.queue] } : {}), paused: !!retained || !!failed.queue.length });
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
        ...(t.localShell?.status === 'running' && { localShell: { ...t.localShell,
          ended: Date.now(), status: run.stopped ? 'stopped' as const : 'failed' as const } }),
        error: run.stopped ? '已停止' : t.error }));
      const current = find(id);
      if (current.path && ((run.reconcile && !run.pending) || (editing && current.blocked === 'unknown'))) {
        try { await reloadPath(id); }
        catch { change(id, { blocked: 'unknown' }); message.error('无法核对会话记录，请检查本地历史'); }
      }
      change(id, { running: false, runningConfig: undefined, requests: [], activeRequestId: undefined, warming: false, locatedCall: undefined, pendingSteers: undefined });
      // 未提交的改发仍显示原轮；不能以原轮的状态通知本次结果。
      // 下一条排队消息会同步追加新轮，先结算当前主请求。
      const final = find(id);
      const kind = settledNotice(run.stopped, final.blocked, run.pending ? '改发未提交' : final.turns!.at(-1)?.error);
      if (kind) get().notifySession(id, kind);
      next(id);
    }
  }

  async function respond(req: Request, response: UiResponseBody, rows: Answer[]) {
    const { tabId: id, runtimeEpoch, requestId } = req, chat = find(id);
    if (sending.has(req) || chat.blocked || !chat.requests.some(item => item.requestId === requestId && item.runtimeEpoch === runtimeEpoch)) return false;
    sending.add(req);
    try {
      const sent = await host.respondUi(id, runtimeEpoch, requestId, { ...response, receipt: rows });
      const current = find(id), index = current.requests.findIndex(item => item.requestId === requestId && item.runtimeEpoch === runtimeEpoch);
      if (index === -1 || current.tab?.runtimeEpoch !== runtimeEpoch) return false;
      const requests = current.requests.filter((_, i) => i !== index);
      const activeRequestId = selectNextRequestId(requests, current.activeRequestId === requestId ? undefined : current.activeRequestId, index);
      let run = runs.get(id);
      if (run) (run.closedRequests ??= new Set()).add(requestId);
      if (!sent) { change(id, { requests, activeRequestId }); message.warning('请求已失效，答复未送达'); return false; }
      const meta = req.request.meta;
      answer(id, requests, rows, meta?.subagent, meta?.approval ? meta.toolCallId : undefined, activeRequestId);
      return true;
    } finally { sending.delete(req); }
  }

  async function stop() {
    const chat = find(), run = runs.get(chat.id);
    if (!run || run.stopped) return;
    run.stopped = true; flush(chat.id, run);
    if (chat.requests.length) {
      answer(chat.id, [], chat.requests.flatMap(({ request }) => Array.isArray(request.meta?.questions)
        ? request.meta.questions.map(q => ({ title: q.title, text: '未作答' }))
        : [{ title: request.title || '等待确认', text: '未作答' }]));
    }
    change(chat.id, { paused: !!chat.queue.length, activeRequestId: undefined, warming: false });
    if (run.submitted) await host.abortSession(chat.id);
    if (run.external && runs.get(chat.id) === run) settleExternal(chat.id, run);
  }
  async function reconnect() {
    const { id, cwd, path, tab, blocked, running } = find();
    if (!blocked || running) return;
    try {
      if (!tab) await host.registerTab({ tabId: id, cwd, sessionPath: path });
      if (blocked === 'unknown' && tab?.status === 'ready') await host.sleepTab(id);
      await host.activateTab(id);
      if (blocked === 'unknown' && find(id).path) await reloadPath(id);
      change(id, { blocked: undefined });
    } catch (error) { message.error(`未能恢复会话：${(error as Error).message.replace(/^\w+: /, '')}`); }
  }
  function resume() { const chat = find(); if (chat.blocked || chat.editing) return; change(chat.id, { paused: false }); next(chat.id); }
  return { start, runExternal, stop, respond, reconnect, resume };
}
