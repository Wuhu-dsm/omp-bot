/** 旧桌面原提示是已观测证据；新候选反事实只在恢复到相同系统提示哈希时可送给模型。 */
import { createHash } from 'node:crypto';
import { guidance } from './choice-cases.mjs';

export const prior = {
  report: 'out/m2-s1.5/unit-f/choice-model.json',
  reportSha256: '1fd0868938e7e781e73cc5e4e436f723e52d3326ede5761ef22bc3e73c512be8',
  workerSha256: '2aafbee9c3edcbb9c341f4fef84c2d66e367dc8c02fa6bbdf49b2a2295d17836',
  enabledTools: '94ebc2fcb4823171dfedc3ac57649981e645e66086a573cfedabc47b747a260e',
  disabledTools: 'e4a548ba4ba105ba611f9491d3933570fbb7d37e50cb0b6288f555a87e3baa1b',
  models: {
    'cn:deepseek-v4.1-flash': {
      desktop: '812792eae6fc93ff3707357067c1ec30bf73da29eceab1e2d3e564ac2f80ce4d',
      guided: 'a804ae0b078e086e28a25d466f89b66a13b790c94c07fa336125f3958dfd23a0',
      disabled: 'e69626545b777ed76101afe9a21bd1d7505a63103a4bf781363fbc6316b61651',
      settings: '61ec4dd6a60919ceacc9eeab949243e0224dec8ac9e034f86bb43599f4e135f3',
    },
    'cn:deepseek-v4-pro': {
      desktop: 'eeb3f80e426dfb5e1d3d6e2eecedfbd9694c3e9b8f764bb9c506b20c70e88e68',
      guided: 'd0fc2bb3925cd83070021629c9abe0dba0f7d4f04dcb714547b0abb931709e1a',
      disabled: 'd9eba42ff25191e6c186d806b20ccace28e3e4df2a99fc73a83b6289a041ac82',
      settings: '7ec5d666c60263ae3e5957e790690dd892d080a083fc6bdd596967b2be03b98c',
    },
  },
};

const ordered = (_key, value) => value && !Array.isArray(value) && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value;
export const hash = value => createHash('sha256').update(JSON.stringify(value, ordered)).digest('hex');
export const systems = body => body.messages.filter(message => ['system', 'developer'].includes(message.role));
export const guidanceCount = body => systems(body).map(message => JSON.stringify(message.content)).join('\n').split(guidance).length - 1;
const nativeAppendHeading = '## User Instructions\n\nThe following instructions are user-authored (session configuration or CLI). They are authoritative and supersede conflicting guidance above.\n\n';

/** 只删整句和它单独拥有的原生附录标题及分隔符，不改正文的其他字符。 */
function* withoutSentence(text) {
  const position = text.indexOf(guidance);
  if (position < 0) return;
  const head = text.slice(0, position);
  const tail = text.slice(position + guidance.length);
  if ((head && !head.endsWith('\n')) || (tail && !tail.startsWith('\n'))) return;
  for (const title of ['', nativeAppendHeading]) {
    if (!head.endsWith(title)) continue;
    const prefix = title ? head.slice(0, -title.length) : head;
    for (const suffix of tail && !tail.trim() ? [tail, ''] : [tail]) {
      for (const separator of ['\n\n', '\n', '']) {
        if (prefix.endsWith(separator)) {
          yield (separator ? prefix.slice(0, -separator.length) : prefix) + suffix;
        }
        if (suffix.startsWith(separator)) yield prefix + suffix.slice(separator.length);
      }
    }
  }
}

/** 不把剥离后的请求登记为宿主已捕获的请求。原哈希不匹配时不产生对照样本。 */
export function stripToObservedBaseline(body, expectedHash) {
  if (guidanceCount(body) !== 1) return undefined;
  const messages = body.messages;
  const test = candidate => hash(systems(candidate)) === expectedHash ? candidate : undefined;
  for (const [index, message] of messages.entries()) {
    if (!['system', 'developer'].includes(message.role)) continue;
    const tryContent = content => {
      const next = messages.slice();
      if (content.length) next[index] = { ...message, content };
      else next.splice(index, 1);
      return test({ ...body, messages: next });
    };
    if (typeof message.content === 'string') {
      for (const content of withoutSentence(message.content)) {
        const baseline = tryContent(content);
        if (baseline) return baseline;
      }
    } else if (Array.isArray(message.content)) {
      for (const [partIndex, part] of message.content.entries()) {
        if (part.type !== 'text' || typeof part.text !== 'string') continue;
        for (const text of withoutSentence(part.text)) {
          const content = message.content.slice();
          if (text) content[partIndex] = { ...part, text };
          else content.splice(partIndex, 1);
          const baseline = tryContent(content);
          if (baseline) return baseline;
        }
      }
    }
  }
  return undefined;
}

/** 对编译产物求证据哈希，不把二进制读入一个大缓冲区。 */
export async function fileHash(path) {
  const digest = createHash('sha256');
  for await (const chunk of Bun.file(path).stream()) digest.update(chunk);
  return digest.digest('hex');
}
