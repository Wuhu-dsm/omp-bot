import { join } from "node:path";
import { localAuthOptions, type AccountStore } from "./accounts.ts";
import type { ConfigurationAPI } from "./configuration.ts";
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
type Auth = AccountStore & {
  usage: {
    providerFor(provider: string): object | undefined;
    invalidate(provider?: string, signal?: AbortSignal): Promise<void>;
    reports(scope: { provider?: string; baseUrlResolver?: (provider: string) => string | undefined; signal?: AbortSignal }):
      Promise<Report[] | null>;
  };
};

export type OAuthUsageScope = { database: string; agent: string; workspace: string; provider?: string; refresh?: boolean };
export type ProviderSDK = {
  Settings: ConfigurationAPI["Settings"];
  ModelRegistry: ModelSource["ModelRegistry"];
  loadEffectiveAuthAccountPolicyConfig: ConfigurationAPI["loadEffectiveAuthAccountPolicyConfig"];
  applyUnpausedProviders: ConfigurationAPI["applyUnpausedProviders"];
  AuthStorage: { create(path: string, options: object): Promise<Auth> };
  buildProviderCards(reports: Report[], now: number): {
    provider: string; name: string; windows: Window[];
    resetCredits?: { bankedCount: number; redeemableCount: number; soonestExpiryMs?: number };
  }[];
};

type Card = ReturnType<ProviderSDK["buildProviderCards"]>[number];

function safeLabel(label: string) {
  if (!/^[\p{L}\p{N} #.()_+-]{1,100}$/u.test(label)) throw Error("invalid_label");
  return label;
}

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

export async function oauthQuotas(sdk: ProviderSDK, { database, agent, workspace, provider, refresh }: OAuthUsageScope,
  authorization?: ReturnType<typeof guardedOAuthRefresh>) {
  const settings = await sdk.Settings.loadReadOnly({ cwd: workspace, agentDir: agent });
  const policies = await sdk.loadEffectiveAuthAccountPolicyConfig({ settings: settings.grantAuthority() });
  sdk.applyUnpausedProviders(settings);
  const auth = await sdk.AuthStorage.create(database, { ...localAuthOptions(policies), ...authorization });
  // Stored credentials use SDK usage endpoints independently of inference overrides.
  const registry = new sdk.ModelRegistry(auth, join(agent, "models.yml"), {
    ignoreLocalModelConfig: true, cacheDbPath: ":memory:", settings,
  });
  try {
    await auth.credentials.reload();
    const owners = provider ? [provider] : Object.keys(auth.credentials.all());
    const accounts = owners.flatMap(owner =>
      auth.credentials.list(owner).map(({ id }) => ({ provider: owner, credentialId: id })));
    await registry.refresh("offline");
    const reportable = accounts.some(({ provider }) => !!auth.usage.providerFor(provider));
    const signal = AbortSignal.timeout(6500);
    if (refresh && reportable) await auth.usage.invalidate(provider, signal);
    const reports = await auth.usage.reports({
      provider, baseUrlResolver: id => registry.getProviderBaseUrl(id), signal,
    });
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
    return { reportable: reportable || scoped.length > 0, accountQuotas,
      providers: providerCards(sdk.buildProviderCards(scoped, now), now) };
  } finally { registry.dispose(); auth.close(); }
}
