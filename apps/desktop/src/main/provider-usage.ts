/** 用量查询拥有独立的进程租期；设置页关闭不停止状态栏查询。 */
import { reapManagedWorker, spawnManagedWorker, type RunningWorker, type WorkerLaunchConfig } from '@omp-bot/host-core';
import type { ProviderApi, ProviderScope, ProviderUsageSnapshot } from '@omp-bot/protocol';

interface UsageView {
  /** 此窗口最近核验的项目目录。 */ cwd: string;
  /** 同一工作区的后台查询。 */ background?: Promise<ProviderUsageSnapshot>;
  /** 主动请求排在既有后台查询之后，不并行探测同一账号。 */ foreground?: Promise<ProviderUsageSnapshot>;
  /** 关闭自动刷新时保留上一份手动查询的结果。 */ stopped?: ProviderUsageSnapshot;
}

/** 每次查询独立重读原生配置和认证，丢弃过期的工作区或凭据版本结果。 */
export function createProviderUsage(config: WorkerLaunchConfig, workspace: (scope: ProviderScope) => Promise<string>,
  paths: (cwd: string) => readonly string[]) {
  let current: UsageView | undefined;
  let request = 0;
  let selected = 0;
  let credentialRevision = 0;
  const workers = new Map<Promise<RunningWorker>, Promise<void>>();
  const stale = () => new Error('用量查询已失效，请重试');

  async function load(view: UsageView, refresh: boolean): Promise<ProviderUsageSnapshot> {
    if (current !== view) throw stale();
    const worker = spawnManagedWorker({ config, cwd: view.cwd, usageOnly: true, tabId: 'provider-usage', runtimeEpoch: 1,
      onEvent: unexpected, onUiRequest: unexpected, onUnexpectedExit: unexpected });
    function unexpected() {
      // 用量进程只返回请求结果，不能发布会话事件或向界面提问。
      void worker.then(instance => instance.client.close(), () => undefined);
    }
    const closed = Promise.withResolvers<void>();
    workers.set(worker, closed.promise);
    let snapshot: ProviderUsageSnapshot;
    try {
      const { client } = await worker;
      if (current !== view) throw stale();
      snapshot = await client.call('providers.usage', { refresh, paths: paths(view.cwd) }, 90_000);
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
    if (current !== view) throw stale();
    if (snapshot.intervalMs === null && refresh && !snapshot.status) view.stopped = snapshot;
    else if (snapshot.intervalMs !== null) view.stopped = undefined;
    return !refresh && snapshot.intervalMs === null && !snapshot.status ? view.stopped ?? snapshot : snapshot;
  }

  const query: ProviderApi['usage'] = async (scope, refresh = false) => {
    if (typeof refresh !== 'boolean') throw new Error('无效的用量请求');
    const sequence = ++request;
    const revision = credentialRevision;
    const cwd = await workspace(scope);
    if (revision !== credentialRevision || (sequence < selected && current?.cwd !== cwd)) throw stale();
    selected = Math.max(sequence, selected);
    if (current?.cwd !== cwd) current = { cwd };
    const view = current;
    if (view.foreground) return view.foreground;
    if (!refresh) return view.background ??= load(view, false).finally(() => { view.background = undefined; });
    const ready = view.background?.catch(() => undefined);
    return view.foreground = (ready ? ready.then(() => load(view, true)) : load(view, true))
      .finally(() => { view.foreground = undefined; });
  };

  return {
    query,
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
