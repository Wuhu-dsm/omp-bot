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
});
