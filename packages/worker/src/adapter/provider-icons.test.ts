/** 验证头像白名单、原生别名与不同配置档之间的隔离。 */
import { expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setConfiguredProviderIcons } from '@oh-my-pi/pi-coding-agent/config/provider-icons';
import type { ConfiguredProvider, ProviderBrand } from '@omp-bot/protocol';
import { applyProviderIcons } from './provider-icons.ts';

function configured(id: string): ConfiguredProvider {
  return { id, name: id, sources: ['配置文件'], available: false };
}

function brand(title: string, ...ids: string[]): ProviderBrand {
  return { title, entries: ids.map(id => ({ id, name: id, target: id, method: '密钥', source: '内置' })) };
}

test('聚合卡片使用品牌，登录别名和配置档覆盖保持原生语义', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omp-icons-'));
  try {
    const path = join(root, 'models.yml');
    const directory = {
      brands: [brand('OpenAI', 'openai-codex', 'openai-codex-device'), brand('Kimi', 'kimi-code-global')],
      configured: ['llama.cpp', 'custom', 'openai-codex', 'kitchen'].map(configured),
    };
    setConfiguredProviderIcons(path, { custom: 'provider:openai', kitchen: 'cpu', 'kimi-code-global': 'provider:google' });
    await applyProviderIcons(directory, path);
    expect(directory.brands.map(row => row.icon)).toEqual(['provider:openai', 'provider:google']);
    expect(directory.configured.map(row => row.icon)).toEqual(['provider:llama-cpp', 'provider:openai', 'provider:openai-codex', 'cpu']);
    await applyProviderIcons(directory, join(root, 'other.yml'));
    expect(directory.brands[1]?.icon).toBe('provider:kimi-code');
    expect(directory.configured[1]?.icon).toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('远程地址、无效名称和损坏或过大的本地图片不进入目录，内置项回到品牌', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omp-icons-'));
  try {
    const path = join(root, 'models.yml');
    await writeFile(join(root, 'broken.png'), 'not an image');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    await writeFile(join(root, 'large.png'), Buffer.concat([png], 4 * 1024 * 1024 + 1));
    const icons = {
      remote: 'https://example.invalid/secret.png', unknown: 'provider:private', file: 'missing.png',
      custom: 'broken.png', huge: 'large.png', inline: 'data:image/png;base64,private', google: 'broken.png',
    };
    setConfiguredProviderIcons(path, icons);
    const configuredRows = Object.keys(icons).map(configured);
    await applyProviderIcons({ brands: [], configured: configuredRows }, path);
    expect(configuredRows.map(row => row.icon)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined, 'provider:google']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
