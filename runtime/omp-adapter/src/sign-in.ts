import { isolatedSessionOptions } from "./session-setup.ts";
import { join } from "node:path";
import { addAccounts, type AccountStore } from "./accounts.ts";
import { personalModelBase, type ChatTransports, type Model, type ModelSource } from "./model.ts";
import type { ConfigurationAPI, Settings } from "./configuration.ts";
import type { Agent } from "./session-types.ts";

type Registration = { id: string; name: string; available: boolean; loginGroup?: {
  title: string; label: string; order: number;
} };
export type Literal = { value?: string; hook?: string };
type Endpoint = { url: Literal };
type AuthStep = { baseUrl?: Literal; token: Endpoint; userinfo?: { url: string }; afterExchange?: string };
type Device = AuthStep & { kind: "device-code"; device: Endpoint };
type Code = AuthStep & {
  kind: "oauth-code"; authorizeUrl: Literal; authUrl?: Literal; state: "hex" | "uuid" | "none";
  callback: { hostname: string; redirectUri?: Literal; manualOnly: boolean; nativeScheme: boolean };
};
export type Auth = AccountStore & {
  credentials: {
    has(provider: string): boolean;
    reload(): Promise<void>;
    removeById(provider: string, credentialId: number): Promise<boolean>;
  };
  oauth: {
    accessById(provider: string, credentialId: number, options: { signal: AbortSignal }):
      Promise<{ ok: true; apiKey: string } | { ok: false } | undefined>;
    login(method: string, options: {
    onAuth(info: { url: string; instructions?: string }): void; onPrompt(): Promise<never>; signal: AbortSignal;
    onManualCodeInput?(signal?: AbortSignal): Promise<string>;
    fetch(input: Request | URL | string, init?: RequestInit): Promise<Response>;
    }): Promise<{ type: string; accountId?: string; accessOff?: boolean } | undefined>;
  };
};
type Session = Agent & {
  refreshAfterLogin(method: string): Promise<void>;
  setScopedModelsRefresher(refresh: () => Promise<void>): void;
};
export type SignInAPI = ChatTransports & {
  setTransports(options: { file: false; console: false }): void;
  getOAuthProviders(): Registration[];
  getOAuthCredentialProvider(method: string): string;
  getBundledModelSlice(provider: string): readonly Model[];
  formatModelString(model: { provider: string; id: string }): string;
  defaultProviderMark(provider: string): { icon: string; text: string };
  isLoginListed(provider: Registration, credentials?: Auth["credentials"]): boolean;
  authPolicyFor(method: string): {
    login?: Device | Code | { kind: "custom" | "api-key" };
    refresh?: { kind: "hook" | "none" } |
      { kind: "request"; token: Endpoint; userinfo?: { url: string }; afterRefresh?: string };
  } | undefined;
  resolveValue(value: Literal): Promise<string>;
  template(text: string, vars: { base?: string; auth?: string }): string;
  AuthStorage: { create(path: string, options: object): Promise<Auth> };
  ModelRegistry: ModelSource["ModelRegistry"];
  Settings: ConfigurationAPI["Settings"];
  cfgDisabledProviders: { get(settings: Settings): readonly string[] };
  SessionManager: { inMemory(cwd: string): object };
  createAgentSession(options: object): Promise<{ session: Session }>;
  listLogoutAccounts(auth: Auth, method: string, id: string): Promise<{ credentialId: number }[]>;
  logoutCredential(session: Session, method: string, id: number, action: "sign-out-local"): Promise<{ removed: boolean }>;
};
type Alias = { id: string; provider: string; login: string; expiresAt?: number; linked: boolean; model?: string };
export type LoginScope = { accounts: Alias[]; agent: string; workspace: string; browser?: boolean };
export type LoginJob = {
  scratch: string; port: number; method: string; account: string; action: "login" | "logout";
  current(): boolean;
};

// OAuthSelector's displayed groups and storage identities are distinct.
// A shared group label never authorizes a method for another provider.
export const loopbackHost = (host: string) => ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);

export function browserRule(sdk: SignInAPI, method: string) {
  const rule = sdk.authPolicyFor(method)?.login;
  if (rule?.kind !== "device-code" && rule?.kind !== "oauth-code") return;
  if (!sdk.getBundledModelSlice(sdk.getOAuthCredentialProvider(method)).some(model => personalModelBase(sdk, model))) return;
  if (rule?.kind === "device-code") return rule;
  if (rule?.kind === "oauth-code" && rule.state !== "none" && !rule.callback.manualOnly && !rule.callback.nativeScheme &&
      loopbackHost(rule.callback.hostname)) {
    const redirect = rule.callback.redirectUri?.value;
    if (!rule.callback.redirectUri) return rule;
    const url = redirect && URL.parse(redirect);
    if (url && url.protocol === "http:" && loopbackHost(url.hostname) && !url.username && !url.password) return rule;
  }
}

function directory(sdk: SignInAPI, rows: Alias[], disabled: Set<string>, auth?: Auth, browser = false) {
  const methods = sdk.getOAuthProviders().filter(p => sdk.isLoginListed(p, auth?.credentials)).map(p => {
    const provider = sdk.getOAuthCredentialProvider(p.id);
    const { icon, text } = sdk.defaultProviderMark(provider);
    const kind = sdk.authPolicyFor(p.id)?.login?.kind;
    const available = p.available && !disabled.has(p.id) && !disabled.has(provider);
    const accounts = kind === "device-code" ? rows.flatMap(row => {
      if (row.login !== p.id || row.provider !== provider || !row.model) return [];
      const expired = row.expiresAt !== undefined && row.expiresAt <= Date.now();
      return [{ id: row.id, state: expired ? "expired" : row.linked ? "signedIn" : "signedOut" }];
    }) : [];
    return { id: p.id, name: p.name, provider, mark: { icon, text }, kind, available, accounts, group: p.loginGroup,
      ...(browser && browserRule(sdk, p.id) ? { browser: true as const } : {}) };
  });
  const groups = new Map<string, typeof methods>();
  for (const method of methods) {
    const key = method.group ? "group:" + method.group.title : method.id;
    const group = groups.get(key) ?? [];
    group.push(method);
    groups.set(key, group);
  }
  return [...groups.values()].map(items => {
    const first = items[0]!, group = items.length > 1 ? first.group : undefined;
    items.sort((a, b) => (a.group?.order ?? 0) - (b.group?.order ?? 0));
    return { title: group?.title ?? first.name, label: group?.label ?? first.name,
      methods: items.map(({ group: _, ...item }) => item) };
  });
}

export async function deviceEndpoints(sdk: SignInAPI, method: string) {
  const rule = sdk.authPolicyFor(method)?.login;
  if (rule?.kind !== "device-code") throw Error("forbidden");
  const value = (v: Literal) => {
    if (v.hook || !v.value) throw Error("forbidden");
    return sdk.resolveValue(v);
  };
  const base = rule.baseUrl && await value(rule.baseUrl);
  return {
    device: sdk.template(await value(rule.device.url), { base }),
    token: sdk.template(await value(rule.token.url), { base }),
  };
}

// Project login forwards operation names to an anonymous local simulator.
// The SDK still owns HTTP construction, parsing, polling and identity.
async function deviceLogin(sdk: SignInAPI, auth: Auth, job: LoginJob, send: typeof fetch) {
  const { device, token } = await deviceEndpoints(sdk, job.method);
  let notified = false, sent = false;
  const identity = await auth.oauth.login(job.method, {
    signal: AbortSignal.timeout(10000),
    onAuth() { notified = true; },
    async onPrompt() { throw Error("forbidden"); },
    async fetch(input, init) {
      const request = new Request(input, init);
      if (request.method !== "POST" || request.url !== (notified ? token : device) ||
          sent && !notified || !job.current()) throw Error("forbidden");
      sent = true;
      return send("http://127.0.0.1:" + job.port + "/login", {
        method: "POST", redirect: "error", body: notified ? "token" : "device", signal: request.signal,
      });
    },
  });
  if (!notified || !sent || identity?.type !== "oauth" || identity.accessOff || identity.accountId !== job.account)
    throw Error("not_configured");
}

async function change(sdk: SignInAPI, rows: Alias[], auth: Auth, job: LoginJob, disabled: Set<string>) {
  const row = rows.find(r => r.id === job.account && r.login === job.method);
  const item = directory(sdk, rows, disabled, auth).flatMap(g => g.methods).find(m => m.id === job.method);
  const state = item?.accounts.find(a => a.id === job.account)?.state;
  if (!row?.model || job.action === "login" && !item?.available ||
      state !== (job.action === "login" ? "signedOut" : "signedIn") || !job.current())
    throw Error("forbidden");
  const { provider, login } = row;
  const cwd = job.scratch;
  const send = globalThis.fetch;
  // Also suppress discovery and prefetch paths outside the login controller.
  globalThis.fetch = Object.assign(async () => new Response(null, { status: 403 }), { preconnect() {} }) as typeof fetch;
  const settings = sdk.Settings.isolated({ "models.offline": true, "models.noJudge": true, "models.noSpotlight": true });
  const registry = new sdk.ModelRegistry(auth, join(cwd, "models.yml"),
    { ignoreLocalModelConfig: true, cacheDbPath: ":memory:", settings });
  let session: Session | undefined;
  try {
    await registry.refresh("offline");
    const model = registry.find(provider, row.model);
    if (!model) throw Error("not_configured");
    // An explicit registered model prevents cold, unauthenticated discovery.
    ({ session } = await sdk.createAgentSession({
      model, cwd, agentDir: cwd, settings, modelRegistry: registry, sessionManager: sdk.SessionManager.inMemory(cwd),
      ...isolatedSessionOptions(), deferInteractiveStartupWork: true,
    }));
    // A model may already be listed before this identity is activated.
    // Publish only the state observed after the SDK refreshed its scope.
    let applied = false;
    const current = session;
    current.setScopedModelsRefresher(async () => {
      const active = auth.oauth.accounts(provider).some(a => a.accountId === row.id);
      applied = job.action === "logout" ? !active : active &&
        current.getAvailableModels().some(m => m.id === row.model && m.provider === provider);
    });
    if (job.action === "login") {
      await deviceLogin(sdk, auth, job, send);
      await session.refreshAfterLogin(login);
      if (!applied) throw Error("not_configured");
      return { account: row.id, state: "signedIn" };
    }
    const id = auth.oauth.accounts(provider).find(a => a.accountId === row.id)?.credentialId;
    if (!id || !(await sdk.listLogoutAccounts(auth, login, session.sessionId)).some(a => a.credentialId === id) ||
        !(await sdk.logoutCredential(session, login, id, "sign-out-local")).removed || !applied)
      throw Error("not_configured");
    return { account: row.id, state: "signedOut", remote: "notRequested" };
  } finally {
    await session?.dispose();
    registry.dispose();
    globalThis.fetch = send;
  }
}

export async function signIn(sdk: SignInAPI, { accounts: rows, agent, workspace, browser }: LoginScope, job?: LoginJob) {
  const settings = await sdk.Settings.loadReadOnly({ cwd: workspace, agentDir: agent });
  const disabled = new Set(sdk.cfgDisabledProviders.get(settings));
  if (!job && !rows.some(r => r.linked)) return directory(sdk, rows, disabled, undefined, browser);
  const auth = await sdk.AuthStorage.create(":memory:", {
    copilotBillingProbe: false, usageProviderResolver: () => undefined,
    usageFetch: async () => { throw Error("unauthorized_usage"); },
  });
  try {
    const active = rows.filter(r => r.linked);
    for (const provider of new Set(active.map(a => a.provider)))
      await addAccounts(auth, provider, active.filter(r => r.provider === provider));
    return job ? await change(sdk, rows, auth, job, disabled) : directory(sdk, rows, disabled, auth);
  } finally { auth.close(); }
}
