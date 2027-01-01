import type { Settings } from "./configuration.ts";
import type { AccountStore } from "./accounts.ts";

export type PromptImage = { type: "image"; data: string; mimeType: string };
export type Model = {
  name: string; contextWindow: number; input?: string[]; supportsTools?: boolean;
  maxTokens?: number; int?: number; tps?: number;
  cost?: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
  provider: string; id: string; baseUrl: string; api?: string;
  thinking?: { unverified?: boolean; dialectUnverified?: boolean };
};
export type ModelSource = {
  AuthStorage: { create(path: string, options: object): Promise<AccountStore> };
  ModelRegistry: new (
    auth: object,
    file: string,
    options?: { ignoreLocalModelConfig?: boolean; cacheDbPath: string; settings?: Settings },
  ) => {
    dispose(): void;
    readonly authStorage: AccountStore;
    getProviderBaseUrl(provider: string): string | undefined;
    getAvailable(): Model[];
    hasCommandBackedApiKey(provider: string): boolean;
    hasConcreteAuth(provider: string): boolean;
    getAll(): Model[];
    find(provider: string, id: string): Model | undefined;
    refresh(strategy: "offline"): Promise<void>;
  };
};
export function secureModelBase(model: Pick<Model, "baseUrl">, configured = false) {
  const url = URL.parse(model.baseUrl);
  if (!url || url.username || url.password || url.search || url.hash) return;
  if (url.protocol === "https:" && (configured || !url.port) ||
      configured && url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return url;
}
