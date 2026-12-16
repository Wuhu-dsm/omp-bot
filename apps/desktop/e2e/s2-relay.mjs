/** 只转发至已验证的本机真实模型。真实凭据只驻留在独立 Bun 进程。 */
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { authorize, fingerprint, requestEvidence, usageEvidence } from './s2-magic-wire.mjs';
import { upstreamSlots } from './s2-relay-slots.mjs';
import { authorizeOverview, overviewEvidence } from './s2-overview-wire.mjs';
import { mediaEvidence } from './s2-input-wire.mjs';

const emit = row => process.stdout.write(`${JSON.stringify(row)}\n`);
const pathPattern = /^\/(?:v1\/)?(models|chat\/completions)$/;
const modelPattern = /^[\w.:-]{1,128}$/;
let server;
let phase = '隔离配置';
try {
  const [agentDir, options] = process.argv.slice(2);
  const { models, marks, faults, budget, offline, magic, outputLimit, overview, inputMedia } = JSON.parse(options);
  const signatures = magic && !offline ? (await import('../../../packages/worker/src/adapter/verification/magic-catalog.mjs')).notices : [];
  if (Bun.version !== '1.4.5' || !models.every(id => modelPattern.test(id))) throw new Error('不支持的 Bun 版本或模型');
  const token = randomBytes(24).toString('hex');
  const provider = 'workbuddy';
  let source, upstream;
  if (!offline) {
    phase = '验证真实模型目录';
    const dir = process.env.OMP_BOT_AGENT_DIR ?? join(homedir(), '.omp', 'agent');
    source = Bun.YAML.parse(await Bun.file(join(dir, 'models.yml')).text()).providers[provider];
    if (!/^http:\/\/(?:127\.0\.0\.1|localhost):7863(?:\/v1)?\/?$/.test(source.baseUrl) ||
      source.api !== 'openai-completions' || typeof source.apiKey !== 'string' || !source.apiKey) {
      throw new Error('不是指定的回环供应商');
    }
    upstream = `http://127.0.0.1:7863${new URL(source.baseUrl).pathname.replace(/\/$/, '')}`;
    const response = await fetch(`${upstream}/models`, { headers: { authorization: `Bearer ${source.apiKey}` },
      signal: AbortSignal.timeout(10000), redirect: 'error' });
    emit({ type: 'discovery', status: response.status });
    if (!response.ok) throw new Error('真实模型目录不可用');
    const catalog = (await response.json()).data;
    if (!models.every(id => catalog.some(item => item.id === id))) throw new Error('真实目录缺少选定模型');
  }

  phase = '启动回环转发';
  const attempts = new Map();
  const lease = upstreamSlots(2);
  let count = 0;
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 120, async fetch(request) {
    const endpoint = pathPattern.exec(new URL(request.url).pathname)?.[1];
    const isChat = endpoint === 'chat/completions' && request.method === 'POST';
    const isCatalog = endpoint === 'models' && request.method === 'GET';
    if ((!isChat && !isCatalog) || request.headers.get('authorization') !== `Bearer ${token}`) {
      return new Response(null, { status: 403 });
    }
    let id, evidence, scope, release, responseOwnsLease = false;
    const aborted = () => { if (id) emit({ type: 'aborted', id, at: Date.now() }); };
    try {
      let body = isChat ? await request.text() : undefined;
      if (isChat) {
        const parsed = JSON.parse(body);
        const { messages, tools, model, reasoning_effort } = parsed;
        evidence = magic ? requestEvidence(body, parsed, marks, signatures) : undefined;
        scope = overview ? overviewEvidence(body, parsed, marks) : undefined;
        id = ++count;
        const incoming = messages.filter(m => m.role === 'user').map(m => JSON.stringify(m.content) ?? '');
        const content = messages.map(m => JSON.stringify(m.content) ?? '');
        const markNames = texts => Object.keys(marks).filter(key => texts.some(text => text.includes(marks[key])));
        const top = markNames(incoming.slice(0, 1));
        emit({ type: 'request', id, model: models.includes(model) ? model : null,
          effort: typeof reasoning_effort === 'string' && /^[a-z-]{1,24}$/.test(reasoning_effort) ? reasoning_effort : null,
          tools: (tools ?? []).map(tool => tool.function?.name).filter(name => /^[a-z][a-z0-9_]{0,35}$/i.test(name)),
          top, user: markNames(incoming), all: markNames(content), messages: messages.length,
          priorTools: messages.filter(m => m.role === 'tool').length, at: Date.now(), ...(evidence && { magic: evidence }),
          ...(inputMedia && { inputMedia: mediaEvidence(messages) }), ...(scope && { overview: scope }) });
        if (offline || id > budget || !models.includes(model) || evidence && !authorize(evidence, magic) ||
          scope && !authorizeOverview(scope)) {
          emit({ type: 'response', id, status: 403, fault: '门禁预算或离线边界' });
          return new Response(null, { status: 403 });
        }
        // 只延迟夹具指定的首个请求；并不拼装、修改或替换真实模型答复。
        if (id === 1 && magic?.hold) {
          const release = Bun.file(join(agentDir, '.s2-release'));
          const deadline = Date.now() + 20000;
          while (!request.signal.aborted && Date.now() < deadline && !await release.exists()) await Bun.sleep(25);
          request.signal.throwIfAborted();
          if (!await release.exists()) {
            emit({ type: 'response', id, status: 408, fault: '未完成用户输入，未发往上游' });
            return new Response(null, { status: 408 });
          }
        }
        const fault = faults.find(item => top.includes(item.mark) &&
          !tools?.some(tool => tool.function?.name === item.excludeTool) && !messages.some(message => message.role === 'tool') &&
          (!item.sessionAdmission || (!top.includes(item.excludeMark) && content.some(text => text.includes(marks[item.contextMark])))));
        if (fault) {
          const attempt = (attempts.get(fault.mark) ?? 0) + 1;
          attempts.set(fault.mark, attempt);
          if (attempt <= fault.count) {
            emit({ type: 'response', id, status: 429, fault: '预定限流' });
            if (fault.sessionAdmission) {
              // 模拟代理层拒绝并发准入，原生传输层不重发，由会话恢复层退避。
              return Response.json({ error: { message: 'Concurrent requests limit exceeded',
                rate_limit_type: 'max_parallel_requests' } }, {
                status: 429, headers: { 'retry-after': '3', rate_limit_type: 'max_parallel_requests' },
              });
            }
            return new Response(null, { status: 429, headers: { 'retry-after': '1' } });
          }
        }
        if (outputLimit !== undefined) {
          // 验证真实上游超短输出的独立场景；只限制上游输出，不改响应或用户正文。
          delete parsed.max_completion_tokens;
          parsed.max_tokens = outputLimit;
          body = JSON.stringify(parsed);
        }
      } else {
        emit({ type: 'catalog' });
        if (offline) return new Response(null, { status: 403 });
      }
      const headers = new Headers(request.headers);
      for (const key of ['host', 'connection', 'content-length', 'accept-encoding']) headers.delete(key);
      headers.set('authorization', `Bearer ${source.apiKey}`);
      release = await lease(request.signal);
      request.signal.throwIfAborted();
      if (id) emit({ type: 'forwarded', id, hash: (evidence || scope) && fingerprint(body), dispatchedAt: Date.now(), maxTokens: outputLimit });
      const observeStream = Boolean(evidence || scope && scope.kind !== 'other');
      const response = await fetch(`${upstream}/${endpoint}`, { method: request.method, headers, body,
        signal: request.signal, redirect: 'error', decompress: observeStream });
      const headersAt = Date.now();
      if (!response.ok) {
        let fault;
        if (response.status === 503) {
          // 只认这一固定分类；不回显供应商错误响应或其他 code。
          const payload = await response.json().catch(() => null);
          if ((payload?.error?.code ?? payload?.code) === 'no_healthy_account') fault = 'no_healthy_account';
        } else await response.body?.cancel();
        request.signal.throwIfAborted();
        if (id) emit({ type: 'response', id, status: response.status, fault, headersAt });
        const retryAfter = response.headers.get('retry-after');
        return new Response(null, { status: response.status, headers: retryAfter ? { 'retry-after': retryAfter } : {} });
      }
      if (id) emit({ type: 'response', id, status: response.status, headersAt });
      if (!response.body) return response;
      const usage = observeStream ? usageEvidence() : undefined;
      const reader = response.body.getReader();
      let finished = false, cancelling, terminalSeen = false;
      // HTTP 租约仍等 socket 终止；另记真实 SSE 终态，避免把 SDK 在 usage 后断流当成模型未完成。
      const recordTerminal = eof => {
        if (terminalSeen || !usage) return;
        const terminal = usage.terminal(eof);
        if (terminal) {
          terminalSeen = true;
          emit({ type: 'stream-terminal', id, at: Date.now(), ...terminal });
        }
      };
      const done = kind => {
        if (finished) return;
        finished = true;
        request.signal.removeEventListener('abort', cancel);
        if (kind === 'aborted') aborted();
        else if (id && kind === 'error') emit({ type: 'response', id, status: 502 });
        else if (id) {
          const finalUsage = usage?.result();
          recordTerminal(true);
          emit({ type: 'stream-end', id, at: Date.now(), ...(usage && { usage: finalUsage }) });
        }
        release();
      };
      const cancel = () => cancelling ??= reader.cancel().then(() => done('aborted'), () => done('aborted'));
      request.signal.addEventListener('abort', cancel, { once: true });
      if (request.signal.aborted) void cancel();
      const streamed = new ReadableStream({
        async pull(controller) {
          try {
            const chunk = await reader.read();
            if (cancelling) return;
            if (chunk.done) {
              done(request.signal.aborted ? 'aborted' : 'end');
              controller.close();
            } else {
              if (usage) {
                usage.push(chunk.value);
                recordTerminal(false);
              }
              controller.enqueue(chunk.value);
            }
          } catch (error) {
            if (!cancelling) done(request.signal.aborted ? 'aborted' : 'error');
            controller.error(error);
          }
        },
        cancel,
      });
      const responseHeaders = new Headers(response.headers);
      if (observeStream) {
        responseHeaders.delete('content-encoding');
        responseHeaders.delete('content-length');
      }
      const forwarded = new Response(streamed, { status: response.status, headers: responseHeaders });
      responseOwnsLease = true;
      return forwarded;
    } catch {
      if (request.signal.aborted) {
        aborted();
        return new Response(null, { status: 499 });
      }
      if (id) emit({ type: 'response', id, status: 502 });
      return new Response(null, { status: 502 });
    } finally {
      if (!responseOwnsLease) release?.();
    }
  } });
  const sourceModel = id => Array.isArray(source?.models) ? source.models.find(item => item.id === id) : undefined;
  // 回环域名不能识别真实上游方言；显式声明该供应商已知的 OpenAI 努力等级协议。
  const directory = models.map(id => {
    const actual = sourceModel(id);
    // 目录只返回 ID；视觉专场由真实上游作答未明示的图片颜色，并独立核验请求中的图像块。
    const input = inputMedia === 'vision' ? ['text', 'image'] : ['text'];
    return { id, name: id, input, supportsTools: true, reasoning: true,
      contextWindow: actual?.contextWindow ?? 128000, maxTokens: magic?.maxTokens ?? actual?.maxTokens ?? 8192,
      compat: { thinkingFormat: 'openai', supportsReasoningEffort: true,
        // 仅隔离的 DeepSeek smol 声明原生 off 线协议，不改写模型的请求或预算。
        ...(id === overview?.nativeOffModel && { reasoningDisableMode: 'zai-thinking-disabled' }),
        ...(magic && { maxTokensField: 'max_tokens', alwaysSendMaxTokens: true }) },
      thinking: { mode: 'effort', efforts: ['low', 'high'], defaultLevel: 'low' },
    };
  });
  const baseUrl = `${server.url.origin}${upstream ? new URL(upstream).pathname.replace(/\/$/, '') : '/v1'}`;
  await Bun.write(join(agentDir, 'models.yml'), JSON.stringify({ providers: { [provider]: {
    baseUrl, api: 'openai-completions', apiKey: token, authHeader: true, models: directory,
  } } }));
  if (signatures.length) await Bun.write(join(agentDir, '.s2-signatures.json'), JSON.stringify(signatures));
  emit({ type: 'ready', provider, models });
  // 父端关闭管道即退出，不开放网络控制面。
  for await (const _ of Bun.stdin.stream()) { /* 不接受命令。 */ }
} catch {
  emit({ type: 'relay-failed', phase });
  process.exitCode = 1;
} finally {
  await server?.stop(true);
}
