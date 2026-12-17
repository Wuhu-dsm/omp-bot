import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { parse } from 'yaml';
import { fetchProviderModels, listProviders, removeProvider, saveProvider } from './custom-providers';

const dirs: string[] = [];

function makeAgentDir() {
  const dir = mkdtempSync(join(tmpdir(), 'omp-providers-test-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) {
    try { rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
});

describe('providers config', () => {
  test('masks apiKey and preserves existing discovery fields on update', async () => {
    const dir = makeAgentDir();
    writeFileSync(
      join(dir, 'models.yml'),
      [
        'providers:',
        '  workbuddy:',
        '    api: openai-completions',
        '    baseUrl: http://127.0.0.1:7863/v1',
        '    apiKey: wb-secret-12345678',
        '    discovery:',
        '      type: openai-models-list',
        '    headers:',
        '      x-custom: keep-me',
      ].join('\n'),
      'utf8',
    );
    const db = new Database(join(dir, 'models.db'));
    db.exec('CREATE TABLE model_cache (provider_id TEXT, models TEXT, updated_at INTEGER)');
    db.prepare('INSERT INTO model_cache (provider_id, models, updated_at) VALUES (?, ?, ?)').run(
      'workbuddy',
      JSON.stringify([{ id: 'cn:DeepSeek-v4.1-flash', name: 'cn:DeepSeek-v4.1-flash', reasoning: false, contextWindow: 64000 }]),
      1000,
    );
    db.close();

    const listed = listProviders(dir);
    expect(listed).toHaveLength(1);
    expect(listed[0]!.hasApiKey).toBe(true);
    expect(listed[0]!.apiKeyHint).toBe('wb-s••••5678');
    expect(JSON.stringify(listed)).not.toContain('wb-secret-12345678');
    expect(listed[0]!.cachedModels.map((m) => m.id)).toEqual(['cn:DeepSeek-v4.1-flash']);

    const updated = await saveProvider(dir, {
      id: 'workbuddy',
      originalId: 'workbuddy',
      api: 'openai-responses',
      baseUrl: 'http://127.0.0.1:7863/v1',
      models: [{ id: 'custom-wb', name: 'Custom WB', reasoning: true }],
      modelOverrides: { 'cn:DeepSeek-v4.1-flash': { reasoning: true, api: 'openai-responses' } },
    });
    expect(updated[0]!.api).toBe('openai-responses');
    expect(updated[0]!.hasApiKey).toBe(true);

    const yaml = parse(await Bun.file(join(dir, 'models.yml')).text());
    expect(yaml.providers.workbuddy.apiKey).toBe('wb-secret-12345678');
    expect(yaml.providers.workbuddy.discovery).toEqual({ type: 'openai-models-list' });
    expect(yaml.providers.workbuddy.headers).toEqual({ 'x-custom': 'keep-me' });
    expect(yaml.providers.workbuddy.modelOverrides).toEqual({
      'cn:DeepSeek-v4.1-flash': { reasoning: true, api: 'openai-responses' },
    });
    expect(yaml.providers.workbuddy.models).toEqual([
      { id: 'custom-wb', name: 'Custom WB', reasoning: true },
    ]);
  });

  test('supports creating anthropic-messages provider and removing it', async () => {
    const dir = makeAgentDir();
    const saved = await saveProvider(dir, {
      id: 'my-claude',
      api: 'anthropic-messages',
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'sk-ant-1234567890',
      models: [{ id: 'claude-sonnet-4-5', reasoning: true }],
    });
    expect(saved[0]?.api).toBe('anthropic-messages');
    expect(saved[0]?.models).toEqual([{ id: 'claude-sonnet-4-5', reasoning: true }]);
    const afterRemove = await removeProvider(dir, 'my-claude');
    expect(afterRemove).toEqual([]);
    expect(listProviders(dir)).toEqual([]);
  });

  test('fetches models from upstream with stored apiKey fallback', async () => {
    const dir = makeAgentDir();
    await saveProvider(dir, {
      id: 'custom-oa',
      api: 'openai-responses',
      baseUrl: 'https://example.test/v1',
      apiKey: 'sk-saved-9999',
      models: [],
    });
    let seenAuth = '';
    let seenUrl = '';
    const models = await fetchProviderModels(
      dir,
      { providerId: 'custom-oa', api: 'openai-responses', baseUrl: 'https://example.test/v1' },
      (async (url: string | URL | Request, init?: RequestInit) => {
        seenUrl = String(url);
        seenAuth = String((init?.headers as Record<string, string>)?.authorization ?? '');
        return new Response(JSON.stringify({ data: [{ id: 'o3-mini', name: 'o3-mini', context_window: 200000 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch,
    );
    expect(seenUrl).toBe('https://example.test/v1/models');
    expect(seenAuth).toBe('Bearer sk-saved-9999');
    expect(models).toEqual([{ id: 'o3-mini', name: 'o3-mini', contextWindow: 200000, reasoning: true }]);
  });

  test('extracts rich context window, output limit, thinking efforts, and modalities from upstream /v1/models', async () => {
    const dir = makeAgentDir();
    const upstreamPayload = {
      data: [
        {
          id: 'cn:glm-5.3-flash',
          name: 'GLM-5.3-Flash',
          context_length: 1000000,
          max_output_tokens: 131072,
          only_reasoning: true,
          supports_reasoning: true,
          reasoning_default_effort: 'high',
          reasoning_supported_efforts: ['low', 'high', 'max'],
          supports_images: true,
        },
        {
          id: 'cn:glm-5.4',
          name: 'GLM-5.4',
          context_length: 1000000,
          max_output_tokens: 32768,
          only_reasoning: true,
          can_disable_thinking: true,
          supports_reasoning: true,
          reasoning_default_effort: 'high',
          reasoning_supported_efforts: ['low', 'high', 'max'],
        },
        {
          id: 'cn:auto',
          name: 'Auto',
          context_length: 256000,
          max_output_tokens: 32000,
          only_reasoning: true,
          supports_reasoning: true,
          reasoning_effort: 'high',
        },
        {
          id: 'openrouter/model',
          name: 'OpenRouter Model',
          context_length: 200000,
          top_provider: { max_completion_tokens: 64000 },
          architecture: { input_modalities: ['text', 'image'] },
          reasoning: { supported_efforts: ['low', 'medium', 'high'], default_effort: 'medium', mandatory: false },
        },
        {
          id: 'vllm/non-reasoning',
          max_model_len: 65536,
          max_tokens: 8192,
          supports_reasoning: false,
        },
        {
          id: 'codex-lb/nested',
          metadata: {
            display_name: 'Nested Display',
            context_window: 400000,
            supported_reasoning_levels: [{ effort: 'low' }, { effort: 'xhigh' }],
            default_reasoning_level: 'xhigh',
            reasoning_required: true,
          },
          limits: { max_output_tokens: 16384 },
        },
        {
          id: 'kimi-capped',
          context_length: 1000000,
          max_output_tokens: 1048576,
          supports_reasoning: true,
          reasoning_supported_efforts: ['medium'],
          reasoning_effort: 'medium',
        },
      ],
    };

    const models = await fetchProviderModels(
      dir,
      { api: 'openai-completions', baseUrl: 'http://127.0.0.1:7863/v1', apiKey: 'sk-test-1234' },
      (async () => new Response(JSON.stringify(upstreamPayload), { status: 200 })) as unknown as typeof fetch,
    );

    expect(models).toEqual([
      {
        id: 'cn:glm-5.3-flash',
        name: 'GLM-5.3-Flash',
        contextWindow: 1000000,
        maxTokens: 131072,
        reasoning: true,
        reasoningDetected: true,
        thinking: { efforts: ['low', 'high', 'max'], defaultLevel: 'high', requiresEffort: true },
        input: ['text', 'image'],
      },
      {
        id: 'cn:glm-5.4',
        name: 'GLM-5.4',
        contextWindow: 1000000,
        maxTokens: 32768,
        reasoning: true,
        reasoningDetected: true,
        thinking: { efforts: ['low', 'high', 'max'], defaultLevel: 'high', requiresEffort: false },
      },
      {
        id: 'cn:auto',
        name: 'Auto',
        contextWindow: 256000,
        maxTokens: 32000,
        reasoning: true,
        reasoningDetected: true,
        thinking: { efforts: ['high'], defaultLevel: 'high', requiresEffort: true },
      },
      {
        id: 'openrouter/model',
        name: 'OpenRouter Model',
        contextWindow: 200000,
        maxTokens: 64000,
        reasoning: true,
        reasoningDetected: true,
        thinking: { efforts: ['low', 'medium', 'high'], defaultLevel: 'medium' },
        input: ['text', 'image'],
      },
      {
        id: 'vllm/non-reasoning',
        name: 'vllm/non-reasoning',
        contextWindow: 65536,
        maxTokens: 8192,
        reasoning: false,
        reasoningDetected: true,
      },
      {
        id: 'codex-lb/nested',
        name: 'Nested Display',
        contextWindow: 400000,
        maxTokens: 16384,
        reasoning: true,
        reasoningDetected: true,
        thinking: { efforts: ['low', 'xhigh'], defaultLevel: 'xhigh', requiresEffort: true },
      },
      {
        id: 'kimi-capped',
        name: 'kimi-capped',
        contextWindow: 1000000,
        maxTokens: 1000000,
        reasoning: true,
        reasoningDetected: true,
        thinking: { efforts: ['medium'], defaultLevel: 'medium' },
      },
    ]);
  });

  test('persists and reloads custom contextWindow, maxTokens, thinking efforts, and preserves untouched model fields', async () => {
    const dir = makeAgentDir();
    writeFileSync(
      join(dir, 'models.yml'),
      [
        'providers:',
        '  workbuddy:',
        '    api: openai-completions',
        '    baseUrl: http://127.0.0.1:7863/v1',
        '    apiKey: wb-secret-12345678',
        '    models:',
        '      - id: cn:glm-5.3-flash',
        '        name: GLM-5.3-Flash',
        '        reasoning: true',
        '        compat:',
        '          supportsStore: false',
      ].join('\n'),
      'utf8',
    );

    const saved = await saveProvider(dir, {
      id: 'workbuddy',
      originalId: 'workbuddy',
      api: 'openai-completions',
      baseUrl: 'http://127.0.0.1:7863/v1',
      models: [
        {
          id: 'cn:glm-5.3-flash',
          name: 'GLM-5.3-Flash',
          reasoning: true,
          contextWindow: 1000000,
          maxTokens: 131072,
          thinking: { efforts: ['max', 'low', 'high'], defaultLevel: 'high', requiresEffort: true },
          input: ['text', 'image'],
        },
        {
          id: 'cn:plain',
          reasoning: false,
          contextWindow: 256000,
          thinking: { efforts: ['low', 'high'], defaultLevel: 'low' },
        },
      ],
    });

    expect(saved[0]!.models).toEqual([
      {
        id: 'cn:glm-5.3-flash',
        name: 'GLM-5.3-Flash',
        reasoning: true,
        contextWindow: 1000000,
        maxTokens: 131072,
        thinking: { mode: 'effort', efforts: ['low', 'high', 'max'], defaultLevel: 'high', requiresEffort: true },
        input: ['text', 'image'],
      },
      {
        id: 'cn:plain',
        reasoning: false,
        contextWindow: 256000,
      },
    ]);

    const yaml = parse(await Bun.file(join(dir, 'models.yml')).text());
    expect(yaml.providers.workbuddy.models[0]).toEqual({
      id: 'cn:glm-5.3-flash',
      name: 'GLM-5.3-Flash',
      reasoning: true,
      contextWindow: 1000000,
      maxTokens: 131072,
      thinking: { mode: 'effort', efforts: ['low', 'high', 'max'], defaultLevel: 'high', requiresEffort: true },
      input: ['text', 'image'],
      compat: { supportsStore: false },
    });
    expect(yaml.providers.workbuddy.models[1].thinking).toBeUndefined();
  });

  test('supports anthropic thinking mode, modelOverrides metadata, and cached efforts in models.db', async () => {
    const dir = makeAgentDir();
    writeFileSync(
      join(dir, 'models.yml'),
      [
        'providers:',
        '  my-claude:',
        '    api: anthropic-messages',
        '    baseUrl: https://claude-proxy.test',
        '    apiKey: sk-ant-secret-1234',
        '    discovery:',
        '      type: openai-models-list',
        '    models:',
        '      - id: claude-adaptive',
        '        reasoning: true',
        '        thinking:',
        '          mode: anthropic-adaptive',
        '          efforts: [low, high]',
      ].join('\n'),
      'utf8',
    );
    const db = new Database(join(dir, 'models.db'));
    db.exec('CREATE TABLE model_cache (provider_id TEXT, models TEXT, updated_at INTEGER)');
    db.prepare('INSERT INTO model_cache (provider_id, models, updated_at) VALUES (?, ?, ?)').run(
      'my-claude',
      JSON.stringify([
        {
          id: 'cached-model',
          name: 'Cached Model',
          reasoning: true,
          contextWindow: 500000,
          thinking: { mode: 'budget', efforts: ['low', 'medium', 'high'], defaultLevel: 'medium' },
        },
      ]),
      2000,
    );
    db.close();

    const listed = listProviders(dir);
    expect(listed[0]!.cachedModels[0]).toMatchObject({
      id: 'cached-model',
      contextWindow: 500000,
      reasoning: true,
      efforts: ['low', 'medium', 'high'],
      defaultLevel: 'medium',
    });

    const updated = await saveProvider(dir, {
      id: 'my-claude',
      originalId: 'my-claude',
      api: 'anthropic-messages',
      baseUrl: 'https://claude-proxy.test',
      models: [
        {
          id: 'claude-adaptive',
          reasoning: true,
          contextWindow: 200000,
          maxTokens: 64000,
          thinking: { efforts: ['low', 'medium', 'high'], defaultLevel: 'medium' },
        },
        {
          id: 'claude-budget',
          reasoning: true,
          contextWindow: 200000,
          thinking: { efforts: ['low', 'high'] },
        },
      ],
      modelOverrides: {
        'cached-model': {
          contextWindow: 1000000,
          maxTokens: 65536,
          reasoning: true,
          thinking: { efforts: ['high', 'max'], defaultLevel: 'high' },
        },
      },
    });

    // 既有模型的 anthropic-adaptive 模式保留，新建 anthropic 模型默认采用 budget
    expect(updated[0]!.models[0]!.thinking?.mode).toBe('anthropic-adaptive');
    expect(updated[0]!.models[1]!.thinking?.mode).toBe('budget');
    expect(updated[0]!.modelOverrides['cached-model']).toEqual({
      contextWindow: 1000000,
      maxTokens: 65536,
      reasoning: true,
      thinking: { mode: 'budget', efforts: ['high', 'max'], defaultLevel: 'high' },
    });

    await expect(
      saveProvider(dir, {
        id: 'my-claude',
        originalId: 'my-claude',
        api: 'anthropic-messages',
        baseUrl: 'https://claude-proxy.test',
        models: [{ id: 'bad-ctx', reasoning: false, contextWindow: -100 }],
      }),
    ).rejects.toThrow('上下文窗口必须为正整数');
  });
});
