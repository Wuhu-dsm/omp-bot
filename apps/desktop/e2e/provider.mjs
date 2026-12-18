/** 仅替换模型 HTTP 端点。工具执行、管道、审批、历史与桌面均走生产链路。 */
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** 可控的 OpenAI Chat Completions 服务，按测试脚本排队返回下一步动作。 */
export async function offlineProvider(agentDir, { advisorModel, advisorSteps } = {}) {
  const queue = [];
  const calls = [];
  const advisorQueue = [];
  const advisorCalls = [];
  const titleQueue = [];
  const titleCalls = [];
  const unavailableEfforts = new Set();
  const model = 'offline-chat';
  let requests = 0;
  const server = createServer(async (req, res) => {
    requests++;
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: model }] }));
      return;
    }
    let raw = '';
    req.setEncoding('utf8');
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    // 旁路拟题和推理探测不消耗主对话的工具步骤。
    const title = JSON.stringify(body.messages.at(-1).content).includes('<title-request>');
    const tinyTitle = !body.tools?.length && body.messages.some(m =>
      m.role === 'system' && JSON.stringify(m.content).includes('<title>'));
    const probe = !body.tools?.length && body.messages?.length === 1 && body.messages[0].role === 'user';
    let step;
    if ((body.model === advisorModel || advisorSteps?.has(body.model)) && body.tools?.some(tool => tool.function.name === 'advise')) {
      advisorCalls.push(body);
      step = (advisorSteps?.get(body.model) ?? advisorQueue).shift();
    } else if (title) {
      titleCalls.push(body);
      step = titleQueue.shift() ?? { parts: ['<title>整理会话主题</title>'] };
    } else if (probe && unavailableEfforts.has(body.reasoning_effort)) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: '此档暂不可用' } }));
      return;
    } else if (tinyTitle || probe) {
      step = { parts: [tinyTitle ? '<title/>' : '成功'] };
    } else {
      calls.push(body);
      step = queue.shift();
    }
    if (!step || step.error) {
      res.writeHead(step?.status ?? 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { type: step?.code ?? 'invalid_request_error', code: step?.code,
        message: step?.error ?? '没有匹配的回归步骤' } }));
      return;
    }
    if (step.waitFor) await step.waitFor;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const id = `chatcmpl-${calls.length}`;
    const send = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
      id, model: body.model ?? model, created: Math.floor(Date.now() / 1000), object: 'chat.completion.chunk',
      choices: [{ index: 0, finish_reason, delta }],
      ...(finish_reason ? { usage: step.usage ?? { prompt_tokens: 42, completion_tokens: 9, total_tokens: 51 } } : {}),
    }) + '\n\n');
    send({ role: 'assistant' });
    for await (const reasoning_content of step.thinking ?? []) send({ reasoning_content });
    if (step.waitAfterThinking) await step.waitAfterThinking;
    // 允许按渲染帧放行下一段，避免靠延时猜测围栏、列表等中间状态。
    for await (const content of step.parts ?? []) {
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
      const json = JSON.stringify(args);
      send({ tool_calls: [{ index: 0, id: `call_${calls.length}`, type: 'function',
        function: { name, arguments: step.waitForArgs || step.argChunks ? '{' : json } }] });
      if (step.waitForArgs) await step.waitForArgs;
      if (step.argChunks || step.waitForArgs) {
        const rest = json.slice(1);
        for await (const chunk of step.argChunks ? step.argChunks(rest) : [rest]) {
          send({ tool_calls: [{ index: 0, function: { arguments: chunk } }] });
        }
      }
    }
    send({}, step.tool ? 'tool_calls' : 'stop');
    res.end('data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  // 截断响应必须原样到达桌面，不能在桩上消耗后续场景的响应。
  await writeFile(join(agentDir, 'config.yml'), 'retry:\n  enabled: false\ntitle:\n  icons: boring\n');
  await writeFile(join(agentDir, 'models.yml'), JSON.stringify({ providers: { localtest: {
    api: 'openai-completions', baseUrl, apiKey: 'offline-test-only', authHeader: true,
    models: [{ id: model, name: '离线模型', reasoning: true, contextWindow: 64000, maxTokens: 4096,
      thinking: { mode: 'effort', efforts: ['low', 'high', 'max'], defaultLevel: 'high' },
      compat: { supportsReasoningEffort: true, reasoningEffortMap: { low: 'low', high: 'high', max: 'max' } } },
      { id: 'offline-fast', name: '快速模型', reasoning: false, contextWindow: 32000, maxTokens: 4096 },
      { id: 'offline-probe', name: '待探测模型', contextWindow: 32000, maxTokens: 4096 },
      { id: 'gpt-5.4', name: '兼容中转模型', reasoning: true, contextWindow: 64000, maxTokens: 4096,
        thinking: { mode: 'effort', efforts: ['low', 'high'] },
        compat: { supportsReasoningEffort: true, reasoningDisableMode: 'none-effort' } }],
  } } }));
  return { queue, calls, titleQueue, titleCalls, advisorQueue, advisorCalls, unavailableEfforts,
    get requests() { return requests; },
    close() { server.closeAllConnections(); server.close(); } };
}
