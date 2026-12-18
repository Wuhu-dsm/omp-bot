/** 从 OMP 原生报告逐字段投影，不同步凭据、账号作用域或提供方说明。 */
import { RETRY_AFTER_WINDOW_ID, resolveUsedFraction, usageSubscriptionPlan, type StoredAuthCredential, type UsageLimit, type UsageReport, type UsageUnit } from '@oh-my-pi/pi-ai';
import { matchesUsageAccount } from '@oh-my-pi/pi-ai/auth/usage-report';
import { getProviderDefinition } from '@oh-my-pi/pi-ai/registry';
import { authPolicyFor, providerDisplayName } from '@oh-my-pi/pi-catalog/compat/auth';
import type { AuthStorage, Settings } from '@oh-my-pi/pi-coding-agent';
import { ternLogo } from '@oh-my-pi/pi-coding-agent/config/provider-icons';
import { collapseSharedUsageReports, shownWindowLabel, summarizeUsageResetCredits } from '@oh-my-pi/pi-coding-agent/session/usage-display';
import type { ProviderUsage, ProviderUsageLimit } from '@omp-bot/protocol';
import { maskedAccountLabel } from './provider-directory.ts';
import { providerIconOverrides } from './provider-icons.ts';
import { oauthCredentialRows, providerPriorityState } from './provider-priority.ts';

const units: Partial<Record<UsageUnit, string>> = {
  tokens: '词元', requests: '次', credits: '点', usd: '美元', minutes: '分钟', bytes: '字节',
};
const durationUnits: Record<string, string> = {
  s: '秒', m: '分钟', h: '小时', d: '天', w: '周', mo: '个月', second: '秒', minute: '分钟', hour: '小时', day: '天', week: '周', month: '个月',
};
const planNames: Record<string, string> = {
  free: '免费版', guest: '访客版', plus: 'Plus', pro: 'Pro', pro_lite: 'Pro Lite', prolite: 'Pro Lite',
  team: 'Team', business: 'Business', enterprise: 'Enterprise', edu: 'Edu', education: 'Edu', go: 'Go', max: 'Max',
  basic: '基础版', standard: '标准版', premium: '高级版', trial: '试用版',
};
const terms: [RegExp, string][] = [
  [/\brequests \(rolling (.+)\)/gi, '请求次数（滚动 $1）'], [/\brequests \(burst ceiling\)/gi, '请求突发上限'],
  [/\brequests \(soft cap\)/gi, '请求软上限'], [/\bkey budget\b/gi, '密钥预算'], [/\buser budget\b/gi, '用户预算'],
  [/\b(?:usd|credit) balance\b/gi, '余额'], [/\bextra usage balance\b/gi, '额外用量余额'],
  [/\b(?:prepaid credit|bundled credits)\b/gi, '预付额度'], [/\bextra usage\b/gi, '额外用量'],
  [/\bon-demand(?: usage)?\b/gi, '按需用量'], [/\bpersonal usage\b/gi, '个人用量'],
  [/\bplan period\b/gi, '套餐周期'], [/\bspend cap\b/gi, '支出上限'], [/\bquota window\b|\busage window\b/gi, '用量周期'],
  [/\bmonthly (?:included|allowance)\b/gi, '月度内含额度'], [/\bover[ -]?age\b/gi, '超额'],
  [/\bdaily\b/gi, '每日'], [/\bweekly\b/gi, '每周'], [/\bmonthly\b/gi, '每月'], [/\brolling\b/gi, '滚动'],
  [/\b(?:quota|allowance|credits?|limit)\b/gi, '额度'], [/\btokens?\b/gi, '词元'], [/\brequests?\b/gi, '请求次数'],
  [/\busage\b/gi, '用量'], [/\bbalance\b/gi, '余额'], [/\bconcurrency\b/gi, '并发数'], [/\binterval\b/gi, '用量周期'],
  [/\bother models\b/gi, '其他模型'], [/\bmodel\b/gi, '模型'], [/\bbonus\b/gi, '奖励额度'], [/\badd-on\b/gi, '附加额度'],
  [/\bepoch\b/gi, '周期'], [/\bstandard\b/gi, '标准'], [/\bpremium\b/gi, '高级'], [/\bprompt\b/gi, '提示词'],
];

function localLabel(label: string): string {
  let result = label.replace(/\b(\d+)\s*(mo|s|m|h|d|w|seconds?|minutes?|hours?|days?|weeks?|months?)\b/gi,
    (full, count: string, unit: string) => {
      const key = unit.toLowerCase();
      const translated = durationUnits[key] ?? durationUnits[key.replace(/s$/, '')];
      return translated ? `${count} ${translated}` : full;
    });
  for (const [pattern, text] of terms) result = result.replace(pattern, text);
  return result.replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu, '');
}

function privateValues(report: UsageReport): string[] {
  const values = new Set<string>();
  for (const key of ['accountId', 'email', 'account', 'username', 'user', 'projectId', 'orgId', 'orgName', 'endpoint', 'apiKey', 'accessToken', 'refreshToken']) {
    const value = report.metadata?.[key];
    if (typeof value === 'string' && value.trim()) values.add(value.trim().toLowerCase());
  }
  for (const { scope } of report.limits) for (const value of [scope.accountId, scope.projectId, scope.orgId, scope.sharedGroup]) {
    if (value) values.add(value.toLowerCase());
  }
  return [...values];
}

function displayText(input: string | undefined, identities: readonly string[], model = false): string | undefined {
  const value = input?.trim();
  if (!value || value.length > 120 || /(?:https?:|[\s(]?[\w.+-]+@|\b(?:sk-[a-z\d]|eyJ[a-z\d_-]{8})|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})/i.test(value)) return;
  if (!(model ? /^[a-z\d][a-z\d/_.:+-]*(?::[a-z\d_-]+)?$/i : /^[\p{L}\p{N} ()·.,+_:/-]+$/u).test(value)) return;
  const folded = value.toLowerCase();
  if (identities.some(id => folded === id || (id.length >= 4 && folded.includes(id)))) return;
  return value;
}

function subscription(report: UsageReport, identities: readonly string[]): string | undefined {
  const suppliedPlan = report.metadata?.planType;
  const plan = displayText(usageSubscriptionPlan(report) ?? (typeof suppliedPlan === 'string' ? suppliedPlan : undefined), identities);
  if (!plan) return;
  if (/^(?:(?:Max|Pro|Team|Enterprise) \d{1,2}x|OpenCode Go|Kiro (?:Free|Pro|Pro Plus|Power))$/.test(plan)) return plan;
  const normalized = plan.toLowerCase().replace(/[ -]+/g, '_');
  const key = report.provider === 'openai-codex' ? normalized.replace(/^chatgpt_/, '') : normalized;
  return Object.hasOwn(planNames, key) ? planNames[key] : undefined;
}

function finite(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

function percentage(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : undefined;
}

function projectLimit(native: UsageLimit, identities: readonly string[]): ProviderUsageLimit | undefined {
  const amount = native.amount;
  const used = finite(amount.used);
  const cap = finite(amount.limit);
  const available = finite(amount.remaining);
  const isPercent = amount.unit === 'percent';
  const usedFraction = finite(amount.usedFraction);
  const remainingFraction = finite(amount.remainingFraction);
  const hasCap = cap !== undefined && cap > 0;
  // 百分单位的已用值本身就是百分值；绝对单位的有效用量与上限才交给原生换算。
  const usedRatio = usedFraction ?? (!isPercent && used !== undefined && hasCap
    ? resolveUsedFraction(amount.usedFraction === undefined ? native : { ...native, amount: { ...amount, usedFraction } })
    : undefined);
  const usedPercent = percentage(usedRatio !== undefined ? usedRatio * 100 : isPercent ? used : undefined);
  const remainingPercent = percentage(remainingFraction !== undefined ? remainingFraction * 100
    : isPercent ? available : available !== undefined && hasCap ? available / cap * 100 : undefined);
  const remaining = available ?? (cap !== undefined && used !== undefined ? Math.max(0, cap - used) : undefined);
  if (usedPercent === undefined && remainingPercent === undefined && (isPercent ||
    (used === undefined && remaining === undefined && cap === undefined))) return;
  const title = displayText(native.label, identities);
  const model = displayText(native.scope.modelId, identities, true);
  const tier = displayText(native.scope.tier, identities);
  const window = displayText(native.window?.label, identities) ?? displayText(native.window?.id, identities);
  const visibleWindow = shownWindowLabel(title ?? '', window);
  let label = title ? localLabel(title) : model ?? (tier && localLabel(tier)) ?? '用量额度';
  if (model && !label.toLowerCase().includes(model.toLowerCase())) label += ` · ${model}`;
  const tierLabel = tier && localLabel(tier);
  if (tierLabel && !label.toLowerCase().includes(tierLabel.toLowerCase())) label += ` · ${tierLabel}`;
  const windowLabel = visibleWindow && localLabel(visibleWindow);
  if (windowLabel && !label.includes(windowLabel)) label += ` · ${windowLabel}`;
  const reset = finite(native.window?.resetsAt);
  const resetLabel = native.window?.resetLabel;
  const resetField = resetLabel === 'expires' ? 'expiresAt'
    : resetLabel === 'regen' || resetLabel === 'tick' ? 'restoresAt' : 'resetsAt';
  const shares: NonNullable<ProviderUsageLimit['shares']> = [];
  for (const share of native.modelUsages ?? []) {
    const modelId = displayText(share.modelId, identities, true);
    const percent = percentage(share.usedPercentage);
    if (modelId && percent !== undefined) shares.push({ modelId, usedPercent: percent });
  }
  const shownUsed = usedPercent ?? (remainingPercent !== undefined ? 100 - remainingPercent : undefined);
  const shownRemaining = remainingPercent ?? (usedPercent !== undefined ? 100 - usedPercent : undefined);
  return {
    label,
    ...(shownUsed !== undefined ? { usedPercent: shownUsed } : {}),
    ...(shownRemaining !== undefined ? { remainingPercent: shownRemaining } : {}),
    ...(!isPercent && used !== undefined ? { used } : {}),
    ...(!isPercent && remaining !== undefined ? { remaining } : {}),
    ...(!isPercent && cap !== undefined ? { limit: cap } : {}),
    ...(!isPercent && units[amount.unit] ? { unit: units[amount.unit] } : {}),
    ...(reset !== undefined && reset > 0 ? { [resetField]: reset } : {}),
    ...(native.scope.shared || native.scope.sharedGroup ? { shared: true } : {}),
    ...(shares.length > 0 ? { shares } : {}),
  };
}

function expiry(value?: string): number | undefined {
  return value ? finite(Date.parse(value)) : undefined;
}

/** 在 Worker 内按凭据编号或原生账号标识将单份用量报告匹配到唯一的本地 OAuth 凭据。 */
function matchUsageCredential(report: UsageReport, rows: readonly StoredAuthCredential[]): StoredAuthCredential | undefined {
  const direct = report.metadata?.credentialId;
  if (typeof direct === 'number') {
    const exact = rows.find(row => row.id === direct);
    if (exact) return exact;
  }
  const merged = report.metadata?.credentialIds;
  if (Array.isArray(merged) && merged.length === 1 && typeof merged[0] === 'number') {
    const exact = rows.find(row => row.id === merged[0]);
    if (exact) return exact;
  }
  const matched = rows.filter(row => row.credential.type === 'oauth' && matchesUsageAccount(report, {
    provider: report.provider,
    email: row.credential.email,
    accountId: row.credential.accountId,
    projectId: row.credential.projectId,
    orgId: row.credential.orgId,
    orgName: row.credential.orgName,
  }, { allowMissingOrg: true }));
  return matched.length === 1 ? matched[0] : undefined;
}

/** 共享组按原生规则折叠，数值、更新时间与每个账号的独立周期不合并。 */
export async function projectProviderUsage(
  reports: UsageReport[],
  configPath: string,
  context?: { /** 本地认证存储，用于匹配账号编号与脱敏标签。 */ authStorage: AuthStorage; /** 只读设置，用于读取当前全局优先策略。 */ settings: Settings },
): Promise<ProviderUsage[]> {
  const grouped = new Map<string, ProviderUsage>();
  const priorityCache = new Map<string, ReturnType<typeof providerPriorityState>>();
  const rowsCache = new Map<string, StoredAuthCredential[]>();
  for (const report of collapseSharedUsageReports(reports)) {
    if (report.provider === 'local' || report.provider === 'web' || !/^[a-z\d][a-z\d_.-]{0,95}$/i.test(report.provider)) continue;
    if (!Number.isFinite(report.fetchedAt)) continue;
    const identities = privateValues(report);
    const limits: ProviderUsageLimit[] = [];
    for (const limit of report.limits) {
      // 原生会为没有用量 API 的同池账号推断正常使用；不能把推断当成额度数据。
      if (limit.window?.id === RETRY_AFTER_WINDOW_ID) continue;
      const row = projectLimit(limit, identities);
      if (row) limits.push(row);
    }
    const reset = report.resetCredits;
    const available = finite(reset?.availableCount);
    if (limits.length === 0 && !(available !== undefined && available > 0)) continue;
    let provider = grouped.get(report.provider);
    if (!provider) {
      const id = report.provider;
      const name = authPolicyFor(id) ? providerDisplayName(id) : getProviderDefinition(id)?.name ?? id;
      provider = { id, name, accounts: [] };
      grouped.set(id, provider);
    }
    let matchedRow: StoredAuthCredential | undefined;
    let priority: ReturnType<typeof providerPriorityState> | undefined;
    if (context) {
      let rows = rowsCache.get(report.provider);
      if (!rows) rowsCache.set(report.provider, rows = oauthCredentialRows(context.authStorage, report.provider));
      priority = priorityCache.get(report.provider);
      if (!priority) priorityCache.set(report.provider, priority = providerPriorityState(context.authStorage, context.settings, report.provider));
      matchedRow = matchUsageCredential(report, rows);
    }
    const masked = matchedRow ? maskedAccountLabel(report.provider, matchedRow) : undefined;
    const plan = subscription(report, identities) ?? masked?.plan;
    const baseLabel = masked?.label ?? `账号 ${provider.accounts.length + 1}`;
    const preferred = matchedRow !== undefined && priority?.preferredId === matchedRow.id;
    const switchable = matchedRow !== undefined && (priority?.switchableIds.has(matchedRow.id) ?? false);
    const account: ProviderUsage['accounts'][number] = {
      ...(matchedRow ? { credentialId: matchedRow.id } : {}),
      label: `${baseLabel}${plan ? ` · ${plan}` : ''}`,
      ...(preferred ? { preferred: true } : {}),
      ...(switchable ? { switchable: true } : {}),
      updatedAt: report.fetchedAt,
      limits,
    };
    if (available !== undefined && reset) {
      const summary = summarizeUsageResetCredits(reset);
      const expiresAt = expiry(summary?.soonestExpiry);
      const restoresAt = expiry(reset.cooldownUntil);
      const redeemable = finite(reset.redeemableCount);
      account.resets = { available, ...(redeemable !== undefined ? { redeemable } : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}), ...(restoresAt !== undefined ? { restoresAt } : {}) };
    }
    provider.accounts.push(account);
  }
  const providers = [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id));
  if (providers.length === 0) return providers;
  const override = providerIconOverrides(configPath);
  for (const provider of providers) {
    const icon = await override(provider.id) ?? ternLogo(provider.id);
    if (icon) provider.icon = icon;
  }
  return providers;
}
