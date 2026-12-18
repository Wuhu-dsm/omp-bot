import type { SubagentOrigin } from '@omp-bot/protocol';
import type { Desktop } from '../../shared/desktop';
import { message } from '../components/ui';
import type { Answer, Chat, Request, UiResponseBody } from '../model';
import { selectNextRequestId } from './attention';
import { originatingTurn } from './subagents';

/** 定时退回独立于主轮和审批。先保存在原会话，再按原纪元确认，绝不带入输入框的附件。 */
export async function receiveScheduleReturn(host: Desktop['host'], chat: Chat, req: Request,
  change: (id: string, patch: Partial<Chat>) => void) {
  const { request, requestId, runtimeEpoch } = req;
  const item = request.scheduleReturn!;
  const id = `schedule:${item.id}:${item.createdAt}`;
  if (!chat.queue.some(entry => entry.id === id)) {
    const { model, choices, permission } = chat.draft;
    change(chat.id, { paused: true, queue: [...chat.queue, { id, model, choices, permission, mode: 'followUp', text: item.text, files: [] }] });
    message.warning(request.message ?? '定时任务未送达，已退回待发队列并暂停');
  }
  const sent = await host.respondUi(chat.id, runtimeEpoch, requestId, { cancelled: false, value: true }).catch(() => false);
  if (!sent) message.warning('定时任务已退回，未能确认原任务状态，请核对后再发送');
}

/** 主轮结束不取消原生顾问正在等待的审批。 */
export function settledRequests(chat: Chat): Partial<Chat> {
  if (!chat.requests.length) return {};
  const requests = chat.requests.filter(req => req.request.meta?.advisor);
  return { requests, activeRequestId: selectNextRequestId(requests, chat.activeRequestId) };
}

/** 回显与请求出队共用一次状态提交，下一张卡片不会先于本条记录出现。 */
export function answerPatch(chat: Chat, requests: Request[], rows: Answer[], origin?: SubagentOrigin,
  toolCallId?: string, activeRequestId?: string, advisor?: string): Partial<Chat> {
  const turns = chat.turns;
  if (!rows.length || !turns?.length) return { requests, activeRequestId };
  const index = origin ? originatingTurn(turns, origin.turnId) : turns.length - 1;
  const turn = turns[index];
  return turn ? { requests, activeRequestId, turns: turns.with(index, { ...turn,
    progress: advisor ? turn.progress : undefined,
    blocks: [...turn.blocks, { kind: 'answers', rows, ...(origin && { origin }), ...(toolCallId && { toolCallId }) }] }) }
    : { requests, activeRequestId };
}

/** 停止只形成未答回执，不把取消解释为批准或拒绝。 */
export function stopRequestPatch(chat: Chat): Partial<Chat> {
  const rows = chat.requests.flatMap(({ request }) => Array.isArray(request.meta?.questions)
    ? request.meta.questions.map(q => ({ title: q.title, text: '未作答' }))
    : [{ title: request.meta?.advisor ? `审阅顾问 · ${request.meta.advisor}` : request.title || '等待确认', text: '未作答' }]);
  return { ...answerPatch(chat, [], rows), paused: !!chat.queue.length, warming: false };
}

/** 答复按原请求身份回源；过期事件不能关闭其他代次的卡片。 */
export function createResponder(host: Desktop['host'], find: (id: string) => Chat,
  change: (id: string, patch: Partial<Chat>) => void, closed: (req: Request) => void) {
  const sending = new Set<Request>();
  return async function respond(req: Request, response: UiResponseBody, rows: Answer[]) {
    const { tabId: id, runtimeEpoch, requestId } = req;
    const chat = find(id);
    if (sending.has(req) || chat.blocked || !chat.requests.some(item => item.requestId === requestId && item.runtimeEpoch === runtimeEpoch)) return false;
    const meta = req.request.meta;
    if (meta?.advisor) rows = rows.map(row => ({ ...row, title: `审阅顾问 · ${meta.advisor} · ${row.title}` }));
    sending.add(req);
    try {
      const sent = await host.respondUi(id, runtimeEpoch, requestId, { ...response, receipt: rows });
      const current = find(id);
      const index = current?.requests.findIndex(item => item.requestId === requestId && item.runtimeEpoch === runtimeEpoch);
      if (index === undefined || index === -1 || current.tab?.runtimeEpoch !== runtimeEpoch) return false;
      const requests = current.requests.filter((_, i) => i !== index);
      const activeRequestId = selectNextRequestId(requests, current.activeRequestId === requestId ? undefined : current.activeRequestId, index);
      if (!sent) { change(id, { requests, activeRequestId }); message.warning('请求已失效，答复未送达'); }
      else change(id, answerPatch(current, requests, rows, meta?.advisor ? undefined : meta?.subagent,
        !meta?.advisor && meta?.approval ? meta.toolCallId : undefined, activeRequestId, meta?.advisor));
      closed(req);
      return sent;
    } finally { sending.delete(req); }
  };
}
