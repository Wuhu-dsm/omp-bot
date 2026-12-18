/** 每个会话只有一个主请求。待发项在交付前归窗口所有，命令失败不得自动重放。 */
import type { EventBody, MessageEndPayload } from '@omp-bot/protocol';
import { isLocalQueueItem, sendInput, trimTrailingBlankLines } from './input';
import type { Desktop, HostControlEvent } from '../../shared/desktop';
import type { Chat, Draft, MessageEdit, PendingInput, RunningConfig, Turn, Workbench } from '../model';
import { message } from '../components/ui';
import { currentModel, selectedOptions } from '../model-options';
import type { WorkspaceModels } from '../provider-scope';
import { isBlockingRequest, selectNextRequestId, settledNotice } from './attention';
import { commitEdit, createPathReload } from './edit';
import { alignDeliveredHead, pendingInputsFromDraft, pendingInputsFromReceipts, projectDeliveredUser } from './pending-inputs';
import {
  classifySteerError, convertItemToFollowUp, formatDeferredQueueNotice,
  runningConfigDiff, runningConfigFromParams,
} from './model-switch';
import { lateTurnPatch, reduceEvents } from './reduce';
import { appendAdvisorCard, canStopAdvisor, createAdvisorLedger, settledAdvisors } from './advisors';
import { createResponder, receiveScheduleReturn, settledRequests, stopRequestPatch } from './interaction';
import { applyPlanEvent } from './plan';
import { applyWorkflowEvent } from './workflow';
import { initializeChat, needsSession } from './session-init';
import { dropRequest } from './subagents';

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
  /** 本轮尚未送达的插话票据，按提交顺序领取。 */ steerInputs?: Array<{ /** 乐观附件快照。 */ inputs?: PendingInput[] }>;
  /** 由宿主原生事件触发的外部轮次（由 agent_end 自动收尾）。 */ external?: boolean;
  /** SDK 已结算或正在回读此轮；命令回执仍可能在途。 */ ended?: boolean;
  /** 本轮已锁定的模型与参数快照。 */ config?: RunningConfig;
}
/** 统一处理宿主事件和命令回执，不依赖当前可见的会话投递。 */
export function createRuntime(client: Desktop, get: () => Workbench,
  change: (id: string, patch: Partial<Chat>) => void, catalogs: WorkspaceModels,
  applyTitle: (id: string, title: string) => void) {
  const { host } = client;
  const runs = new Map<string, Run>();
  const advisors = createAdvisorLedger();
  const find = (id = get().active) => get().chats.find(c => c.id === id)!;
  const transcript = createPathReload(client.cold, find, change, id => runs.get(id));
  const respond = createResponder(host, find, change, req => {
    if (req.request.meta?.advisor) advisors.close(req.tabId, req.requestId);
    const run = runs.get(req.tabId);
    if (run) (run.closedRequests ??= new Set()).add(req.requestId);
    else void next(req.tabId);
  });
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
    const chat = find(id), turn = chat.turns?.at(-1);
    if (run.pending || run.steering || run.stopped || run.ended || chat.blocked || chat.requests.length || chat.paused) return;
    const item = chat.queue.find(p => p.mode === 'steer');
    if (!item || isLocalQueueItem(item) || !turn?.workerTurnId || turn.localShell) return;
    const diff = runningConfigDiff(run.config, item);
    if (diff !== 'none') {
      change(id, { queue: convertItemToFollowUp(chat.queue, item) });
      if (get().active === id) message.info(formatDeferredQueueNotice(diff, 'steer'));
      return;
    }
    const input = sendInput(item), ticket = { inputs: pendingInputsFromDraft(item.files, input.imageAnchors) };
    const tickets = (run.steerInputs ??= []);
    run.steering = true;
    tickets.push(ticket);
    change(id, { queue: chat.queue.filter(p => p !== item), pendingSteers: tickets.length });
    try {
      await host.sendPrompt(id, { ...input, streamingBehavior: 'steer', steerTurnId: turn.workerTurnId });
    } catch (error) {
      const index = tickets.indexOf(ticket), current = find(id);
      if (index < 0 || !current) return;
      tickets.splice(index, 1);
      const sameRun = runs.get(id) === run, waiting = sameRun && !run.ended ? { pendingSteers: tickets.length } : {};
      if (String(error).includes('WORKER_CRASHED_UNKNOWN_OUTCOME')) {
        change(id, { blocked: 'unknown', paused: true, ...waiting });
        return void message.warning('插话结果未知，请核对记录后再继续');
      }
      const { defer, notice } = classifySteerError(error);
      change(id, { queue: [defer ? { ...item, mode: 'followUp' } : item, ...current.queue],
        ...((!defer || !sameRun) && { paused: true }), ...waiting });
      if (defer) { if (sameRun && get().active === id) message.info(notice); } else message.error(notice);
    } finally { run.steering = false; }
  }
  function receive(ev: HostControlEvent) {
    const id = ev.tabId;
    const chat = find(id);
    if (!chat) return;
    if (ev.kind === 'tab_status') {
      if (chat.tab && ev.tab.runtimeEpoch < chat.tab.runtimeEpoch) return;
      const sameRuntime = ev.tab.runtimeEpoch === chat.tab?.runtimeEpoch && ev.tab.status === 'ready';
      if (!sameRuntime) advisors.reset(id);
      change(id, { tab: ev.tab, path: ev.tab.sessionPath ?? chat.path, jobs: sameRuntime ? chat.jobs : undefined,
        services: sameRuntime ? chat.services : undefined,
        advisors: ev.tab.status === 'ready' ? ev.tab.advisors ?? (sameRuntime ? chat.advisors : undefined) : undefined,
        ...(!sameRuntime && { ...(chat.requests.length && { requests: [] }), activeRequestId: undefined, warming: false }) });
      return;
    }
    if (ev.runtimeEpoch !== chat.tab?.runtimeEpoch) return;
    let run = runs.get(id);
    if (ev.kind === 'tab_crashed') {
      advisors.reset(id);
      change(id, { requests: [], activeRequestId: undefined, advisors: undefined,
        warming: false, blocked: chat.blocked ?? 'offline', paused: !!chat.queue.length });
      return;
    }
    if (ev.kind === 'ui_request') {
      if (ev.request.method === 'schedule_return') return void receiveScheduleReturn(host, chat, ev, change);
      if (ev.request.fireAndForget) {
        if (ev.request.method === 'notify' && ev.request.message) message.info(ev.request.message);
      } else if ((ev.request.meta?.advisor ? chat.tab?.status === 'ready' && !chat.blocked && !run?.stopped && !advisors.closed(id, ev.requestId)
        : run && !run.stopped && !run.closedRequests?.has(ev.requestId)) &&
        isBlockingRequest(ev) && !chat.requests.some(req => req.requestId === ev.requestId)) {
        if (run) flush(id, run);
        const requests = [...chat.requests, ev];
        change(id, { requests, activeRequestId: selectNextRequestId(requests, chat.activeRequestId) });
        if (!chat.requests.length) get().notifySession(id, 'request');
      }
      return;
    }
    const event = ev.event;
    if (event.type === 'advisor_state') { if (chat.tab?.status === 'ready') change(id, { advisors: event.advisors }); return; }
    if (event.type === 'advisor_message') {
      if (event.advisorCard && advisors.firstCard(id, event.advisorCard.id)) {
        if (run) flush(id, run);
        const turns = appendAdvisorCard(find(id).turns, event.advisorCard, Boolean(run && !run.external && !run.pending && !run.submitted));
        if (turns) {
          transcript.arrived(id, event.advisorCard);
          change(id, { turns });
        }
      }
      return;
    }
    // 拟题、作业与服务独立于主请求，结束后或切到其他会话也要更新原会话。
    if (event.type === 'session_title') { if (event.message) applyTitle(id, event.message); return; }
    if (event.type === 'jobs_changed') { change(id, { jobs: event.jobs }); return; }
    if (event.type === 'services_changed') { change(id, { services: event.services }); return; }
    if (event.type === 'ui_cancelled') {
      if (event.requestId) {
        if (run) (run.closedRequests ??= new Set()).add(event.requestId);
        if (chat.requests.some(req => req.requestId === event.requestId && req.request.meta?.advisor)) advisors.close(id, event.requestId);
        const requests = dropRequest(chat.requests, event.requestId);
        if (requests !== chat.requests) {
          change(id, { requests, activeRequestId: selectNextRequestId(requests, chat.activeRequestId) });
          if (!run) void next(id);
        }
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
    if (event.type === 'schedule_fired' && event.scheduleFired) {
      if (!event.scheduleFired.queued && (!run || run.ended)) attachExternalRun(id, chat, event.scheduleFired.item.text, run);
      return;
    }
    if (event.type === 'agent_start' && (event.advisorContinuation ? !run || run.ended
      : !run && (chat.goal?.status === 'active' || chat.goal?.status === 'guided'))) run = attachExternalRun(id, chat, '', run);
    const late = lateTurnPatch(chat, event, Boolean(run && !run.pending));
    if (late) { change(id, late); return; }
    if (event.type === 'notice') {
      const revised = event.modelUpdate;
      if (run && revised && get().active === id) {
        const models = get().models, index = models.findIndex(m => m.provider === revised.provider && m.id === revised.id);
        if (index !== -1) run.publish(models.with(index, revised));
      }
      if (event.message) message.warning(event.message);
      return;
    }
    if (!run || event.type === 'terminal_opened' || event.type === 'terminal_data' || event.type === 'terminal_closed') return;
    if (event.type === 'edit_committed') {
      if (!run.pending || !event.userEntryId) return;
      advisors.rememberCards(id, chat.turns!);
      change(id, commitEdit(chat, run.pending, event));
      run.pending = undefined;
      if (get().preview?.chatId === id) get().inspect();
      return flush(id, run);
    }
    if (event.type === 'turn_end' || (event.type === 'agent_start' && !event.turnId)) return;
    if (event.type === 'turn_start') void steer(id, run);
    // steer 的命令回执只表示入队；用户消息事件才给出实际交付位置。
    if (event.type === 'message_end' && event.role === 'user') {
      const payload = event.payload as MessageEndPayload;
      if (run.users++ > 0) {
        const tickets = payload.scheduleId === undefined && !run.ended && run.steerInputs?.length ? run.steerInputs : undefined;
        const { text, pendingInputs } = projectDeliveredUser(payload, tickets?.shift()?.inputs);
        if (tickets) change(id, { pendingSteers: tickets.length });
        flush(id, run);
        if (text.trim() || pendingInputs?.length) {
          update(id, t => ({ ...t, progress: undefined, blocks: [...t.blocks, { kind: 'user', text, ...(pendingInputs && { pendingInputs }) }] }));
        } else run.reconcile = true;
      } else if (payload.positionedInputs && !run.external) {
        if (run.pending) run.pending = alignDeliveredHead(run.pending, payload);
        else update(id, turn => alignDeliveredHead(turn, payload));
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
      run.ended = true;
      const ids = event.settlement?.userEntryIds;
      if (ids && ids.length !== run.users) run.reconcile = true;
      // 停止投影旧票据，仍允许未交付项的迟到拒收归还待发队列。
      change(id, { ...settledRequests(find(id)), warming: false, locatedCall: undefined, pendingSteers: undefined });
      if (run.external) {
        if (run.reconcile && chat.path) void transcript.settle(id, run).then(() => { if (runs.get(id) === run) settleExternal(id, run); });
        else settleExternal(id, run);
      }
    }
  }
  window.addEventListener('pagehide', host.onEvent(receive), { once: true });

  function settleExternal(id: string, run: Run) {
    flush(id, run); runs.delete(id);
    update(id, t => ({ ...t, ended: t.ended ?? Date.now(), progress: undefined, error: run.stopped ? '已停止' : t.error }));
    const chat = find(id);
    change(id, { running: false, runningConfig: undefined, ...settledRequests(chat), warming: false, locatedCall: undefined, pendingSteers: undefined });
    const kind = settledNotice(run.stopped, chat.blocked, chat.turns?.at(-1)?.error);
    if (kind) get().notifySession(id, kind);
    void next(id);
  }
  function attachExternalRun(id: string, chat: Chat, label: string, previous?: Run): Run {
    const started = Date.now(), turn: Turn = { id: crypto.randomUUID(), started, user: label, blocks: [] };
    const run: Run = { stopped: false, submitted: true, steering: false, batch: [], users: 0,
      external: true, reconcile: previous?.reconcile, publish: catalogs.capture(chat) };
    runs.set(id, run); change(id, { running: true, runningConfig: undefined, updated: started, turns: [...(chat.turns ?? []), turn] });
    return run;
  }
  async function runExternal<T extends { dispatched: boolean }>(id: string, label: string, launch: (startedAt: number) => Promise<T>): Promise<T> {
    const chat = find(id), started = Date.now(), run = attachExternalRun(id, chat, label);
    const turnId = find(id).turns!.at(-1)!.id;
    const rollback = () => { if (runs.get(id) === run) { runs.delete(id); change(id, { running: false, turns: (find(id).turns ?? []).filter(t => t.id !== turnId) }); } };
    try { const result = await launch(started); if (!result.dispatched) rollback(); return result; }
    catch (error) { rollback(); throw error; }
  }

  async function start(id: string, draft: Draft, editing?: MessageEdit, queued?: Chat['queue'][number], displayPrefix?: string) {
    const chat = find(id), params = sendInput(draft, editing?.text), started = Date.now();
    const pendingInputs = editing ? pendingInputsFromReceipts(editing.inputs, editing.imageOffsets, editing.thumbnails)
      : params.localBash ? undefined : pendingInputsFromDraft(draft.files, params.imageAnchors);
    const userText = params.localBash ? '' : editing?.imageOffsets ? params.message : trimTrailingBlankLines(params.message);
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
      if (needsSession(chat)) {
        await initializeChat(client, get, change, chat, {
          provider: params.provider, modelId: params.modelId, localOnly: !!params.localBash,
        });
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
      await host.sendPrompt(id, editing ? { ...request, editTarget: editing.target, ...(editing.imageOffsets && { editImageOffsets: editing.imageOffsets }) } : request);
      if (runs.get(id) !== run) return;
      flush(id, run);
      if (run.pending && !run.stopped) throw new Error('EDIT_RESULT_UNKNOWN: 未能确认修改已写入');
      if (!run.pending && find(id).turns!.at(-1)?.error) change(id, { paused: !!find(id).queue.length });
    } catch (err) {
      if (runs.get(id) !== run) return;
      flush(id, run);
      const detail = (err as Error).message;
      const failed = find(id);
      const unknown = detail.includes('WORKER_CRASHED_UNKNOWN_OUTCOME') || detail.includes('EDIT_RESULT_UNKNOWN');
      const offline = detail.includes('WORKER_DISCONNECTED');
      const retained = queued && !unknown && (!run.submitted || /TAB_BUSY|请重新选择/.test(detail));
      const restoreDraft = !queued && !editing && !unknown && !run.users && params.assets &&
        !failed.draft.files.length && !failed.draft.text;
      change(id, { blocked: unknown ? 'unknown' : offline ? 'offline' : failed.blocked, ...(restoreDraft && { draft }),
        ...(retained ? { queue: [queued, ...failed.queue] } : {}), paused: !!retained || !!failed.queue.length });
      if (run.pending) {
        if (!unknown && !offline && !run.stopped) message.error(`改发失败：${detail.replace(/^\w+: /, '')}`);
      } else {
        const error = unknown ? '操作结果未知，请核对后再继续' : offline ? '内核连接已断开'
          : failed.turns!.at(-1)?.error ?? `本轮失败：${detail.replace(/^\w+: /, '')}`;
        update(id, t => ({ ...t, error, ...(!run.users && (restoreDraft || retained) && { pendingInputs: undefined }) }));
      }
    } finally {
      if (runs.get(id) === run) await settlePrompt(id, run, editing);
    }
  }

  async function settlePrompt(id: string, run: Run, editing?: MessageEdit) {
    flush(id, run);
    if (!run.pending) update(id, t => ({ ...t, ended: t.ended ?? Date.now(), progress: undefined,
      ...(t.localShell?.status === 'running' && { localShell: { ...t.localShell,
        ended: Date.now(), status: run.stopped ? 'stopped' as const : 'failed' as const } }),
      error: run.stopped ? '已停止' : t.error }));
    const current = find(id);
    if (current.path && ((run.reconcile && !run.pending) || (editing && current.blocked === 'unknown'))) {
      if (!run.ended && run.steerInputs?.length) change(id, { pendingSteers: undefined });
      run.ended = true;
      await transcript.settle(id, run);
    }
    if (runs.get(id) !== run) return;
    runs.delete(id);
    change(id, { running: false, runningConfig: undefined, ...settledRequests(find(id)), warming: false, locatedCall: undefined, pendingSteers: undefined });
    const final = find(id);
    const kind = settledNotice(run.stopped, final.blocked, run.pending ? '改发未提交' : final.turns!.at(-1)?.error);
    if (kind) get().notifySession(id, kind);
    void next(id);
  }

  async function stop() {
    const chat = find(), run = runs.get(chat.id);
    if (run?.stopped || (!run && !canStopAdvisor(chat))) return;
    if (run) { run.stopped = true; flush(chat.id, run); }
    const current = find(chat.id);
    for (const req of current.requests) if (req.request.meta?.advisor) advisors.close(chat.id, req.requestId);
    change(chat.id, stopRequestPatch(current));
    if (!run || run.submitted) {
      await host.abortSession(chat.id);
      const latest = find(chat.id);
      if (latest?.advisors && latest.advisors === current.advisors) change(chat.id, { advisors: settledAdvisors(latest.advisors) });
    }
    if (run?.external && runs.get(chat.id) === run) settleExternal(chat.id, run);
  }
  async function reconnect() {
    const { id, cwd, path, tab, blocked, running } = find();
    if (!blocked || running) return;
    try {
      if (!tab) await host.registerTab({ tabId: id, cwd, sessionPath: path });
      if (blocked === 'unknown' && tab?.status === 'ready') await host.sleepTab(id);
      await host.activateTab(id);
      if (blocked === 'unknown' && find(id).path) await transcript.load(id);
      change(id, { blocked: undefined });
    } catch (error) { message.error(`未能恢复会话：${(error as Error).message.replace(/^\w+: /, '')}`); }
  }
  function resume() { const chat = find(); if (chat.blocked || chat.editing) return; change(chat.id, { paused: false }); next(chat.id); }
  return { start, runExternal, stop, respond, reconnect, resume };
}
