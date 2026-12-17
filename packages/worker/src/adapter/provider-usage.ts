/** 独立用量管道：同配置使用 OMP 的认证和用量缓存，不启动会话或发现模型。 */
import { join } from 'node:path';
import type { UsageCredential } from '@oh-my-pi/pi-ai';
import { ModelRegistry, Settings, discoverAuthStorage } from '@oh-my-pi/pi-coding-agent';
import { cfgDisabledProviders, usageRefreshIntervalMs } from '@oh-my-pi/pi-coding-agent/config/model-settings';
import { setCommandConfigValuesEnabled } from '@oh-my-pi/pi-coding-agent/config/resolve-config-value';
import { getAgentDir, setAgentDir } from '@oh-my-pi/pi-utils/dirs';
import type { ProviderUsageSnapshot } from '@omp-bot/protocol';
import { registerProviderExtensions } from './provider-extensions.ts';
import { projectProviderUsage } from './provider-usage-view.ts';

type DiscoveredAuth = Awaited<ReturnType<typeof discoverAuthStorage>>;
type StoredEntry = ReturnType<DiscoveredAuth['credentials']['list']>[number];

/** 判断已存凭据是否对应原生用量适配器，用于识别多供应商场景下的单点瞬时失败。 */
function supportsStoredUsage(authStorage: DiscoveredAuth, registry: ModelRegistry, entry: StoredEntry): boolean {
  const impl = authStorage.usage.providerFor(entry.provider as Parameters<DiscoveredAuth['usage']['providerFor']>[0]);
  if (!impl) return false;
  if (!impl.supports) return true;
  const credential: UsageCredential = entry.credential.type === 'oauth'
    ? {
        type: 'oauth',
        accessToken: entry.credential.access,
        refreshToken: entry.credential.refresh,
        expiresAt: entry.credential.expires,
        accountId: entry.credential.accountId,
        projectId: entry.credential.projectId,
        email: entry.credential.email,
        orgId: entry.credential.orgId,
        orgName: entry.credential.orgName,
        enterpriseUrl: entry.credential.enterpriseUrl,
        apiEndpoint: entry.credential.apiEndpoint,
      }
    : { type: 'api_key', apiKey: entry.credential.key };
  return impl.supports({
    provider: entry.provider,
    credential,
    baseUrl: registry.getProviderBaseUrl(entry.provider),
  });
}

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
    // 明确按需查询已认证的 onDemandOnly 供应商（如 google-ai-ultra），同时仍遵守 SDK 缓存 TTL 与最小刷新间隔。
    const reports = await authStorage.usage.reports({
      background: false,
      baseUrlResolver: provider => registry.getProviderBaseUrl(provider),
    });
    if (!reports) return failed;
    const providers = await projectProviderUsage(
      reports.filter(report => !disabled.has(report.provider)),
      registry.modelsConfigPath(),
      { authStorage, settings },
    );
    const returned = new Set(providers.map(item => item.id));
    const stored = authStorage.credentials.list();
    const rejected = stored.some(({ id, provider }) =>
      !disabled.has(provider) && authStorage.usage.authRejection(provider, id) !== undefined);
    // 多供应商并发查询时，若任一支持用量的已认证供应商因传输失败缺失（例如 retainLastGoodOnFailure=false），仍标出失败态。
    const partialFailure = transportFailed && stored.some(entry =>
      !disabled.has(entry.provider) && !returned.has(entry.provider) && supportsStoredUsage(authStorage, registry, entry));
    // 部分适配器同时探测无关权益；已拿到本轮用量时不把其附加请求当作整体失败。
    const stale = transportFailed && !providers.some(item => item.accounts.some(account => account.updatedAt >= queriedAt));
    return { providers, intervalMs, ...(unavailable || rejected || stale || partialFailure ? { status: 'failed' } : {}) };
  } catch {
    return failed;
  } finally {
    authStorage.close();
  }
}
