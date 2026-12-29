import { prompt, type Mode, type QueueAgent, type Steering } from "./delivery.ts";
import type { Prediction } from "./suggestion.ts";
import type { PromptChip } from "./prompt-chips.ts";
import { join } from "node:path";

export type ModelTarget = { port: number } | { kimiKey: () => string; kimiPro?: true };
export type PromptImage = { type: "image"; data: string; mimeType: string };
type Model = { name: string; input?: string[]; provider: string; id: string; baseUrl: string };
type StreamOptions = {
  apiKey?: string;
  signal?: AbortSignal;
  onProviderRetry?: (retry: { reason?: string }) => void;
  fetch?: (input: Request | URL | string, init?: RequestInit) => Promise<Response>;
};
export type ModelSource = {
  AuthStorage: { create(path: string): Promise<object> };
  ModelRegistry: new (
    auth: object,
    file: string,
    options?: { ignoreLocalModelConfig: boolean; cacheDbPath: string },
  ) => { find(provider: string, id: string): Model | undefined };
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

export function bindProvider(session: ProtectedSession, project: (context: unknown) => unknown,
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
  authorize?: () => PredictionAccess) {
  return async (run: () => Promise<Prediction>) => {
    const access = authorize?.();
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

export type RegistryTarget = { port: number } | { kimiPro?: true };
export async function registeredModel(sdk: ModelSource, agent: string, target: RegistryTarget, readOnly = false) {
  const file = join(agent, "models.yml");
  const local = "port" in target;
  const auth = await sdk.AuthStorage.create(local && !readOnly ? join(agent, "validation-auth.db") : ":memory:");
  const modelRegistry = new sdk.ModelRegistry(auth, file, local && !readOnly ? undefined :
    { ignoreLocalModelConfig: !local, cacheDbPath: ":memory:" });
  const provider = local ? "validation" : "kimi-code";
  const id = local ? "loopback" : target.kimiPro ? "k3.1-pro" : "k3.2-flash";
  const model = modelRegistry.find(provider, id);
  if (model?.provider !== provider || model.id !== id) throw Error(local ? "expected_loopback" : "unexpected_model");
  return { modelRegistry, model };
}

export async function selectModel(sdk: ModelSource, agent: string, target: ModelTarget) {
  const { modelRegistry, model } = await registeredModel(sdk, agent, target);
  if ("port" in target) {
    if (model.baseUrl !== "http://127.0.0.1:" + target.port + "/v1") throw Error("expected_loopback");
    return { modelRegistry, model };
  }

  const baseUrl = "https://api.kimi.com/coding/v1";
  const { provider, id } = model;
  function assertDispatchModel(request?: Model): asserts request is Model {
    if (request?.provider !== provider || request.id !== id ||
        request.baseUrl !== baseUrl) throw Error("unexpected_model");
  }
  assertDispatchModel(model);

  // The Anthropic transport can retry independently of the session's retry setting.
  function guarded(options: StreamOptions | undefined, gate: AbortController, take: () => boolean): StreamOptions {
    return {
      ...options,
      signal: options?.signal ? AbortSignal.any([options.signal, gate.signal]) : gate.signal,
      onProviderRetry(retry) {
        // SDK stores this raw error separately from the redacted transcript.
        delete retry.reason;
        gate.abort();
      },
      async fetch(input, init) {
        const url = new URL(input instanceof Request ? input.url : input);
        if (gate.signal.aborted || url.href !== baseUrl + "/messages" || !take()) {
          gate.abort();
          throw Error("unexpected_dispatch");
        }
        return (options?.fetch ?? fetch)(input, { ...init, redirect: "error" });
      },
    };
  }

  const chat = () => {
    let key: string | undefined;
    let rearm: ((context?: unknown) => string | undefined) | undefined;
    return {
      prediction(): PredictionAccess {
        const token = target.kimiKey();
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
        bindProvider(session, project, dispatch => (model, context, options) => dispatch(model, context,
          guarded(options, gate, () => {
            const granted = !!(key ?? rearm?.(context));
            key = undefined;
            return granted;
          })));
        return async (text: string, cancelled: () => boolean, steering: Steering, images?: PromptImage[], mode?: Mode,
          chips?: PromptChip[]) => {
          if (images && !model.input?.includes("image")) throw Error("expected_vision_model");
          const token = target.kimiKey();
          await session.registerNamedSecret("provider-key", token, { ephemeral: true });
          if (cancelled()) return "cancelled" as const;
          key = token;
          rearm = context => !cancelled() && !gate.signal.aborted &&
            (context ? steering.consume(context) : steering.authorized) ? token : undefined;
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
        thinkingLevel: "low",
        systemPrompt: [],
      },
    };
  };
  return { modelRegistry, model, chat };
}
