import { useRef, useState } from 'react';
import type { HostJobRef, ServiceItem, SessionCancelJobOutcome, ServiceStopResult } from '@omp-bot/protocol';
import { useWorkbench } from '../store';
import { sameServiceImpact, serviceKey } from './job-model';

interface Target {
  /** 当前宿主会话。 */ tabId: string;
  /** 仅在这个内核纪元允许调用。 */ runtimeEpoch: number;
}
/** 操作文案明确区分等待中的状态和已收到的回执。 */
export interface ActionNotice {
  /** 向用户报告的实际回执或未确认状态。 */ text: string;
  /** 后续不再确认命令活动时，此等待提示不再适用。 */ whileActive?: true;
}
interface ActionNote extends ActionNotice {
  /** 还在请求中，或已经受理不能重复发送。 */ locked?: true;
  /** 服务接口明确确认实例已停止。 */ stopped?: true;
}
interface Confirmation {
  /** 即使实例重新使用同名，也只能确认原快照。 */ item: ServiceItem;
  /** 服务快照所属会话纪元。 */ scope: string;
}

const cancelText: Record<SessionCancelJobOutcome, string> = {
  cancel_requested: '已请求停止，正在等待命令退出。',
  already_settled: '命令已结束，没有发送新的停止请求。',
  expired: '命令记录已过期，无法停止。',
  not_found: '命令或当前归属已变化，无法停止。',
  inactive: '会话已离线，无法停止命令。',
  uninitialized: '会话未就绪，无法停止命令。',
};
const serviceText: Record<ServiceStopResult['outcome'], string> = {
  stopped: '服务已停止。', changed: '服务实例或租约已变化，请重新核对再停止。',
  inactive: '会话已离线，无法停止服务。', failed: '未能确认服务已停止，请查看最新状态。',
};

function currentHost(target: Target, chatId: string) {
  const { client, active, chats } = useWorkbench.getState();
  const chat = active === chatId && chats.find(item => item.id === chatId);
  const tab = chat ? chat.tab : undefined;
  if (tab?.status === 'ready' && tab.tabId === target.tabId && tab.runtimeEpoch === target.runtimeEpoch) return client.host;
}

/** 页面只向当前 Tab 发出具名的单项操作；异步回执不模拟任务终态。 */
export function useJobActions(chatId: string, refreshJob: () => void, refreshService: () => void) {
  const [notes, setNotes] = useState<Record<string, ActionNote>>({});
  const [review, setReview] = useState<Confirmation>();
  const pending = useRef(new Set<string>());

  function notify(id: string, note: ActionNote) {
    setNotes(previous => ({ ...previous, [id]: note }));
  }

  async function cancelJob(id: string, ref: HostJobRef) {
    if (pending.current.has(id) || notes[id]?.locked) return;
    const host = currentHost(ref, chatId);
    if (!host) return notify(id, { text: '会话已变化，未发送停止请求。' });
    pending.current.add(id);
    notify(id, { text: '正在发送停止请求…', locked: true, whileActive: true });
    try {
      const { outcome } = await host.cancelSessionJob(ref);
      notify(id, { text: cancelText[outcome], whileActive: outcome === 'cancel_requested' ? true : undefined,
        locked: outcome === 'cancel_requested' || outcome === 'already_settled' ? true : undefined });
    } catch {
      notify(id, { text: '无法确认停止请求是否送达，请查看最新状态。' });
    } finally {
      pending.current.delete(id);
      refreshJob();
    }
  }

  async function confirmService(id: string, scope: string, target: Target, current: ServiceItem | undefined) {
    const snapshot = review;
    setReview(undefined);
    if (!snapshot || snapshot.scope !== scope || pending.current.has(id) || notes[id]?.locked) return;
    const host = currentHost(target, chatId);
    if (!host) return notify(id, { text: '会话已变化，未发送停止请求。' });
    if (!current || !sameServiceImpact(snapshot.item, current)) return notify(id, { text: serviceText.changed });
    pending.current.add(id);
    notify(id, { text: '正在停止服务…', locked: true });
    try {
      // 发送用户确认过的实例和影响，不把新快照当作已确认。
      const { outcome } = await host.stopProjectService(target.tabId, target.runtimeEpoch, snapshot.item);
      notify(id, { text: serviceText[outcome], stopped: outcome === 'stopped' ? true : undefined,
        locked: outcome === 'stopped' ? true : undefined });
    } catch {
      notify(id, { text: '无法确认服务是否已停止，请查看最新状态。' });
    } finally {
      pending.current.delete(id);
      refreshService();
    }
  }

  return {
    notes,
    review,
    cancelJob,
    confirmService,
    reviewService: (item: ServiceItem, scope: string) => setReview({ item, scope }),
    closeReview: () => setReview(undefined),
    sameReview: (item: ServiceItem, scope: string) => review?.scope === scope && serviceKey(review.item) === serviceKey(item),
  };
}
