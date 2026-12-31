import { join } from "node:path";
import type { ConfigurationAPI, Domain, settingsView } from "./configuration.ts";
import { personalModelBase, type ModelSource } from "./model.ts";
import type { Agent } from "./session-types.ts";

type Account = { accountId?: string; credentialId: number };
type Identity = { type: "oauth"; accountId: string; access: string; refresh: string; expires: number };
export type AccountStore = {
  keys: { setRuntime(provider: string, token: string): void };
  credentials: { set(provider: string, entries: Identity[]): Promise<unknown> };
  oauth: {
    accounts(provider: string, session?: string): Account[];
    identity(provider: string, session: string): { accountId?: string } | undefined;
  };
  close(): void;
};
export type AccountSession = {
  sessionId: string;
  listCurrentProviderOAuthAccounts(): Promise<{ provider: string; accounts: Account[] } | undefined>;
  pinCurrentProviderOAuthAccount(id: number): boolean;
  unpinCurrentProviderOAuthAccount(): boolean;
};

export async function addAccounts(auth: AccountStore, provider: string,
  rows: { id: string; expiresAt?: number }[], now = Date.now()) {
  const valid = rows.filter(r => !r.expiresAt || r.expiresAt > now);
  if (valid.length) await auth.credentials.set(provider, valid.map(({ id: accountId }) => ({
    type: "oauth", access: crypto.randomUUID(), accountId, refresh: "", expires: Number.MAX_SAFE_INTEGER,
  })));
}

export async function modelAccess(sdk: ModelSource, api: ConfigurationAPI, domain: Domain,
  view: Awaited<ReturnType<typeof settingsView>>) {
  const accounts = domain.grant?.accounts;
  const policies = accounts && await api.loadEffectiveAuthAccountPolicyConfig({ settings: view.operator });
  const routing = policies && new api.AccountPolicies(policies.accountPolicies, policies.defaultReservePct);
  const auth = await sdk.AuthStorage.create(":memory:", {
    ...policies, copilotBillingProbe: false, usageProviderResolver: () => undefined,
    usageFetch: async () => { throw Error("unauthorized_usage"); },
  });
  const registry = new sdk.ModelRegistry(auth, join(domain.agent, "models.yml"), {
    ignoreLocalModelConfig: domain.project || !domain.port, cacheDbPath: ":memory:", settings: view.settings,
  });
  const close = () => { registry.dispose(); auth.close(); };
  try {
    const now = Date.now();
    const providers = [];
    for (const { id, endpoint } of domain.providers) {
      // Only in-memory, synthetic identities are admitted in a project. The
      // operator lease is independent of the SDK's OAuth token refresh clock.
      const rows = accounts?.filter(r => r.provider === id);
      if (!rows) auth.keys.setRuntime(id, "isolated-placeholder");
      else if (rows.length && routing) {
        // The project does not grant an OAuth usage probe. Run the same SDK
        // preflight as resolveOAuth before exposing routable credentials.
        let eligible = true;
        try { routing.validateUsageCapability(id, false); }
        catch { eligible = false; }
        if (eligible) await addAccounts(auth, id, rows, now);
      }
      const available = new Set(auth.oauth.accounts(id).map(a => a.accountId));
      providers.push({
        id, origin: new URL(endpoint).origin, method: rows ? "accounts" : domain.personal ? "key" : "isolated",
        accounts: rows?.map(({ id, expiresAt }) => ({
          id, expiresAt, state: available.has(id) ? "available" : expiresAt && expiresAt <= now ? "expired" : "unavailable",
        })) ?? [],
      });
    }
    if (domain.oauthProvider) auth.keys.setRuntime(domain.oauthProvider, "isolated-placeholder");
    await registry.refresh("offline");
    if (domain.oauthProvider) {
      const id = domain.oauthProvider;
      const endpoint = registry.getAvailableForProviders(new Set([id])).map(row =>
        row.provider === id ? personalModelBase(api, row) : undefined).find(Boolean);
      if (endpoint) providers.push({ id, origin: endpoint.origin, method: "key", accounts: [] });
    }
    return { registry, close, providers, auth };
  } catch (error) {
    close();
    throw error;
  }
}

export async function selectAccount(session: Agent, provider: string, id?: string) {
  if (!id) {
    session.unpinCurrentProviderOAuthAccount();
    return;
  }
  const current = await session.listCurrentProviderOAuthAccounts();
  const account = current?.accounts.find(entry => entry.accountId === id);
  if (!account || current?.provider !== provider || !session.pinCurrentProviderOAuthAccount(account.credentialId))
    throw Error("not_configured");
}
