import { expect, test } from 'bun:test';
import type { ProviderCatalog, ProviderUsage, ProviderUsageSnapshot } from '@omp-bot/protocol';
import { createCatalogChangeTracker, createProviderUsage } from './provider-usage';

const google: ProviderUsage = {
  id: 'google-ai-ultra',
  name: 'Google AI Ultra',
  accounts: [{ label: '账号 1', updatedAt: 1_000, limits: [{ label: '月度额度', remainingPercent: 85 }] }],
};
const codex: ProviderUsage = {
  id: 'openai-codex',
  name: 'OpenAI Codex',
  accounts: [{ label: '账号 1', updatedAt: 1_000, limits: [{ label: '5 小时额度', remainingPercent: 60 }] }],
};

test('单供应商瞬时失败与冷却期保留上次成功快照，退出失效或彻底移除后清除', async () => {
  let now = 10_000;
  const queue: ProviderUsageSnapshot[] = [
    { providers: [google, codex], intervalMs: 300_000 },
    // Google 瞬时失败（仅剩 Codex + status: failed）
    { providers: [{ ...codex, accounts: [{ ...codex.accounts[0], updatedAt: 20_000 }] }], intervalMs: 300_000, status: 'failed' },
    // 10s 冷却期内再次查询（SDK 命中空冷却缓存，无传输错误）
    { providers: [{ ...codex, accounts: [{ ...codex.accounts[0], updatedAt: 25_000 }] }], intervalMs: 300_000 },
    // 冷却期过后，外部真实退出 Google（无失败标记）
    { providers: [{ ...codex, accounts: [{ ...codex.accounts[0], updatedAt: 50_000 }] }], intervalMs: 300_000 },
    // 重新恢复后，设置页退出触发 invalidate 必须立即清空缓存
    { providers: [google, codex], intervalMs: 300_000 },
    { providers: [codex], intervalMs: 300_000, status: 'failed' },
  ];
  const usage = createProviderUsage(
    { workerExecutable: 'unused', agentDir: '/agent' },
    async scope => scope.cwd || '/default',
    () => [],
    { runQuery: async () => queue.shift()!, now: () => now },
  );

  const first = await usage.query({ cwd: '/repo' }, false);
  expect(first.providers.map(p => p.id)).toEqual(['google-ai-ultra', 'openai-codex']);
  expect(first.status).toBeUndefined();

  // 瞬时单供应商失败：保留 Google 旧值，同时保留新 Codex 和 failed 状态。
  now = 20_000;
  const partial = await usage.query({ cwd: '/repo' }, false);
  expect(partial.status).toBe('failed');
  expect(partial.providers.map(p => p.id)).toEqual(['google-ai-ultra', 'openai-codex']);
  expect(partial.providers.find(p => p.id === 'openai-codex')?.accounts[0].updatedAt).toBe(20_000);

  // 冷却期内（+5s）查询：不得误将 Google 从缓存中抹掉。
  now = 25_000;
  const cooldown = await usage.query({ cwd: '/repo' }, false);
  expect(cooldown.status).toBe('failed');
  expect(cooldown.providers.map(p => p.id)).toEqual(['google-ai-ultra', 'openai-codex']);

  // 冷却期过后再查且无失败：确认已真实移除 Google。
  now = 50_000;
  const removed = await usage.query({ cwd: '/repo' }, false);
  expect(removed.status).toBeUndefined();
  expect(removed.providers.map(p => p.id)).toEqual(['openai-codex']);

  // invalidate 后（例如桌面退出登录），旧 lastGood 立即清空，不再复活已退出供应商。
  now = 60_000;
  await usage.query({ cwd: '/repo' }, false);
  usage.invalidate('/repo');
  now = 61_000;
  const afterLogout = await usage.query({ cwd: '/repo' }, false);
  expect(afterLogout.providers.map(p => p.id)).toEqual(['openai-codex']);
});

test('只读打开供应商设置且目录未变时不触发变更，外部配置变化时正常触发', () => {
  const tracker = createCatalogChangeTracker();
  const base: Pick<ProviderCatalog, 'configured' | 'models' | 'magicKeywords'> = {
    configured: [{ id: 'google-ai-ultra', name: 'Google AI Ultra', sources: ['OAuth'], signedIn: true, available: true }],
    models: [{ id: 'gemini-2.5-pro', provider: 'google-ai-ultra', name: 'Gemini 2.5 Pro', reasoning: true, efforts: [], speeds: [], contextWindow: 1_000_000 }],
    magicKeywords: [],
  };
  tracker.observeModels('/repo', { models: base.models, magicKeywords: base.magicKeywords });
  // 首次只读打开设置，模型与已配置列表未变化：不触发 providers:change。
  expect(tracker.observeCatalog('/repo', base)).toBe(false);
  // 再次只读打开设置：仍不触发。
  expect(tracker.observeCatalog('/repo', base)).toBe(false);
  // 外部 CLI 修改配置导致已配置账号数或模型变化：必须触发。
  expect(tracker.observeCatalog('/repo', { ...base, configured: [] })).toBe(true);
  // 未变化的新快照再次打开：不再重复触发。
  expect(tracker.observeCatalog('/repo', { ...base, configured: [] })).toBe(false);
});

test('setPreferred 在关闭自动刷新与保底缓存中原地更新优先账号标记', async () => {
  const twoAccounts: ProviderUsage = {
    id: 'openai-codex',
    name: 'OpenAI Codex',
    accounts: [
      { credentialId: 1, label: 'a•••@e••• #1 · Plus', switchable: true, updatedAt: 1_000, limits: [{ label: '5 小时', remainingPercent: 10 }] },
      { credentialId: 2, label: 'b•••@w••• #2 · Pro', switchable: true, updatedAt: 1_000, limits: [{ label: '5 小时', remainingPercent: 95 }] },
    ],
  };
  const snapshots: ProviderUsageSnapshot[] = [
    { providers: [twoAccounts], intervalMs: null },
    { providers: [], intervalMs: null },
    { providers: [], intervalMs: null },
  ];
  const usage = createProviderUsage(
    { workerExecutable: 'unused', agentDir: '/agent' },
    async scope => scope.cwd || '/default',
    () => [],
    { runQuery: async () => snapshots.shift() ?? { providers: [], intervalMs: null } },
  );

  // 手动查询后缓存至 stopped
  const first = await usage.query({ cwd: '/repo' }, true);
  expect(first.providers[0]?.accounts.map(a => a.preferred)).toEqual([undefined, undefined]);

  // 切换优先账号至 #2：不丢失 stopped 缓存，且后台重读直接返回已更新的优先标记
  usage.setPreferred('openai-codex', 2);
  const afterPrefer = await usage.query({ cwd: '/repo' }, false);
  expect(afterPrefer.providers[0]?.accounts.map(a => a.preferred)).toEqual([undefined, true]);

  // 恢复自动（null）：清除优先标记
  usage.setPreferred('openai-codex', null);
  const afterReset = await usage.query({ cwd: '/repo' }, false);
  expect(afterReset.providers[0]?.accounts.map(a => a.preferred)).toEqual([undefined, undefined]);
});
