/** 只投影 C 门禁的已知原生请求结构，不持久化模型消息、命令、样本或凭据。 */
import { fingerprint } from './s2-magic-wire.mjs';

const widgetSystem = "You design the live status widget of a coding agent's background job";
const captionSystem = 'You explain one background shell command to a person glancing at a list of running jobs.';
const captionPrompt = /^<job>\s*(?:Why it was started: ([^\r\n]*)\r?\n\s*)?(Killed after: \d+s|Timeout: none)\s*Command:\s*```\r?\n([\s\S]*?)\r?\n```\s*<\/job>\s*$/;
const fence = /^```\r?\n([\s\S]*?)^```[ \t]*\r?$/gm;

/** 从场景随机值生成非凭据测试串，真实供应商绝不可在原生辅助调用里收到它。 */
export function tokenFixture(mark) {
  return `ghp_${fingerprint(mark).slice(0, 36)}`;
}

function content(message) {
  return typeof message?.content === 'string' ? message.content :
    Array.isArray(message?.content) ? message.content.map(part => part.type === 'text' ? part.text : '').join('\n') : '';
}

/** 使用锁定 SDK 的系统提示和实际请求体区分 caption、组件及其重写/重试；只记录已知夹具标记名称。 */
export function overviewEvidence(body, parsed, marks) {
  const { messages, tools, tool_choice: choice, thinking, reasoning_effort: effort } = parsed;
  const system = messages.filter(row => row.role === 'system' || row.role === 'developer').map(content).join('\n');
  const kind = system.startsWith(widgetSystem) ? 'widget' : system.startsWith(captionSystem) ? 'caption' : 'other';
  const evidence = { kind, hash: fingerprint(body) };
  if (kind === 'other') return evidence;
  const users = messages.filter(row => row.role === 'user');
  const user = content(users[0]);
  const samples = /<sources>\r?\n([\s\S]*?)<\/sources>/.exec(user)?.[1];
  const blocks = samples === undefined ? [] : [...samples.matchAll(fence)];
  const lines = blocks.flatMap(match => match[1].split(/\r?\n/).filter(line => line && line !== '[…]'));
  const caption = kind === 'caption' ? captionPrompt.exec(user) : undefined;
  const markNames = text => Object.keys(marks).filter(key => text.includes(marks[key]));
  const caps = [parsed.max_tokens, parsed.max_completion_tokens].filter(value => value !== undefined);
  return { ...evidence, marks: markNames(user), sampleMarks: markNames(lines.join('\n')),
    nativeOff: thinking?.type === 'disabled' && effort === undefined,
    maxTokens: caps.length === 1 && Number.isSafeInteger(caps[0]) ? caps[0] : null,
    shape: users.length === 1 && messages.length === 2 && (kind === 'widget' ?
      samples !== undefined && tools?.length === 1 && tools[0].function?.name === 'respond' &&
      choice?.function?.name === 'respond' : Boolean(caption) && !tools?.length),
    phase: /Your previous answer was rejected:/.test(user) ? 'retry' :
      /A spec is already in place, but /.test(user) ? 'rebuild' : 'initial',
    commandChars: caption?.[3].length ?? 0, intentChars: caption?.[1]?.length ?? 0,
    deadline: Boolean(caption?.[2]?.startsWith('Killed after:')),
    sampleBytes: lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0),
    sampleLineChars: lines.reduce((max, line) => Math.max(max, line.length), 0),
    redacted: /\[[\w-]+ redacted\]|\[REDACTED\]/i.test(user),
    leakedFixture: Object.keys(marks).some(key => key.endsWith('secret') && body.includes(tokenFixture(marks[key]))),
  };
}

/** 边界违规在转发前拒绝；正常主轮完全沿用共享 relay 的授权与预算。 */
export function authorizeOverview(row) {
  if (row.kind === 'other') return true;
  if (!row.shape || row.leakedFixture) return false;
  if (row.kind === 'caption') return row.commandChars > 0 && row.commandChars <= 4000 && row.intentChars <= 300 &&
    !row.marks.some(key => key.startsWith('sample') || key === 'root' || key === 'draft');
  return row.sampleBytes <= 12 * 1024 && row.sampleLineChars <= 300 && !row.marks.some(key => key === 'root' || key === 'draft');
}
