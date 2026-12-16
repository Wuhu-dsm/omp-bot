/** 覆盖展示快照的原生周期、共享计量和脱敏边界。 */
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setConfiguredProviderIcons } from '@oh-my-pi/pi-coding-agent/config/provider-icons';
import type { UsageLimit, UsageReport } from '@oh-my-pi/pi-ai';
import { projectProviderUsage } from './provider-usage-view.ts';

const updatedAt = Date.UTC(2030, 0, 1);
const ends = updatedAt + 60_000;
const modelsPath = join(tmpdir(), 'desktop-provider-usage-projection.yml');
const codex = 'openai-codex';

function percent(id: string, label: string, used: number, window: UsageLimit['window'], scope: Partial<UsageLimit['scope']> = {}): UsageLimit {
  return { id, label, scope: { provider: codex, ...scope }, window, amount: { unit: 'percent', used } };
}

function report(provider: string, limits: UsageLimit[], fields: Partial<UsageReport> = {}): UsageReport {
  return { provider, fetchedAt: updatedAt, limits, ...fields };
}

test('原生同一账号的共享路由只显示一次，不合并不同账号、模型、周期或消费构成', async () => {
  setConfiguredProviderIcons(modelsPath, { [codex]: 'brain' });
  const short = { id: '5h', label: '5 Hour', resetsAt: ends };
  const long = { id: '7d', label: '7 Day', resetsAt: ends + 6000, resetLabel: 'tick' };
  const reports = [report(codex, [
    { ...percent('first', '5 Hour', 100, short, { sharedGroup: 'private-group' }),
      modelUsages: [{ modelId: 'gpt-5.4', usedPercentage: 35 }, { modelId: 'person@example.test', usedPercentage: 65 }] },
    percent('duplicate', '5 Hour', 100, short, { sharedGroup: 'private-group' }),
    percent('weekly', 'Weekly', 20, long, { modelId: 'gpt-5.4' }),
  ], { metadata: { accountId: 'account-hidden-a', planType: 'plus', email: 'person@example.test' },
    raw: { access: 'private-token' }, notes: ['private-note'], resetCredits: { availableCount: 2, redeemableCount: 1,
      cooldownUntil: new Date(ends).toISOString(), nextCreditId: 'private-credit', credits: [{ id: 'private-credit', expiresAt: new Date(ends).toISOString() }] } }),
  report(codex, [percent('second', '5 Hour', 0, short)], { metadata: { accountId: 'account-hidden-b', planType: 'pro' } })];
  const projected = await projectProviderUsage(reports, modelsPath);
  expect(projected).toEqual([{ id: codex, name: 'OpenAI Codex', icon: 'brain', accounts: [
    { label: '账号 1 · Plus', updatedAt, limits: [
      { label: '5 小时', usedPercent: 100, remainingPercent: 0, shared: true, resetsAt: ends,
        shares: [{ modelId: 'gpt-5.4', usedPercent: 35 }] },
      { label: '每周 · gpt-5.4 · 7 天', usedPercent: 20, remainingPercent: 80, restoresAt: ends + 6000 },
    ], resets: { available: 2, redeemable: 1, restoresAt: ends, expiresAt: ends } },
    { label: '账号 2 · Pro', updatedAt, limits: [{ label: '5 小时', usedPercent: 0, remainingPercent: 100, resetsAt: ends }] },
  ] }]);
});

test('保留真实余额和零值，不给未知上限或原生不支持的供应商补比例', async () => {
  const provider = 'litellm';
  const [projected] = await projectProviderUsage([
    report(provider, [
      { id: 'balance', label: 'USD balance', scope: { provider }, amount: { unit: 'usd', remaining: 0 } },
      { id: 'spend', label: 'Key budget', scope: { provider, projectId: 'tenant-secret' },
        amount: { unit: 'usd', used: 4, limit: 10 }, notes: ['tenant-secret'] },
      { id: 'third', label: 'tenant-secret', scope: { provider }, amount: { unit: 'requests', used: 2 } },
      { id: 'empty', label: 'No data', scope: { provider }, amount: { unit: 'unknown', used: Number.NaN } },
    ]),
    report('tavily', []),
    report('another', [percent('block-only', 'Daily Quota', 0, { id: 'retry-after', label: 'Retry after' })]),
  ], modelsPath);
  expect(projected).toMatchObject({ id: provider, name: 'LiteLLM' });
  expect(projected?.accounts[0]?.limits).toEqual([
    { label: '余额', remaining: 0, unit: '美元' },
    { label: '密钥预算', used: 4, remaining: 6, limit: 10, unit: '美元', usedPercent: 40, remainingPercent: 60 },
    { label: '用量额度', used: 2, unit: '次' },
  ]);
});
