/** 在 D 的回环提供方前观测每个真实 HTTP POST，无请求正文落盘。 */
import assert from 'node:assert/strict';
import { join } from 'node:path';

/** 模板签名区分旁路目的；普通调用仍由 D 的队列回答。 */
export async function auditProvider(runtime) {
  const path = join(process.env.PI_CODING_AGENT_DIR, 'models.yml');
  const config = await Bun.file(path).json();
  const local = config.providers.localtest;
  const upstream = new URL(local.baseUrl);
  assert.equal(upstream.hostname, '127.0.0.1');
  const posts = [];
  const proxy = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      const target = new URL(path, upstream);
      if (request.method === 'GET') return fetch(target);
      assert.equal(request.method, 'POST');
      assert.equal(path, '/v1/chat/completions');
      const raw = await request.text();
      const data = JSON.parse(raw);
      const system = data.messages.filter(message => message.role === 'system').map(message => message.content).join('\n');
      const type = system.includes('You design the live status widget') ? 'job-widget'
        : system.includes('You explain one background shell command') ? 'job-caption' : 'other';
      posts.push({ type, model: data.model === 'offline-fast' || data.model === 'offline-chat' ? data.model : 'unexpected' });
      if (type === 'other') return fetch(target, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw });
      // 同一受控端点为正对照的真实旁路请求提供最短有效应答，不占用主轮步骤。
      const content = type === 'job-widget' ? '{"skip":"isolated acceptance fixture"}' : 'Reports progress until explicitly released';
      const chunk = (delta, finish_reason = null) => `data: ${JSON.stringify({
        id: 'side-probe', object: 'chat.completion.chunk', created: 1, model: data.model,
        choices: [{ index: 0, delta, finish_reason }],
      })}\n\n`;
      return new Response(`${chunk({ role: 'assistant', content })}${chunk({}, 'stop')}data: [DONE]\n\n`, {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    },
  });
  const originalClose = runtime.provider.close;
  runtime.provider.close = () => { proxy.stop(true); originalClose(); };
  local.baseUrl = `http://127.0.0.1:${proxy.port}/v1`;
  await Bun.write(path, JSON.stringify(config));
  return () => ({ totalPosts: posts.length, jobWidget: posts.filter(post => post.type === 'job-widget').length,
    jobCaption: posts.filter(post => post.type === 'job-caption').length,
    other: posts.filter(post => post.type === 'other').length,
    sideModels: [...new Set(posts.filter(post => post.type !== 'other').map(post => post.model))] });
}
