/** 多账号全局默认优先策略：复用 OMP 原生 config.yml 的 auth.accountPolicies，不另存配置。 */
import type { AuthAccountPolicy, AuthAccountSelector, OAuthCredential, StoredAuthCredential } from '@oh-my-pi/pi-ai';
import { getOAuthCredentialProvider } from '@oh-my-pi/pi-ai/oauth';
import { Settings, type AuthStorage } from '@oh-my-pi/pi-coding-agent';
import { cfgAuthAccountPolicies } from '@oh-my-pi/pi-coding-agent/config/model-settings';
import { cfgRetryUsageReservePct } from '@oh-my-pi/pi-coding-agent/session/settings';

/** 桌面端设置的默认优先权重；保持正数且高于默认 0，保留原生限额回落能力。 */
const PREFERRED_PRIORITY = 10;

type OAuthRow = StoredAuthCredential & { /** 受管 OAuth 凭据。 */ credential: OAuthCredential };

/** 判断一个账号选择器是否与指定 OAuth 凭据匹配（与 SDK matchesAuthAccountSelector 保持一致）。 */
function matchesSelector(selector: AuthAccountSelector, credential: OAuthCredential): boolean {
  return (selector.email === undefined || selector.email === credential.email)
    && (selector.accountId === undefined || selector.accountId === credential.accountId)
    && (selector.projectId === undefined || selector.projectId === credential.projectId)
    && (selector.orgId === undefined || selector.orgId === credential.orgId);
}

/** 构造能唯一命中目标 OAuth 凭据的最小无歧义选择器。 */
function buildUniqueSelector(target: OAuthCredential, peers: readonly OAuthRow[]): AuthAccountSelector | undefined {
  const candidates: AuthAccountSelector[] = [];
  const org = target.orgId ? { orgId: target.orgId } : {};
  const email = target.email ? { email: target.email } : {};
  const account = target.accountId ? { accountId: target.accountId } : {};
  const project = target.projectId ? { projectId: target.projectId } : {};

  if (target.accountId) candidates.push({ ...account, ...org });
  if (target.email) candidates.push({ ...email, ...org });
  if (target.projectId) candidates.push({ ...project, ...org });
  if (target.accountId || target.email || target.projectId) {
    candidates.push({ ...account, ...email, ...project, ...org });
  }
  for (const selector of candidates) {
    if (!selector.accountId && !selector.email && !selector.projectId) continue;
    let count = 0;
    for (const peer of peers) {
      if (matchesSelector(selector, peer.credential)) count += 1;
    }
    if (count === 1) return selector;
  }
  return undefined;
}

/** 筛选出某供应商下全部已存储的 OAuth 凭据行。 */
export function oauthCredentialRows(authStorage: AuthStorage, provider: string): OAuthRow[] {
  return authStorage.credentials.list(provider).filter((row): row is OAuthRow => row.credential.type === 'oauth');
}

/** 计算某供应商当前全局优先的凭据编号，以及支持切换的 OAuth 凭据编号集合。 */
export function providerPriorityState(authStorage: AuthStorage, settings: Settings, provider: string): {
  /** 当前处于唯一最高正优先级的凭据编号。 */ preferredId?: number;
  /** 支持在界面中切换优先级的凭据编号集合。 */ switchableIds: Set<number>;
} {
  const target = getOAuthCredentialProvider(provider);
  const oauthRows = oauthCredentialRows(authStorage, target);
  const switchableIds = new Set<number>();
  if (oauthRows.length >= 2) {
    for (const row of oauthRows) {
      if (buildUniqueSelector(row.credential, oauthRows)) switchableIds.add(row.id);
    }
  }
  if (oauthRows.length < 2) return { switchableIds };
  const policies = cfgAuthAccountPolicies.get(settings).filter(item => item.provider === target);
  let bestId: number | undefined;
  let bestPriority = 0;
  let tied = false;
  for (const row of oauthRows) {
    const matched = policies.find(item => matchesSelector(item.account, row.credential));
    const priority = matched?.priority;
    if (typeof priority !== 'number' || !Number.isFinite(priority) || priority <= 0) continue;
    if (priority > bestPriority) {
      bestPriority = priority;
      bestId = row.id;
      tied = false;
    } else if (priority === bestPriority) {
      tied = true;
    }
  }
  return { preferredId: tied ? undefined : bestId, switchableIds };
}

/** 读取持久化全局层中的 auth.accountPolicies，避免覆盖其他配置层或丢失手写字段。 */
function persistedGlobalPolicies(settings: Settings): AuthAccountPolicy[] {
  const raw = settings.getPersistedGlobalSettings();
  const auth = raw?.auth;
  if (!auth || typeof auth !== 'object') return [];
  const list = (auth as { accountPolicies?: unknown }).accountPolicies;
  if (!Array.isArray(list)) return [];
  return list.map(item => structuredClone(item as AuthAccountPolicy));
}

/** 仅保留 priority 以外仍有用户自定义字段的策略条目。 */
function stripPriority(policy: AuthAccountPolicy): AuthAccountPolicy | undefined {
  const { priority: _dropped, ...rest } = policy;
  const hasOther = rest.reservePct !== undefined || rest.reclaimAbovePct !== undefined;
  return hasOther ? rest : undefined;
}

/** 将最新策略持久化写入 <agentDir>/config.yml，并校验回读一致。 */
async function persistGlobalPolicies(settings: Settings, next: AuthAccountPolicy[]): Promise<void> {
  if (next.length === 0) cfgAuthAccountPolicies.unset(settings);
  else cfgAuthAccountPolicies.set(settings, next);
  try {
    await settings.flush();
  } catch {
    settings.cancelPendingSaves();
    throw new Error('保存优先账号配置失败，请检查配置目录权限。');
  }
  await settings.reloadFromDisk();
}

/**
 * 写入或清除指定供应商的全局默认优先账号，并保留其他供应商及用户手写的 reservePct / reclaimAbovePct。
 * 传 null 表示恢复 OMP 原生自动排序。
 */
export async function setPreferredProviderAccount(
  authStorage: AuthStorage,
  agentDir: string,
  cwd: string,
  provider: string,
  credentialId: number | null,
): Promise<void> {
  const target = getOAuthCredentialProvider(provider);
  await authStorage.credentials.reload();
  const oauthRows = oauthCredentialRows(authStorage, target);
  if (oauthRows.length < 2 && credentialId !== null) {
    throw new Error('至少需要两个已登录账号才能设置默认优先账号。');
  }
  let selectedRow: OAuthRow | undefined;
  let selector: AuthAccountSelector | undefined;
  if (credentialId !== null) {
    selectedRow = oauthRows.find(row => row.id === credentialId);
    if (!selectedRow) throw new Error('未找到可设为优先的账号。');
    selector = buildUniqueSelector(selectedRow.credential, oauthRows);
    if (!selector) throw new Error('该账号缺少唯一身份标识，无法设为默认优先账号。');
  }

  const settings = await Settings.loadIsolated({ cwd, agentDir });
  const existing = persistedGlobalPolicies(settings);
  const next: AuthAccountPolicy[] = [];
  let updatedTarget = false;

  for (const policy of existing) {
    if (policy.provider !== target) {
      next.push(policy);
      continue;
    }
    if (selectedRow && matchesSelector(policy.account, selectedRow.credential)) {
      next.push({ ...policy, priority: PREFERRED_PRIORITY });
      updatedTarget = true;
      continue;
    }
    const kept = stripPriority(policy);
    if (kept) next.push(kept);
  }

  if (selectedRow && selector && !updatedTarget) {
    next.push({ provider: target, account: selector, priority: PREFERRED_PRIORITY });
  }

  // 在落盘前通过原生校验，确保不会写出带歧义或非法的策略。
  authStorage.setAccountPolicies({ accountPolicies: next, defaultReservePct: cfgRetryUsageReservePct.get(settings) });
  await persistGlobalPolicies(settings, next);
}

/** 计算前后两份账号策略之间发生变化的供应商集合。 */
export function changedPolicyProviders(
  previous: readonly AuthAccountPolicy[],
  next: readonly AuthAccountPolicy[],
): Set<string> {
  const providers = new Set<string>();
  for (const item of previous) providers.add(item.provider);
  for (const item of next) providers.add(item.provider);
  const changed = new Set<string>();
  for (const provider of providers) {
    const before = previous.filter(item => item.provider === provider);
    const after = next.filter(item => item.provider === provider);
    if (!Bun.deepEquals(before, after)) changed.add(provider);
  }
  return changed;
}

/** 仅释放当前会话的非显式自动粘滞，保留用户在 OMP TUI 中手动 /session pin 的显式固定。 */
export function releaseAutomaticSticky(authStorage: AuthStorage, sessionId: string, provider: string): void {
  const sticky = authStorage.sessions.sticky?.(provider, sessionId);
  if (sticky && sticky.explicit !== true) {
    authStorage.sessions.release(provider, sessionId);
  }
}

/** 唤醒冷会话时，若某供应商已设置全局优先账号且会话仅为自动粘滞到其他账号，则释放自动粘滞。 */
export function alignSessionAutomaticStickies(authStorage: AuthStorage, settings: Settings, sessionId: string): void {
  const providers = new Set(cfgAuthAccountPolicies.get(settings).map(item => item.provider));
  for (const provider of providers) {
    const { preferredId } = providerPriorityState(authStorage, settings, provider);
    if (preferredId === undefined) continue;
    const sticky = authStorage.sessions.sticky?.(provider, sessionId);
    if (sticky && sticky.explicit !== true && sticky.credentialId !== preferredId) {
      authStorage.sessions.release(provider, sessionId);
    }
  }
}

/** 在账号退出并移除后，清理对应账号遗留的纯 priority 策略条目（保留含其他字段的策略）。 */
export async function cleanupRemovedAccountPolicy(
  agentDir: string,
  cwd: string,
  provider: string,
  removed: OAuthCredential,
): Promise<void> {
  const target = getOAuthCredentialProvider(provider);
  const settings = await Settings.loadIsolated({ cwd, agentDir });
  const existing = persistedGlobalPolicies(settings);
  let changed = false;
  const next: AuthAccountPolicy[] = [];
  for (const policy of existing) {
    if (policy.provider === target && matchesSelector(policy.account, removed)) {
      const kept = stripPriority(policy);
      if (kept) next.push(kept);
      if (!kept || policy.priority !== undefined) changed = true;
      continue;
    }
    next.push(policy);
  }
  if (!changed) return;
  await persistGlobalPolicies(settings, next);
}
