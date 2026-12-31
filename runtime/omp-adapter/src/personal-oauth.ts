import { AsyncLocalStorage } from "node:async_hooks";
import { dirname, join } from "node:path";
import { browserRule, type Literal, type SignInAPI } from "./sign-in.ts";
import { personalModelBase, secureModelBase } from "./model.ts";

export type OAuthGrant = { method: string; provider?: string; model?: string };
export type BrowserChallenge = { url: string; instructions?: string };
type Store = { database: string; agent: string; workspace: string };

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
  return new sdk.ModelRegistry(auth, join(agent, "models.yml"), {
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

async function route(sdk: SignInAPI, { method, provider }: OAuthGrant, phase: "login" | "refresh", agent: string) {
  const owner = sdk.getOAuthCredentialProvider(method);
  const rule = browserRule(sdk, method);
  if (!rule || provider !== undefined && owner !== provider) throw Error("forbidden");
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
  const refresh = sdk.authPolicyFor(method)?.refresh;
  const renew = refresh?.kind === "request" && !refresh.token.url.hook ?
    fromRule((await value(refresh.token.url))!) : undefined;
  const identity = [rule.userinfo?.url, refresh?.kind === "request" ? refresh.userinfo?.url : undefined]
    .flatMap(text => text ? [fromRule(text)] : []);
  // The device response can name the same authority's web sign-in origin.
  // Allow its apex and www host without guessing a supplier-specific mapping.
  const deviceAuthority = (url: URL, authority: URL) => {
    if (url.origin === authority.origin) return true;
    const parent = authority.hostname.split(".").slice(1);
    const apex = parent.join(".");
    return parent.length >= 2 && (url.hostname === apex || url.hostname === "www." + apex);
  };
  const hook = phase === "login" ? rule.afterExchange : refresh?.kind === "request" && refresh.afterRefresh;
  const extraOrigins = hook ? await modelOrigins(sdk, owner, agent) : [];
  const exchange = phase === "login" ? token : renew ?? token;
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

export async function changeOAuthAccount(sdk: SignInAPI, grant: OAuthGrant, store: Store, action: "login" | "logout",
  signal: AbortSignal, show: (challenge: BrowserChallenge) => void) {
  const { owner, permitsBrowser, transport } = await route(sdk, grant, "login", store.agent);
  const auth = await sdk.AuthStorage.create(store.database, options);
  let enrolled: number | undefined;
  try {
    await auth.credentials.reload();
    const accounts = auth.oauth.accounts(owner);
    if (action === "logout") {
      if (accounts.length !== 1 || !await auth.credentials.removeById(owner, accounts[0]!.credentialId))
        throw Error("not_configured");
      return { method: grant.method, provider: owner };
    }
    const settings = await sdk.Settings.loadReadOnly({ cwd: store.agent, agentDir: store.agent });
    const disabled = sdk.cfgDisabledProviders.get(settings);
    if (accounts.length || disabled.includes(grant.method) || disabled.includes(owner) ||
        !sdk.getOAuthProviders().some(method => method.id === grant.method && method.available))
      throw Error("forbidden");
    const send = globalThis.fetch;
    const scoped = transport(send);
    let shown = false;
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
        async onPrompt() { throw Error("forbidden"); },
        // SDK providers can offer paste input in parallel with their loopback listener.
        // Leave that input pending until the SDK settles the browser-only flow.
        onManualCodeInput: (pending = signal) => new Promise<never>((_, reject) => {
          pending.throwIfAborted();
          pending.addEventListener("abort", () => reject(pending.reason), { once: true });
        }),
        fetch: scoped,
      });
      const records = auth.oauth.accounts(owner);
      if (!shown || identity?.type !== "oauth" || identity.accessOff || records.length !== 1)
        throw Error("not_configured");
      enrolled = records[0]!.credentialId;
    } finally { globalThis.fetch = send; }
  } finally { auth.close(); }

  // Reload in a new storage instance before making this identity routable.
  signal.throwIfAborted();
  const reopened = await sdk.AuthStorage.create(store.database, options);
  const registry = registryFor(sdk, reopened, store.agent);
  try {
    await reopened.credentials.reload();
    const recovered = reopened.oauth.accounts(owner);
    await registry.refresh("offline");
    if (recovered.length !== 1 || recovered[0]!.credentialId !== enrolled ||
        !registry.getAvailableForProviders(new Set([owner])).some(model => model.provider === owner && personalModelBase(sdk, model) &&
          (!grant.model || sdk.formatModelString(model) === grant.model)))
      throw Error("not_configured");
    signal.throwIfAborted();
    return { method: grant.method, provider: owner };
  } finally { registry.dispose(); reopened.close(); }
}

export async function oauthKeyResolver(sdk: SignInAPI, grant: OAuthGrant, database: string) {
  const { owner, transport } = await route(sdk, grant, "refresh", dirname(database));
  if (!unscopedFetch) {
    const send = unscopedFetch = globalThis.fetch;
    // SDK credential refresh uses global fetch in this private Runner.
    globalThis.fetch = Object.assign(async (input: Request | URL | string, init?: RequestInit) =>
      (refreshScope.getStore() ?? send)(input, init), { preconnect() {} }) as typeof fetch;
  }
  const send = unscopedFetch;
  return () => refreshScope.run(transport(send), async () => {
    const auth = await sdk.AuthStorage.create(database, options);
    try {
      await auth.credentials.reload();
      const accounts = auth.oauth.accounts(owner);
      if (accounts.length !== 1) throw Error("not_configured");
      const access = await auth.oauth.accessById(owner, accounts[0]!.credentialId, { signal: AbortSignal.timeout(9000) });
      if (!access?.ok || !access.apiKey) throw Error("not_configured");
      return access.apiKey;
    } finally { auth.close(); }
  });
}
