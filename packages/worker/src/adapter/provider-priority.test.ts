import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OAuthCredential, UsageReport } from '@oh-my-pi/pi-ai';
import { AuthStorage } from '@oh-my-pi/pi-ai';
import { ModelRegistry, Settings } from '@oh-my-pi/pi-coding-agent';
import { cfgAuthAccountPolicies } from '@oh-my-pi/pi-coding-agent/config/model-settings';
import { providerDetail } from './provider-directory.ts';
import {
  alignSessionAutomaticStickies,
  changedPolicyProviders,
  cleanupRemovedAccountPolicy,
  providerPriorityState,
  releaseAutomaticSticky,
  setPreferredProviderAccount,
} from './provider-priority.ts';
import { projectProviderUsage } from './provider-usage-view.ts';

const dirs: string[] = [];

async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'omp-provider-priority-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }).catch(() => undefined)));
});

function codexCred(suffix: string, email: string, orgName: string): OAuthCredential {
  return {
    type: 'oauth',
    access: `access-token-${suffix}`,
    refresh: `refresh-token-${suffix}`,
    expires: Date.now() + 60 * 60_000,
    email,
    accountId: `codex-acc-${suffix}`,
    orgName,
  };
}

describe('多账号全局默认优先切换', () => {
  test('支持设为优先、切号、恢复自动、保留用户自定义策略及清理已移除账号策略', async () => {
    const root = await tempDir();
    const cwd = join(root, 'workspace');
    await writeFile(join(root, 'config.yml'), [
      'auth:',
      '  accountPolicies:',
      '    - provider: anthropic',
      '      account:',
      '        email: keep@anthropic.test',
      '      priority: 5',
      '    - provider: openai-codex',
      '      account:',
      '        accountId: codex-acc-1',
      '      reservePct: 15',
      '',
    ].join('\n'));

    const auth = await AuthStorage.create(join(root, 'agent.db'));
    try {
      const cred1 = codexCred('1', 'alice@example.com', 'plus');
      const cred2 = codexCred('2', 'bob@work.example.com', 'pro');
      await auth.credentials.set('openai-codex', [cred1, cred2]);
      const rows = auth.credentials.list('openai-codex');
      expect(rows).toHaveLength(2);
      const [row1, row2] = rows as [typeof rows[number], typeof rows[number]];

      // 初始状态：两者均可切换，均未设为优先，保留脱敏名称和套餐名。
      const initialSettings = await Settings.loadReadOnly({ cwd, agentDir: root });
      const registry = new ModelRegistry(auth, join(root, 'models.yml'), { settings: initialSettings });
      const initialDetail = providerDetail(registry, 'openai-codex', initialSettings);
      expect(initialDetail.accounts).toEqual([
        { credentialId: row1.id, label: `a•••@e••• #${row1.id}`, remote: false, plan: 'Plus', switchable: true },
        { credentialId: row2.id, label: `b•••@w••• #${row2.id}`, remote: false, plan: 'Pro', switchable: true },
      ]);

      // 将账号 #2 设为全局优先：保留 anthropic 策略与账号 #1 的 reservePct。
      await setPreferredProviderAccount(auth, root, cwd, 'openai-codex', row2.id);
      let reloaded = await Settings.loadReadOnly({ cwd, agentDir: root });
      expect(providerPriorityState(auth, reloaded, 'openai-codex').preferredId).toBe(row2.id);
      let policies = cfgAuthAccountPolicies.get(reloaded);
      expect(policies).toEqual([
        { provider: 'anthropic', account: { email: 'keep@anthropic.test' }, priority: 5 },
        { provider: 'openai-codex', account: { accountId: 'codex-acc-1' }, reservePct: 15 },
        { provider: 'openai-codex', account: { accountId: 'codex-acc-2' }, priority: 10 },
      ]);

      // 切换到账号 #1：复用其原有策略合并 priority，并清理 #2 的纯 priority 条目。
      await setPreferredProviderAccount(auth, root, cwd, 'openai-codex', row1.id);
      reloaded = await Settings.loadReadOnly({ cwd, agentDir: root });
      expect(providerPriorityState(auth, reloaded, 'openai-codex').preferredId).toBe(row1.id);
      policies = cfgAuthAccountPolicies.get(reloaded);
      expect(policies).toEqual([
        { provider: 'anthropic', account: { email: 'keep@anthropic.test' }, priority: 5 },
        { provider: 'openai-codex', account: { accountId: 'codex-acc-1' }, reservePct: 15, priority: 10 },
      ]);

      // 恢复自动：清除 priority，但保留 #1 的 reservePct。
      await setPreferredProviderAccount(auth, root, cwd, 'openai-codex', null);
      reloaded = await Settings.loadReadOnly({ cwd, agentDir: root });
      expect(providerPriorityState(auth, reloaded, 'openai-codex').preferredId).toBeUndefined();
      expect(cfgAuthAccountPolicies.get(reloaded)).toEqual([
        { provider: 'anthropic', account: { email: 'keep@anthropic.test' }, priority: 5 },
        { provider: 'openai-codex', account: { accountId: 'codex-acc-1' }, reservePct: 15 },
      ]);

      // 设回 #2 后模拟退出移除 #2：自动清理 #2 遗留的纯 priority 条目。
      await setPreferredProviderAccount(auth, root, cwd, 'openai-codex', row2.id);
      await cleanupRemovedAccountPolicy(root, cwd, 'openai-codex', cred2);
      reloaded = await Settings.loadReadOnly({ cwd, agentDir: root });
      expect(cfgAuthAccountPolicies.get(reloaded)).toEqual([
        { provider: 'anthropic', account: { email: 'keep@anthropic.test' }, priority: 5 },
        { provider: 'openai-codex', account: { accountId: 'codex-acc-1' }, reservePct: 15 },
      ]);
    } finally {
      auth.close();
    }
  });

  test('同邮箱按组织选中唯一账号，零命中策略和缺少选择字段不会误选', async () => {
    const root = await tempDir();
    const cwd = join(root, 'workspace');
    const config = join(root, 'config.yml');
    const provider = 'openai-codex';
    const email = 'shared@example.test';
    const unmatchedPolicy = [
      'auth:',
      '  accountPolicies:',
      `    - provider: ${provider}`,
      '      account:',
      `        email: ${email}`,
      '        orgId: other-org',
      '      priority: 20',
      '',
    ].join('\n');
    await writeFile(config, unmatchedPolicy);

    const auth = await AuthStorage.create(join(root, 'agent.db'));
    try {
      const personalCred = { ...codexCred('personal', email, 'plus'), accountId: undefined, orgId: 'personal-org' };
      await auth.credentials.set(provider, [
        personalCred,
        { ...codexCred('work', email, 'pro'), accountId: undefined, orgId: 'work-org' },
        { ...codexCred('legacy', email, 'plus'), accountId: undefined },
        { ...codexCred('org-only', email, 'pro'), email: undefined, accountId: undefined, orgId: 'org-only' },
      ]);
      const [personal, work, legacy, orgOnly] = auth.credentials.list(provider);
      const initialSettings = await Settings.loadReadOnly({ cwd, agentDir: root });
      expect(providerPriorityState(auth, initialSettings, provider)).toEqual({
        preferredId: undefined,
        switchableIds: new Set([personal!.id, work!.id]),
      });

      // 旧账号只剩共有邮箱，会命中多个账号；只有 orgId 的账号不能构造有效选择器。
      for (const row of [legacy!, orgOnly!]) {
        await expect(setPreferredProviderAccount(auth, root, cwd, provider, row.id)).rejects.toThrow('缺少唯一身份标识');
      }
      expect(await readFile(config, 'utf8')).toBe(unmatchedPolicy);

      await setPreferredProviderAccount(auth, root, cwd, provider, work!.id);
      // 另一个组织退出时，不能清掉仍登录的优先账号策略。
      await cleanupRemovedAccountPolicy(root, cwd, provider, personalCred);

      const reloaded = await Settings.loadReadOnly({ cwd, agentDir: root });
      expect(providerPriorityState(auth, reloaded, provider).preferredId).toBe(work!.id);
      expect(await auth.keys.get(provider, 'scoped-session')).toBe('access-token-work');
    } finally {
      auth.close();
    }
  });

  test('拒绝提升同时命中多个组织的手写策略，并保留原配置', async () => {
    const root = await tempDir();
    const cwd = join(root, 'workspace');
    const config = join(root, 'config.yml');
    const provider = 'openai-codex';
    const email = 'shared@example.test';
    const broadPolicy = [
      'auth:',
      '  accountPolicies:',
      `    - provider: ${provider}`,
      '      account:',
      `        email: ${email}`,
      '      reservePct: 15',
      '',
    ].join('\n');
    await writeFile(config, broadPolicy);

    const auth = await AuthStorage.create(join(root, 'agent.db'));
    try {
      await auth.credentials.set(provider, [
        { ...codexCred('personal', email, 'plus'), orgId: 'personal-org' },
        { ...codexCred('work', email, 'pro'), orgId: 'work-org' },
      ]);
      const [personal] = auth.credentials.list(provider);
      await expect(setPreferredProviderAccount(auth, root, cwd, provider, personal!.id))
        .rejects.toThrow('matches 2 stored OAuth accounts');
      expect(await readFile(config, 'utf8')).toBe(broadPolicy);
    } finally {
      auth.close();
    }
  });

  test('路由生效：新会话与未固定会话切换至优先账号、保留显式固定、优先号限额后自动回落', async () => {
    const root = await tempDir();
    const cwd = join(root, 'workspace');
    const auth = await AuthStorage.create(join(root, 'agent.db'));
    try {
      const cred1 = codexCred('1', 'alpha@example.com', 'plus');
      const cred2 = codexCred('2', 'beta@example.com', 'pro');
      await auth.credentials.set('openai-codex', [cred1, cred2]);
      const [row1, row2] = auth.credentials.list('openai-codex') as [
        ReturnType<typeof auth.credentials.list>[number],
        ReturnType<typeof auth.credentials.list>[number],
      ];

      // 1) 未固定会话先前自动粘滞在 #1；显式固定会话固定在 #1。
      auth.sessions.pin('openai-codex', 'session-auto', row1.id, { restoredAtMs: Date.now() });
      auth.sessions.pin('openai-codex', 'session-explicit', row1.id);

      const beforePolicies = cfgAuthAccountPolicies.get(await Settings.loadReadOnly({ cwd, agentDir: root }));
      await setPreferredProviderAccount(auth, root, cwd, 'openai-codex', row2.id);
      const settings = await Settings.loadReadOnly({ cwd, agentDir: root });
      const afterPolicies = cfgAuthAccountPolicies.get(settings);
      expect([...changedPolicyProviders(beforePolicies, afterPolicies)]).toEqual(['openai-codex']);

      // 2) 释放非显式自动粘滞，保留显式 /session pin。
      releaseAutomaticSticky(auth, 'session-auto', 'openai-codex');
      releaseAutomaticSticky(auth, 'session-explicit', 'openai-codex');
      alignSessionAutomaticStickies(auth, settings, 'session-explicit');

      expect(await auth.keys.get('openai-codex', 'session-new')).toBe('access-token-2');
      expect(await auth.keys.get('openai-codex', 'session-auto')).toBe('access-token-2');
      expect(await auth.keys.get('openai-codex', 'session-explicit')).toBe('access-token-1');

      // 3) 优先号 #2 触发 429 限额后，SDK 自动回落到备用号 #1。
      const rotation = await auth.limits.rotate('openai-codex', 'session-new', {
        error: Object.assign(new Error('429 usage_limit_reached'), { status: 429 }),
        credentialId: row2.id,
        apiKey: 'access-token-2',
      });
      expect(rotation.switched).toBe(true);
      expect(await auth.keys.get('openai-codex', 'session-new')).toBe('access-token-1');
    } finally {
      auth.close();
    }
  });

  test('用量视图投影：匹配本地凭据编号、展示统一脱敏标签与当前优先标记且不泄露隐私', async () => {
    const root = await tempDir();
    const cwd = join(root, 'workspace');
    const auth = await AuthStorage.create(join(root, 'agent.db'));
    try {
      await auth.credentials.set('openai-codex', [
        codexCred('1', 'alice@example.com', 'plus'),
        codexCred('2', 'bob@work.example.com', 'pro'),
      ]);
      const [row1, row2] = auth.credentials.list('openai-codex') as [
        ReturnType<typeof auth.credentials.list>[number],
        ReturnType<typeof auth.credentials.list>[number],
      ];
      await setPreferredProviderAccount(auth, root, cwd, 'openai-codex', row2.id);
      const settings = await Settings.loadReadOnly({ cwd, agentDir: root });
      const reports: UsageReport[] = [
        {
          provider: 'openai-codex',
          fetchedAt: 1_700_000_000_000,
          metadata: { email: 'alice@example.com', accountId: 'codex-acc-1', planType: 'plus' },
          limits: [{
            id: 'openai-codex:primary',
            label: '5h limit',
            scope: { provider: 'openai-codex', accountId: 'codex-acc-1', windowId: '5h' },
            window: { id: '5h', label: '5h', durationMs: 5 * 3600_000 },
            amount: { unit: 'percent', usedFraction: 0.96, remainingFraction: 0.04 },
            status: 'warning',
          }],
        },
        {
          provider: 'openai-codex',
          fetchedAt: 1_700_000_000_000,
          metadata: { email: 'bob@work.example.com', accountId: 'codex-acc-2', planType: 'pro' },
          limits: [{
            id: 'openai-codex:primary',
            label: '5h limit',
            scope: { provider: 'openai-codex', accountId: 'codex-acc-2', windowId: '5h' },
            window: { id: '5h', label: '5h', durationMs: 5 * 3600_000 },
            amount: { unit: 'percent', usedFraction: 0.04, remainingFraction: 0.96 },
            status: 'ok',
          }],
        },
      ];

      const projected = await projectProviderUsage(reports, join(root, 'models.yml'), { authStorage: auth, settings });
      expect(projected).toHaveLength(1);
      expect(projected[0]!.accounts.map(item => ({
        credentialId: item.credentialId,
        label: item.label,
        preferred: item.preferred,
        switchable: item.switchable,
      }))).toEqual([
        { credentialId: row1.id, label: `a•••@e••• #${row1.id} · Plus`, preferred: undefined, switchable: true },
        { credentialId: row2.id, label: `b•••@w••• #${row2.id} · Pro`, preferred: true, switchable: true },
      ]);
      const serialized = JSON.stringify(projected);
      expect(serialized).not.toContain('alice@example.com');
      expect(serialized).not.toContain('bob@work.example.com');
      expect(serialized).not.toContain('codex-acc-1');
      expect(serialized).not.toContain('codex-acc-2');
    } finally {
      auth.close();
    }
  });
});
