import { prompt, type Mode, type QueueAgent, type Steering } from "./delivery.ts";
import type { PromptChip } from "./prompt-chips.ts";
import { join } from "node:path";

export type ModelTarget = { port: number } | { kimiKey: () => string; kimiPro?: true };
export type PromptImage = { type: "image"; data: string; mimeType: string };
type Model = { input?: string[]; provider: string; id: string; baseUrl: string };
type StreamOptions = {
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
  registerNamedSecret(id: string, value: string, options: { ephemeral: true }): Promise<unknown>;
};

export function bindProvider(session: ProtectedSession, project: (context: unknown) => unknown,
  secure?: (dispatch: ProtectedSession["agent"]["streamFn"]) => ProtectedSession["agent"]["streamFn"]) {
  const { agent } = session;
  const dispatch = secure ? secure(agent.streamFn) : agent.streamFn;
  agent.streamFn = (model, context, options) => dispatch(model, project(context), options);
}

export async function selectModel(sdk: ModelSource, agent: string, target: ModelTarget) {
  const file = join(agent, "models.yml");
  if ("port" in target) {
    const auth = await sdk.AuthStorage.create(join(agent, "validation-auth.db"));
    const modelRegistry = new sdk.ModelRegistry(auth, file);
    const model = modelRegistry.find("validation", "loopback");
    if (!model || model.baseUrl !== "http://127.0.0.1:" + target.port + "/v1") throw Error("expected_loopback");
    return { modelRegistry, model };
  }

  const baseUrl = "https://api.kimi.com/coding/v1";
  const auth = await sdk.AuthStorage.create(":memory:");
  const modelRegistry = new sdk.ModelRegistry(auth, file, { ignoreLocalModelConfig: true, cacheDbPath: ":memory:" });
  const id = target.kimiPro ? "k3.1-pro" : "k3.2-flash";
  const model = modelRegistry.find("kimi-code", id);
  function assertDispatchModel(request?: Model): asserts request is Model {
    if (request?.provider !== "kimi-code" || request.id !== id ||
        request.baseUrl !== baseUrl) throw Error("unexpected_model");
  }
  assertDispatchModel(model);

  const chat = () => {
    let key: string | undefined;
    let rearm: ((context?: unknown) => string | undefined) | undefined;
    return {
      bind(session: ProtectedSession, project: (context: unknown) => unknown) {
        const { agent } = session;
        // Kimi's Anthropic transport retries independently of the session's retry setting.
        const gate = new AbortController();
        bindProvider(session, project, dispatch => (model, context, options) => dispatch(model, context, {
          ...options,
          signal: options?.signal ? AbortSignal.any([options.signal, gate.signal]) : gate.signal,
          onProviderRetry(retry) {
            // SDK stores this raw error separately from the redacted transcript.
            delete retry.reason;
            gate.abort();
          },
          async fetch(input, init) {
            const url = new URL(input instanceof Request ? input.url : input);
            if (!(key ?? rearm?.(context)) || url.origin + url.pathname !== baseUrl + "/messages") {
              gate.abort();
              throw Error("unexpected_dispatch");
            }
            key = undefined;
            return (options?.fetch ?? fetch)(input, { ...init, redirect: "error" });
          },
        }));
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
