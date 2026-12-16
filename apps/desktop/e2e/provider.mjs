/** 仅替换模型 HTTP 端点。工具执行、管道、审批、历史与桌面均走生产链路。 */
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** 可控的 OpenAI Chat Completions 服务，按测试脚本排队返回下一步动作。 */
export async function offlineProvider(agentDir) {
  const queue = [];
  const calls = [];
  const model = 'offline-chat';
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: model }] }));
      return;
    }
    let raw = '';
    req.setEncoding('utf8');
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    // SDK 探测推理格式时只发一条用户消息，不应消耗实际 Agent 的工具步骤。
    const probe = !body.tools?.length && body.messages?.length === 1 && body.messages[0].role === 'user';
    const step = probe ? { parts: ['成功'] } : queue.shift();
    if (!probe) calls.push(body);
    if (!step || step.error) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { type: 'invalid_request_error', message: step?.error ?? '没有匹配的回归步骤' } }));
      return;
    }
    if (step.waitFor) await step.waitFor;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const id = `chatcmpl-${calls.length}`;
    const send = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
      id, model, created: Math.floor(Date.now() / 1000), object: 'chat.completion.chunk',
      choices: [{ index: 0, finish_reason, delta }],
      ...(finish_reason ? { usage: { prompt_tokens: 42, completion_tokens: 9, total_tokens: 51 } } : {}),
    }) + '\n\n');
    send({ role: 'assistant' });
    for (const content of step.parts ?? []) {
      send({ content });
      await delay(65);
    }
    if (step.hold) return;
    // 有正文，但连接在 finish_reason 和 [DONE] 之前关闭。
    if (step.disconnect) return res.end();
    if (step.tool) {
      const { tool: name, args } = step;
      const schema = body.tools?.find(t => t.function.name === name)?.function.parameters;
      if (!schema) console.error('未提供工具', name, body.tools?.map(t => t.function.name));
      if (schema?.properties?.i) args.i = step.intent ?? '检验桌面交互';
      send({ tool_calls: [{ index: 0, id: `call_${calls.length}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
    }
    send({}, step.tool ? 'tool_calls' : 'stop');
    res.end('data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  // 截断响应必须原样到达桌面，不能在桩上消耗后续场景的响应。
  await writeFile(join(agentDir, 'config.yml'), 'retry:\n  enabled: false\n');
  await writeFile(join(agentDir, 'models.yml'), JSON.stringify({ providers: { localtest: {
    api: 'openai-completions', baseUrl, apiKey: 'offline-test-only', authHeader: true,
    models: [{ id: model, name: '离线模型', reasoning: true, contextWindow: 64000, maxTokens: 4096 },
      { id: 'offline-fast', name: '快速模型', reasoning: false, contextWindow: 32000, maxTokens: 4096 }],
  } } }));
  return { queue, calls, close() { server.closeAllConnections(); server.close(); } };
}
