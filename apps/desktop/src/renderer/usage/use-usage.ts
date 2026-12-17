/** 只在当前配置范围发布结果，后台轮询沿用 OMP 的刷新间隔，切换聊天与重查均保留旧值避免闪烁。 */
import { useEffect, useRef, useState } from 'react';
import type { ProviderScope, ProviderUsage, ProviderUsageSnapshot } from '@omp-bot/protocol';
import { useWorkbench } from '../store';

const empty: ProviderUsage[] = [];

/** 底栏用量视图状态。 */
export interface UsageState {
  /** 当前展示的供应商用量列表。 */ rows: ProviderUsage[];
  /** 尚无结果或手动刷新期间的忙碌态（用于空态提示）。 */ busy: boolean;
  /** 仅用户显式点击手动刷新时为 true，后台静默轮询不置位。 */ refreshing: boolean;
  /** 最近一次查询是否失败。 */ failed: boolean;
}

/** 用量控制器所需的最小接口子集。 */
export interface UsageApiSubset {
  /** 查询指定工作区的原生剩余用量。 */ usage(scope: ProviderScope, refresh?: boolean): Promise<ProviderUsageSnapshot>;
  /** 监听同配置目录的供应商变更广播。 */ onChange(cb: () => void): () => void;
}

/** 用量控制器配置。 */
export interface UsageControllerOptions {
  /** 初始工作区范围。 */ initialScope: ProviderScope;
  /** 当前窗口是否处于前台。 */ isForeground: () => boolean;
  /** 状态变化通知回调。 */ onState: (state: UsageState) => void;
  /** 可选时钟函数（测试用）。 */ now?: () => number;
}

/** 同项目内切换聊天或新建会话共享同一用量工作区键，仅临时会话按各自标识隔离。 */
export function usageScopeKey(scope: ProviderScope): string {
  return scope.cwd ? `cwd:${scope.cwd}` : `temp:${scope.tabId ?? ''}\0${scope.sessionPath ?? ''}`;
}

/** 管理底栏用量的轮询、去重与保留旧值刷新（stale-while-revalidate）。 */
export function createUsageController(api: UsageApiSubset, options: UsageControllerOptions) {
  const now = options.now ?? Date.now;
  let scope = options.initialScope;
  let scopeKey = usageScopeKey(scope);
  let state: UsageState = { rows: empty, busy: true, refreshing: false, failed: false };
  let version = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let next = Infinity;
  let lastIntervalMs: number | null = null;
  let pending = false;
  let manualPending = false;
  let disposed = false;

  function patch(update: Partial<UsageState>) {
    const merged: UsageState = { ...state, ...update };
    if (merged.rows === state.rows && merged.busy === state.busy
      && merged.refreshing === state.refreshing && merged.failed === state.failed) return;
    state = merged;
    options.onState(state);
  }

  function schedule() {
    clearTimeout(timer);
    if (!disposed && !pending && next !== Infinity && options.isForeground()) {
      timer = setTimeout(() => void load(false), Math.max(0, next - now()));
    }
  }

  async function load(manual: boolean) {
    if (disposed) return;
    const current = ++version;
    clearTimeout(timer);
    pending = true;
    if (manual) {
      manualPending = true;
      patch({ busy: true, refreshing: true });
    } else if (!state.rows.length) {
      patch({ busy: true });
    }
    try {
      const snapshot = await api.usage(scope, manual);
      if (disposed || current !== version) return;
      const rows = !snapshot.status || snapshot.providers.length ? snapshot.providers : state.rows;
      lastIntervalMs = snapshot.intervalMs;
      next = snapshot.intervalMs === null ? Infinity : now() + snapshot.intervalMs;
      patch({ rows, failed: snapshot.status === 'failed', busy: false, refreshing: false });
    } catch {
      if (disposed || current !== version) return;
      next = lastIntervalMs === null ? Infinity : now() + lastIntervalMs;
      patch({ failed: true, busy: false, refreshing: false });
    } finally {
      if (!disposed && current === version) {
        pending = false;
        manualPending = false;
        schedule();
      }
    }
  }

  const off = api.onChange(() => {
    // 变更后保留旧值在后台重查，避免状态栏突然空白闪烁。
    void load(false);
  });
  void load(false);

  return {
    /** 读取当前快照状态。 */
    getState: () => state,
    /** 切换会话或工作区；同项目内切聊天保持稳定不重查，跨工作区静默重查。 */
    setScope(nextScope: ProviderScope) {
      scope = nextScope;
      const nextKey = usageScopeKey(nextScope);
      if (nextKey === scopeKey) return;
      scopeKey = nextKey;
      void load(false);
    },
    /** 显式触发手动刷新；并发点击只保留一次手动请求。 */
    refresh() {
      if (!manualPending) void load(true);
    },
    /** 前台状态切换时重新安排轮询定时器。 */
    syncForeground() {
      schedule();
    },
    /** 卸载并取消在途回调与定时器。 */
    dispose() {
      disposed = true;
      ++version;
      clearTimeout(timer);
      off();
    },
  };
}

/** 订阅当前工作区用量，切聊天、后台轮询与凭据变更均不闪烁清空状态栏。 */
export function useUsage(scope: ProviderScope) {
  const api = useWorkbench(s => s.client.providers);
  const [state, setState] = useState<UsageState>({ rows: empty, busy: true, refreshing: false, failed: false });
  const initialScope = useRef(scope);
  const controllerRef = useRef<ReturnType<typeof createUsageController>>(undefined);

  useEffect(() => {
    const controller = createUsageController(api, {
      initialScope: initialScope.current,
      isForeground: () => useWorkbench.getState().foreground,
      onState: setState,
    });
    controllerRef.current = controller;
    setState(controller.getState());
    const unsubscribe = useWorkbench.subscribe((current, previous) => {
      if (current.foreground !== previous.foreground) controller.syncForeground();
    });
    return () => {
      unsubscribe();
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = undefined;
    };
  }, [api]);

  useEffect(() => {
    initialScope.current = scope;
    controllerRef.current?.setScope(scope);
  }, [scope.cwd, scope.tabId, scope.sessionPath]);

  return { ...state, refresh: () => controllerRef.current?.refresh() };
}
