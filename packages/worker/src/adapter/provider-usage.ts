/** 独立用量管道：同配置使用 OMP 的认证和用量缓存，不启动会话或发现模型。 */
import { join } from 'node:path';
import { ModelRegistry, Settings, discoverAuthStorage } from '@oh-my-pi/pi-coding-agent';
import { cfgDisabledProviders, usageRefreshIntervalMs } from '@oh-my-pi/pi-coding-agent/config/model-settings';
import { setCommandConfigValuesEnabled } from '@oh-my-pi/pi-coding-agent/config/resolve-config-value';
import { getAgentDir, setAgentDir } from '@oh-my-pi/pi-utils/dirs';
import type { ProviderUsageSnapshot } from '@omp-bot/protocol';
import { registerProviderExtensions } from './provider-extensions.ts';
import { projectProviderUsage } from './provider-usage-view.ts';

/** 使用原生并发探测和节流；关闭后台刷新时不打开认证存储。 */
export async function readProviderUsage(agentDir: string, cwd: string, params?: Record<string, unknown>): Promise<ProviderUsageSnapshot> {
  const { refresh, paths } = params ?? {};
  if (typeof refresh !== 'boolean' || !Array.isArray(paths) || !paths.every(path => typeof path === 'string')) {
    throw new Error('无效的用量请求');
  }
  if (getAgentDir() !== agentDir) setAgentDir(agentDir);
  setCommandConfigValuesEnabled(false);
  const settings = await Settings.loadReadOnly({ agentDir, cwd });
  const intervalMs = usageRefreshIntervalMs(settings);
  if (intervalMs === null && !refresh) return { providers: [], intervalMs };
  const failed: ProviderUsageSnapshot = { providers: [], intervalMs, status: 'failed' };
  let transportFailed = false;
  // SDK 可在端点失败时返回旧报告或空列表，只保留网络失败标记，不接触报文。
  const usageFetch = Object.assign(async (...args: Parameters<typeof fetch>) => {
    try {
      const response = await fetch(...args);
      transportFailed ||= !response.ok;
      return response;
    } catch (error) {
      transportFailed = true;
      throw error;
    }
  }, fetch);
  const authStorage = await discoverAuthStorage(agentDir, {
    settings, retryUnreachableBroker: false, authStorageOptions: {
      usageFetch,
      // 原生调试字段含账号和端点信息；桌面只使用下方的脱敏失败标记。
      usageLogger: { debug: () => undefined, warn: () => undefined },
    },
  }).catch(() => undefined);
  if (!authStorage) return failed;
  try {
    const registry = new ModelRegistry(authStorage, join(agentDir, 'models.yml'), { settings });
    authStorage.usage.setRefreshInterval(intervalMs);
    let unavailable = false;
    // 只导入该工作区已经由主进程逐文件核准的供应商扩展。
    await registerProviderExtensions(registry, settings, cwd, agentDir, paths).catch(() => { unavailable = true; });
    await authStorage.credentials.revalidate();
    if (refresh) await authStorage.usage.invalidate();
    const disabled = new Set(cfgDisabledProviders.get(settings));
    const queriedAt = Date.now();
    transportFailed = false;
    const reports = await authStorage.usage.reports({
      background: !refresh,
      baseUrlResolver: provider => registry.getProviderBaseUrl(provider),
    });
    if (!reports) return failed;
    const providers = await projectProviderUsage(reports.filter(report => !disabled.has(report.provider)), registry.modelsConfigPath());
    const rejected = authStorage.credentials.list().some(({ id, provider }) =>
      !disabled.has(provider) && authStorage.usage.authRejection(provider, id) !== undefined);
    // 部分适配器同时探测无关权益；已拿到本轮用量时不把其附加请求当作整体失败。
    const stale = transportFailed && !providers.some(item => item.accounts.some(account => account.updatedAt >= queriedAt));
    return { providers, intervalMs, ...(unavailable || rejected || stale ? { status: 'failed' } : {}) };
  } catch {
    return failed;
  } finally {
    authStorage.close();
  }
}
