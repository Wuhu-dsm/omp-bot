/** 先验明整段真实模型流再原样投递；因此意外的并行调用也不会抢先执行。 */
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { GateError, check } from './s2-profile.mjs';

const byteLimit = 4 * 1024 * 1024;
const wireId = /^[a-zA-Z0-9_-]{1,160}$/;
const target = /^\/(?:v1\/)?(models|chat\/completions)$/;
const dateCwdReminder = /^<system-reminder>\r?\nToday: \d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]); current working directory: '([^'\r\n]+)'\. Do not repeat this information in your reply\.\r?\n<\/system-reminder>(?:\r?\n\r?\n)?/;
const verify = (condition, message) => check(condition, `模型工具流未投递：${message}`);

function messageText(content) {
  return typeof content === 'string' ? content : Array.isArray(content) &&
    content.every(part => part.type === 'text' && typeof part.text === 'string') ? content.map(part => part.text).join('') : undefined;
}

function userPromptMatches(content, { prompt, cwd }) {
  const text = messageText(content)?.trim();
  if (text === prompt) return true;
  if (!text || !cwd) return false;
  // SDK 给数组首部加一个纯文本块；字符串版本在固定提醒后加两个换行。
  const reminder = dateCwdReminder.exec(text);
  const winPath = path => path.replaceAll('\\', '/').toLowerCase();
  return !!reminder && winPath(reminder[1]) === winPath(cwd) && text.slice(reminder[0].length) === prompt;
}

function computerGuide(text) {
  return text?.startsWith('<system-notice id="prelude-guide">') && text.endsWith('</system-notice>') &&
    text.includes('`computer` guide (sent once per conversation; full reference at `help://eval/computer`):') &&
    text.includes('Input runs in the background and never takes over. `{ takeover: true }` is refused;');
}

/** 区分精确的人类请求和 SDK 加在实际工具结果之后的原生指南；不信任最后一个 user 角色。 */
export function authorizeToolRequest(request, plan) {
  const { messages } = request;
  verify(request.stream === true && Array.isArray(messages), '新请求不属于当前隔离轮');
  const anchor = messages.findLastIndex(message => message.role === 'user' && userPromptMatches(message.content, plan));
  verify(anchor >= 0, '新请求不属于当前隔离轮');
  const results = new Set();
  let guideSeen = false;
  for (const message of messages.slice(anchor + 1)) {
    if (message.role === 'assistant') continue;
    if (message.role === 'tool') {
      const id = message.tool_call_id;
      verify(plan.ids.includes(id) && !results.has(id), '工具结果不属于当前模型轮');
      results.add(id);
      continue;
    }
    verify((message.role === 'user' || message.role === 'developer') && !guideSeen &&
      plan.ids.some((id, index) => results.has(id) && plan.calls[index].name === 'eval' && /\bcomputer\./.test(plan.calls[index].args.code)) &&
      computerGuide(messageText(message.content)?.trim()), '当前工具轮被未知输入或引导打断');
    guideSeen = true;
  }
  verify(results.size === plan.ids.length, '当前模型续写未携带全部真实工具结果');
  const tools = new Map((request.tools ?? []).map(item => [item.function?.name, item.function]));
  for (const name of plan.declared ?? []) {
    if (!tools.has(name)) throw new GateError(`真实 Worker 未在 Chat Completions 发布 ${name}`, '环境阻塞');
  }
  if (plan.editMode) {
    const edit = tools.get('edit');
    const description = edit?.description;
    const applyPatch = plan.editMode === 'apply_patch';
    if (edit?.parameters?.properties?.input?.type !== 'string' || typeof description !== 'string' ||
        (applyPatch
          ? !(description.startsWith("Edit files: pass the patch as this tool's input.") &&
            description.includes('*** Begin Patch') && description.includes('*** End Patch'))
          : !description.startsWith('Start with `@@:open path`.'))) {
      throw new GateError(`真实 Worker 未发布所选原生编辑模式 ${plan.editMode}`, '环境阻塞');
    }
  }
}

/** 使用 OpenAI SSE 的实际协议边界重组调用；不从正文推断工具动作。 */
export function inspectToolStream(text, expected, previouslySeen) {
  const calls = [];
  let finished, done = false, textBody = '';
  for (const event of text.split(/\r?\n\r?\n/)) {
    const lines = event.split(/\r?\n/);
    verify(lines.every(line => !line || line.startsWith(':') || line.startsWith('data:')), '响应不是已知 SSE 格式');
    const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
    if (!data) continue;
    verify(!done, '终止哨兵之后仍有响应');
    if (data === '[DONE]') { done = true; continue; }
    const packet = JSON.parse(data);
    verify(!packet.error && Array.isArray(packet.choices) && packet.choices.length <= 1, '缺少唯一模型响应');
    if (packet.choices.length === 0) continue; // 真实计费帧无 choice。
    verify(!finished, '终态之后仍有模型增量');
    const { index, delta, finish_reason: finish } = packet.choices[0];
    verify(index === 0 && delta && delta.function_call == null &&
      (delta.tool_calls == null || Array.isArray(delta.tool_calls)) &&
      (delta.content == null || typeof delta.content === 'string'), '包含未审核的函数调用格式或正文内容块');
    textBody += delta.content ?? '';
    for (const part of delta.tool_calls ?? []) {
      verify(Number.isInteger(part.index) && part.index >= 0 && part.index < expected.length &&
        part.index <= calls.length && (part.type == null || part.type === 'function') && part.function &&
        (part.function.name == null || typeof part.function.name === 'string') &&
        (part.function.arguments == null || typeof part.function.arguments === 'string'), '含新增或不合规的调用');
      let call = calls[part.index];
      const name = expected[part.index].name;
      if (!call) {
        verify(part.function.name === name && typeof part.id === 'string' && wireId.test(part.id) &&
          !previouslySeen.has(part.id) && !calls.some(other => other.id === part.id), '工具名称、顺序或身份不符');
        call = calls[part.index] = { id: part.id, arguments: '' };
      } else {
        // 原生 Chat Completions 解码器用已绑定 index 路由空字符串占位，不用它覆盖真实 ID 或名称。
        const fragmentName = part.function.name ?? '';
        const fragmentId = part.id ?? '';
        verify(fragmentName === '' || fragmentName === name, '工具名称在参数分片间变化');
        verify(fragmentId === '' || fragmentId === call.id, '工具调用 ID 在参数分片间变化');
      }
      call.arguments += part.function.arguments ?? '';
    }
    if (finish) finished = finish;
  }
  verify(finished === (calls.length ? 'tool_calls' : 'stop'), '缺少成功的真实终态或被上游截断');
  // OpenAI 兼容适配器可将模型正文修复成工具调用；不把未核验的语句转发给该解码器。
  verify(calls.length ? textBody.trim() === '' : /^[「“]?验收收到[。！!]?[」”]?$/.test(textBody.trim()), '正文不是独立验收约定的固定终稿');
  for (const [index, { arguments: raw }] of calls.entries()) {
    const parsed = JSON.parse(raw);
    verify(parsed && typeof parsed === 'object' && !Array.isArray(parsed), '工具参数不是对象');
    const { i, ...args } = parsed;
    verify((i === undefined || typeof i === 'string' && i.length <= 160) && isDeepStrictEqual(args, expected[index].args), '不匹配独立冻结的工具参数');
  }
  return calls.map(call => call.id);
}

async function collect(source) {
  const chunks = [];
  let size = 0;
  for await (const chunk of source) {
    size += chunk.length;
    verify(size <= byteLimit, '响应超出隔离验收大小上限');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

/** 接在共享的真实供应商转发之前，仅改隔离目录端点；凭据留在隔离进程和内存。 */
export async function installToolGate(ctx) {
  const file = join(ctx.agent, 'models.yml');
  const config = JSON.parse(await readFile(file, 'utf8'));
  const provider = config.providers[ctx.provider];
  const upstream = new URL(provider.baseUrl);
  check(upstream.protocol === 'http:' && upstream.hostname === '127.0.0.1' && upstream.port, '未找到隔离模型回环端点');
  const ids = new Set();
  let active, failure, busy = false;
  const server = createServer(async (req, res) => {
    const endpoint = target.exec(req.url)?.[1];
    if ((endpoint !== 'models' || req.method !== 'GET') && (endpoint !== 'chat/completions' || req.method !== 'POST') ||
        req.headers.authorization !== `Bearer ${provider.apiKey}`) { res.writeHead(403).end(); return; }
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const inference = endpoint === 'chat/completions';
    let acquired = false;
    try {
      const current = active;
      let body;
      if (inference) {
        verify(!busy && current?.open && !current.final, '检测到未经登记的模型轮、终稿后续写或并发推理');
        busy = acquired = true;
        body = await collect(req);
        authorizeToolRequest(JSON.parse(body), current);
        current.requests++;
      }
      const response = await fetch(new URL(req.url, upstream), { method: req.method, body,
        headers: { authorization: req.headers.authorization, ...(inference && { 'content-type': 'application/json' }) },
        signal: controller.signal, redirect: 'error' });
      const bytes = response.body ? await collect(response.body) : Buffer.alloc(0);
      if (inference && response.ok) {
        verify(/^text\/event-stream\b/i.test(response.headers.get('content-type') ?? ''), '真实模型未以 SSE 返回');
        const end = current.sequential ? current.ids.length + 1 : undefined;
        const found = inspectToolStream(bytes.toString('utf8'), current.calls.slice(current.ids.length, end), ids);
        for (const id of found) { ids.add(id); current.ids.push(id); }
        current.final = found.length === 0;
      }
      const headers = Object.fromEntries(['content-type', 'retry-after'].flatMap(key => {
        const value = response.headers.get(key);
        return value ? [[key, value]] : [];
      }));
      res.writeHead(response.status, headers).end(bytes);
    } catch (error) {
      if (!controller.signal.aborted) {
        failure ??= error instanceof GateError ? error : new GateError('真实回环上游或 SSE 解析失败，未投递工具');
        res.writeHead(502).end();
      }
    } finally { if (acquired) busy = false; }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const close = () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  try {
    provider.baseUrl = `http://127.0.0.1:${server.address().port}${upstream.pathname}`;
    await writeFile(file, JSON.stringify(config));
  } catch (error) { await close(); throw error; }
  return {
    close,
    observe() { if (failure) throw failure; },
    plan(prompt, calls, { sequential, editMode }) {
      check(!busy && !active?.open, '上一轮未结清，不能更换隔离白名单');
      active = { prompt, cwd: ctx.workspace, calls: structuredClone(calls), declared: [...new Set(calls.map(call => call.name))],
        sequential, editMode, ids: [], requests: 0, open: true };
      return active;
    },
  };
}
