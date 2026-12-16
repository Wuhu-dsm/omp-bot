import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthStorage } from '@oh-my-pi/pi-ai';
import { getOAuthProviders, isLoginListed } from '@oh-my-pi/pi-ai/oauth';
import { ModelRegistry, Settings } from '@oh-my-pi/pi-coding-agent';
import { providerDetail, providerDirectory } from './provider-directory.ts';

async function withRegistry(run: (fixture: {
  /** 隔离配置与缓存。 */ root: string;
  /** 真实原生凭据存储。 */ auth: AuthStorage;
}) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'omp-provider-directory-'));
  try {
    const auth = await AuthStorage.create(join(root, 'agent.db'));
    try { await run({ root, auth }); }
    finally { auth.close(); }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const baseUrl = 'https://provider-directory.invalid/v1';
const models = {
  'fixture-dialogue': ['chat', 'openai-completions', '对话'],
  'fixture-tiny': ['tiny', 'openai-completions', '轻量模型'],
  'fixture-paint': ['image', 'openai-images', '图片生成'],
  'fixture-speak': ['tts', 'openai-speech', '语音合成'],
  'fixture-listen': ['stt', 'openai-transcriptions', '语音识别'],
  'fixture-judge': ['judge', 'openai-decisions', '评判'],
  'fixture-vector': ['embedding', 'openai-embeddings', '向量嵌入'],
  'fixture-rank': ['rerank', 'openrouter-rerank', '重排序'],
  'fixture-video': ['video', 'openrouter-video', '视频生成'],
};

test('添加菜单与原生可见入口、根顺序、组内顺序和别名一致', async () => {
  await withRegistry(async ({ root, auth }) => {
    const disabled = ['openai-codex', 'google-ai-ultra'];
    const settings = Settings.isolated({ disabledProviders: disabled });
    const registry = new ModelRegistry(auth, join(root, 'models.yml'), { settings });
    const { brands } = providerDirectory(registry, settings, []);
    const native = getOAuthProviders().filter(entry => isLoginListed(entry, auth.credentials) &&
      !disabled.includes(entry.id) && !disabled.includes(entry.storeCredentialsAs ?? entry.id));
    const byId = new Map(native.map(entry => [entry.id, entry]));
    const rootOrder = [...new Set(native.map(entry => entry.loginGroup?.title ?? entry.id))];
    expect(brands.map(brand => {
      const entry = byId.get(brand.entries[0]!.id)!;
      return entry.loginGroup?.title ?? entry.id;
    })).toEqual(rootOrder);
    for (const brand of brands) {
      const first = byId.get(brand.entries[0]!.id)!;
      const siblings = first.loginGroup
        ? native.filter(entry => entry.loginGroup?.title === first.loginGroup?.title)
          .sort((a, b) => a.loginGroup!.order - b.loginGroup!.order)
        : [first];
      expect(brand.entries.map(({ id, target }) => [id, target])).toEqual(
        siblings.map(entry => [entry.id, entry.storeCredentialsAs ?? entry.id]),
      );
    }
    expect(brands.find(brand => brand.entries.some(entry => entry.id === 'google'))).toMatchObject({ title: 'Gemini API key' });
    expect(brands.flatMap(brand => brand.entries).some(entry => entry.id === 'openai-codex-device')).toBe(false);
    expect(brands.flatMap(brand => brand.entries).find(entry => entry.id === 'anthropic-long-lived')?.target).toBe('anthropic');
  });
});

test('已配置目录包含存储、配置、运行时、免密和插件来源，并按原生集合标记各类模型', async () => {
  await withRegistry(async ({ root, auth }) => {
    const path = join(root, 'models.yml');
    await Bun.write(path, JSON.stringify({ providers: {
      'fixture-keyless': { auth: 'none', baseUrl, models: Object.entries(models).map(([id, [kind, api]]) => ({
        id, kind, api, name: id, headers: { 'X-Opaque': 'secret-header-fixture' },
      })) },
      'fixture-config-only': { baseUrl },
      'fixture-protected': { auth: 'oauth', baseUrl, api: 'openai-completions', models: [{ id: 'listed-without-auth' }] },
    } }));
    await auth.credentials.set('anthropic', { type: 'oauth', access: 'stored-grant-fixture', refresh: 'stored-refresh-fixture',
      expires: 4_000_000_000_000, email: 'alias@example.net' });
    await auth.credentials.set('lm-studio', { type: 'api_key', key: 'lm-studio-local', source: 'login' });
    auth.keys.setRuntime('deepseek', 'runtime-key-fixture');
    const settings = Settings.isolated({ disabledProviders: ['anthropic'] });
    const registry = new ModelRegistry(auth, path, { settings });
    expect(registry.getError()?.message).toBeUndefined();
    const pluginId = 'fixture-provider-plugin';
    const pluginSource = 'provider-directory-test';
    try {
      registry.registerProvider(pluginId, { oauth: {
        name: 'Fixture provider', async login() { throw new Error('目录浏览不应发起登录'); },
      } }, pluginSource);
      const { configured, brands } = providerDirectory(registry, settings, [pluginId]);
      const byId = new Map(configured.map(entry => [entry.id, entry]));
      expect(byId.get('anthropic')).toMatchObject({ signedIn: true, available: false, sources: ['账号登录'] });
      expect(byId.get('lm-studio')?.signedIn).toBe(true);
      expect(byId.get('deepseek')?.signedIn).toBe(false);
      expect(byId.get('fixture-keyless')?.signedIn).toBe(false);
      expect(byId.has('anthropic-long-lived')).toBe(false);
      expect(byId.get('lm-studio')?.sources).toContain('免密');
      expect(byId.get('lm-studio')?.sources).not.toContain('密钥');
      expect(byId.get('fixture-config-only')).toMatchObject({ available: false, sources: ['配置文件'] });
      expect(byId.get('deepseek')?.sources).toContain('运行时');
      expect(byId.get('fixture-keyless')).toMatchObject({ available: true, sources: ['配置文件', '免密'] });
      expect(byId.get(pluginId)?.sources).toContain('插件');
      expect(brands.find(brand => brand.title === 'Fixture provider')?.entries[0]).toMatchObject({ id: pluginId, source: '插件' });
      // 搜索由内置 web 运行器提供，不能在 models.yml 中声明 web-search 传输。
      expect(providerDetail(registry, 'web').models.some(model => model.type === '搜索')).toBe(true);
      const detail = providerDetail(registry, 'fixture-keyless');
      const methods = new Map(detail.models.map(model => [model.id, model]));
      expect([...methods.keys()].sort()).toEqual(registry.getProviderModels('fixture-keyless').map(model => model.id).sort());
      expect(detail.models.filter(model => model.available).map(model => model.id).sort()).toEqual(
        registry.getAvailableForProviders(new Set(['fixture-keyless']), 'all').map(model => model.id).sort(),
      );
      for (const [id, [, , type]] of Object.entries(models)) expect(methods.get(id)).toMatchObject({ type, available: true });
      expect(JSON.stringify(detail)).not.toContain('secret-header-fixture');
      expect(providerDetail(registry, 'fixture-protected')).toMatchObject({ state: 'unauthorized', models: [
        { id: 'listed-without-auth', available: false },
      ] });
      expect(providerDetail(registry, 'fixture-config-only').state).toBe('empty');
      expect(providerDetail(registry, 'anthropic-long-lived')).toMatchObject({ id: 'anthropic', accounts: [{ remote: false }] });
    } finally {
      registry.clearSourceRegistrations(pluginSource);
    }
  });
});

test('配置出错时仍列已配置环境来源，不把可借用的密钥当成 OAuth 登录', async () => {
  await withRegistry(async ({ root, auth }) => {
    const path = join(root, 'models.yml');
    await Bun.write(path, 'providers: private-invalid-value');
    const apiKey = Bun.env.XAI_API_KEY;
    const token = Bun.env.XAI_OAUTH_TOKEN;
    try {
      Bun.env.XAI_API_KEY = 'private-environment-key';
      delete Bun.env.XAI_OAUTH_TOKEN;
      const settings = Settings.isolated();
      const registry = new ModelRegistry(auth, path, { settings });
      const catalog = providerDirectory(registry, settings, []);
      expect(catalog.configured.find(entry => entry.id === 'xai')?.sources).toContain('环境变量');
      expect(catalog.configured.some(entry => entry.id === 'xai-oauth')).toBe(false);
      expect(catalog.warning).toBe('模型配置文件含有未能加载的内容，请检查 models.yml。');
      expect(JSON.stringify(catalog)).not.toContain('private-environment-key');
    } finally {
      if (apiKey === undefined) delete Bun.env.XAI_API_KEY;
      else Bun.env.XAI_API_KEY = apiKey;
      if (token === undefined) delete Bun.env.XAI_OAUTH_TOKEN;
      else Bun.env.XAI_OAUTH_TOKEN = token;
    }
  });
});

test('多个账号保留原生退出编号，只公开脱敏身份和原生远端退出能力', async () => {
  await withRegistry(async ({ root, auth }) => {
    const id = 'google-ai-ultra';
    const email = 'name.private@example.org';
    const grants = ['Workspace hidden', 'Other organization'].map((orgName, index) => ({
      type: 'oauth' as const, email, orgName, orgId: `organization-id-${index}`, accountId: `private-id-${index}`,
      scope: '', expires: 4_000_000_000_000, refresh: `private-refresh-${index}`, access: `private-access-${index}`,
    }));
    for (const grant of grants) await auth.credentials.upsert(id, grant);
    const registry = new ModelRegistry(auth, join(root, 'models.yml'), { settings: Settings.isolated() });
    const { accounts } = providerDetail(registry, id);
    expect(accounts.map(account => account.credentialId)).toEqual(auth.credentials.list(id).map(row => row.id));
    expect(accounts).toHaveLength(2);
    for (const account of accounts) {
      expect(account.remote).toBe(true);
      expect(account.label).toContain('n•••@e•••');
      expect(account.label).toContain('权限未开通');
    }
    expect(accounts[0]!.label).not.toBe(accounts[1]!.label);
    for (const value of [email, ...grants.flatMap(grant => [grant.orgName, grant.orgId, grant.accountId, grant.refresh, grant.access])]) {
      expect(JSON.stringify(accounts)).not.toContain(value);
    }
  });
});

test('动态目录区分待联网、实际为空、缓存与保留旧行的刷新失败', async () => {
  await withRegistry(async ({ root, auth }) => {
    const id = 'fixture-discovery';
    const path = join(root, 'models.yml');
    await Bun.write(path, JSON.stringify({ providers: { [id]: {
      auth: 'none', api: 'openai-completions', baseUrl, discovery: { type: 'openai-models-list' },
    } } }));
    const settings = Settings.isolated();
    let reply: 'empty' | 'models' | 'failure' = 'empty';
    let requests = 0;
    const options = { settings, async fetch() {
      requests++;
      if (reply === 'failure') throw new Error('discovery failure with private detail');
      return Response.json({ data: reply === 'empty' ? [] : [{ id: 'fixture-live-chat' }] });
    } };
    const registry = new ModelRegistry(auth, path, options);
    const initial = providerDirectory(registry, settings, []);
    expect(initial.configured.find(entry => entry.id === id)).toMatchObject({ available: false });
    expect(providerDetail(registry, id).state).toBe('pending');
    expect(requests).toBe(0);
    await registry.refreshDiscoverableProviders([id], 'online');
    expect(providerDetail(registry, id)).toMatchObject({ state: 'empty', models: [] });
    reply = 'models';
    await registry.refreshDiscoverableProviders([id], 'online');
    const online = providerDetail(registry, id);
    expect(online).toMatchObject({ state: 'ready', models: [{ id: 'fixture-live-chat', available: true }] });
    const cachedRegistry = new ModelRegistry(auth, path, options);
    expect(providerDetail(cachedRegistry, id)).toEqual({ ...online, state: 'cached' });
    reply = 'failure';
    await cachedRegistry.refreshDiscoverableProviders([id], 'online');
    expect(providerDetail(cachedRegistry, id)).toEqual({ ...online, state: 'failed' });
    expect(providerDirectory(cachedRegistry, settings, []).warning).toBe('部分供应商的模型刷新失败。');
  });
});
