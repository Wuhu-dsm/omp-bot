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
  { personal: string | true; key(model: Model): string | Promise<string>; oauthProvider?(): string | undefined;
    port?: never; project?: never }
);
export type PromptImage = { type: "image"; data: string; mimeType: string };
export type Model = {
  name: string; contextWindow: number; input?: string[]; supportsTools?: boolean;
  maxTokens?: number; int?: number; tps?: number;
  cost?: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
  provider: string; id: string; baseUrl: string; api?: string;
};
export type ChatTransports = { isResponsesFamilyApi(api?: string): boolean };
type StreamOptions = {
  maxHttpAttempts?: number;
  preferWebsockets?: boolean;
  apiKey?: string;
  signal?: AbortSignal;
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
    getAvailableForProviders(providers: ReadonlySet<string>): Model[];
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

export function secureModelBase(model: Model) {
  const url = URL.parse(model.baseUrl);
  if (url?.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash && !url.port) return url;
}

// The personal Runner grants one guarded inference POST per dispatch. SDK
// agent protocols such as Devin require separate authenticated handshake calls.
export function personalModelBase(sdk: ChatTransports, model: Model) {
  if (model.api === "openai-completions" || model.api === "anthropic-messages" || sdk.isResponsesFamilyApi(model.api))
    return secureModelBase(model);
}

export function privateChat(model: Model, endpoint: string | undefined, keyForDispatch: () => string | Promise<string>) {
  const base = endpoint === undefined ? secureModelBase(model) : undefined;
  if (endpoint === undefined && !base) throw Error("not_configured");
  const path = base?.pathname.replace(/\/+$/, "");
  const allowsRoute = (url: URL) => endpoint ? url.href === endpoint :
    !!base && !url.username && !url.password && url.origin === base.origin &&
      (url.pathname === path || url.pathname.startsWith(path + "/"));

  function assertDispatchModel(request: Model) {
    if (request.provider !== model.provider || request.id !== model.id || request.api !== model.api ||
        request.baseUrl !== model.baseUrl) throw Error("unexpected_model");
  }

  // Provider transports may retry independently of session settings.
  function guarded(options: StreamOptions | undefined, gate: AbortController, take: () => boolean): StreamOptions {
    return {
      ...options,
      preferWebsockets: false,
      signal: options?.signal ? AbortSignal.any([options.signal, gate.signal]) : gate.signal,
      onProviderRetry(retry) {
        // SDK stores this raw error separately from the redacted transcript.
        delete retry.reason;
        gate.abort();
      },
      async fetch(input, init) {
        const url = new URL(input instanceof Request ? input.url : input);
        const method = init?.method ?? (input instanceof Request ? input.method : "");
        if (gate.signal.aborted || !allowsRoute(url) || method !== "POST" || !take()) {
          gate.abort();
          throw Error("unexpected_dispatch");
        }
        return (options?.fetch ?? fetch)(input, { ...init, redirect: "error" });
      },
    };
  }

  let key: string | undefined;
  let rearm: ((context?: unknown) => string | undefined) | undefined;
  return {
    async prediction(): Promise<PredictionAccess> {
      const token = await keyForDispatch();
      const gate = new AbortController();
      let available = true;
      return {
        key: token,
        options(request, options) {
          assertDispatchModel(request);
          return guarded({ ...options, apiKey: token }, gate, () => {
            const permitted = available;
            available = false;
            return permitted;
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
          const granted = !!(key ?? rearm?.(context));
          key = undefined;
          return granted;
        }));
      });
      return async (text: string, cancelled: () => boolean, steering: Steering, images?: PromptImage[], mode?: Mode,
        chips?: PromptChip[]) => {
        if (images && !model.input?.includes("image")) throw Error("expected_vision_model");
        const token = await keyForDispatch();
        await session.registerNamedSecret("provider-key", token, { ephemeral: true });
        if (cancelled()) return "cancelled" as const;
        key = token;
        rearm = context => !cancelled() && !gate.signal.aborted &&
          (context ? steering.consume() : steering.authorized) ? token : undefined;
        try {
          // AgentSession.prompt expands @files and @s: references even with all tools and commands off.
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
        return allowed;
      },
      deferInteractiveStartupWork: true,
      disableModelFallback: true,
      disableServerSideFallback: true,
      systemPrompt: [],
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
