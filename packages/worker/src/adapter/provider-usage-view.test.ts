/** 覆盖展示快照的原生周期、共享计量和脱敏边界。 */
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setConfiguredProviderIcons } from '@oh-my-pi/pi-coding-agent/config/provider-icons';
import { resolveUsedFraction, type UsageLimit, type UsageReport } from '@oh-my-pi/pi-ai';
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

test('绝对量使用原生已用比例，百分值不按非 100 上限重算，并保留实际剩余', async () => {
  function window(id: string, amount: UsageLimit['amount']): UsageLimit {
    return { id, label: id, scope: { provider: codex }, amount };
  }
  const absolute = window('A', { unit: 'requests', used: 25, limit: 250, remaining: 50 });
  const percentWindow = window('B', { unit: 'percent', used: 25, limit: 50, remaining: 5 });
  const [provider] = await projectProviderUsage([report(codex, [
    absolute,
    percentWindow,
    window('C', { unit: 'tokens', usedFraction: 0.4, remainingFraction: 0.17, used: 80, limit: 100 }),
    window('D', { unit: 'tokens', usedFraction: NaN, used: 20, limit: 80 }),
    window('E', { unit: 'usd', remaining: 6, limit: 0 }),
  ])], modelsPath);
  expect(resolveUsedFraction(absolute)).toBe(0.1);
  expect(resolveUsedFraction(percentWindow)).toBe(0.5);
  expect(provider?.accounts[0]?.limits).toEqual([
    { label: 'A', used: 25, limit: 250, remaining: 50, unit: '次', usedPercent: 10, remainingPercent: 20 },
    { label: 'B', usedPercent: 25, remainingPercent: 5 },
    { label: 'C', used: 80, limit: 100, remaining: 20, unit: '词元', usedPercent: 40, remainingPercent: 17 },
    { label: 'D', used: 20, limit: 80, remaining: 60, unit: '词元', usedPercent: 25, remainingPercent: 75 },
    { label: 'E', remaining: 6, limit: 0, unit: '美元' },
  ]);
});

test('重置额度保留时区与实际过期时间，忽略无效或已使用的日期', async () => {
  const [provider] = await projectProviderUsage([
    report(codex, [], { resetCredits: { availableCount: 2, cooldownUntil: '2030-01-01T08:00:00+08:00', credits: [
      { id: 'invalid', expiresAt: 'not-a-date' },
      { id: 'earlier', expiresAt: '2000-01-01T00:00:00Z' },
      { id: 'latest', expiresAt: '2000-01-01T10:00:00+08:00' },
      { id: 'used', expiresAt: '2000-01-02T00:00:00Z', remainingCount: 0 },
    ] } }),
    report(codex, [], { resetCredits: { availableCount: 1, cooldownUntil: 'invalid', credits: [
      { id: 'invalid', expiresAt: 'invalid' },
    ] } }),
  ], modelsPath);
  expect(provider?.accounts.map(account => account.resets)).toEqual([
    { available: 2, expiresAt: Date.UTC(2000, 0, 1, 2), restoresAt: updatedAt },
    { available: 1 },
  ]);
});
