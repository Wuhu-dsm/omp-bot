/** 用量查询拥有独立的进程租期；设置页关闭不停止状态栏查询。 */
import { reapManagedWorker, spawnManagedWorker, type RunningWorker, type WorkerLaunchConfig } from '@omp-bot/host-core';
import type { OfflineCatalog, ProviderApi, ProviderCatalog, ProviderScope, ProviderUsage, ProviderUsageSnapshot } from '@omp-bot/protocol';

/** 记录各工作区最近观测到的目录与模型指纹，避免只读打开设置时误发 providers:change。 */
export function createCatalogChangeTracker() {
  const observedModels = new Map<string, string>();
  const observedCatalogs = new Map<string, string>();
  const modelKey = (data: Pick<OfflineCatalog, 'models' | 'magicKeywords'>) => JSON.stringify([data.models, data.magicKeywords]);
  const catalogKey = (data: Pick<ProviderCatalog, 'configured' | 'models' | 'magicKeywords'>) =>
    JSON.stringify([data.configured, data.models, data.magicKeywords]);
  return {
    /** 记录冷读或复用得到的模型列表指纹。 */
    observeModels(cwd: string, data: Pick<OfflineCatalog, 'models' | 'magicKeywords'>) {
      observedModels.set(cwd, modelKey(data));
    },
    /** 记录完整目录并返回是否与此前观测相比发生实际变化。 */
    observeCatalog(cwd: string, data: Pick<ProviderCatalog, 'configured' | 'models' | 'magicKeywords'>): boolean {
      const nextModel = modelKey(data);
      const nextCatalog = catalogKey(data);
      const prevModel = observedModels.get(cwd);
      const prevCatalog = observedCatalogs.get(cwd);
      observedModels.set(cwd, nextModel);
      observedCatalogs.set(cwd, nextCatalog);
      return (prevCatalog !== undefined && prevCatalog !== nextCatalog)
        || (prevModel !== undefined && prevModel !== nextModel);
    },
    /** 凭据或插件授权发生变更时重置指纹缓存。 */
    clear(cwd?: string) {
      if (cwd !== undefined) {
        observedModels.delete(cwd);
        observedCatalogs.delete(cwd);
      } else {
        observedModels.clear();
        observedCatalogs.clear();
      }
    },
  };
}

/** SDK 单次失败冷却上限约 12.5 秒；窗口内缓存命中空值时不误删同凭据版本的旧快照。 */
const FAILURE_COOLDOWN_GRACE_MS = 15_000;

interface UsageView {
  /** 此窗口最近核验的项目目录。 */ cwd: string;
  /** 同一工作区的后台查询。 */ background?: Promise<ProviderUsageSnapshot>;
  /** 主动请求排在既有后台查询之后，不并行探测同一账号。 */ foreground?: Promise<ProviderUsageSnapshot>;
  /** 关闭自动刷新时保留上一份手动查询的结果。 */ stopped?: ProviderUsageSnapshot;
  /** 同一凭据版本下各供应商最近一次成功的快照，用于瞬时失败或冷却期保底。 */ lastGood: Map<string, ProviderUsage>;
  /** 最近一次返回失败标记的时间戳，用于识别冷却期内的空缓存命中。 */ lastFailedAt?: number;
}

/** 供测试注入的可选用量查询依赖。 */
export interface ProviderUsageOptions {
  /** 替代受管 Worker 执行单次用量查询。 */
  runQuery?: (cwd: string, refresh: boolean, trustedPaths: readonly string[]) => Promise<ProviderUsageSnapshot>;
  /** 自定义时钟函数。 */
  now?: () => number;
}

function sortProviders(items: Iterable<ProviderUsage>): ProviderUsage[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id));
}

function reconcileSnapshot(view: UsageView, snapshot: ProviderUsageSnapshot, refresh: boolean, now: number): ProviderUsageSnapshot {
  if (!refresh && snapshot.intervalMs === null && !snapshot.status) {
    return view.stopped ?? snapshot;
  }
  const withinCooldown = view.lastFailedAt !== undefined && now - view.lastFailedAt < FAILURE_COOLDOWN_GRACE_MS;
  const freshIds = new Set(snapshot.providers.map(item => item.id));
  const missingCached = withinCooldown && [...view.lastGood.keys()].some(id => !freshIds.has(id));
  if (snapshot.status === 'failed' || missingCached) {
    if (snapshot.status === 'failed') view.lastFailedAt = now;
    for (const item of snapshot.providers) view.lastGood.set(item.id, item);
    if (view.lastGood.size === 0) return snapshot;
    return { ...snapshot, providers: sortProviders(view.lastGood.values()), status: 'failed' };
  }
  view.lastFailedAt = undefined;
  view.lastGood = new Map(snapshot.providers.map(item => [item.id, item]));
  if (snapshot.intervalMs === null && refresh) view.stopped = snapshot;
  else if (snapshot.intervalMs !== null) view.stopped = undefined;
  return snapshot;
}

/** 每次查询独立重读原生配置和认证，丢弃过期的工作区或凭据版本结果。 */
export function createProviderUsage(
  config: WorkerLaunchConfig,
  workspace: (scope: ProviderScope) => Promise<string>,
  paths: (cwd: string) => readonly string[],
  options?: ProviderUsageOptions,
) {
  let current: UsageView | undefined;
  let request = 0;
  let selected = 0;
  let credentialRevision = 0;
  const workers = new Map<Promise<RunningWorker>, Promise<void>>();
  const stale = () => new Error('用量查询已失效，请重试');
  const now = options?.now ?? Date.now;

  async function runInWorker(view: UsageView, refresh: boolean): Promise<ProviderUsageSnapshot> {
    if (options?.runQuery) return options.runQuery(view.cwd, refresh, paths(view.cwd));
    const worker = spawnManagedWorker({ config, cwd: view.cwd, usageOnly: true, tabId: 'provider-usage', runtimeEpoch: 1,
      onEvent: unexpected, onUiRequest: unexpected, onUnexpectedExit: unexpected });
    function unexpected() {
      // 用量进程只返回请求结果，不能发布会话事件或向界面提问。
      void worker.then(instance => instance.client.close(), () => undefined);
    }
    const closed = Promise.withResolvers<void>();
    workers.set(worker, closed.promise);
    try {
      const { client } = await worker;
      if (current !== view) throw stale();
      return await client.call('providers.usage', { refresh, paths: paths(view.cwd) }, 90_000);
    } catch (error) {
      const code = (error as { code?: unknown })?.code;
      const tag = typeof code === 'string' ? code : error instanceof Error ? error.name : 'Error';
      console.warn(`[provider-usage] 查询剩余用量失败（${tag}）`);
      throw new Error('无法读取剩余用量，请重试');
    } finally {
      try {
        await worker.then(reapManagedWorker, () => undefined);
      } finally {
        workers.delete(worker);
        closed.resolve();
      }
    }
  }

  async function load(view: UsageView, refresh: boolean): Promise<ProviderUsageSnapshot> {
    if (current !== view) throw stale();
    const snapshot = await runInWorker(view, refresh);
    if (current !== view) throw stale();
    return reconcileSnapshot(view, snapshot, refresh, now());
  }

  const query: ProviderApi['usage'] = async (scope, refresh = false) => {
    if (typeof refresh !== 'boolean') throw new Error('无效的用量请求');
    const sequence = ++request;
    const revision = credentialRevision;
    const cwd = await workspace(scope);
    if (revision !== credentialRevision || (sequence < selected && current?.cwd !== cwd)) throw stale();
    selected = Math.max(sequence, selected);
    if (current?.cwd !== cwd) current = { cwd, lastGood: new Map() };
    const view = current;
    if (view.foreground) return view.foreground;
    if (!refresh) return view.background ??= load(view, false).finally(() => { view.background = undefined; });
    const ready = view.background?.catch(() => undefined);
    return view.foreground = (ready ? ready.then(() => load(view, true)) : load(view, true))
      .finally(() => { view.foreground = undefined; });
  };

  function patchPreferred(provider: ProviderUsage, id: string, credentialId: number | null): ProviderUsage {
    if (provider.id !== id) return provider;
    return {
      ...provider,
      accounts: provider.accounts.map(account => {
        if (account.credentialId === undefined) return account;
        const { preferred: _old, ...rest } = account;
        return credentialId !== null && account.credentialId === credentialId ? { ...rest, preferred: true } : rest;
      }),
    };
  }

  return {
    query,
    /** 优先账号变更后原地同步缓存快照中的优先标记，避免关闭自动刷新或冷却期丢失已读额度。 */
    setPreferred(id: string, credentialId: number | null) {
      if (!current) return;
      const existing = current.lastGood.get(id);
      if (existing) current.lastGood.set(id, patchPreferred(existing, id, credentialId));
      if (current.stopped) {
        current.stopped = {
          ...current.stopped,
          providers: current.stopped.providers.map(item => patchPreferred(item, id, credentialId)),
        };
      }
    },
    /** 凭据、插件或模型配置变化后，旧快照和在途答复均不得发布。 */
    invalidate(cwd?: string) {
      if (cwd === undefined || current?.cwd === cwd) {
        current = undefined;
        ++credentialRevision;
      }
    },
    /** 窗口重载和关闭时回收所有运行中及尚未完成握手的用量进程。 */
    async dispose() {
      current = undefined;
      ++credentialRevision;
      await Promise.all([...workers].map(([worker, closed]) => worker.then(instance => instance.client.close(), () => undefined)
        .then(() => closed)));
    },
  };
}
