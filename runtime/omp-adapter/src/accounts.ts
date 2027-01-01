import { join } from "node:path";
import type { AccountPolicyConfig, ConfigurationAPI, Domain, settingsView } from "./configuration.ts";
import { secureModelBase, type ModelSource } from "./model.ts";
import type { Agent } from "./session-types.ts";

type Account = { credentialId: number };
export type AccountStore = {
  keys: {
    source(provider: string, options?: { env: "none" }): { kind: string } | undefined;
  };
  credentials: {
    list(provider?: string): { id: number; credential: { type: "api_key" | "oauth" } }[];
    all(): Record<string, unknown>;
    reload(): Promise<void>;
  };
  oauth: {
    accounts(provider: string, session?: string): Account[];
  };
  setAccountPolicies(config: AccountPolicyConfig): void;
  close(): void;
};
export type AccountSession = {
  sessionId: string;
  listCurrentProviderOAuthAccounts(): Promise<{ provider: string; accounts: Account[] } | undefined>;
  pinCurrentProviderOAuthAccount(id: number): boolean;
  unpinCurrentProviderOAuthAccount(): boolean;
};

export function credentialProviders(auth: AccountStore) {
  return new Set(Object.keys(auth.credentials.all()));
}

type Registry = InstanceType<ModelSource["ModelRegistry"]>;

export function configuredRoute(domain: Domain, registry: Registry, provider: string) {
  if (!domain.modelConfig) return false;
  const source = registry.authStorage.keys.source(provider, { env: "none" });
  return source?.kind === "config" ? !registry.hasCommandBackedApiKey(provider) :
    !source && registry.hasConcreteAuth(provider);
}

export function oauthAccountId(account: Account) { return String(account.credentialId); }

export function secureUsageFetch(send = globalThis.fetch) {
  return Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.protocol !== "https:" || url.username || url.password || url.port) throw Error("unauthorized_usage");
    return send(new Request(request, { redirect: "error" }));
  }, { preconnect() {} }) as typeof fetch;
}

export function localAuthOptions(policies?: AccountPolicyConfig) {
  return { ...policies, copilotBillingProbe: false as const, usageRequestTimeoutMs: 4500, usageFetch: secureUsageFetch() };
}

export type AuthPool = (database: string, policies: AccountPolicyConfig) => Promise<AccountStore>;

export async function modelAccess(sdk: ModelSource, api: ConfigurationAPI, domain: Domain,
  view: Awaited<ReturnType<typeof settingsView>>, shared?: AuthPool) {
  const { oauthDatabase: database, modelConfig } = domain;
  const policies = await api.loadEffectiveAuthAccountPolicyConfig({ settings: view.operator });
  api.applyUnpausedProviders(view.settings);
  const auth = database && shared ? await shared(database, policies) :
    await sdk.AuthStorage.create(database ?? ":memory:", localAuthOptions(policies));
  if (modelConfig) {
    // SDK metadata and desktop requests may read configured values without running credential helpers.
    api.setCommandConfigValuesEnabled(false);
    api.ModelsConfigFile.invalidate();
  }
  const registry = new sdk.ModelRegistry(auth, modelConfig ?? join(domain.agent, "models.yml"), {
    ignoreLocalModelConfig: !modelConfig, cacheDbPath: ":memory:", settings: view.settings,
  });
  const close = () => { registry.dispose(); if (!database || !shared) auth.close(); };
  try {
    if (database) await auth.credentials.reload();
    await registry.refresh("offline");
    const models = registry.getAvailable();
    const providers = [...new Set([...models.map(row => row.provider), ...credentialProviders(auth)])].flatMap(id => {
      const available = models.find(row => row.provider === id);
      const file = configuredRoute(domain, registry, id);
      const baseUrl = available?.baseUrl ?? registry.getProviderBaseUrl(id);
      const endpoint = baseUrl && secureModelBase({ baseUrl }, file);
      if (!endpoint) return [];
      const eligible = new Set(auth.oauth.accounts(id).map(account => account.credentialId));
      const accounts = auth.credentials.list(id).map(row => {
        const key = row.credential.type === "api_key";
        return { id: String(row.id), state: available && !file && (key || eligible.has(row.id)) ? "available" : "unavailable",
          ...((key || file) && { pinnable: false as const }) };
      });
      return [{ id, origin: endpoint.origin, method: file ? "key" : "accounts", accounts }];
    });
    return { registry, close, providers };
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
  const account = current?.accounts.find(entry => oauthAccountId(entry) === id);
  if (!account || current?.provider !== provider || !session.pinCurrentProviderOAuthAccount(account.credentialId))
    throw Error("not_configured");
}
