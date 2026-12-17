/** 锁定版 SDK 真实读取隔离配置并访问本地额度端点，不借用测试进程的环境凭据。 */
import { expect, test } from 'bun:test';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ProviderUsageSnapshot } from '@omp-bot/protocol';

const moduleUrl = pathToFileURL(join(import.meta.dir, 'provider-usage.ts')).href;
const runner = `import { readProviderUsage } from ${JSON.stringify(moduleUrl)};
const result = await readProviderUsage(process.cwd(), process.cwd(), { refresh: process.argv.at(-1) === 'refresh', paths: [] });
process.stdout.write(JSON.stringify(result));`;

async function fixture(run: (setup: {
  /** 临时原生配置根。 */ dir: string;
  /** 读取或主动刷新原生快照。 */ read: (refresh?: boolean) => Promise<ProviderUsageSnapshot>;
  /** 测试服务看到的请求路径。 */ requests: string[];
  /** 更改请求端下一次读到的余额。 */ spend: (value: number) => void;
  /** 让服务在一次主动刷新中返回传输错误。 */ unavailable: () => void;
}) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'desktop-native-usage-'));
  const requests: string[] = [];
  let spend = 2;
  let unavailable = false;
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
    const { pathname } = new URL(req.url);
    requests.push(pathname);
    if (unavailable) return new Response(null, { status: 503 });
    if (req.headers.get('Authorization') !== 'Bearer sk-usage-fixture-only') return new Response(null, { status: 401 });
    if (pathname === '/key/info') return Response.json({ info: {
      spend, max_budget: 10, budget_duration: '7d', budget_reset_at: '2030-01-02T00:00:00Z',
    } });
    if (pathname === '/v2/user/info') return Response.json({
      spend: 0, max_budget: 0, user_id: 'fixture-private-account', user_email: 'fixture@example.invalid',
    });
    return new Response(null, { status: 404 });
  } });
  const models = Bun.YAML.stringify({ providers: {
    litellm: { api: 'openai-completions', apiKey: 'sk-usage-fixture-only', baseUrl: `${server.url.origin}/v1`, discovery: { type: 'litellm' } },
    'unsupported-test': { auth: 'none', api: 'openai-completions', baseUrl: `${server.url.origin}/v1`, models: [{ id: 'example' }] },
  } });
  try {
    await writeFile(join(dir, 'models.yml'), models);
    const env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR)$/i.test(key))),
      HOME: dir, USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA: dir,
    };
    async function read(refresh = false): Promise<ProviderUsageSnapshot> {
      const child = Bun.spawn([process.execPath, '--no-env-file', '-e', runner, refresh ? 'refresh' : 'read'],
        { cwd: dir, env, stdout: 'pipe', stderr: 'pipe' });
      const [output, error, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      expect(exit, error).toBe(0);
      return JSON.parse(output);
    }
    await run({ dir, read, requests, spend: value => { spend = value; }, unavailable: () => { unavailable = true; } });
    expect(await readFile(join(dir, 'models.yml'), 'utf8')).toBe(models);
    expect(await readdir(dir)).not.toContain('sessions');
  } finally {
    await server.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
}

test('同一原生缓存跨进程复用，主动刷新走用量端点、不做模型发现', async () => {
  await fixture(async ({ read, requests, spend, unavailable }) => {
    const initial = await read();
    expect(initial).toMatchObject({ intervalMs: 300_000, providers: [{ id: 'litellm', name: 'LiteLLM',
      accounts: [{ label: '账号 1', limits: [
        { label: '密钥预算 · 7 天', used: 2, remaining: 8, unit: '美元', remainingPercent: 80, resetsAt: Date.UTC(2030, 0, 2) },
        { label: '用户预算', remaining: 0, remainingPercent: 0 },
      ] }],
    }] });
    expect(initial.providers).toHaveLength(1);
    expect(JSON.stringify(initial)).not.toMatch(/fixture-private-account|fixture@example|sk-usage-fixture/);
    expect(requests.slice().sort()).toEqual(['/key/info', '/v2/user/info']);
    spend(7);
    expect(await read()).toEqual(initial);
    expect(requests).toHaveLength(2);
    const refreshed = await read(true);
    const budget = refreshed.providers[0]?.accounts[0]?.limits[0];
    expect(budget).toMatchObject({ used: 7, remaining: 3 });
    expect(budget?.remainingPercent).toBeCloseTo(30);
    expect(requests.slice().sort()).toEqual(['/key/info', '/key/info', '/v2/user/info', '/v2/user/info']);
    unavailable();
    expect(await read(true)).toEqual({ intervalMs: 300_000, providers: [], status: 'failed' });
  });
}, 60_000);

test('关闭自动刷新时不查询认证或用量端点，手动查询仍走原生端点', async () => {
  await fixture(async ({ dir, read, requests }) => {
    await writeFile(join(dir, 'config.yml'), 'usage:\n  refreshInterval: off\n');
    expect(await read()).toEqual({ intervalMs: null, providers: [] });
    expect(requests).toEqual([]);
    const refreshed = await read(true);
    expect(refreshed).toMatchObject({ intervalMs: null, providers: [{ id: 'litellm' }] });
    expect(requests.slice().sort()).toEqual(['/key/info', '/v2/user/info']);
  });
}, 60_000);
