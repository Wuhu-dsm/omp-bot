/** 将 OMP 原生登录目录、认证来源及模型快照投影为可安全展示的字段。 */
import type { CredentialOriginKind, StoredAuthCredential } from '@oh-my-pi/pi-ai';
import { getOAuthCredentialProvider, getOAuthProvider, getOAuthProviders, isLoginListed } from '@oh-my-pi/pi-ai/oauth';
import type { OAuthProviderInfo } from '@oh-my-pi/pi-ai/oauth/types';
import { getProviderDefinition } from '@oh-my-pi/pi-ai/registry';
import { authPolicyFor, authProviders, providerAccessOff, providerDisplayName } from '@oh-my-pi/pi-catalog/compat/auth';
import { providerEntries } from '@oh-my-pi/pi-catalog/compat/providers';
import { getBundledProviders } from '@oh-my-pi/pi-catalog/models';
import { modelKind, type ModelKind } from '@oh-my-pi/pi-catalog/types';
import type { ModelRegistry, Settings } from '@oh-my-pi/pi-coding-agent';
import { cfgDisabledProviders } from '@oh-my-pi/pi-coding-agent/config/model-settings';
import { ModelsConfigFile } from '@oh-my-pi/pi-coding-agent/config/models-config';
import type { ProviderAccount, ProviderBrand, ProviderCatalog, ProviderDetail } from '@omp-bot/protocol';
import { modelCatalogSnapshot } from './model-options.ts';
import { providerPriorityState } from './provider-priority.ts';

const sourceNames: Record<CredentialOriginKind, string> = {
  oauth: '账号登录', api_key: '密钥', env: '环境变量', config: '配置文件', runtime: '运行时',
};
const kindNames: Record<ModelKind, string> = {
  chat: '对话', tiny: '轻量模型', image: '图片生成', tts: '语音合成', stt: '语音识别',
  search: '搜索', judge: '评判', embedding: '向量嵌入', rerank: '重排序', video: '视频生成',
};
const nativeIds = new Set([
  ...getBundledProviders(), ...Object.keys(providerEntries()), ...authProviders().map(policy => policy.id),
]);

function loginTarget(entry: OAuthProviderInfo): string {
  return entry.storeCredentialsAs ?? entry.id;
}

function loginMethod(id: string, plugin: boolean): string {
  if (plugin) return '插件接入';
  const login = authPolicyFor(id)?.login;
  switch (login?.kind) {
    case 'api-key': return '密钥';
    case 'oauth-code': return login.pasteKey ? '浏览器授权或密钥' : '浏览器授权';
    case 'device-code': return '设备码授权';
    case 'custom':
      return login.hook === 'openai-codex-device' || login.hook === 'kilo' ? '设备码授权' : '供应商专用流程';
    default: return '原生接入';
  }
}

function listBrands(entries: OAuthProviderInfo[], disabled: ReadonlySet<string>, registry: ModelRegistry): ProviderBrand[] {
  const groups = new Map<string, OAuthProviderInfo[]>();
  const brands: OAuthProviderInfo[][] = [];
  for (const entry of entries) {
    if (disabled.has(entry.id) || disabled.has(loginTarget(entry)) || !isLoginListed(entry, registry.authStorage.credentials)) continue;
    const group = entry.loginGroup?.title;
    if (group === undefined) {
      brands.push([entry]);
    } else {
      const members = groups.get(group);
      if (members) members.push(entry);
      else {
        const first = [entry];
        groups.set(group, first);
        brands.push(first);
      }
    }
  }
  return brands.map(members => {
    if (members.length > 1) members.sort((a, b) => a.loginGroup!.order - b.loginGroup!.order);
    return {
      title: members.length > 1 ? members[0]!.loginGroup!.title : members[0]!.name,
      entries: members.map(entry => {
        const plugin = getOAuthProvider(entry.id) !== undefined;
        return {
          id: entry.id, target: loginTarget(entry), name: entry.name, method: loginMethod(entry.id, plugin),
          source: plugin ? '插件' : '内置',
          ...(!entry.available ? { unavailable: '当前环境不支持此接入方式。' } : {}),
        };
      }),
    };
  });
}

function keylessMarker(row: StoredAuthCredential): boolean {
  const login = authPolicyFor(row.provider)?.login;
  return row.credential.type === 'api_key' && login?.kind === 'api-key' && !!login.emptyFallback && row.credential.key === login.emptyFallback;
}

/** 合并已配置的原生目标及其输入器目录；无凭据的内置目录仅在添加或详情中浏览。 */
export function providerDirectory(registry: ModelRegistry, settings: Settings, pluginIds: readonly string[]): Omit<ProviderCatalog, 'agentDir' | 'plugins'> {
  const { credentials, keys } = registry.authStorage;
  const entries = getOAuthProviders();
  const nativeNames = new Map(entries.map(entry => [entry.id, entry.name]));
  const pluginTargets = new Set(pluginIds);
  for (const entry of entries) {
    if (pluginTargets.has(entry.id)) pluginTargets.add(loginTarget(entry));
  }

  // 注册表没有枚举静态配置条目的接口；用相同的 SDK 加载器识别尚未出模、也没有密钥的配置。
  const config = registry.mirrorInputs().ignoreLocalModelConfig
    ? null : ModelsConfigFile.relocate(registry.modelsConfigPath()).load();
  const available = new Set<string>();
  for (const model of registry.getAvailable('all')) available.add(model.provider);
  const discoverable = new Set(registry.getDiscoverableProviders());
  const stored = new Map<string, Set<string>>();
  for (const row of credentials.list()) {
    let labels = stored.get(row.provider);
    if (!labels) stored.set(row.provider, labels = new Set());
    labels.add(keylessMarker(row) ? '免密' : sourceNames[row.credential.type]);
  }
  const candidates = new Set([
    ...stored.keys(), ...Object.keys(config?.providers ?? {}), ...pluginTargets, ...discoverable, ...available, ...nativeIds,
  ]);
  const configured: ProviderCatalog['configured'] = [];
  for (const id of candidates) {
    const saved = stored.get(id);
    const origin = keys.source(id);
    const configEntry = config?.providers && Object.hasOwn(config.providers, id) ? config.providers[id] : undefined;
    const plugin = pluginTargets.has(id);
    const hasAvailable = available.has(id);
    const discovery = registry.getProviderDiscoveryState(id);
    const implicit = !configEntry && discoverable.has(id);
    // 非可选的隐式本地端点来自环境变量；默认端点须先实际发现才算已配置。
    const endpointEnv = implicit && discovery?.optional === false;
    const discovered = discovery?.status === 'ok' || (discovery?.status === 'cached' && discovery.models.length > 0);
    const discoveredLocal = implicit && (discovered || discovery?.status === 'empty');
    if (!saved && !origin && !configEntry && !plugin && !hasAvailable && !endpointEnv && !discoveredLocal) continue;
    const sources = saved ?? new Set<string>();
    if (origin) sources.add(sourceNames[origin.kind]);
    if (configEntry) sources.add('配置文件');
    if (plugin) sources.add('插件');
    if (endpointEnv) sources.add('环境变量');
    if (configEntry?.auth === 'none' || keys.keyless(id) || (!origin && (
      hasAvailable || endpointEnv || discoveredLocal
    ))) sources.add('免密');
    if (discovered) sources.add('模型发现');
    configured.push({
      id, name: authPolicyFor(id) ? providerDisplayName(id) : nativeNames.get(id) ?? id,
      sources: [...sources], signedIn: !!saved, available: hasAvailable,
    });
  }
  configured.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id));
  const warnings = [];
  if (registry.getError()) warnings.push('模型配置文件含有未能加载的内容，请检查 models.yml。');
  if (registry.getDiscoveryFailures({ runtimeOnly: false }).length) warnings.push('部分供应商的模型刷新失败。');
  return {
    ...modelCatalogSnapshot(registry, settings),
    configured,
    brands: listBrands(entries, new Set(cfgDisabledProviders.get(settings)), registry),
    ...(warnings.length ? { warning: warnings.join(' ') } : {}),
  };
}

const codexPlanNames: Record<string, string> = {
  free: '免费版', guest: '访客版', plus: 'Plus', pro: 'Pro', pro_lite: 'Pro Lite', prolite: 'Pro Lite',
  team: 'Team', business: 'Business', enterprise: 'Enterprise', edu: 'Edu', education: 'Edu', go: 'Go',
};

function initial(value: string | undefined): string {
  return value?.trim().match(/^[\p{L}\p{N}]/u)?.[0] ?? '';
}

function codexPlan(id: string, orgName: string | undefined): string | undefined {
  if (id !== 'openai-codex' || !orgName) return undefined;
  const key = orgName.trim().toLowerCase().replace(/[ -]+/g, '_').replace(/^chatgpt_/, '');
  return Object.hasOwn(codexPlanNames, key) ? codexPlanNames[key] : undefined;
}

/** 将一条存储凭据投影为与设置账号页一致的脱敏展示名（不含原始邮箱、组织名或密钥）。 */
export function maskedAccountLabel(id: string, row: StoredAuthCredential): { /** 脱敏名称。 */ label: string; /** 白名单套餐名。 */ plan?: string } {
  const { credential } = row;
  const number = `#${row.id}`;
  if (credential.type === 'api_key') {
    return { label: `${keylessMarker(row) ? '免密配置' : '密钥'} ${number}` };
  }
  const email = credential.email?.trim();
  const at = email?.indexOf('@') ?? -1;
  const identity = email && at > 0 ? `${initial(email)}•••@${initial(email.slice(at + 1))}•••` : '账号';
  const plan = codexPlan(id, credential.orgName);
  const organization = plan ? '' : initial(credential.orgName ?? credential.orgId);
  const base = `${identity}${organization ? `（组织 ${organization}•••）` : ''} ${number}`;
  return { label: providerAccessOff(id, credential.scope) ? `${base} · 权限未开通` : base, ...(plan ? { plan } : {}) };
}

function projectAccount(
  id: string,
  row: StoredAuthCredential,
  canSignOut: boolean,
  preferredId?: number,
  switchableIds?: ReadonlySet<number>,
): ProviderAccount {
  const { label, plan } = maskedAccountLabel(id, row);
  const switchable = switchableIds?.has(row.id) ?? false;
  return {
    credentialId: row.id,
    label,
    remote: row.credential.type === 'api_key' ? false : canSignOut,
    ...(plan ? { plan } : {}),
    ...(preferredId === row.id ? { preferred: true } : {}),
    ...(switchable ? { switchable: true } : {}),
  };
}

function detailState(registry: ModelRegistry, id: string, hasModels: boolean): ProviderDetail['state'] {
  const discovery = registry.getProviderDiscoveryState(id);
  if (discovery?.status === 'unauthenticated') return 'unauthorized';
  if (discovery?.error !== undefined) return 'failed';
  if (!registry.authStorage.keys.source(id) && !registry.hasConcreteAuth(id) && (
    hasModels || authPolicyFor(id)?.login || getOAuthProvider(id) || registry.getDiscoverableProviders().includes(id)
  )) return 'unauthorized';
  if (discovery?.status === 'cached') return 'cached';
  if (discovery?.status === 'unavailable') return discovery.fetchedAt === undefined ? 'pending' : 'failed';
  if (discovery?.status === 'idle' || (!discovery && registry.getDiscoveryProviderId(id))) return 'pending';
  if (discovery?.stale) return 'cached';
  return hasModels ? 'ready' : 'empty';
}

/** 按实际存储目标读取脱敏账号及各类型原生模型；不解析密钥、也不发起联网发现。 */
export function providerDetail(registry: ModelRegistry, id: string, settings?: Settings): ProviderDetail {
  const target = getOAuthCredentialProvider(id);
  // 模型切片会惰性加载其缓存，同时刷新相应的发现状态。
  const models = registry.getProviderModels(target);
  const modelKey = (model: (typeof models)[number]) => `${model.provider}\0${model.id}`;
  const available = new Set(registry.getAvailableForProviders(new Set([target]), 'all').map(modelKey));
  const remote = getProviderDefinition(target)?.signOut !== undefined;
  const priority = settings ? providerPriorityState(registry.authStorage, settings, target) : undefined;
  return {
    id: target,
    accounts: registry.authStorage.credentials.list(target).map(row =>
      projectAccount(target, row, remote, priority?.preferredId, priority?.switchableIds)),
    models: models.map(model => ({
      id: model.id, name: model.name, type: kindNames[modelKind(model)], available: available.has(modelKey(model)),
    })),
    state: detailState(registry, target, models.length > 0),
  };
}
