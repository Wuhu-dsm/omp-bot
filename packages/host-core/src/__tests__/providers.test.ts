/** 直接启动受管配置进程，验证配置档、无会话登录、账号复核和进程隔离。 */
import { expect, test } from 'bun:test';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PrivateProviderStep, ProviderCatalog, ProviderDetail, ProviderLogout } from '@omp-bot/protocol';
import { spawnManagedWorker, reapManagedWorker } from '../process-tree.ts';

const entry = resolve(import.meta.dir, '../../../worker/src/main.ts');
const executable = process.env.OMP_BOT_TEST_WORKER;
const program = executable ? [executable] : [process.execPath, '--no-env-file', entry];

test('SDK 按原生环境选择配置档，显式目录不会串用默认凭据', async () => {
  async function directory(env: Record<string, string>) {
    const { OMP_PROFILE, PI_PROFILE, PI_CODING_AGENT_DIR, ...base } = process.env;
    const result = Bun.spawn([...program, '--agent-directory'], { env: { ...base, ...env }, stdout: 'pipe', stderr: 'pipe' });
    const text = await new Response(result.stdout).text();
    expect(await result.exited).toBe(0);
    return JSON.parse(text);
  }
  const explicit = join(tmpdir(), 'test-agent');
  expect(await directory({ PI_CODING_AGENT_DIR: explicit })).toBe(explicit);
  const profile = await directory({ OMP_PROFILE: 'desktop-check', PI_PROFILE: 'unused' });
  expect(profile).toContain('desktop-check');
  expect(profile).not.toContain('unused');
  expect(await directory({ PI_PROFILE: 'legacy' })).toContain('legacy');
  expect(await directory({ OMP_PROFILE: '', PI_PROFILE: 'unused' })).not.toContain('unused');
}, 20000);

test('独立配置管道拒绝聊天命令、错配答复和重复登录，跨进程只复用同一根的凭据', async () => {
  const root = await mkdtemp(join(tmpdir(), 'provider-pipe-'));
  const secret = `local-only-${randomUUID()}`;
  const agentDir = join(root, 'agent');
  const cwd = join(root, 'project');
  const second = join(root, 'second');
  const received: string[] = [];
  const events: unknown[] = [];
  async function start(dir = agentDir, project = cwd) {
    const worker = await spawnManagedWorker({ cwd: project, providersOnly: true, runtimeEpoch: 1, tabId: 'settings',
      config: { workerExecutable: program[0], workerPrefixArgs: program.slice(1), agentDir: dir, tempDir: root },
      onEvent: event => events.push(event), onUiRequest: id => events.push(id), onUnexpectedExit: () => events.push('exit') });
    worker.child.stdout?.on('data', chunk => received.push(chunk.toString()));
    worker.child.stderr?.on('data', chunk => received.push(chunk.toString()));
    return worker;
  }
  try {
    await Promise.all([agentDir, cwd, second, join(root, 'other')].map(path => mkdir(path)));
    const first = await start();
    try {
      const { client } = first;
      expect(client.helloAck?.capabilities).toEqual(['providers']);
      expect(await client.call('session.init').catch(error => error.code)).toBe('COMMAND_FAILED');
      const catalog = await client.call<ProviderCatalog>('providers.catalog', { paths: [] });
      expect(catalog.agentDir).toBe(agentDir);
      // Tavily 是无需联网验证的原生密钥入口，不把测试输入发往外部服务。
      expect(catalog.brands.some(group => group.entries.some(entry => entry.id === 'tavily'))).toBe(true);
      const operation = randomUUID();
      let step = await client.call<PrivateProviderStep>('providers.login', { operation, id: 'tavily' });
      while (!step.question && !step.result) step = await client.call<PrivateProviderStep>('providers.next', { operation });
      expect(step.question).toBeDefined();
      expect(await client.call('providers.login', { operation, id: 'google' }).catch(error => error.code)).toBe('COMMAND_FAILED');
      expect(await client.call('providers.answer', { operation, question: 'late', value: secret }).catch(error => error.code)).toBe('COMMAND_FAILED');
      await client.call('providers.answer', { operation, question: step.question!.id, value: secret });
      while (!step.result) step = await client.call<PrivateProviderStep>('providers.next', { operation });
      expect(['saved', 'refreshFailed']).toContain(step.result);
      expect(await client.call('providers.answer', { operation, question: 'late', value: secret }).catch(error => error.code)).toBe('COMMAND_FAILED');
    } finally { await reapManagedWorker(first); }
    for (const dir of [join(root, 'other'), agentDir]) {
      const worker = await start(dir, second);
      try {
        const { client } = worker;
        const catalog = await client.call<ProviderCatalog>('providers.catalog', { paths: [] });
        const detail = await client.call<ProviderDetail>('providers.detail', { id: 'tavily' });
        expect(JSON.stringify([catalog, detail]).includes(secret)).toBe(false);
        expect(detail.accounts.length).toBe(dir === agentDir ? 1 : 0);
        if (dir !== agentDir) continue;
        const result = await client.call<ProviderLogout>('providers.logout', {
          id: 'tavily', credentialId: detail.accounts[0].credentialId, remote: false });
        expect(result.removed).toBe(true);
      } finally { await reapManagedWorker(worker); }
    }
    expect(events).toEqual([]);
    expect(received.join('').includes(secret)).toBe(false);
    expect((await readdir(agentDir)).includes('sessions')).toBe(false);
    await writeFile(join(agentDir, 'config.yml'), 'auth:\n  broker:\n    url: http://127.0.0.1:1\n    token: local-test\n');
    const broker = await start();
    try {
      expect(await broker.client.call('providers.catalog', { paths: [] }).catch(error => error.message)).toContain('认证服务');
    } finally { await reapManagedWorker(broker); }
  } finally { await rm(root, { recursive: true, force: true }); }
}, 45000);
