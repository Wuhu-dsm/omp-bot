/** B 的回环取证只输出摘要、计数和已知字段；不保留用户、提示或模型正文。 */
import { createHash } from 'node:crypto';

/** 原文与网络正文使用同一明确的 UTF-8 摘要。 */
export const fingerprint = value => createHash('sha256').update(value, 'utf8').digest('hex');
const textOf = content => typeof content === 'string' ? content : (content ?? []).map(part => part.text ?? '').join('');
const positive = value => Number.isSafeInteger(value) && value > 0;
const tokenCount = value => Number.isSafeInteger(value) && value >= 0;

/** 完整原文用两端私有标记定位，然后只保留可比对摘要。 */
export function requestEvidence(raw, body, marks, signatures) {
  const originals = {};
  const blocks = [];
  let originalSeen = false;
  const notices = Object.fromEntries(signatures.map(({ id }) => [id, { count: 0, roles: [] }]));
  const max = [body.max_completion_tokens, body.max_tokens].filter(value => value !== undefined);
  for (const message of body.messages) {
    const text = textOf(message.content);
    const role = ['system', 'developer', 'user', 'assistant', 'tool'].includes(message.role) ? message.role : '未知';
    // 只有完整的原生提示块才可逐字对照；首句相同但工具能力不同必须能区分。
    const spans = [];
    if (role === 'user') for (const [key, mark] of Object.entries(marks)) {
      const from = text.indexOf(mark);
      const to = from < 0 ? -1 : text.indexOf(mark, from + mark.length);
      if (to < 0) continue;
      const end = to + mark.length;
      (originals[key] ??= []).push(fingerprint(text.slice(from, end)));
      spans.push({ from, end });
    }
    for (const match of text.matchAll(/<system-notice>[\s\S]*?<\/system-notice>/g)) {
      const block = match[0];
      const first = block.split('\n', 2)[1]?.trim();
      const entry = signatures.find(({ signature }) => first === signature);
      if (!entry) continue;
      const position = spans.some(range => range.from <= match.index && match.index < range.end) ? 'inside' :
        originalSeen || spans.some(range => range.end <= match.index) ? 'after' : 'before';
      blocks.push({ id: entry.id, role, position, hash: fingerprint(block), bytes: Buffer.byteLength(block) });
    }
    originalSeen ||= spans.length > 0;
    for (const { id, signature } of signatures) {
      const count = text.split(signature).length - 1;
      if (count) {
        const notice = notices[id];
        notice.count += count;
        if (!notice.roles.includes(role)) notice.roles.push(role);
      }
    }
  }
  return { originals, notices, blocks, maxTokens: max.length === 1 && positive(max[0]) ? max[0] : null,
    bytes: Buffer.byteLength(raw), hash: fingerprint(raw) };
}

/** 只许可可归因、输出和入站有限的业务轮；不改写真正发给上游的正文。 */
export function authorize(facts, limits) {
  return Object.keys(facts.originals).length > 0 && facts.bytes <= limits.maxBytes &&
    facts.maxTokens !== null && facts.maxTokens <= limits.maxTokens;
}

/** 原样转发 SSE，只观察实际输出存在、原生终止帧和最后一帧用量。 */
export function usageEvidence() {
  const decoder = new TextDecoder();
  let pending = '', data = '', usage = null, outputSeen = false, finished, usageAfterFinish = false, done = false;
  const packet = () => {
    const value = data.trim();
    data = '';
    if (!value) return;
    if (value === '[DONE]') { done = true; return; }
    let frame;
    try { frame = JSON.parse(value); } catch { return; }
    const choice = frame?.choices?.[0];
    const delta = choice?.delta;
    const content = delta?.content;
    outputSeen ||= Boolean(typeof content === 'string' && content.trim() ||
      Array.isArray(content) && content.some(part => typeof part?.text === 'string' && part.text.trim()) ||
      delta?.tool_calls?.length || delta?.function_call?.name);
    if (typeof choice?.finish_reason === 'string' && choice.finish_reason) {
      finished = ['stop', 'tool_calls', 'function_call'].includes(choice.finish_reason);
    }
    if (!frame?.usage) return;
    const { prompt_tokens: input, completion_tokens: output, total_tokens: total } = frame.usage;
    if ([input, output, total].every(tokenCount)) {
      usage = { input, output, total };
      if (finished === true) usageAfterFinish = true;
    }
  };
  const line = value => {
    if (!value || value === '\r') packet();
    else if (value.startsWith('data:')) data += `${value.slice(5).trimStart()}\n`;
  };
  return {
    push(chunk) {
      pending += decoder.decode(chunk, { stream: true });
      const end = pending.lastIndexOf('\n');
      if (end < 0) return;
      for (const value of pending.slice(0, end).split('\n')) line(value);
      pending = pending.slice(end + 1);
    },
    result() {
      line(pending + decoder.decode());
      packet();
      pending = '';
      return usage;
    },
    terminal(eof = false) {
      if (!outputSeen || finished === false) return null;
      const kind = done ? 'done-sentinel' : usageAfterFinish ? 'finish-with-usage' : eof && finished ? 'eof-finish' : null;
      return kind && { kind, usage };
    },
  };
}
