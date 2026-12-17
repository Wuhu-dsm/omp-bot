/** 与底栏 ProviderUsageBar 共享同一份供应商配额状态，供「设置 → 用量统计」只读复用，避免重复联网查询。 */
import { useSyncExternalStore } from 'react';
import type { ProviderUsage } from '@omp-bot/protocol';

/** 共享供应商配额只读快照。 */
export interface SharedProviderQuota {
  /** 当前工作区已查询到的供应商配额列表。 */ rows: ProviderUsage[];
  /** 是否正在首次加载或刷新。 */ busy: boolean;
  /** 是否处于手动刷新态。 */ refreshing: boolean;
  /** 最近一次查询是否失败。 */ failed: boolean;
  /** 触发底栏同一控制器手动刷新。 */ refresh: () => void;
}

const noop = () => {};
let snapshot: SharedProviderQuota = { rows: [], busy: false, refreshing: false, failed: false, refresh: noop };
const listeners = new Set<() => void>();

/** 由底栏 ProviderUsageBar 发布最新状态。 */
export function publishSharedQuota(next: SharedProviderQuota) {
  if (
    snapshot.rows === next.rows &&
    snapshot.busy === next.busy &&
    snapshot.refreshing === next.refreshing &&
    snapshot.failed === next.failed &&
    snapshot.refresh === next.refresh
  ) {
    return;
  }
  snapshot = next;
  for (const listener of listeners) listener();
}

/** 订阅底栏同一份实时供应商配额状态。 */
export function useSharedProviderQuota(): SharedProviderQuota {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => snapshot,
    () => snapshot,
  );
}
