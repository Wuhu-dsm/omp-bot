/** 抹去 Read 地址中的私密参数，不把过滤表达式或行键写入工具记录。 */
import {
  decodeReadPart, normalizeReadRequest, readSource, stripEmbeddedReadAddresses, stripReadAddress, unconfirmedReadPath,
  withoutReadQuery,
} from './read-source';

const opaqueQuery = /\b(?:urn:|mailto:|[a-z][\w+.-]*:[\w.-]+:)[^\s"'`<>()[\]{}?]+\?[^\s"'`<>()[\]{}]*/gi;
const pathSelector = /(?:^|(?<=[\s"'`([{=]))[^\s"'`<>?(){}\[\]]+\?(?:q|query|where|order|raw|compact|offset|limit|[\w-]*(?:token|signature|credential|password|secret|api[_-]?key))=[^\s"'`<>]*/gi;
const sqliteKey = /(?:^|(?<=[\s"'`([{=]))[^\s"'`<>?(){}\[\]]+?\.(?:sqlite3?|db3?):+[^:\s"'`<>()[\]{}]+:[^\s"'`<>()[\]{}]+/gi;
const privateParam = /^(?:q|query|where|order|[\w-]*(?:token|signature|credential|password|secret|api[_-]?key))$/i;

function redactEcho(text: string, path: string): string {
  const source = readSource(path);
  const local = source === 'file';
  const request = local ? unconfirmedReadPath(path) : undefined;
  const safe = request?.sel ? path.split('?', 1)[0] : request?.path ?? stripReadAddress(path);
  const base = path.split(/[?]/, 1)[0];
  const query = path.slice(base.length + 1);
  // 完整回显可能含空格、引号或多段表达式；先按当次输入去掉它。
  if (safe !== path) text = text.replaceAll(path, safe);
  const echoes: string[] = [];
  if (query) {
    for (const pair of query.split('&')) {
      const separator = pair.indexOf('=');
      if (separator < 0 || !privateParam.test(decodeReadPart(pair.slice(0, separator)))) continue;
      const value = pair.slice(separator + 1);
      if (!value) continue;
      const decoded = decodeReadPart(value);
      echoes.push(value, decoded, decoded.replaceAll('+', ' '));
    }
  }
  if (local && safe !== base && base.startsWith(`${safe}:`)) {
    const fields = base.slice(safe.length + 1).replace(/^:+/, '');
    const separator = fields.indexOf(':');
    if (separator >= 0) {
      const key = fields.slice(separator + 1);
      if (key) echoes.push(key);
    }
  }
  for (const value of new Set(echoes)) {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'gu'), '[REDACTED]');
  }
  return text;
}

/** 清理 SDK 输出、错误和意图中回显的地址；当次输入可用于定位带空格或独立回显的私密值。 */
export function cleanReadText(text: string, path?: string): string {
  const scrubbed = path && /[?:]/.test(path) ? redactEcho(text, normalizeReadRequest(path)) : text;
  return stripEmbeddedReadAddresses(scrubbed).replace(opaqueQuery, stripReadAddress)
    .replace(pathSelector, value => {
      const query = value.indexOf('?');
      return withoutReadQuery(value, value.slice(0, query), query);
    })
    .replace(sqliteKey, value => unconfirmedReadPath(value).path);
}
