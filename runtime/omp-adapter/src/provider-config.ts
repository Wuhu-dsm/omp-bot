import { JSONC } from "bun";
import { secureModelBase, personalChatApi, type ChatTransports } from "./model.ts";

type ModelEntry = { id: string; name?: string };
type ProviderEntry = { baseUrl?: string; api?: string; type?: string; apiKey?: string; auth?: string; models?: ModelEntry[] };
type Configuration = { providers?: Record<string, ProviderEntry> };
type Schema = { properties?: Record<string, Schema>; additionalProperties?: Schema; enum?: string[] };
type Document = {
  errors: readonly unknown[];
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  setIn(path: string[], value: unknown): void;
  deleteIn(path: string[]): boolean;
  toString(): string;
};
export type ProviderChange = { action: "delete"; id: string } | {
  action: "add" | "edit"; id: string; baseUrl: string; api?: string; apiKey?: string | null; models: ModelEntry[];
};
export type ProviderConfigAPI = ChatTransports & {
  ModelsConfigFile: {
    schema: { toJsonSchema(options: { unrepresentable: "ignore" }): Schema };
    relocate(path: string): { tryLoad(): { status: "ok"; value: Configuration } | { status: "error" | "not-found" } };
  };
  parseDocument?: (source: string) => Document;
  resolveProviderApi(config: ProviderEntry): string | undefined;
  formatModelString(model: { provider: string; id: string }): string;
  writeFileAtomicallySync(path: string, content: string): void;
  setTransports(options: { file: false; console: false }): void;
};

function load(api: ProviderConfigAPI, path: string): Configuration {
  const result = api.ModelsConfigFile.relocate(path).tryLoad();
  if (result.status === "error") throw Error("invalid_query");
  return result.status === "ok" ? result.value : {};
}

export function providerConfiguration(api: ProviderConfigAPI, path: string) {
  const apiSchema = api.ModelsConfigFile.schema.toJsonSchema({ unrepresentable: "ignore" });
  const options = apiSchema.properties?.providers?.additionalProperties?.properties?.api?.enum;
  if (!options) throw Error("unavailable");
  const items = Object.entries(load(api, path).providers ?? {}).map(([id, row]) => ({
    id, api: api.resolveProviderApi(row),
    baseUrl: row.baseUrl && secureModelBase({ baseUrl: row.baseUrl }, true) ? row.baseUrl : undefined,
    hasKey: !!row.apiKey, anonymous: row.auth === "none",
    models: (row.models ?? []).map(({ id, name }) => ({ id, name })),
  }));
  return { apis: options.filter(value => personalChatApi(api, value)), items };
}

export async function editProviderConfiguration(api: ProviderConfigAPI, parse: NonNullable<ProviderConfigAPI["parseDocument"]>,
  source: string, staged: string, change: ProviderChange) {
  const saved = load(api, source).providers ?? {};
  const previous = Object.hasOwn(saved, change.id) ? saved[change.id] : undefined;
  const file = Bun.file(source);
  const content = await file.exists() ? await file.text() : "";
  const json = source.endsWith(".json");
  const data: Configuration | undefined = json ? (content ? JSONC.parse(content) as Configuration : {}) : undefined;
  const document = !json ? parse(content) : undefined;
  if (document?.errors.length) throw Error("invalid_query");
  const key = ["providers", change.id];
  if (change.action === "delete") {
    if (!previous) throw Error("invalid_query");
    if (data?.providers) delete data.providers[change.id];
    document?.deleteIn(key);
  } else {
    if (!!previous !== (change.action === "edit") ||
        !secureModelBase({ baseUrl: change.baseUrl }, true) ||
        new Set(change.models.map(model => model.id)).size !== change.models.length)
      throw Error("invalid_query");
    const models = change.models.map(model => ({
      ...previous?.models?.find(row => row.id === model.id), id: model.id, name: model.name,
    }));
    const fields = { baseUrl: change.baseUrl, ...(change.api !== undefined && { api: change.api }), models };
    const credentials = change.apiKey === undefined ? {} :
      change.apiKey === null ? { auth: "none" } : { auth: "apiKey", apiKey: change.apiKey };
    const row = { ...fields, ...credentials };
    if (data) {
      const rows = data.providers ??= {};
      const existing = Object.hasOwn(rows, change.id) ? rows[change.id] : undefined;
      const next = { ...existing, ...row };
      if (change.apiKey === null) delete next.apiKey;
      Object.defineProperty(rows, change.id, { value: next, enumerable: true, configurable: true, writable: true });
    }
    if (document) {
      if (document.get("providers") == null) document.set("providers", {});
      for (const [field, value] of Object.entries(row)) document.setIn([...key, field], value);
      if (change.apiKey === null) document.deleteIn([...key, "apiKey"]);
    }
  }
  api.writeFileAtomicallySync(staged, document ? document.toString() : JSON.stringify(data, null, 2) + "\n");
  const configured = load(api, staged);
  if (change.action === "delete") return [];
  const row = configured.providers?.[change.id];
  if (!row || row.models?.length !== change.models.length) throw Error("invalid_query");
  return change.models.map(model => api.formatModelString({ provider: change.id, id: model.id }));
}
