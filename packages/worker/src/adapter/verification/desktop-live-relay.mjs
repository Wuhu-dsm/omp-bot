/** 正式离屏桌面验收的回环转发。凭据留在 Bun 进程中；不合成任何模型回复。 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assertExecutable, assertScratch, exeSuffix, samePath } from '../../../../../scripts/verification-platform.mjs';
import { makeFixture } from '../../../../../scripts/verify-s15-jobs-fixture.mjs';

const provider = 'workbuddy';
const model = process.env.OMP_M0_MODEL_ID ?? 'cn:deepseek-v4-flash';
const [root, jobTag, otherTag, probe] = process.argv.slice(2);
const emit = message => console.log(JSON.stringify(message));
let stage = '隔离参数', server;
try {
  assert.ok(samePath(process.execPath, assertExecutable(process.env.OMP_S15_BUN)));
  assert.equal(Bun.version, '1.4.5');
  assertScratch(root, 'omp-s15-desktop-live-');
  assertScratch(process.env.OMP_DAEMON_DIR, 'omp-daemon-smoke-');
  assert.ok([jobTag, otherTag, probe].every(value => /^[A-Z]+_[a-f0-9]{20}$/.test(value)));
  stage = '实际模型目录';
  const agent = join(root, 'agent');
  const sourceDir = process.env.OMP_BOT_AGENT_DIR;
  const source = Bun.YAML.parse(await Bun.file(join(sourceDir, 'models.yml')).text()).providers[provider];
  assert.ok(/^http:\/\/(?:127\.0\.0\.1|localhost):7863(?:\/v1)?\/?$/.test(source.baseUrl));
  assert.equal(source.api, 'openai-completions');
  assert.ok(typeof source.apiKey === 'string' && source.apiKey.length);
  const upstream = `http://127.0.0.1:7863${new URL(source.baseUrl).pathname.replace(/\/$/, '')}`;
  const catalog = await fetch(`${upstream}/models`, { headers: { authorization: `Bearer ${source.apiKey}` },
    redirect: 'error', signal: AbortSignal.timeout(10000) });
  emit({ type: 'discovery', status: catalog.status });
  assert.ok(catalog.ok && (await catalog.json()).data.some(entry => entry.id === model));
  stage = '隔离配置和夹具';
  await copyFile(join(sourceDir, 'models.db'), join(agent, 'models.db'));
  const [fail, pass] = await Promise.all([makeFixture(root, 'fail', { exitCode: 7 }), makeFixture(root, 'pass')]);
  // 使用同一解释器和探针的隔离副本，给模型和截图的命令都不含用户名或真实仓库路径。
  const bunName = `bun${exeSuffix}`;
  const bunCopy = join(root, 'jobs-a', bunName);
  await Promise.all([
    copyFile(process.execPath, bunCopy),
    copyFile(new URL('../../../../../scripts/verify-s15-jobs-fixture.mjs', import.meta.url), join(root, 'jobs-a', 'check.mjs')),
  ]);
  assertExecutable(bunCopy);
  const command = label => `./${bunName} --no-env-file check.mjs --fixture ../${label}`;
  const token = randomBytes(24).toString('hex');
  let call = 0;
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 120, async fetch(request) {
    const { pathname } = new URL(request.url);
    const isChat = request.method === 'POST' && /^\/(v1\/)?chat\/completions$/.test(pathname);
    if (request.headers.get('authorization') !== `Bearer ${token}` ||
        (!isChat && !(request.method === 'GET' && /^\/(v1\/)?models$/.test(pathname)))) return new Response(null, { status: 403 });
    let trace;
    try {
      const body = isChat ? await request.text() : undefined;
      if (isChat) {
        const { messages, tools, model: target } = JSON.parse(body);
        const incoming = messages.filter(m => m.role !== 'assistant' && m.role !== 'system').map(m => JSON.stringify(m.content) ?? '');
        const hits = value => incoming.filter(text => text.includes(value)).length;
        const kind = !tools?.length && messages.length === 1 && messages[0].role === 'user' ? 'probe' : 'session';
        trace = { id: ++call, kind, expectedModel: target === model, job: hits(jobTag), other: hits(otherTag),
          fail: hits(fail.marker), pass: hits(pass.marker), read: hits(probe),
          tools: { bash: !!tools?.some(t => t.function?.name === 'bash'), read: !!tools?.some(t => t.function?.name === 'read'),
            wait: !!tools?.some(t => t.function?.name === 'wait'), task: !!tools?.some(t => t.function?.name === 'task') } };
        emit({ type: 'request', trace });
        if (call > 24 || !trace.expectedModel) {
          emit({ type: 'response', id: trace.id, status: 429 });
          return new Response(null, { status: 429 });
        }
      }
      const headers = new Headers(request.headers);
      for (const key of ['host', 'connection', 'content-length', 'accept-encoding']) headers.delete(key);
      headers.set('authorization', `Bearer ${source.apiKey}`);
      const response = await fetch(`${upstream}/${isChat ? 'chat/completions' : 'models'}`, {
        method: request.method, headers, body, signal: request.signal, redirect: 'error', decompress: false,
      });
      if (trace) emit({ type: 'response', id: trace.id, status: response.status });
      // 错误状态保真，但不向模型、截图及日志复制供应商可能回显的请求头。
      if (!response.ok) {
        await response.body?.cancel();
        return new Response(null, { status: response.status });
      }
      return response;
    } catch {
      if (trace) emit({ type: 'response', id: trace.id, status: 502 });
      return new Response(null, { status: 502 });
    }
  } });
  const baseUrl = `${server.url.origin}${new URL(upstream).pathname.replace(/\/$/, '')}`;
  await Bun.write(join(agent, 'models.yml'), JSON.stringify({ providers: { [provider]: {
    baseUrl, api: source.api, apiKey: token, authHeader: true, models: [{ id: model, name: model }],
  } } }));
  await Bun.write(join(agent, 'config.yml'), JSON.stringify({ retry: { enabled: false }, rules: { enabled: false },
    skills: { enabled: false }, launch: { enabled: false } }));
  emit({ type: 'ready', bun: Bun.version, provider, model, fail: fail.marker, pass: pass.marker,
    command: `${command('fail')} & ${command('pass')} &` });
  // Node 关闭控制管道才退出；没有面向网络的验收控制入口。
  for await (const _ of Bun.stdin.stream()) { /* 不接受远端输入。 */ }
} catch (error) {
  emit({ type: 'failure', stage, name: error.name, code: error.code });
  process.exitCode = 1;
} finally {
  await server?.stop(true);
}
