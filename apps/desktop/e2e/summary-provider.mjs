/** 只模拟 OpenAI Responses HTTP 端点；SDK 解析、工具、历史及桌面均走生产链路。 */
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';

const model = 'offline-responses';
const usage = { input_tokens: 42, output_tokens: 9, total_tokens: 51,
  input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } };
const textPart = text => ({ type: 'output_text', text, annotations: [] });
const summaryPart = text => ({ type: 'summary_text', text });

/** 使用 SDK 的 SSE 事件次序；可把摘要留到 reasoning item 的终帧。 */
async function stream(res, response, items, sentDeltas) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  let sequence = 0;
  const send = (type, fields) => res.write(`event: ${type}\ndata: ${JSON.stringify({
    type, sequence_number: sequence++, ...fields,
  })}\n\n`);
  send('response.created', { response });
  for (const { item, before, open, after, summaryDeltas } of items) {
    if (before) await before;
    if (res.destroyed) return;
    const output_index = response.output.length;
    const key = { output_index, item_id: item.id };
    if (item.type === 'reasoning') {
      send('response.output_item.added', { output_index, item: { ...item, status: 'in_progress', summary: [] } });
      if (open) await open;
      if (res.destroyed) return;
      if (summaryDeltas) {
        const partKey = { ...key, summary_index: 0 };
        send('response.reasoning_summary_part.added', { ...partKey, part: summaryPart('') });
        for await (const delta of summaryDeltas) {
          send('response.reasoning_summary_text.delta', { ...partKey, delta });
          sentDeltas.push(delta);
        }
        send('response.reasoning_summary_text.done', { ...partKey, text: item.summary[0].text });
        send('response.reasoning_summary_part.done', { ...partKey, part: item.summary[0] });
      }
    } else if (item.type === 'message') {
      const partKey = { ...key, content_index: 0 };
      send('response.output_item.added', { output_index, item: { ...item, status: 'in_progress', content: [] } });
      send('response.content_part.added', { ...partKey, part: textPart('') });
      send('response.output_text.delta', { ...partKey, delta: item.content[0].text, logprobs: [] });
      send('response.output_text.done', { ...partKey, text: item.content[0].text, logprobs: [] });
      send('response.content_part.done', { ...partKey, part: item.content[0] });
    } else {
      send('response.output_item.added', { output_index, item: { ...item, status: 'in_progress', arguments: '' } });
      send('response.function_call_arguments.delta', { ...key, delta: item.arguments });
      send('response.function_call_arguments.done', { ...key, name: item.name, arguments: item.arguments });
    }
    send('response.output_item.done', { output_index, item });
    response.output.push(item);
    if (after) await after;
    if (res.destroyed) return;
  }
  send('response.completed', { response: { ...response, status: 'completed', usage } });
  res.end();
}

/** 为各独立窗口配置同一个环回端点，主请求按测试步骤消费。 */
export async function offlineResponsesProvider() {
  const queue = [];
  const sentDeltas = [];
  let sequence = 0;
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [{ id: model }] }));
      return;
    }
    if (req.method !== 'POST' || req.url !== '/v1/responses') {
      res.writeHead(404).end();
      return;
    }
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      const lastInput = Array.isArray(body.input) ? body.input.at(-1) : body.input;
      // 拟题与探测使用独立回复，不占用主对话步骤。
      const title = (JSON.stringify(lastInput) ?? '').includes('<title-request>');
      const steps = title || !body.tools?.length ? [{ text: '<title>核对交付清单</title>' }] : queue.shift();
      if (!steps) throw new Error('没有匹配的 Responses 回归步骤');
      const id = ++sequence;
      const items = steps.map(({ text, summary, summaryDeltas, tool, args, intent, before, open, after }, index) => {
        const key = `${id}_${index}`;
        if (summary !== undefined) return { before, open, after, summaryDeltas, item: {
          id: `rs_${key}`, type: 'reasoning', status: 'completed', summary: summary ? [summaryPart(summary)] : [],
        } };
        if (text !== undefined) return { before, after, item: {
          id: `msg_${key}`, type: 'message', role: 'assistant', status: 'completed', content: [textPart(text)],
        } };
        const schema = body.tools.find(t => t.type === 'function' && t.name === tool)?.parameters;
        if (!schema) throw new Error(`Responses 未提供 ${tool} 工具`);
        const parameters = schema.properties?.i ? { ...args, i: intent } : args;
        return { before, after, item: {
          id: `fc_${key}`, call_id: `call_${key}`, type: 'function_call', status: 'completed', name: tool,
          arguments: JSON.stringify(parameters),
        } };
      });
      const response = { id: `resp_${id}`, object: 'response', created_at: Math.floor(Date.now() / 1000),
        model: body.model, status: 'in_progress', output: [] };
      if (body.stream === false) {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          ...response, status: 'completed', output: items.map(({ item }) => item), usage,
        }));
      } else await stream(res, response, items, sentDeltas);
    } catch (error) {
      if (res.headersSent) res.destroy(error);
      else res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        error: { type: 'invalid_request_error', message: error.message },
      }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  return {
    queue, sentDeltas,
    async configure(agent) {
      await Promise.all([
        writeFile(join(agent, 'config.yml'), 'retry:\n  enabled: false\ntitle:\n  icons: boring\n'),
        writeFile(join(agent, 'models.yml'), JSON.stringify({ providers: { localtest: {
          api: 'openai-responses', baseUrl, apiKey: 'offline-test-only', authHeader: true,
          models: [{ id: model, name: '离线模型', reasoning: true, contextWindow: 64000, maxTokens: 4096 }],
        } } })),
      ]);
    },
    async close() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}
