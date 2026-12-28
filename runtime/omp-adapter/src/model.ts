import { join } from "node:path";

export type ModelTarget = { port: number } | { kimiKey: () => string };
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
  agent: {
    prompt(text: string, images?: PromptImage[]): Promise<void>;
    streamFn(model: Model, context: unknown, options?: StreamOptions): unknown;
  };
  registerNamedSecret(id: string, value: string, options: { ephemeral: true }): Promise<unknown>;
};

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
  const model = modelRegistry.find("kimi-code", "k3.2-flash");
  function assertDispatchModel(request?: Model): asserts request is Model {
    if (request?.provider !== "kimi-code" || request.id !== "k3.2-flash" ||
        request.baseUrl !== baseUrl) throw Error("unexpected_model");
  }
  assertDispatchModel(model);

  const chat = () => {
    let key: string | undefined;
    return {
      bind(session: ProtectedSession) {
        const { agent } = session;
        const dispatch = agent.streamFn;
        // Kimi's Anthropic transport retries independently of the session's retry setting.
        const gate = new AbortController();
        agent.streamFn = (model, context, options) => dispatch(model, context, {
          ...options,
          signal: options?.signal ? AbortSignal.any([options.signal, gate.signal]) : gate.signal,
          onProviderRetry(retry) {
            // SDK stores this raw error separately from the redacted transcript.
            delete retry.reason;
            gate.abort();
          },
          async fetch(input, init) {
            const url = new URL(input instanceof Request ? input.url : input);
            if (!key || url.origin + url.pathname !== baseUrl + "/messages") {
              gate.abort();
              throw Error("unexpected_dispatch");
            }
            key = undefined;
            return (options?.fetch ?? fetch)(input, { ...init, redirect: "error" });
          },
        });
        return async (text: string, cancelled: () => boolean, images?: PromptImage[]) => {
          if (images && !model.input?.includes("image")) throw Error("expected_vision_model");
          const token = target.kimiKey();
          await session.registerNamedSecret("provider-key", token, { ephemeral: true });
          if (cancelled()) return "cancelled" as const;
          key = token;
          try {
            // AgentSession.prompt expands @files and @s: references even with all tools and commands off.
            await agent.prompt(text, images);
            if (gate.signal.aborted) throw Error("unexpected_dispatch");
          } finally {
            key = undefined;
          }
        };
      },
      options: {
        assertDispatchModel,
        getApiKey(request: Model) {
          assertDispatchModel(request);
          if (!key) throw Error("missing_credential");
          return key;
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
