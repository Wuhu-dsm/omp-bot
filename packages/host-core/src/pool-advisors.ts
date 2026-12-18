/** 热顾问设置只走现有会话进程，不通过查询唤醒会话。 */
import type { AdvisorReloadRequest, AdvisorReloadResult } from '@omp-bot/protocol';
import type { TabSlot } from './pool-guards.ts';
import type { AdvisorApplyResult } from './types.ts';

type Run = (id: string, operation: (slot: TabSlot) => Promise<AdvisorReloadResult | null>) => Promise<AdvisorReloadResult | null>;

/** 按现有槽位派发；Worker 用 SDK 仓库根规则过滤项目重载。 */
export async function applyLiveAdvisors(slots: Iterable<TabSlot>, params: AdvisorReloadRequest,
  tabId: string | undefined, run: Run): Promise<AdvisorApplyResult> {
  const application = { applied: 0, failed: 0 };
  let current: AdvisorReloadResult | undefined;
  const pending: Promise<void>[] = [];
  for (const slot of slots) {
    const { worker } = slot;
    if (!worker || slot.status !== 'ready' || slot.closing || slot.sleeping || slot.initializing ||
        (tabId !== undefined ? slot.tabId !== tabId : params.mode === 'read')) continue;
    pending.push(run(slot.tabId, async live => {
      if (live.worker !== worker || live.status !== 'ready') return null;
      return worker.client.call<AdvisorReloadResult | null>('session.reload_advisors', { ...params });
    }).then(result => {
      if (params.mode === 'read') current = result ?? undefined;
      else if (result?.matched) application.applied++;
    }, () => { application.failed++; }));
  }
  await Promise.all(pending);
  return { current, application };
}
