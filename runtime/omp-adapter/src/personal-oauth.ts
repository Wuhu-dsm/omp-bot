import { AsyncLocalStorage } from "node:async_hooks";
import { join } from "node:path";
import { browserRule, copilotLogin, type Literal, type SignInAPI, type SignInStore, type OAuthToken, type RefreshReason, type LoginPrompt } from "./sign-in.ts";
import { secureModelBase } from "./model.ts";

export type OAuthGrant = { method: string; interactive?: boolean };
type BrowserChallenge = { url: string; instructions?: string };
type Store = { database: string; agent: string; workspace: string; openCredentials(): Promise<SignInStore> };

const rejectUsage = async () => { throw Error("unauthorized_usage"); };
const options = { copilotBillingProbe: false, usageProviderResolver: () => undefined, usageFetch: rejectUsage };
const samePath = (a: URL, b: URL) => a.origin === b.origin && a.pathname === b.pathname;
const refreshScope = new AsyncLocalStorage<typeof fetch>();
let unscopedFetch: typeof fetch | undefined;

function https(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port) throw Error("forbidden");
  return url;
}

function registryFor(sdk: SignInAPI, auth: Awaited<ReturnType<SignInAPI["AuthStorage"]["create"]>>, agent: string) {
  const settings = sdk.Settings.isolated({ "models.offline": true, "models.noJudge": true, "models.noSpotlight": true });
  return new sdk.ModelRegistry(auth, join(agent, "models.json"), {
    ignoreLocalModelConfig: true, cacheDbPath: ":memory:", settings,
  });
}

async function modelOrigins(sdk: SignInAPI, owner: string, agent: string) {
  const auth = await sdk.AuthStorage.create(":memory:", options);
  const registry = registryFor(sdk, auth, agent);
  try {
    await registry.refresh("offline");
    return registry.getAll().flatMap(model => {
      const base = model.provider === owner && secureModelBase(model);
      return base ? [base.origin] : [];
    });
  } finally { registry.dispose(); auth.close(); }
}

// Copilot's SDK hook asks for the Enterprise host before it makes device
// requests. Keep the hook in charge of discovery and request contents.
function copilotRoute(sdk: SignInAPI, owner: string) {
  const publicApi = new URL(sdk.getGitHubCopilotBaseUrl());
  const publicSuffix = publicApi.hostname.slice(publicApi.hostname.indexOf("."));
  let domain: string | undefined;
  function approved(url: URL) {
    return sdk.isPublicGitHubHost(url.hostname) || url.hostname === domain ||
      url.origin === sdk.getGitHubCopilotBaseUrl(domain) || url.hostname.endsWith(publicSuffix);
  }
  return {
    owner,
    input(value: string) { domain = sdk.normalizeDomain(value) ?? undefined; },
    permitsBrowser: approved,
    transport: (send: typeof fetch) => Object.assign(async (input: Request | URL | string, init?: RequestInit) => {
      const request = new Request(input, init);
      if (!approved(https(request.url))) throw Error("forbidden");
      return send(new Request(request, { redirect: "error" }));
    }, { preconnect() {} }) as typeof fetch,
  };
}

async function route(sdk: SignInAPI, { method, interactive }: OAuthGrant, agent: string, phase: "login" | "refresh") {
  const owner = sdk.getOAuthCredentialProvider(method);
  const policy = sdk.authPolicyFor(method);
  if (copilotLogin(sdk, method) && (interactive || phase === "refresh")) return copilotRoute(sdk, owner);
  if (phase === "login" && interactive && policy?.login?.kind === "api-key") {
    const { authUrl, validate } = policy.login;
    const page = authUrl ? https(authUrl) : undefined;
    const probe = validate?.url ? https(validate.url) : undefined;
    const base = validate?.baseUrl ? https(validate.baseUrl) : undefined;
    return {
      owner,
      permitsBrowser: (url: URL) => !!page && samePath(url, page),
      transport: (send: typeof fetch) => Object.assign(async (input: Request | URL | string, init?: RequestInit) => {
        const request = new Request(input, init), url = https(request.url);
        if (!(probe && samePath(url, probe) || base && url.origin === base.origin &&
              url.pathname.startsWith(base.pathname.replace(/\/$/u, "") + "/"))) throw Error("forbidden");
        return send(new Request(request, { redirect: "error" }));
      }, { preconnect() {} }) as typeof fetch,
    };
  }
  const rule = phase === "login" ? browserRule(sdk, method) : policy?.login;
  if (rule?.kind !== "device-code" && rule?.kind !== "oauth-code") throw Error("forbidden");
  const value = async (field?: Literal) => {
    if (!field) return;
    if (field.hook || !field.value) throw Error("forbidden");
    return sdk.resolveValue(field);
  };
  const base = await value(rule.baseUrl);
  const auth = rule.kind === "oauth-code" ? await value(rule.authUrl) : undefined;
  const vars = { base: base?.replace(/\/+$/, ""), auth: auth?.replace(/\/+$/, "") };
  const fromRule = (text: string) => https(sdk.template(text, vars));
  const entry = fromRule((await value(rule.kind === "device-code" ? rule.device.url : rule.authorizeUrl))!);
  const token = rule.token.url.hook ? undefined : fromRule((await value(rule.token.url))!);
  const refresh = policy?.refresh;
  const renewal = refresh?.kind === "request" ? refresh : undefined;
  const exchange = phase === "refresh" && renewal && !renewal.token.url.hook
    ? fromRule((await value(renewal.token.url))!) : token;
  const identity = [rule.userinfo?.url, phase === "refresh" ? renewal?.userinfo?.url : undefined,
    phase === "login" && rule.kind === "oauth-code" ? rule.pasteKey?.validateUrl : undefined]
    .flatMap(text => text ? [fromRule(text)] : []);
  // The device response can name the same authority's web sign-in origin.
  // Allow its apex and www host without guessing a supplier-specific mapping.
  const deviceAuthority = (url: URL, authority: URL) => {
    if (url.origin === authority.origin) return true;
    const parent = authority.hostname.split(".").slice(1);
    const apex = parent.join(".");
    return parent.length >= 2 && (url.hostname === apex || url.hostname === "www." + apex);
  };
  const hook = phase === "login" ? rule.afterExchange : renewal?.afterRefresh;
  const extraOrigins = hook ? await modelOrigins(sdk, owner, agent) : [];
  const hookOrigins = new Set([entry.origin, token?.origin, exchange?.origin, ...extraOrigins]);
  return {
    owner,
    permitsBrowser(url: URL) {
      return samePath(url, entry) || rule.kind === "device-code" &&
        (deviceAuthority(url, entry) || extraOrigins.some(origin => deviceAuthority(url, new URL(origin))));
    },
    transport(send: typeof fetch) {
      let exchanged = false;
      return Object.assign(async (input: Request | URL | string, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = https(request.url);
        const device = phase === "login" && rule.kind === "device-code" && samePath(url, entry);
        const authorized = request.method === "POST" && (exchange ? samePath(url, exchange) : url.origin === entry.origin);
        const lookup = identity.some(endpoint => samePath(url, endpoint)) ||
          !exchange && url.origin === entry.origin && url.pathname.includes("/.well-known/");
        // Some locked SDK hooks enrich or mint credentials after a successful token exchange.
        const afterExchange = hook && exchanged && hookOrigins.has(url.origin);
        if (!(request.method === "POST" && (device || authorized || afterExchange) ||
              request.method === "GET" && (lookup || afterExchange)))
          throw Error("forbidden");
        const response = await send(new Request(request, { redirect: "error" }));
        if (authorized && !device && response.ok) exchanged = true;
        return response;
      }, { preconnect() {} }) as typeof fetch;
    },
  };
}

// Keep SDK-owned lease, account ranking and refresh semantics. The scoped
// transport only constrains the SDK's provider request and blocks redirects.
export function guardedOAuthRefresh(sdk: SignInAPI, agent: string) {
  return {
    refreshOAuthCredentialMints: true,
    async refreshOAuthCredential(provider: string, _id: number, credential: OAuthToken, signal?: AbortSignal,
      reason?: RefreshReason) {
      const { transport } = await route(sdk, { method: provider }, agent, "refresh");
      if (!unscopedFetch) {
        const send = unscopedFetch = globalThis.fetch;
        globalThis.fetch = Object.assign(async (input: Request | URL | string, init?: RequestInit) =>
          (refreshScope.getStore() ?? send)(input, init), { preconnect() {} }) as typeof fetch;
      }
      return refreshScope.run(transport(unscopedFetch), () =>
        sdk.refreshProviderOAuthToken(provider, credential, signal, reason));
    },
  };
}

type SignInOperation = {
  action: "login" | "logout"; signal: AbortSignal; credentialId?: number;
  show(challenge: BrowserChallenge): void;
  permit(): Promise<void>;
  ask?(prompt: LoginPrompt, signal: AbortSignal): Promise<string>;
};

export async function changeOAuthAccount(sdk: SignInAPI, grant: OAuthGrant, store: Store,
  { action, signal, show, permit, credentialId, ask }: SignInOperation) {
  const provider = sdk.getOAuthCredentialProvider(grant.method);
  if (action === "logout") {
    const auth = await sdk.AuthStorage.create(store.database, options);
    try {
      await auth.credentials.reload();
      if (!credentialId || !auth.credentials.list(provider).some(row => row.id === credentialId))
        throw Error("not_configured");
      await permit();
      signal.throwIfAborted();
      if (!await auth.credentials.removeById(provider, credentialId)) throw Error("not_configured");
      return { method: grant.method, provider, credentialId };
    } finally { auth.close(); }
  }

  const settings = await sdk.Settings.loadReadOnly({ cwd: store.agent, agentDir: store.agent });
  const disabled = sdk.cfgDisabledProviders.get(settings);
  if (disabled.includes(grant.method) || disabled.includes(provider) ||
      !sdk.getOAuthProviders().some(method => method.id === grant.method && method.available))
    throw Error("forbidden");
  const dispatch = await route(sdk, grant, store.agent, "login");
  const { permitsBrowser, transport } = dispatch;
  const config = await sdk.loadEffectiveAuthAccountPolicyConfig({ settings: settings.grantAuthority() });
  const database = await store.openCredentials();
  const policy = sdk.authPolicyFor(grant.method);
  const keyLogin = policy?.login?.kind === "api-key" || policy?.result === "api-key";
  let shown = false, responded = false, writing = false;
  let enrolled: number | undefined;
  // Intercept only the SDK's store commit so window ownership is rechecked
  // after the browser round-trip. The SDK handles insert, replacement and peers.
  const upsert: SignInStore["upsertAuthCredential"] = async (owner, credential) => {
    if (owner !== provider || !(shown || responded) || writing ||
        credential.type === "oauth" && sdk.providerAccessOff(owner, credential.scope)) throw Error("forbidden");
    writing = true;
    await permit();
    signal.throwIfAborted();
    const stored = await database.upsertAuthCredential(owner, credential);
    const key = sdk.resolveCredentialIdentityKey(owner, credential);
    const matches = stored.filter(row => credential.type === "api_key"
      ? row.credential.type === "api_key" && row.credential.key === credential.key
      : row.credential.type === "oauth" && (key === null ? row.credential.access === credential.access :
        sdk.resolveCredentialIdentityKey(owner, row.credential) === key));
    if (matches.length === 1) enrolled = matches[0]!.id;
    return stored;
  };
  const scopedStore = new Proxy(database, {
    get(target, key) {
      if (key === "upsertAuthCredential") return upsert;
      if (key === "replaceAuthCredentials") return () => { throw Error("forbidden"); };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const auth = new sdk.AuthStorage(scopedStore, { ...config, ...options });
  try {
    await auth.credentials.reload();
    const send = globalThis.fetch;
    const scoped = transport(send);
    globalThis.fetch = scoped;
    try {
      const identity = await auth.oauth.login(grant.method, {
        signal,
        onAuth({ url, instructions }) {
          if (shown || !permitsBrowser(https(url)) || url.length > 2048 || /[\u0000-\u0020\u007f]/u.test(url) ||
              instructions !== undefined && (instructions.length > 240 || /[\u0000-\u001f\u007f]/u.test(instructions)))
            throw Error("forbidden");
          signal.throwIfAborted();
          shown = true;
          show({ url, instructions });
        },
        onPrompt: prompt => reply({ ...prompt, secret: keyLogin || prompt.secret === true }, signal),
        onManualCodeInput: (pending = signal) => ask ? reply({
          message: "若浏览器授权后未自动返回，请粘贴回调地址或授权码。",
          secret: true,
        }, pending) : new Promise<never>((_, reject) => {
          pending.throwIfAborted();
          pending.addEventListener("abort", () => reject(pending.reason), { once: true });
        }),
        fetch: scoped,
      });
      if (!identity || identity.accessOff || enrolled === undefined)
        throw Error("not_configured");
      return { method: grant.method, provider, credentialId: enrolled };

      async function reply(prompt: LoginPrompt, pending: AbortSignal) {
        if (!ask) throw Error("forbidden");
        const value = await ask(prompt, pending);
        signal.throwIfAborted();
        if ("input" in dispatch && typeof dispatch.input === "function") dispatch.input(value);
        responded = true;
        return value;
      }
    } finally { globalThis.fetch = send; }
  } finally { auth.close(); }
}
