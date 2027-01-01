import { type AccountStore } from "./accounts.ts";
import { secureModelBase, type Model, type ModelSource } from "./model.ts";
import type { AccountPolicyConfig, ConfigurationAPI, Settings } from "./configuration.ts";

type Registration = { id: string; name: string; available: boolean; loginGroup?: {
  title: string; label: string; order: number;
} };
export type Literal = { value?: string; hook?: string };
type Endpoint = { url: Literal };
type AuthStep = { baseUrl?: Literal; token: Endpoint; userinfo?: { url: string }; afterExchange?: string };
type Device = AuthStep & { kind: "device-code"; device: Endpoint };
type KeyLogin = { kind: "api-key"; authUrl?: string; validate?: { url?: string; baseUrl?: string } };
export type LoginPrompt = { message: string; secret?: boolean; placeholder?: string; allowEmpty?: boolean };
type Code = AuthStep & {
  kind: "oauth-code"; authorizeUrl: Literal; authUrl?: Literal; pkce: boolean; pasteKey?: { validateUrl: string }; state: "hex" | "uuid" | "none";
  callback: { hostname: string; redirectUri?: Literal; manualOnly: boolean; nativeScheme: boolean };
};
export type OAuthToken = { access: string; refresh: string; expires: number; scope?: string };
export type RefreshReason = "auth-recovery" | "usage-probe";
export type LoginCredential = ({ type: "oauth" } & OAuthToken) | { type: "api_key"; key: string };
type PersistedCredential = { id: number; credential: LoginCredential };
export type SignInStore = {
  upsertAuthCredential(provider: string, credential: LoginCredential): Promise<PersistedCredential[]>;
};
export type Auth = AccountStore & {
  credentials: {
    has(provider: string): boolean;
    reload(): Promise<void>;
    removeById(provider: string, credentialId: number): Promise<boolean>;
  };
  oauth: {
    login(method: string, options: {
    onAuth(info: { url: string; instructions?: string }): void; onPrompt(prompt: LoginPrompt): Promise<string>; signal: AbortSignal;
    onManualCodeInput?(signal?: AbortSignal): Promise<string>;
    fetch(input: Request | URL | string, init?: RequestInit): Promise<Response>;
    }): Promise<{ type: string; accountId?: string; accessOff?: boolean } | undefined>;
  };
};
export type SignInAPI = {
  setTransports(options: { file: false; console: false }): void;
  getOAuthProviders(): Registration[];
  isPublicGitHubHost(host: string): boolean;
  normalizeDomain(input: string): string | null;
  getGitHubCopilotBaseUrl(domain?: string): string;
  getOAuthCredentialProvider(method: string): string;
  getBundledModelSlice(provider: string): readonly Model[];
  formatModelString(model: { provider: string; id: string }): string;
  defaultProviderMark(provider: string): { icon: string; text: string };
  isLoginListed(provider: Registration, credentials?: Auth["credentials"]): boolean;
  authPolicyFor(method: string): {
    result?: "api-key";
    login?: Device | Code | KeyLogin | { kind: "custom"; hook: string };
    refresh?: { kind: "hook" | "none" } |
      { kind: "request"; token: Endpoint; userinfo?: { url: string }; afterRefresh?: string };
  } | undefined;
  resolveValue(value: Literal): Promise<string>;
  template(text: string, vars: { base?: string; auth?: string }): string;
  AuthStorage: { new (store: SignInStore, options: object): Auth; create(path: string, options: object): Promise<Auth> };
  SqliteAuthCredentialStore: { open: (path: string) => Promise<SignInStore> };
  providerAccessOff(provider: string, scope?: string): boolean;
  resolveCredentialIdentityKey(provider: string, credential: LoginCredential): string | null;
  refreshProviderOAuthToken(provider: string, credential: OAuthToken, signal?: AbortSignal, reason?: RefreshReason):
    Promise<OAuthToken>;
  loadEffectiveAuthAccountPolicyConfig(scope: { settings: Settings }): Promise<AccountPolicyConfig>;
  ModelRegistry: ModelSource["ModelRegistry"];
  Settings: ConfigurationAPI["Settings"];
  cfgDisabledProviders: { get(settings: Settings): readonly string[] };
};
export type LoginScope = { agent: string; workspace: string; oauthDatabase?: string };

// OAuthSelector's displayed groups and storage identities are distinct.
// A shared group label never authorizes a method for another provider.
export const loopbackHost = (host: string) => ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);

export function browserRule(sdk: SignInAPI, method: string) {
  const rule = sdk.authPolicyFor(method)?.login;
  if (rule?.kind !== "device-code" && rule?.kind !== "oauth-code") return;
  if (!sdk.getBundledModelSlice(sdk.getOAuthCredentialProvider(method)).some(model => secureModelBase(model))) return;
  if (rule?.kind === "device-code") return rule;
  if (rule?.kind === "oauth-code" && (rule.state !== "none" || rule.pkce) && !rule.callback.manualOnly && !rule.callback.nativeScheme &&
      loopbackHost(rule.callback.hostname)) {
    const redirect = rule.callback.redirectUri?.value;
    if (!rule.callback.redirectUri) return rule;
    const url = redirect && URL.parse(redirect);
    if (url && url.protocol === "http:" && loopbackHost(url.hostname) && !url.username && !url.password) return rule;
  }
}

export function copilotLogin(sdk: Pick<SignInAPI, "authPolicyFor">, method: string) {
  const login = sdk.authPolicyFor(method)?.login;
  return login?.kind === "custom" && login.hook === "github-copilot";
}

function directory(sdk: SignInAPI, disabled: Set<string>, auth?: Auth) {
  const methods = sdk.getOAuthProviders().filter(p => sdk.isLoginListed(p, auth?.credentials)).map(p => {
    const provider = sdk.getOAuthCredentialProvider(p.id);
    const { icon, text } = sdk.defaultProviderMark(provider);
    const policy = sdk.authPolicyFor(p.id);
    const kind = policy?.login?.kind;
    const available = p.available && !disabled.has(p.id) && !disabled.has(provider);
    const permitsBrowser = !!browserRule(sdk, p.id);
    const interactive = kind === "api-key" || copilotLogin(sdk, p.id);
    const accounts = (permitsBrowser || interactive) && auth
      ? auth.credentials.list(provider).map(row => ({ id: String(row.id), state: "signedIn" }))
      : [];
    return { id: p.id, name: p.name, provider, mark: { icon, text }, kind, available, accounts, group: p.loginGroup,
      ...(permitsBrowser ? { browser: true as const } : {}), ...(interactive ? { interactive: true as const } : {}) };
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

export async function signIn(sdk: SignInAPI, { agent, workspace, oauthDatabase }: LoginScope) {
  const settings = await sdk.Settings.loadReadOnly({ cwd: workspace, agentDir: agent });
  const disabled = new Set(sdk.cfgDisabledProviders.get(settings));
  if (!oauthDatabase) return directory(sdk, disabled);
  const auth = await sdk.AuthStorage.create(oauthDatabase, {
    copilotBillingProbe: false, usageProviderResolver: () => undefined,
    usageFetch: async () => { throw Error("unauthorized_usage"); },
  });
  try {
    await auth.credentials.reload();
    return directory(sdk, disabled, auth);
  } finally { auth.close(); }
}
