import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { offlineModelCatalog } from './model-options.ts';

const dirs: string[] = [];

function makeAgentDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'omp-custom-meta-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) {
    try {
      rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {}
  }
});

describe('custom provider metadata in OMP ModelRegistry', () => {
  test('reads persisted contextWindow, maxTokens, and thinking efforts without falling back to 128k', async () => {
    const dir = makeAgentDir();
    // 与主进程 saveProvider 落盘的 models.yml 结构保持一致
    const modelsDoc = {
      providers: {
        workbuddy: {
          api: 'openai-completions',
          baseUrl: 'http://127.0.0.1:7863/v1',
          apiKey: 'dummy-test-key',
          models: [
            {
              id: 'cn:glm-5.3-flash',
              name: 'GLM-5.3-Flash',
              contextWindow: 1000000,
              maxTokens: 131072,
              reasoning: true,
              thinking: {
                mode: 'effort',
                efforts: ['low', 'high', 'max'],
                defaultLevel: 'high',
                requiresEffort: true,
              },
              input: ['text', 'image'],
            },
            {
              id: 'cn:glm-5.2',
              name: 'GLM-5.2',
              contextWindow: 256000,
              maxTokens: 64000,
              reasoning: true,
              thinking: {
                mode: 'effort',
                efforts: ['high', 'xhigh'],
                defaultLevel: 'high',
                requiresEffort: false,
              },
            },
            {
              id: 'cn:plain-chat',
              name: 'Plain Chat',
              contextWindow: 512000,
              reasoning: false,
            },
          ],
        },
        'custom-claude': {
          api: 'anthropic-messages',
          baseUrl: 'https://claude-proxy.test',
          apiKey: 'dummy-ant-key',
          models: [
            {
              id: 'proxy-claude-4',
              name: 'Proxy Claude 4',
              contextWindow: 200000,
              maxTokens: 64000,
              reasoning: true,
              thinking: {
                mode: 'budget',
                efforts: ['low', 'medium', 'high'],
                defaultLevel: 'medium',
              },
            },
          ],
        },
      },
    };
    writeFileSync(join(dir, 'models.yml'), JSON.stringify(modelsDoc, null, 2), 'utf8');

    const catalog = await offlineModelCatalog(dir);
    const byKey = new Map(catalog.models.map((m) => [`${m.provider}/${m.id}`, m]));

    expect(byKey.get('workbuddy/cn:glm-5.3-flash')).toMatchObject({
      provider: 'workbuddy',
      id: 'cn:glm-5.3-flash',
      name: 'GLM-5.3-Flash',
      contextWindow: 1000000,
      reasoning: true,
      efforts: ['low', 'high', 'max'],
      defaultLevel: 'high',
      supportsOff: false,
    });

    expect(byKey.get('workbuddy/cn:glm-5.2')).toMatchObject({
      provider: 'workbuddy',
      id: 'cn:glm-5.2',
      contextWindow: 256000,
      reasoning: true,
      efforts: ['high', 'xhigh'],
      defaultLevel: 'high',
    });

    expect(byKey.get('workbuddy/cn:plain-chat')).toMatchObject({
      provider: 'workbuddy',
      id: 'cn:plain-chat',
      contextWindow: 512000,
      reasoning: false,
      efforts: [],
      supportsOff: false,
    });

    expect(byKey.get('custom-claude/proxy-claude-4')).toMatchObject({
      provider: 'custom-claude',
      id: 'proxy-claude-4',
      contextWindow: 200000,
      reasoning: true,
      efforts: ['low', 'medium', 'high'],
      defaultLevel: 'medium',
      supportsOff: true,
    });
  });
});
