import { join } from "node:path";
import { personalAuthOptions, type AccountStore } from "./accounts.ts";
import type { AccountPolicyConfig as PolicyConfig, ConfigurationAPI, Permission } from "./configuration.ts";
import type { ModelSource } from "./model.ts";
import type { guardedOAuthRefresh } from "./personal-oauth.ts";

type Window = { label: string; fraction?: number; windowTag?: string; status?: string; resetMs?: number; amount?: string };
type Report = {
  provider: string; fetchedAt: number; metadata?: { credentialId?: unknown };
  limits: {
    label: string; status?: string;
    amount: { unit: string; used?: number; remaining?: number; limit?: number; usedFraction?: number; remainingFraction?: number };
    window?: { durationMs?: number; resetsAt?: number };
  }[];
};
type Query = { provider: string; credential: { type: "api_key"; apiKey: string } };
type Probe = { supports?(params: Query): boolean };
type Policy = { priority?: number; reservePct?: number; reclaimAbovePct?: number };
type Auth = AccountStore & {
  usage: {
    providerFor(provider: string): Probe | undefined;
    invalidate(provider?: string, signal?: AbortSignal): Promise<void>;
    reports(scope: { provider?: string; baseUrlResolver?: (provider: string) => string | undefined; signal?: AbortSignal }):
      Promise<Report[] | null>;
  };
  oauth: { policy(provider: string, account: { accountId: string }): Policy | undefined };
};

export type QuotaAccess = { provider: string; endpoint: string; key(): string };
export type OAuthUsageScope = { database: string; agent: string; provider?: string; refresh?: boolean };
export type AccountScope = { agent: string; workspace: string; accounts: NonNullable<Permission["accounts"]> };
export type ProviderSDK = {
  Settings: ConfigurationAPI["Settings"];
  ModelRegistry: ModelSource["ModelRegistry"];
  loadEffectiveAuthAccountPolicyConfig: ConfigurationAPI["loadEffectiveAuthAccountPolicyConfig"];
  AuthStorage: { create(path: string, options: Partial<PolicyConfig> & {
    usageFetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
    usageProviderResolver?(provider: string): Probe | undefined;
    usageRequestTimeoutMs?: number;
    copilotBillingProbe: false;
  }): Promise<Auth> };
  defaultUsageProvider(provider: string): Probe | undefined;
  buildProviderCards(reports: Report[], now: number): {
    provider: string; name: string; windows: Window[];
    resetCredits?: { bankedCount: number; redeemableCount: number; soonestExpiryMs?: number };
  }[];
};

// Account selectors are private. Ask the SDK about each approved identity in
// grant order, never rank accounts or send their OAuth metadata to the client.
export async function policies(sdk: ProviderSDK, scope: AccountScope) {
  const raw = await sdk.Settings.loadReadOnly({ cwd: scope.workspace, agentDir: scope.agent });
  const config = await sdk.loadEffectiveAuthAccountPolicyConfig({ settings: raw.grantAuthority() });
  const auth = await sdk.AuthStorage.create(":memory:", {
    ...config, copilotBillingProbe: false, usageProviderResolver: () => undefined,
    usageFetch: async () => { throw Error("policy_is_offline"); },
  });
  try {
    const accounts = scope.accounts.flatMap(({ provider, id, expiresAt }) => {
      if (expiresAt !== undefined && expiresAt <= Date.now()) return [];
      const { priority, reservePct, reclaimAbovePct } = auth.oauth.policy(provider, { accountId: id }) ?? {};
      return [{ provider, id, expiresAt, priority, reservePct, reclaimAbovePct }];
    });
    return { defaultReservePct: config.defaultReservePct, accounts };
  } finally { auth.close(); }
}

function safeLabel(label: string) {
  if (!/^[\p{L}\p{N} #.()_+-]{1,100}$/u.test(label)) throw Error("invalid_label");
  return label;
}

export async function quotas(sdk: ProviderSDK, { provider, endpoint, key }: QuotaAccess) {
  const probe = sdk.defaultUsageProvider(provider);
  if (!probe) return;
  const apiKey = key();
  if (probe.supports && !probe.supports({ provider, credential: { type: "api_key", apiKey } })) return;
  let requested = false;
  const auth = await sdk.AuthStorage.create(":memory:", {
    copilotBillingProbe: false, usageRequestTimeoutMs: 4800,
    usageProviderResolver: id => id === provider ? probe : undefined,
    async usageFetch(input, init) {
      const request = new Request(input, init);
      const authorization = request.headers.get("authorization");
      if (requested || request.url !== endpoint || request.method !== "GET" ||
          request.body !== null || authorization !== "Bearer " + apiKey) throw Error("unexpected_dispatch");
      requested = true;
      // Never forward the SDK's machine name, device id, cookies or redirects.
      return globalThis.fetch(endpoint, { method: "GET", headers: { authorization }, redirect: "error", signal: request.signal });
    },
  });
  try {
    auth.keys.setRuntime(provider, apiKey);
    const reports = await auth.usage.reports({ provider });
    const report = reports?.[0];
    if (!requested || !report || reports.length !== 1 || report.provider !== provider) throw Error("missing_report");
    const now = Date.now();
    const card = sdk.buildProviderCards([report], now)[0];
    if (!card || card.provider !== provider || (!report.limits.length && !card.resetCredits)) throw Error("missing_limits");
    const result = { quota: quotaReport(report, card, now), providers: providerCards([card], now) };
    if (JSON.stringify(result).includes(apiKey)) throw Error("private_report");
    return result;
  } finally { auth.close(); }
}

type Card = ReturnType<ProviderSDK["buildProviderCards"]>[number];

function quotaReport(report: Report, card: Card, now: number) {
  const credits = card.resetCredits;
  return {
    provider: report.provider, fetchedAt: report.fetchedAt,
    limits: report.limits.map(({ label, amount, window, status }) => {
      const { unit, used, remaining, limit, usedFraction, remainingFraction } = amount;
      return { label: safeLabel(label), unit, used, remaining, limit, usedFraction, remainingFraction, status,
        durationMs: window?.durationMs, resetAt: window?.resetsAt };
    }),
    resetCredits: credits && { bankedCount: credits.bankedCount, redeemableCount: credits.redeemableCount,
      expiresAt: credits.soonestExpiryMs === undefined ? undefined : now + credits.soonestExpiryMs },
  };
}

function providerCards(cards: Card[], now: number) {
  return cards.map(({ provider, name, windows }) => ({
    provider, name, windows: windows.map(({ label, windowTag, fraction, status, resetMs, amount }) => ({
      label: safeLabel(label), windowTag, fraction, status, amount,
      resetAt: resetMs === undefined ? undefined : now + resetMs,
    })),
  }));
}

export async function oauthQuotas(sdk: ProviderSDK, { database, agent, provider, refresh }: OAuthUsageScope,
  authorization?: ReturnType<typeof guardedOAuthRefresh>) {
  const auth = await sdk.AuthStorage.create(database, { ...personalAuthOptions(), ...authorization });
  const registry = new sdk.ModelRegistry(auth, join(agent, "models.yml"), {
    ignoreLocalModelConfig: true, cacheDbPath: ":memory:",
    settings: sdk.Settings.isolated({ "models.offline": true, "models.noJudge": true, "models.noSpotlight": true }),
  });
  try {
    await auth.credentials.reload();
    const owners = provider ? [provider] : Object.keys(auth.credentials.all());
    const accounts = owners.flatMap(owner =>
      auth.credentials.list(owner).map(({ id }) => ({ provider: owner, credentialId: id })));
    const reportable = accounts.some(({ provider }) => !!auth.usage.providerFor(provider));
    await registry.refresh("offline");
    const signal = AbortSignal.timeout(6500);
    if (refresh && reportable) await auth.usage.invalidate(provider, signal);
    const reports = reportable ? await auth.usage.reports({
      provider, baseUrlResolver: id => registry.getProviderBaseUrl(id), signal,
    }) : [];
    const now = Date.now();
    const scoped = reports?.filter(report => accounts.some(row =>
      row.provider === report.provider && row.credentialId === report.metadata?.credentialId)) ?? [];
    const accountQuotas = accounts.map(({ provider, credentialId }) => {
      const account = String(credentialId);
      const report = scoped.find(entry => entry.provider === provider && entry.metadata?.credentialId === credentialId);
      const card = report ? sdk.buildProviderCards([report], now)[0] : undefined;
      return { provider, account, report: report && card && (report.limits.length || card.resetCredits)
        ? quotaReport(report, card, now) : undefined };
    });
    return { reportable, accountQuotas, providers: providerCards(sdk.buildProviderCards(scoped, now), now) };
  } finally { registry.dispose(); auth.close(); }
}
