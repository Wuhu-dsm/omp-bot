import { prompt, type Mode, type QueueAgent, type Steering } from "./delivery.ts";
import type { Prediction } from "./suggestion.ts";
import type { Settings } from "./configuration.ts";
import type { PromptChip } from "./prompt-chips.ts";
import { localPost, mainRequest } from "./project-network.ts";
import type { AccountStore } from "./accounts.ts";

export type ProviderGrant = {
  id: string; endpoint: string; models: string[]; label?: string; auxiliary?: boolean;
};
export type ModelTarget = { providers: ProviderGrant[] } & (
  { port: number; project?: boolean; personal?: never } |
  { personal: string | true; key(model: Model): string | Promise<string>; oauthDatabase?(): string | undefined; modelConfig?(): string | undefined;
    port?: never; project?: never }
);
export type PromptImage = { type: "image"; data: string; mimeType: string };
export type Model = {
  name: string; contextWindow: number; input?: string[]; supportsTools?: boolean;
  maxTokens?: number; int?: number; tps?: number;
  cost?: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
  provider: string; id: string; baseUrl: string; api?: string;
  thinking?: { unverified?: boolean; dialectUnverified?: boolean };
};
export type ChatTransports = { isResponsesFamilyApi(api?: string): boolean };
type StreamOptions = {
  maxHttpAttempts?: number;
  preferWebsockets?: boolean;
  apiKey?: string;
  signal?: AbortSignal;
  onPayload?: (payload: unknown, model?: Model, signal?: AbortSignal) => unknown;
  onProviderRetry?: (retry: { reason?: string; status?: number; delayMs?: number }) => void;
  fetch?: (input: Request | URL | string, init?: RequestInit) => Promise<Response>;
};
export type ModelSource = {
  AuthStorage: { create(path: string, options: object): Promise<AccountStore> };
  ModelRegistry: new (
    auth: object,
    file: string,
    options?: { ignoreLocalModelConfig: boolean; cacheDbPath: string; settings?: Settings },
  ) => {
    dispose(): void;
    readonly authStorage: AccountStore;
    getApiKeyWithCredentialForProvider(provider: string, sessionId: string,
      options: { baseUrl: string; modelId: string; signal: AbortSignal }):
      Promise<{ credentialId?: number; apiKey?: string } | undefined>;
    getProviderBaseUrl(provider: string): string | undefined;
    getAvailableForProviders(providers: ReadonlySet<string>): Model[];
    getAvailable(): Model[];
    hasCommandBackedApiKey(provider: string): boolean;
    hasConcreteAuth(provider: string): boolean;
    getAll(): Model[];
    find(provider: string, id: string): Model | undefined;
    refresh(strategy: "offline"): Promise<void>;
    createStartupModelCacheHydrator(): (providers?: ReadonlySet<string>) => Promise<void>;
  };
};
export type ProtectedSession = {
  agent: QueueAgent & {
    streamFn(model: Model, context: unknown, options?: StreamOptions): unknown;
  };
  prepareConversationRequest(model: Model, context: unknown, options: StreamOptions): {
    context: unknown; options: StreamOptions;
  };
  registerNamedSecret(id: string, value: string, options: { ephemeral: true }): Promise<unknown>;
  prompt?(text: string, options: { throwOnDrop: true; runCommands: boolean; expandPromptTemplates: boolean;
    images?: PromptImage[] }): Promise<boolean>;
};

export function bindProvider(session: Pick<ProtectedSession, "agent">, project: (context: unknown) => unknown,
  secure?: (dispatch: ProtectedSession["agent"]["streamFn"]) => ProtectedSession["agent"]["streamFn"]) {
  const { agent } = session;
  const dispatch = secure ? secure(agent.streamFn) : agent.streamFn;
  agent.streamFn = (model, context, options) => dispatch(model, project(context), options);
}

type PredictionAccess = {
  key: string;
  options(model: Model, options: StreamOptions): StreamOptions;
};

// runEphemeralTurn has its own transport, independent of agent.streamFn and
// getApiKey. The runner serializes this one request with all main dispatches.
export function bindPrediction(session: ProtectedSession, project: (context: unknown) => unknown,
  authorize?: () => PredictionAccess | Promise<PredictionAccess>) {
  return async (run: () => Promise<Prediction>) => {
    const access = await authorize?.();
    if (access) await session.registerNamedSecret("provider-key", access.key, { ephemeral: true });
    const prepare = session.prepareConversationRequest;
    session.prepareConversationRequest = (model, context, options) => {
      const next = prepare.call(session, model, context, options);
      return { context: project(next.context), options: access?.options(model, next.options) ?? next.options };
    };
    try {
      const result = await run();
      if (access && result.text?.includes(access.key)) return { usage: result.usage };
      return result;
    } finally {
      session.prepareConversationRequest = prepare;
    }
  };
}

export function secureModelBase(model: Pick<Model, "baseUrl">, configured = false) {
  const url = URL.parse(model.baseUrl);
  if (!url || url.username || url.password || url.search || url.hash) return;
  if (url.protocol === "https:" && (configured || !url.port) ||
      configured && url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return url;
}

export function personalChatApi(sdk: ChatTransports, api?: string) {
  return api === "openai-completions" || api === "anthropic-messages" || sdk.isResponsesFamilyApi(api) ||
    api === "openrouter" || api === "google-generative-ai" || api === "devin-agent";
}

export function personalModelBase(sdk: ChatTransports, model: Model, configured = false) {
  if (personalChatApi(sdk, model.api)) return secureModelBase(model, configured);
}

type DispatchCredential = { key: string; baseUrl?: string; redaction?: string };

export function privateChat(model: Model, endpoint: string | undefined, keyForDispatch: () => Promise<DispatchCredential>,
  configured = false) {
  const registered = endpoint === undefined ? secureModelBase(model, configured) : undefined;
  if (endpoint === undefined && !registered) throw Error("not_configured");
  const handshake = model.api === "devin-agent";
  const probing = configured && (model.thinking?.unverified || model.thinking?.dialectUnverified);
  function allowsRoute(url: URL, base?: URL) {
    if (endpoint) return url.href === endpoint;
    if (!base || url.username || url.password || url.origin !== base.origin) return false;
    const path = base.pathname.replace(/\/+$/, "");
    return url.pathname === path || url.pathname.startsWith(path + "/");
  }

  function assertDispatchModel(request: Model) {
    if (request.provider !== model.provider || request.id !== model.id || request.api !== model.api ||
        request.baseUrl !== model.baseUrl) throw Error("unexpected_model");
  }

  function guarded(options: StreamOptions | undefined, gate: AbortController, take: () => DispatchCredential | undefined): StreamOptions {
    let access: DispatchCredential | undefined;
    let base = registered;
    let negotiated = false;
    let inference = !probing;
    let dispatched = false;
    const steps = new Set<string>();
    return {
      ...options,
      maxHttpAttempts: 1,
      preferWebsockets: false,
      signal: options?.signal ? AbortSignal.any([options.signal, gate.signal]) : gate.signal,
      // SDK thinking probes provide their own onPayload callback. The regular
      // request uses this callback and consumes the inference grant.
      onPayload: probing ? (payload, request, signal) => {
        inference = true;
        return options?.onPayload?.(payload, request, signal);
      } : options?.onPayload,
      onProviderRetry(retry) {
        delete retry.reason;
        gate.abort();
      },
      async fetch(input, init) {
        const url = new URL(input instanceof Request ? input.url : input);
        const method = init?.method ?? (input instanceof Request ? input.method : "");
        if (!access) {
          access = take();
          if (access?.baseUrl) base = secureModelBase({ baseUrl: access.baseUrl }, configured);
        }
        // The SDK may use an endpoint delegated by Devin's authenticated
        // handshake. Only the SDK's own fetch within this dispatch can use it.
        const permitted = allowsRoute(url, base) || handshake && negotiated && !configured &&
          url.protocol === "https:" && !url.username && !url.password && !url.port;
        const repeated = handshake ? steps.has(url.href) : inference && dispatched;
        if (gate.signal.aborted || !access || !permitted || method.toUpperCase() !== "POST" ||
            repeated) {
          gate.abort();
          throw Error("unexpected_dispatch");
        }
        if (handshake) steps.add(url.href);
        if (inference) dispatched = true;
        const response = await (options?.fetch ?? fetch)(input, { ...init, redirect: "error" });
        if (handshake && steps.size === 1 && response.ok) negotiated = true;
        return response;
      },
    };
  }

  let key: DispatchCredential | undefined;
  let rearm: (() => DispatchCredential | undefined) | undefined;
  return {
    async prediction(): Promise<PredictionAccess> {
      const credential = await keyForDispatch();
      const gate = new AbortController();
      let available = true;
      return {
        key: credential.redaction ?? credential.key,
        options(request, options) {
          assertDispatchModel(request);
          return guarded({ ...options, apiKey: credential.key }, gate, () => {
            const permitted = available;
            available = false;
            return permitted ? credential : undefined;
          });
        },
      };
    },
    bind(session: ProtectedSession, project: (context: unknown) => unknown) {
      const { agent } = session;
      const gate = new AbortController();
      bindProvider(session, project, dispatch => (request, context, options) => {
        assertDispatchModel(request);
        return dispatch(request, context, guarded(options, gate, () => {
          const granted = key ?? rearm?.(context);
          key = undefined;
          return granted;
        }));
      });
      return async (text: string, cancelled: () => boolean, steering: Steering, images?: PromptImage[], mode?: Mode,
        chips?: PromptChip[]) => {
        if (images && !model.input?.includes("image")) throw Error("expected_vision_model");
        const token = await keyForDispatch();
        await session.registerNamedSecret("provider-key", token.redaction ?? token.key, { ephemeral: true });
        if (cancelled()) return "cancelled" as const;
        key = token;
        rearm = () => !cancelled() && !gate.signal.aborted ? token : undefined;
        try {
          await prompt(agent, steering, text, images, mode, chips);
          if (gate.signal.aborted) throw Error("unexpected_dispatch");
        } finally {
          rearm = undefined;
          key = undefined;
        }
      };
    },
    options: {
      assertDispatchModel,
      getApiKey(request: Model) {
        assertDispatchModel(request);
        const allowed = key ?? rearm?.();
        if (!allowed) throw Error("missing_credential");
        return allowed.key;
      },
      deferInteractiveStartupWork: true,
      disableModelFallback: true,
      disableServerSideFallback: true,
    },
  };
}

// A project never gets a personal key. Retain the pinned provider's request
// conversion, then construct a fresh credential-free POST on this domain's port.
export function projectTransport(selected: Model, url: string, port: number, enabled: () => boolean, alternates: readonly string[] = [],
  retry = false) {
  const route = { source: url, endpoint: "http://127.0.0.1:" + port + "/v1/" + url.split("/").at(-1), enabled };
  const providerRetry = retry && !alternates.length;
  let serving = selected.id, remaining = [...alternates];
  let onlyRateLimits = true;
  let rejected = false, switched = false, blocked = false, recovery = false, sideEffects = false, invalidInput = false;
  function assertDispatchModel(model: Model) {
    if (model.provider !== selected.provider || model.id !== selected.id && !alternates.includes(model.id) || model.baseUrl !== selected.baseUrl ||
        !enabled()) throw Error("unexpected_model");
  }
  return {
    route,
    begin() {
      onlyRateLimits = true;
      serving = selected.id;
      remaining = [...alternates];
      rejected = switched = blocked = recovery = sideEffects = invalidInput = false;
    },
    restrictFallbacks(accepts: (id: string) => boolean) { remaining = remaining.filter(accepts); },
    get switched() { return switched; },
    get rejected() { return rejected; },
    receive(event: { type: string; message?: { role: string; stopReason?: string } }) {
      if (event.type === "tool_execution_start") sideEffects = true;
      // A fitted context is a new request. Never use a compaction event
      // to unfreeze a lost response, an interrupted write or a rate limit.
      if (event.type === "auto_compaction_end" && invalidInput && !sideEffects) blocked = false;
      if (event.type === "message_end" && event.message?.role === "assistant" &&
          ["error", "aborted"].includes(event.message.stopReason ?? "") && !rejected) blocked = true;
    },
    side(model: Model, options: StreamOptions): StreamOptions {
      assertDispatchModel(model);
      const gate = new AbortController();
      return {
        ...options, maxHttpAttempts: 1, signal: options.signal ? AbortSignal.any([options.signal, gate.signal]) : gate.signal,
        onProviderRetry(retry) { delete retry.reason; gate.abort(); },
        async fetch(input, init) {
          const req = new Request(input, init);
          if (req.url !== url || req.method !== "POST" || gate.signal.aborted || !enabled()) {
            gate.abort();
            throw Error("unexpected_dispatch");
          }
          return localPost(route, req.body, req.signal);
        },
      };
    },
    options: {
      assertDispatchModel,
      deferInteractiveStartupWork: true, disableModelFallback: !alternates.length, disableServerSideFallback: true,
    },
    secure(dispatch: ProtectedSession["agent"]["streamFn"]): ProtectedSession["agent"]["streamFn"] {
      return (model, context, options) => {
        assertDispatchModel(model);
        const gate = new AbortController();
        let sent = false;
        return dispatch(model, context, {
          ...options, maxHttpAttempts: providerRetry ? 2 : 1,
          signal: options?.signal ? AbortSignal.any([options.signal, gate.signal]) : gate.signal,
          onProviderRetry(attempt) {
            delete attempt.reason;
            if (providerRetry && rejected && !recovery && attempt.status === 429 &&
                attempt.delayMs !== undefined && attempt.delayMs <= 2000) sent = false;
            else gate.abort();
          },
          async fetch(input, init) {
            const req = new Request(input, init);
            if (req.url !== url || req.method !== "POST" || sent || gate.signal.aborted || !enabled() ||
                blocked || rejected && (!retry || (providerRetry ? recovery : !remaining.includes(model.id))) ||
                !rejected && model.id !== serving) {
              gate.abort();
              throw Error("unexpected_dispatch");
            }
            sent = true;
            if (rejected) {
              recovery = true;
              if (!providerRetry) remaining.splice(remaining.indexOf(model.id), 1);
            }
            serving = model.id;
            switched = serving !== selected.id;
            rejected = false;
            invalidInput = false;
            mainRequest();
            try {
              const response = await localPost(route, req.body, req.signal);
              // A steering continuation can be rate-limited after an earlier
              // successful reply, even when no tool has ever run.
              rejected = onlyRateLimits && !sideEffects && response.status === 429;
              onlyRateLimits = rejected;
              invalidInput = response.status === 400;
              // A provider may normalize away maxHttpAttempts. The HTTP layer
              // must still respect the session's no-retry decision.
              // Session recovery still sees the actual failure and headers.
              if (!response.ok && !(providerRetry && rejected && !recovery)) {
                const headers = new Headers(response.headers);
                headers.set("x-should-retry", "false");
                return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
              }
              return response;
            } catch (error) {
              blocked = true;
              throw error;
            }
          },
        });
      };
    },
  };
}
