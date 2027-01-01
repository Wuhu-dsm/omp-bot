import { join } from "node:path";
import type { AccountPolicyConfig, ConfigurationAPI, Domain, settingsView } from "./configuration.ts";
import { personalModelBase, secureModelBase, type Model, type ModelSource } from "./model.ts";
import type { Agent } from "./session-types.ts";

type Account = { accountId?: string; credentialId: number };
type Identity = { type: "oauth"; accountId: string; access: string; refresh: string; expires: number };
export type AccountStore = {
  keys: {
    setRuntime(provider: string, token: string): void;
    source(provider: string, options?: { env: "none" }): { kind: string } | undefined;
  };
  credentials: {
    list(provider?: string): { id: number; credential: { type: "api_key" | "oauth" } }[];
    all(): Record<string, unknown>;
    reload(): Promise<void>;
    set(provider: string, entries: Identity[]): Promise<unknown>;
  };
  oauth: {
    accounts(provider: string, session?: string): Account[];
    accessById(provider: string, credentialId: number, options: { signal: AbortSignal }):
      Promise<{ ok: true; apiKey: string; credentialId: number } | { ok: false } | undefined>;
    identity(provider: string, session: string): { accountId?: string } | undefined;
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

export async function addAccounts(auth: AccountStore, provider: string,
  rows: { id: string; expiresAt?: number }[], now = Date.now()) {
  const valid = rows.filter(r => !r.expiresAt || r.expiresAt > now);
  if (valid.length) await auth.credentials.set(provider, valid.map(({ id: accountId }) => ({
    type: "oauth", access: crypto.randomUUID(), accountId, refresh: "", expires: Number.MAX_SAFE_INTEGER,
  })));
}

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

export function personalModels(api: ConfigurationAPI, domain: Domain, registry: Registry) {
  const connected = credentialProviders(registry.authStorage);
  const rows = domain.modelConfig ? registry.getAvailable() : registry.getAvailableForProviders(connected);
  return rows.filter(model => {
    if (domain.personal !== true && api.formatModelString(model) !== domain.personal) return false;
    const file = configuredRoute(domain, registry, model.provider);
    const endpoint = personalModelBase(api, model, file);
    if (!endpoint) return false;
    if (file) return true;
    if (!connected.has(model.provider)) return false;
    // A file may redirect a bundled provider. Its stored SDK login only
    // belongs on that provider's SDK endpoint; a custom route supplies its own key.
    return !domain.modelConfig || api.getBundledModelSlice(model.provider).some(bundled =>
      secureModelBase(bundled)?.origin === endpoint.origin);
  });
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

export function personalAuthOptions(policies?: AccountPolicyConfig) {
  return { ...policies, copilotBillingProbe: false as const, usageRequestTimeoutMs: 4500, usageFetch: secureUsageFetch() };
}

export type PersonalAuthPool = (database: string, policies: AccountPolicyConfig) => Promise<AccountStore>;

export async function storedDispatchKey(registry: InstanceType<ModelSource["ModelRegistry"]>, model: Model,
  session: string, account?: string, configured = false) {
  const auth = registry.authStorage;
  const { provider, baseUrl } = model;
  const authorized = auth.oauth.accounts(provider, session);
  const signal = AbortSignal.timeout(9000);
  const selected = account === undefined ? await registry.getApiKeyWithCredentialForProvider(provider, session,
    { baseUrl, modelId: model.id, signal }) : await exactAccount();
  if (configured) {
    if (account || !selected?.apiKey || selected.credentialId !== undefined) throw Error("not_configured");
    return { key: selected.apiKey, account: undefined };
  }
  const stored = selected?.credentialId && auth.credentials.list(provider).find(row => row.id === selected.credentialId);
  if (!selected?.apiKey || !stored ||
      stored.credential.type === "oauth" && !authorized.some(row => row.credentialId === stored.id))
    throw Error("not_configured");
  return { key: selected.apiKey, account: String(selected.credentialId) };

  async function exactAccount() {
    const chosen = authorized.find(row => oauthAccountId(row) === account);
    const access = chosen && await auth.oauth.accessById(provider, chosen.credentialId, { signal });
    return access?.ok ? access : undefined;
  }
}

export async function modelAccess(sdk: ModelSource, api: ConfigurationAPI, domain: Domain,
  view: Awaited<ReturnType<typeof settingsView>>, shared?: PersonalAuthPool) {
  const accounts = domain.grant?.accounts;
  const database = domain.oauthDatabase;
  const policies = accounts || database ? await api.loadEffectiveAuthAccountPolicyConfig({ settings: view.operator }) : undefined;
  const routing = accounts && policies && new api.AccountPolicies(policies.accountPolicies, policies.defaultReservePct);
  const auth = database ? (shared ? await shared(database, policies!) :
    await sdk.AuthStorage.create(database, personalAuthOptions(policies))) : await sdk.AuthStorage.create(":memory:", {
    ...policies, copilotBillingProbe: false, usageProviderResolver: () => undefined,
    usageFetch: async () => { throw Error("unauthorized_usage"); },
  });
  const ignoreLocal = !domain.modelConfig && (domain.project || !domain.port);
  if (domain.modelConfig) {
    api.setCommandConfigValuesEnabled(false);
    // A warm SDK reader reuses the default ConfigFile even across registries.
    api.ModelsConfigFile.invalidate();
  }
  // Explicit JSON paths avoid the SDK's YAML migration during read-only access.
  const registry = new sdk.ModelRegistry(auth, domain.modelConfig ?? join(domain.agent, ignoreLocal ? "models.json" : "models.yml"), {
    ignoreLocalModelConfig: ignoreLocal, cacheDbPath: ":memory:", settings: view.settings,
  });
  const close = () => { registry.dispose(); if (!database || !shared) auth.close(); };
  try {
    const now = Date.now();
    const providers = [];
    if (database) await auth.credentials.reload();
    for (const { id, endpoint } of database ? [] : domain.providers) {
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
    await registry.refresh("offline");
    if (database || domain.modelConfig) {
      const models = personalModels(api, domain, registry);
      for (const id of new Set([...models.map(row => row.provider), ...credentialProviders(auth)])) {
        const available = models.find(row => row.provider === id);
        const file = configuredRoute(domain, registry, id);
        const baseUrl = available?.baseUrl ?? (domain.personal === true ? registry.getProviderBaseUrl(id) : undefined);
        const endpoint = baseUrl && secureModelBase({ baseUrl }, file);
        if (!endpoint) continue;
        const eligible = new Set(auth.oauth.accounts(id).map(account => account.credentialId));
        const accounts = auth.credentials.list(id).map(row => {
          const key = row.credential.type === "api_key";
          return { id: String(row.id), state: available && !file && (key || eligible.has(row.id)) ? "available" : "unavailable",
            ...((key || file) && { pinnable: false as const }) };
        });
        providers.push({ id, origin: endpoint.origin, method: file ? "key" : "accounts", accounts });
      }
    }
    return { registry, close, providers, auth };
  } catch (error) {
    close();
    throw error;
  }
}

export async function selectAccount(session: Agent, provider: string, id?: string,
  identify: (account: Account) => string | undefined = account => account.accountId) {
  if (!id) {
    session.unpinCurrentProviderOAuthAccount();
    return;
  }
  const current = await session.listCurrentProviderOAuthAccounts();
  const account = current?.accounts.find(entry => identify(entry) === id);
  if (!account || current?.provider !== provider || !session.pinCurrentProviderOAuthAccount(account.credentialId))
    throw Error("not_configured");
}
