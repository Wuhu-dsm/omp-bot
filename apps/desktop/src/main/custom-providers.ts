/** 主进程管理 <agentDir>/models.yml 的供应商配置，绝不向渲染进程下发真实密钥。 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import type { ModelSummary } from '@omp-bot/protocol';
import type {
  DiscoveredProviderModel,
  FetchProviderModelsInput,
  ProviderApiFormat,
  ProviderModelConfig,
  ProviderModelOverride,
  ProviderSummary,
  SaveProviderInput,
} from '../shared/desktop';

const VALID_APIS = new Set<ProviderApiFormat>(['openai-responses', 'openai-completions', 'anthropic-messages']);

interface RawModelEntry {
  /** 模型标识。 */ id?: unknown;
  /** 展示名称。 */ name?: unknown;
  /** 是否支持思考。 */ reasoning?: unknown;
  /** 接口格式。 */ api?: unknown;
  /** 模型用途。 */ kind?: unknown;
  /** 上下文窗口。 */ contextWindow?: unknown;
}

interface RawProviderEntry {
  /** 默认接口格式。 */ api?: unknown;
  /** 基础地址。 */ baseUrl?: unknown;
  /** 密钥（仅主进程可见）。 */ apiKey?: unknown;
  /** 动态发现配置。 */ discovery?: unknown;
  /** 静态模型列表。 */ models?: unknown;
  /** 模型覆盖项。 */ modelOverrides?: unknown;
  /** 保留其余未在表单暴露的高级字段。 */ [key: string]: unknown;
}

function readModelsDoc(agentDir: string): Record<string, unknown> {
  const file = join(agentDir, 'models.yml');
  if (!existsSync(file)) return {};
  const parsed = parse(readFileSync(file, 'utf8'));
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
}

function rawProviders(doc: Record<string, unknown>): Record<string, RawProviderEntry> {
  const providers = doc.providers;
  if (!providers || typeof providers !== 'object' || Array.isArray(providers)) return {};
  return providers as Record<string, RawProviderEntry>;
}

function maskApiKey(apiKey: unknown): { hasApiKey: boolean; apiKeyHint?: string } {
  if (typeof apiKey !== 'string' || !apiKey.trim()) return { hasApiKey: false };
  const trimmed = apiKey.trim();
  if (trimmed.length <= 8) return { hasApiKey: true, apiKeyHint: '••••' };
  return { hasApiKey: true, apiKeyHint: `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}` };
}

function normalizeApi(value: unknown): ProviderApiFormat | undefined {
  return typeof value === 'string' && VALID_APIS.has(value as ProviderApiFormat) ? (value as ProviderApiFormat) : undefined;
}

const loadBuiltin = createRequire(import.meta.url);
function openReadOnlyDb(file: string): { prepare(sql: string): { get(...args: unknown[]): unknown }; close(): void } | undefined {
  if (!existsSync(file)) return undefined;
  if ('bun' in process.versions) {
    const { Database } = loadBuiltin('bun:sqlite') as { Database: new (p: string, o: { readonly: boolean }) => any };
    return new Database(file, { readonly: true });
  }
  const { DatabaseSync } = loadBuiltin('node:sqlite') as { DatabaseSync: new (p: string, o: { readOnly: boolean }) => any };
  return new DatabaseSync(file, { readOnly: true });
}

function readCachedModels(agentDir: string, providerIds: string[]): Map<string, ModelSummary[]> {
  const result = new Map<string, ModelSummary[]>();
  if (providerIds.length === 0) return result;
  const db = openReadOnlyDb(join(agentDir, 'models.db'));
  if (!db) return result;
  try {
    const stmt = db.prepare(
      `SELECT models FROM model_cache WHERE provider_id = ? OR instr(provider_id, ? || ':') = 1 ORDER BY updated_at DESC LIMIT 1`,
    );
    for (const provider of providerIds) {
      const row = stmt.get(provider, provider) as { models?: string } | undefined;
      if (!row?.models) continue;
      const items = JSON.parse(String(row.models)) as RawModelEntry[];
      const list: ModelSummary[] = [];
      for (const m of items) {
        if (typeof m.id !== 'string' || !m.id || m.kind === 'image' || m.api === 'openai-images') continue;
        list.push({
          provider,
          id: m.id,
          name: typeof m.name === 'string' && m.name ? m.name : m.id,
          reasoning: Boolean(m.reasoning),
          contextWindow: typeof m.contextWindow === 'number' ? m.contextWindow : 0,
          efforts: [],
          speeds: [],
        });
      }
      result.set(provider, list);
    }
  } finally {
    db.close();
  }
  return result;
}

/** 列出当前所有已配置供应商的脱敏摘要。 */
export function listProviders(agentDir: string): ProviderSummary[] {
  const doc = readModelsDoc(agentDir);
  const providers = rawProviders(doc);
  const ids = Object.keys(providers);
  const cachedMap = readCachedModels(agentDir, ids);
  return ids.map((id) => {
    const raw = providers[id] ?? {};
    const { hasApiKey, apiKeyHint } = maskApiKey(raw.apiKey);
    const models: ProviderModelConfig[] = Array.isArray(raw.models)
      ? (raw.models as RawModelEntry[])
          .filter((m) => typeof m?.id === 'string' && m.id.trim())
          .map((m) => ({
            id: String(m.id),
            ...(typeof m.name === 'string' && m.name ? { name: m.name } : {}),
            reasoning: Boolean(m.reasoning),
            ...(normalizeApi(m.api) ? { api: normalizeApi(m.api) } : {}),
            ...(typeof m.contextWindow === 'number' && m.contextWindow > 0 ? { contextWindow: m.contextWindow } : {}),
          }))
      : [];
    const modelOverrides: Record<string, ProviderModelOverride> = {};
    if (raw.modelOverrides && typeof raw.modelOverrides === 'object' && !Array.isArray(raw.modelOverrides)) {
      for (const [modelId, entry] of Object.entries(raw.modelOverrides as Record<string, RawModelEntry>)) {
        if (!entry || typeof entry !== 'object') continue;
        const clean: ProviderModelOverride = {};
        if (typeof entry.name === 'string' && entry.name) clean.name = entry.name;
        const api = normalizeApi(entry.api);
        if (api) clean.api = api;
        if (typeof entry.reasoning === 'boolean') clean.reasoning = entry.reasoning;
        if (typeof entry.contextWindow === 'number' && entry.contextWindow > 0) clean.contextWindow = entry.contextWindow;
        if (Object.keys(clean).length > 0) modelOverrides[modelId] = clean;
      }
    }
    return {
      id,
      ...(typeof raw.api === 'string' ? { api: raw.api } : {}),
      ...(typeof raw.baseUrl === 'string' ? { baseUrl: raw.baseUrl } : {}),
      hasApiKey,
      ...(apiKeyHint ? { apiKeyHint } : {}),
      hasDiscovery: Boolean(raw.discovery),
      models,
      modelOverrides,
      cachedModels: cachedMap.get(id) ?? [],
    };
  });
}

function assertValidUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error('请填写 Base URL');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Base URL 格式无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Base URL 仅支持 http 或 https 协议');
  }
  return trimmed.replace(/\/+$/, '');
}

/** 新增或更新供应商配置并持久化到 models.yml，保留未在表单编辑的原有字段。 */
export async function saveProvider(agentDir: string, input: SaveProviderInput): Promise<ProviderSummary[]> {
  const id = input.id.trim();
  if (!id || !/^[a-zA-Z0-9._-]+$/.test(id)) {
    throw new Error('供应商标识仅支持字母、数字、点、下划线和连字符');
  }
  if (!VALID_APIS.has(input.api)) throw new Error(`不支持的接口格式：${input.api}`);
  const baseUrl = assertValidUrl(input.baseUrl);
  const doc = readModelsDoc(agentDir);
  const providers = { ...rawProviders(doc) };
  const sourceId = input.originalId?.trim();
  if (sourceId && sourceId !== id && Object.hasOwn(providers, id)) {
    throw new Error(`供应商「${id}」已存在`);
  }
  const existing: RawProviderEntry = { ...(sourceId ? providers[sourceId] : providers[id]) };
  if (sourceId && sourceId !== id) delete providers[sourceId];

  const next: RawProviderEntry = { ...existing, api: input.api, baseUrl };
  if (input.clearApiKey) {
    delete next.apiKey;
  } else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
    next.apiKey = input.apiKey.trim();
  }

  const seenModels = new Set<string>();
  const cleanModels: RawModelEntry[] = [];
  for (const model of input.models) {
    const modelId = model.id.trim();
    if (!modelId) continue;
    if (seenModels.has(modelId)) throw new Error(`模型标识重复：${modelId}`);
    seenModels.add(modelId);
    const entry: RawModelEntry = { id: modelId, reasoning: Boolean(model.reasoning) };
    if (model.name?.trim()) entry.name = model.name.trim();
    if (model.api && VALID_APIS.has(model.api)) entry.api = model.api;
    if (typeof model.contextWindow === 'number' && model.contextWindow > 0) entry.contextWindow = model.contextWindow;
    cleanModels.push(entry);
  }
  if (cleanModels.length > 0) next.models = cleanModels;
  else if (next.discovery) delete next.models;
  else next.models = [];

  if (input.modelOverrides) {
    const existingOverrides =
      existing.modelOverrides && typeof existing.modelOverrides === 'object' && !Array.isArray(existing.modelOverrides)
        ? (existing.modelOverrides as Record<string, Record<string, unknown>>)
        : {};
    const mergedOverrides: Record<string, Record<string, unknown>> = {};
    for (const [modelId, override] of Object.entries(input.modelOverrides)) {
      const clean: Record<string, unknown> = { ...(existingOverrides[modelId] ?? {}) };
      if (override.name?.trim()) clean.name = override.name.trim();
      else delete clean.name;
      if (override.api && VALID_APIS.has(override.api)) clean.api = override.api;
      else delete clean.api;
      if (typeof override.reasoning === 'boolean') clean.reasoning = override.reasoning;
      else delete clean.reasoning;
      if (typeof override.contextWindow === 'number' && override.contextWindow > 0) clean.contextWindow = override.contextWindow;
      else delete clean.contextWindow;
      if (Object.keys(clean).length > 0) mergedOverrides[modelId] = clean;
    }
    if (Object.keys(mergedOverrides).length > 0) next.modelOverrides = mergedOverrides;
    else delete next.modelOverrides;
  }

  providers[id] = next;
  await mkdir(agentDir, { recursive: true });
  await writeFile(join(agentDir, 'models.yml'), stringify({ ...doc, providers }), 'utf8');
  return listProviders(agentDir);
}

/** 从 models.yml 删除指定供应商。 */
export async function removeProvider(agentDir: string, id: string): Promise<ProviderSummary[]> {
  const target = id.trim();
  const doc = readModelsDoc(agentDir);
  const providers = { ...rawProviders(doc) };
  if (!Object.hasOwn(providers, target)) throw new Error(`未找到供应商：${target}`);
  delete providers[target];
  await mkdir(agentDir, { recursive: true });
  await writeFile(join(agentDir, 'models.yml'), stringify({ ...doc, providers }), 'utf8');
  return listProviders(agentDir);
}

function buildModelsEndpoints(baseUrl: string, api: ProviderApiFormat): string[] {
  const clean = assertValidUrl(baseUrl);
  const parsed = new URL(clean);
  const path = parsed.pathname.replace(/\/+$/, '');
  if (api === 'anthropic-messages') {
    return path.endsWith('/v1') ? [`${clean}/models`] : [`${clean}/v1/models`, `${clean}/models`];
  }
  return path === '' ? [`${clean}/v1/models`, `${clean}/models`] : [`${clean}/models`];
}

/** 请求上游 /models 接口拉取可用模型列表。 */
export async function fetchProviderModels(
  agentDir: string,
  input: FetchProviderModelsInput,
  fetchImpl: typeof fetch = fetch,
): Promise<DiscoveredProviderModel[]> {
  if (!VALID_APIS.has(input.api)) throw new Error(`不支持的接口格式：${input.api}`);
  let apiKey = input.apiKey?.trim();
  if (!apiKey && input.providerId) {
    const existing = rawProviders(readModelsDoc(agentDir))[input.providerId.trim()];
    if (typeof existing?.apiKey === 'string') apiKey = existing.apiKey.trim();
  }
  const headers: Record<string, string> = { accept: 'application/json' };
  if (input.api === 'anthropic-messages') {
    headers['anthropic-version'] = '2023-06-01';
    if (apiKey) headers['x-api-key'] = apiKey;
  } else if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }

  const endpoints = buildModelsEndpoints(input.baseUrl, input.api);
  let lastError = '无法获取模型列表';
  for (let i = 0; i < endpoints.length; i++) {
    const url = endpoints[i]!;
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(15_000) });
    if (response.status === 404 && i < endpoints.length - 1) continue;
    if (!response.ok) {
      lastError = `拉取模型失败（HTTP ${response.status}）`;
      throw new Error(lastError);
    }
    const payload = (await response.json()) as { data?: unknown; models?: unknown } | unknown[];
    const rows = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload?.models)
          ? payload.models
          : null;
    if (!rows) throw new Error('上游返回的模型列表格式不受支持');
    const models: DiscoveredProviderModel[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const item = row as Record<string, unknown>;
      const id = typeof item.id === 'string' ? item.id.trim() : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const name =
        typeof item.display_name === 'string' && item.display_name.trim()
          ? item.display_name.trim()
          : typeof item.name === 'string' && item.name.trim()
            ? item.name.trim()
            : id;
      const contextWindow =
        typeof item.context_window === 'number' && item.context_window > 0
          ? item.context_window
          : typeof item.contextWindow === 'number' && item.contextWindow > 0
            ? item.contextWindow
            : undefined;
      models.push({
        id,
        name,
        ...(contextWindow ? { contextWindow } : {}),
        reasoning: typeof item.reasoning === 'boolean' ? item.reasoning : true,
      });
    }
    return models;
  }
  throw new Error(lastError);
}
