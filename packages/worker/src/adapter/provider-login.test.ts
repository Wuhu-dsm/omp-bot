import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as nextTask } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { AuthStorage } from '@oh-my-pi/pi-ai';
import { registerOAuthProvider, unregisterOAuthProvider } from '@oh-my-pi/pi-ai/oauth';
import type { ModelRegistry } from '@oh-my-pi/pi-coding-agent';
import type { PrivateProviderStep } from '@omp-bot/protocol';
import { logoutProvider, ProviderLoginFlow } from './provider-login.ts';

async function state(flow: ProviderLoginFlow, predicate: (step: PrivateProviderStep) => boolean) {
  for (;;) {
    const step = await flow.next();
    if (predicate(step)) return step;
    if (step.result) throw new Error(`登录提前结束：${step.result}`);
  }
}

const question = (flow: ProviderLoginFlow) => state(flow, step => !!step.question);
const terminal = (flow: ProviderLoginFlow) => state(flow, step => !!step.result);

function registry(authStorage: AuthStorage, refreshProvider: ModelRegistry['refreshProvider'] = async () => {}):
  ConstructorParameters<typeof ProviderLoginFlow>[0] {
  // 认证、提示和凭据完全通过 SDK；不联网刷新与本次用例无关的模型。
  return { authStorage, refreshProvider, getError: () => undefined, getProviderDiscoveryState: () => undefined };
}

test('Cloudflare 原生多字段登录逐步保存，过时问题不能覆盖下一步', async () => {
  const auth = await AuthStorage.create(':memory:');
  const flow = new ProviderLoginFlow(registry(auth), 'cloudflare-ai-gateway', 'cloudflare');
  try {
    const token = await state(flow, step => !!step.question);
    expect(token.url).toContain('developers.cloudflare.com');
    flow.answer(token.question!.id, 'fixture-token');
    const account = await state(flow, step => !!step.question);
    expect(account.question?.label).toContain('账号 ID');
    expect(account.url).toBe(token.url);
    expect(() => flow.answer(token.question!.id, 'wrong')).toThrow();
    flow.answer(account.question!.id, 'fixture-account');
    const gateway = await state(flow, step => !!step.question);
    expect(gateway.question?.label).toContain('网关 ID');
    flow.answer(gateway.question!.id, 'fixture-gateway');
    const terminal = await state(flow, step => !!step.result);
    expect(terminal.result).toBe('saved');
    expect(terminal.url).toBeUndefined();
    expect(JSON.stringify(terminal)).not.toContain('fixture-token');
    const [entry] = auth.credentials.list('cloudflare-ai-gateway');
    expect(entry?.credential).toMatchObject({ type: 'api_key' });
    expect(await logoutProvider(registry(auth), 'cloudflare-ai-gateway', entry!.id, false)).toEqual({
      removed: true, remoteFailed: false, remaining: false,
    });
    expect(auth.credentials.list('cloudflare-ai-gateway')).toEqual([]);
  } finally {
    flow.cancel();
    auth.close();
  }
});

test('可空密钥由 SDK 决定是未保存还是保存默认值', async () => {
  const auth = await AuthStorage.create(':memory:');
  try {
    for (const [id, result] of [['ollama', 'unsaved'], ['lm-studio', 'saved']] as const) {
      const flow = new ProviderLoginFlow(registry(auth), id, id);
      const step = await question(flow);
      expect(step.question?.optional).toBe(true);
      flow.answer(step.question!.id, '');
      expect((await terminal(flow)).result).toBe(result);
    }
    expect(auth.credentials.list('ollama')).toEqual([]);
    expect(auth.credentials.list('lm-studio')[0]?.credential).toMatchObject({ type: 'api_key', key: 'lm-studio-local' });
  } finally {
    auth.close();
  }
});

test('原生风险确认停在待人工决定，取消不回答而且不保存账号', async () => {
  const auth = await AuthStorage.create(':memory:');
  const flow = new ProviderLoginFlow(registry(auth), 'antigravity-cli', 'risk');
  try {
    const step = await question(flow);
    expect(step.link).toBeUndefined();
    expect(step.question?.label).toContain('输入 yes');
    await flow.cancel();
    expect(await flow.next()).toMatchObject({ result: 'cancelled' });
    expect((await flow.next()).url).toBeUndefined();
    expect(auth.credentials.list('antigravity-cli')).toEqual([]);
  } finally {
    flow.cancel();
    auth.close();
  }
});

test('取消清除待发送的提示和链接，拒绝迟到答复与 SDK 进度', async () => {
  const id = 'desktop-login-cancel-fixture';
  const auth = await AuthStorage.create(':memory:');
  const settled = Promise.withResolvers<void>();
  registerOAuthProvider({ id, name: id, async login(ctrl) {
    try {
      ctrl.onAuth({ url: 'https://provider.invalid/device', instructions: 'Enter code: TEST-1234' });
      const answer = ctrl.onPrompt({ message: '专用输入' });
      ctrl.onProgress?.('Waiting for device authorization...');
      return await answer;
    } finally {
      ctrl.onProgress?.('fixture-secret-must-not-be-shown');
      settled.resolve();
    }
  } });
  const flow = new ProviderLoginFlow(registry(auth), id, 'cancel');
  try {
    const step = await question(flow);
    const progress = await state(flow, update => update.message.includes('等待授权完成'));
    expect(progress.question?.id).toBe(step.question?.id);
    expect(progress.code).toBe('TEST-1234');
    expect(progress.url).toBe('https://provider.invalid/device');
    const waiting = flow.next();
    flow.cancel();
    expect(await waiting).toMatchObject({ result: 'cancelled' });
    expect(await flow.next()).toEqual({ operation: 'cancel', target: id, result: 'cancelled', message: '已取消登录。' });
    expect(() => flow.answer(step.question!.id, 'fixture-secret')).toThrow();
    await settled.promise;
    expect(auth.credentials.list(id)).toEqual([]);
  } finally {
    flow.cancel();
    unregisterOAuthProvider(id);
    auth.close();
  }
});

test('SDK 已失败时，不再交付排队中的旧授权链接和问题', async () => {
  const id = 'desktop-login-expired-fixture';
  const auth = await AuthStorage.create(':memory:');
  registerOAuthProvider({ id, name: id, async login(ctrl) {
    ctrl.onAuth({ url: 'https://provider.invalid/authorize' });
    throw new Error('夹具模拟授权已过期');
  } });
  const flow = new ProviderLoginFlow(registry(auth), id, 'expired');
  try {
    // 让 SDK 的失败先于下一次 UI 拉取被处理。
    await nextTask();
    expect(await flow.next()).toEqual({ operation: 'expired', target: id, result: 'failed', message: '供应商登录失败，请重试。' });
    expect(auth.credentials.has(id)).toBe(false);
  } finally {
    await flow.cancel();
    unregisterOAuthProvider(id);
    auth.close();
  }
});

test('取消即时撤下授权步骤，但等待原生流程释放资源才确认回收', async () => {
  const id = 'desktop-login-reclaim-fixture';
  const auth = await AuthStorage.create(':memory:');
  const released = Promise.withResolvers<void>();
  registerOAuthProvider({ id, name: id, async login(ctrl) {
    try {
      ctrl.onAuth({ url: 'https://provider.invalid/authorize' });
      return await ctrl.onPrompt({ message: '输入授权码', secret: true });
    } finally {
      await released.promise;
    }
  } });
  const flow = new ProviderLoginFlow(registry(auth), id, 'reclaim');
  try {
    const step = await question(flow);
    const cancel = flow.cancel();
    let acknowledged = false;
    void Promise.resolve(cancel).then(() => { acknowledged = true; });
    expect((await flow.next()).result).toBe('cancelled');
    expect(acknowledged).toBe(false);
    expect(() => flow.answer(step.question!.id, '未提交的夹具值')).toThrow('登录问题已失效');
    released.resolve();
    await cancel;
    expect(auth.credentials.has(id)).toBe(false);
  } finally {
    released.resolve();
    await flow.cancel();
    unregisterOAuthProvider(id);
    auth.close();
  }
});

test('别名的凭据与刷新使用实际目标，发现失败不暴露原始诊断', async () => {
  const id = 'desktop-login-alias-fixture';
  const target = 'desktop-login-target-fixture';
  const auth = await AuthStorage.create(':memory:');
  registerOAuthProvider({ id, name: id, storeCredentialsAs: target,
    login: ctrl => ctrl.onPrompt({ message: '粘贴测试密钥' }) });
  const refreshed = Promise.withResolvers<string>();
  const models = registry(auth, async (provider, strategy) => refreshed.resolve(`${provider}:${strategy}`));
  models.getProviderDiscoveryState = provider => provider === target ? { provider, status: 'unavailable',
    optional: false, stale: true, models: [], error: '原生诊断可能包含 fixture-private-key' } : undefined;
  const flow = new ProviderLoginFlow(models, id, 'refresh');
  try {
    flow.answer((await question(flow)).question!.id, 'fixture-private-key');
    const step = await terminal(flow);
    expect(step).toMatchObject({ result: 'refreshFailed', target });
    expect(JSON.stringify(step)).not.toContain('fixture-private-key');
    expect(await refreshed.promise).toBe(`${target}:online`);
    expect(auth.credentials.has(target)).toBe(true);
    expect(auth.credentials.has(id)).toBe(false);
  } finally {
    flow.cancel();
    unregisterOAuthProvider(id);
    auth.close();
  }
});

// 测试实际 SDK 网络分支时，在子进程拦截全部 fetch；不改变其他测试的环境和网络。
const isolated = process.env.OMP_PROVIDER_LOGIN_TEST_DIR;
if (!isolated) {
  test('原生登录网络分支使用隔离进程和固定响应', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omp-provider-login-'));
    try {
      const child = Bun.spawn([process.execPath, 'test', fileURLToPath(import.meta.url), '--test-name-pattern', '^隔离：'], {
        env: { ...process.env, OMP_PROVIDER_LOGIN_TEST_DIR: root, PI_CODING_AGENT_DIR: root,
          PI_AUTH_NO_BORROW: '1', KIMI_CODE_OAUTH_HOST: 'https://kimi-fixture.invalid', OTARI_BASE_URL: '' },
        stdout: 'pipe', stderr: 'pipe', signal: AbortSignal.timeout(12_000),
      });
      const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
      if (code !== 0) throw new Error(`${stdout}\n${stderr}`);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 15_000);
} else {
  const localFetch = globalThis.fetch;
  async function withTransport(run: (auth: AuthStorage) => Promise<void>,
    respond: (url: URL, init?: RequestInit) => Response | Promise<Response>) {
    const auth = await AuthStorage.create(':memory:');
    globalThis.fetch = Object.assign((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && ['/callback', '/oauth2callback'].includes(url.pathname)) {
        return localFetch(input, init);
      }
      return Promise.resolve(respond(url, init));
    }, localFetch);
    try { await run(auth); }
    finally { globalThis.fetch = localFetch; auth.close(); }
  }

  test('隔离：GitHub 企业域名可留空，设备授权使用原生目标主机', async () => {
    for (const domain of ['', 'company.ghe.com']) {
      const host = domain || 'github.com';
      const requests: string[] = [];
      await withTransport(async auth => {
        const flow = new ProviderLoginFlow(registry(auth), 'github-copilot', 'enterprise');
        const step = await question(flow);
        expect(step.question?.optional).toBe(true);
        flow.answer(step.question!.id, domain);
        const device = await state(flow, update => !!update.code);
        expect(device.code).toBe('ABCD-TEST');
        expect(requests[0]).toBe(`https://${host}/login/device/code`);
        flow.cancel();
        expect((await terminal(flow)).result).toBe('cancelled');
      }, url => {
        requests.push(url.toString());
        return Response.json({ verification_uri: `https://${host}/login/device`, user_code: 'ABCD-TEST',
          device_code: 'fixture-device', expires_in: 60, interval: 5 });
      });
    }
  });
  test('隔离：设备授权持续显示原生设备码，token 完成后写入 SDK', async () => {
    const approval = Promise.withResolvers<Response>();
    await withTransport(async auth => {
      const flow = new ProviderLoginFlow(registry(auth), 'kimi-code', 'device');
      const step = await state(flow, update => !!update.code);
      expect(step.code).toBe('TEST-0999');
      expect(step.url).toBe('https://kimi-fixture.invalid/verify?code=TEST-0999');
      const progress = await state(flow, update => update.message.includes('等待授权完成'));
      expect(progress.code).toBe('TEST-0999');
      expect(progress.question).toBeUndefined();
      approval.resolve(Response.json({ access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600 }));
      expect((await terminal(flow)).result).toBe('saved');
      expect(auth.credentials.list('kimi-code')[0]?.credential).toMatchObject({ type: 'oauth' });
    }, (url, init) => {
      expect(url.origin).toBe('https://kimi-fixture.invalid');
      if (url.pathname.endsWith('/device_authorization')) return Response.json({
        user_code: 'TEST-0999', device_code: 'fixture-device', verification_uri: 'https://kimi-fixture.invalid/verify',
        verification_uri_complete: 'https://kimi-fixture.invalid/verify?code=TEST-0999', expires_in: 60,
      });
      expect(url.pathname).toEndWith('/token');
      expect(String(init?.body)).toContain('device_code=fixture-device');
      return approval.promise;
    });
  });

  test('隔离：取消真实 OpenRouter 待确认流程只关闭回环监听，不交换授权或保存凭据', async () => {
    let outbound = 0;
    await withTransport(async auth => {
      const flow = new ProviderLoginFlow(registry(auth), 'openrouter', 'browser-cancel');
      try {
        const pending = await question(flow);
        const launch = new URL(pending.launchUrl!);
        expect(launch.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(launch.hostname) &&
          launch.pathname === '/launch').toBe(true);
        // 只检查本机监听；不跟随授权重定向、不向回调传入任何值。
        const options = { redirect: 'manual', headers: { connection: 'close' } } as const;
        const reply = await localFetch(launch, options);
        expect(reply.status >= 300 && reply.status < 400).toBe(true);
        await reply.body?.cancel();
        await flow.cancel();
        expect(await flow.next()).toEqual({
          operation: 'browser-cancel', target: 'openrouter', result: 'cancelled', message: '已取消登录。',
        });
        await expect(localFetch(launch, options)).rejects.toThrow();
        expect(auth.credentials.has('openrouter')).toBe(false);
      } finally {
        await flow.cancel();
      }
    }, () => {
      outbound++;
      throw new Error('未确认的 OAuth 不应访问外部端点');
    });
    expect(outbound).toBe(0);
  });

  test('隔离：OpenRouter 一次入口可粘贴密钥或在浏览器完成授权码交换', async () => {
    await withTransport(async auth => {
      const pasted = new ProviderLoginFlow(registry(auth), 'openrouter', 'openrouter-key');
      const paste = await question(pasted);
      expect(paste.question?.label).toContain('OpenRouter API 密钥');
      expect(paste.launchUrl).toContain('/launch');
      pasted.answer(paste.question!.id, 'sk-or-fixture-paste');
      expect((await terminal(pasted)).result).toBe('saved');
      expect(await auth.keys.peek('openrouter')).toBe('sk-or-fixture-paste');

      const browser = new ProviderLoginFlow(registry(auth), 'openrouter', 'openrouter-browser');
      const callbackPrompt = await question(browser);
      const callback = new URL(new URL(callbackPrompt.url!).searchParams.get('callback_url')!);
      callback.searchParams.set('code', 'fixture-browser-code');
      expect((await fetch(callback)).ok).toBe(true);
      const result = await terminal(browser);
      expect(result).toMatchObject({ result: 'saved', target: 'openrouter' });
      expect(result.question).toBeUndefined();
      expect(auth.credentials.list('openrouter').map(row => row.credential)).toContainEqual(
        expect.objectContaining({ type: 'api_key', key: 'sk-or-fixture-browser' }),
      );
    }, (url, init) => {
      expect(url.origin).toBe('https://openrouter.ai');
      if (url.pathname === '/api/v1/auth/key') {
        expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer sk-or-fixture-paste');
        return Response.json({});
      }
      expect(url.pathname).toBe('/api/v1/auth/keys');
      expect(JSON.parse(String(init?.body)).code).toBe('fixture-browser-code');
      return Response.json({ key: 'sk-or-fixture-browser' });
    });
  });

  test('隔离：Aliyun 仅在自定义区域要求地址，用量 Cookie 可跳过', async () => {
    const seen: string[] = [];
    await withTransport(async auth => {
      const flow = new ProviderLoginFlow(registry(auth), 'alibaba-token-plan', 'custom');
      const selected = await question(flow);
      expect(selected.question?.choices?.find(choice => choice.label === '自定义')?.value).toBe('3');
      flow.answer(selected.question!.id, '3');
      const endpoint = await question(flow);
      expect(endpoint.question?.label).toContain('API 基础地址');
      flow.answer(endpoint.question!.id, 'https://token-plan-fixture.invalid/v1/');
      flow.answer((await question(flow)).question!.id, 'fixture-key');
      const cookie = await question(flow);
      expect(cookie.question?.label).toContain('Cookie');
      expect(cookie.question?.optional).toBe(true);
      flow.answer(cookie.question!.id, '');
      expect((await terminal(flow)).result).toBe('saved');
      expect(seen).toEqual(['https://token-plan-fixture.invalid/v1/models']);
    }, (url, init) => {
      seen.push(url.toString());
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture-key');
      return Response.json({ data: [] });
    });
  });

  test('隔离：Otari 原生环境覆盖跳过区域和地址选择', async () => {
    process.env.OTARI_BASE_URL = 'https://otari-fixture.invalid/v1';
    try {
      await withTransport(async auth => {
        const flow = new ProviderLoginFlow(registry(auth), 'otari', 'env-endpoint');
        const step = await question(flow);
        expect(step.question?.label).toContain('密钥');
        expect(step.question?.choices).toBeUndefined();
        flow.answer(step.question!.id, 'fixture-otari-key');
        expect((await terminal(flow)).result).toBe('saved');
      }, url => {
        expect(url.toString()).toBe('https://otari-fixture.invalid/v1/models');
        return Response.json({ data: [] });
      });
    } finally {
      delete process.env.OTARI_BASE_URL;
    }
  });

  test('隔离：Kiro 动态选项的数字回传值选中真正的档案', async () => {
    const profiles = [
      { arn: 'arn:aws:codewhisperer:us-east-1:123:profile/first', profileName: '第一个档案' },
      { arn: 'arn:aws:codewhisperer:us-east-1:123:profile/second', profileName: '第二个档案' },
    ];
    await withTransport(async auth => {
      const flow = new ProviderLoginFlow(registry(auth), 'kiro', 'kiro');
      const method = await question(flow);
      expect(method.question?.choices?.map(choice => choice.value)).toEqual(['1', '2', '3', '4', '5']);
      flow.answer(method.question!.id, '4');
      const profile = await question(flow);
      expect(profile.question?.choices).toEqual([{ label: '第一个档案', value: '1' }, { label: '第二个档案', value: '2' }]);
      flow.answer(profile.question!.id, '2');
      expect((await terminal(flow)).result).toBe('saved');
      expect(auth.credentials.getOAuth('kiro')?.kiroProfileArn).toBe(profiles[1]!.arn);
    }, (url, init) => {
      if (url.pathname.endsWith('/device/authorization')) {
        expect(JSON.parse(String(init?.body)).loginProvider).toBe('Google');
        return Response.json({ deviceCode: 'fixture-device', userCode: 'KIRO-TEST',
          verificationUriComplete: 'https://kiro-fixture.invalid/device', intervalInMilliseconds: 100, expiresInMilliseconds: 60000 });
      }
      if (url.pathname.endsWith('/device/poll')) return Response.json({ accessToken: 'fixture-access', refreshToken: 'fixture-refresh' });
      expect(url.hostname).toMatch(/^management\.(?:us-east-1|eu-central-1)\.kiro\.dev$/);
      return Response.json({ profiles });
    });
  });

  test('隔离：Perplexity 电子邮件流程按响应要求二次验证码', async () => {
    await withTransport(async auth => {
      const flow = new ProviderLoginFlow(registry(auth), 'perplexity', 'email');
      const email = await question(flow);
      expect(email.question?.label).toContain('邮箱');
      flow.answer(email.question!.id, 'account@example.invalid');
      flow.answer((await question(flow)).question!.id, '111111');
      const totp = await question(flow);
      expect(totp.question?.label).toContain('验证器应用');
      flow.answer(totp.question!.id, '222222');
      const step = await terminal(flow);
      expect(step.result).toBe('saved');
      expect(JSON.stringify(step)).not.toContain('account@example.invalid');
      expect(auth.credentials.getOAuth('perplexity')?.email).toBe('account@example.invalid');
    }, (url, init) => {
      expect(url.origin).toBe('https://www.perplexity.ai');
      switch (url.pathname) {
        case '/api/auth/csrf': return Response.json({ csrfToken: 'fixture-csrf' });
        case '/api/auth/signin-email':
          expect(JSON.parse(String(init?.body)).email).toBe('account@example.invalid');
          return Response.json({});
        case '/api/auth/signin-otp':
          expect(JSON.parse(String(init?.body)).otp).toBe('111111');
          return Response.json({ status: 'totp_challenge_required', challenge_token: 'fixture-challenge' });
        case '/api/auth/totp/challenge-verify':
          expect(JSON.parse(String(init?.body))).toEqual({ token: 'fixture-challenge', code: '222222' });
          return Response.json({ token: 'fixture-jwt', status: 'success' });
        default: throw new Error('未预料到的 Perplexity 请求。');
      }
    });
  });

  test('隔离：未开通账号仍保存；远程注销失败只移除指定账号', async () => {
    const provider = 'google-ai-ultra';
    let revokeCalls = 0;
    let claims: Record<string, unknown>;
    await withTransport(async auth => {
      await auth.credentials.upsert(provider, {
        type: 'oauth', accountId: 'second', access: 'access-second', refresh: 'refresh-second', expires: Date.now() + 60000,
      });
      const flow = new ProviderLoginFlow(registry(auth), provider, 'access-off');
      const step = await state(flow, update => !!update.url);
      expect(step.question).toBeUndefined();
      const params = new URL(step.url!).searchParams;
      claims = { iss: 'https://accounts.google.com', aud: params.get('client_id'), nonce: params.get('nonce'),
        exp: Date.now() / 1000 + 3600, sub: 'first' };
      const callback = new URL(params.get('redirect_uri')!);
      callback.searchParams.set('state', params.get('state')!);
      callback.searchParams.set('code', 'fixture-google-code');
      expect((await fetch(callback)).ok).toBe(true);
      expect((await terminal(flow)).result).toBe('accessOff');
      const credential = auth.credentials.list(provider).find(row => row.credential.type === 'oauth' && row.credential.accountId === 'first')!;
      const refresh = Promise.withResolvers<string>();
      const models = registry(auth, async (id, strategy) => refresh.resolve(`${id}:${strategy}`));
      expect(await logoutProvider(models, provider, credential.id, true)).toEqual({ removed: true, remoteFailed: true, remaining: true });
      expect(await refresh.promise).toBe('google-ai-ultra:online');
      expect(await logoutProvider(models, provider, credential.id, true)).toEqual({ removed: false, remoteFailed: false, remaining: true });
      expect(auth.credentials.getOAuth(provider)?.accountId).toBe('second');
      expect(revokeCalls).toBe(1);
    }, (url, init) => {
      if (url.pathname === '/token') {
        expect(url.toString()).toBe('https://oauth2.googleapis.com/token');
        expect(String(init?.body)).toContain('code=fixture-google-code');
        const idToken = `fixture.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.fixture`;
        return Response.json({ access_token: 'access-first', refresh_token: 'refresh-first',
          expires_in: 3600, id_token: idToken, scope: 'openid' });
      }
      revokeCalls++;
      expect(url.toString()).toBe('https://oauth2.googleapis.com/revoke');
      expect(String(init?.body)).toBe('token=refresh-first');
      return Response.json({ error: 'fixture-revoke-denied' }, { status: 400 });
    });
  });
}
