/** Read 目标只用于展示；逻辑来源与 SDK 使用的磁盘路径分别处理。 */
import { posix } from 'node:path';
import { extractUriScheme } from '@oh-my-pi/pi-coding-agent/internal-urls/parse';
import { splitInternalUrlSel, splitPathAndSel } from '@oh-my-pi/pi-coding-agent/tools/details/read';
import { repairCollapsedScheme, tryExtractEmbeddedUrlSelector } from '@oh-my-pi/pi-coding-agent/tools/details/fetch';
import type { ReadSource } from '@omp-bot/protocol';

const schemes: Partial<Record<ReadSource, true>> = {
  skill: true, memory: true, agent: true, local: true, vault: true, attachment: true, rule: true,
  history: true, session: true, cfg: true, security: true, git: true, omp: true, help: true,
  conflict: true, proc: true, ssh: true, issue: true, pr: true, mr: true, mcp: true,
};
const hierarchical = /^[a-z][\w+.-]*:\/\//i;
const webTarget = /^(?:https?:\/\/|www\.)/i;
const controls = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g;
const dbBoundary = /^(.*?\.(?:sqlite3?|db3?)):/i;
const windowsAbsolute = /^[a-z]:[\\/]|^\\\\|^\/\/[^/]/i;
const addressToken = /\b(?:[a-z][\w+.-]*:\/\/|https?:\/(?!\/)|www\.)[^\s"'`<>]+/gi;
const rightBracket: Partial<Record<string, string>> = { ')': '(', ']': '[', '}': '{' };

/** 对查询值使用百分号解码，不把 jq 的加号当空格。 */
export function decodeReadPart(value: string): string {
  try { return decodeURIComponent(value); } catch { return value; }
}

/** 去掉 URL 凭据、查询和片段；不通过标准 URL 重写 OMP 专用 authority。 */
export function stripReadAddress(value: string): string {
  const mcp = /^mcp:\/\//i.exec(value);
  if (mcp) {
    const rest = value.slice(mcp[0].length);
    const split = rest.search(/[/?#]/);
    const authority = split < 0 ? rest : rest.slice(0, split);
    const decoded = decodeReadPart(authority);
    if (hierarchical.test(decoded)) return mcp[0] + stripReadAddress(decoded + (split < 0 ? '' : rest.slice(split)));
    if (hierarchical.test(rest)) return mcp[0] + stripReadAddress(rest);
  }
  const bare = value.split(/[?#]/, 1)[0];
  if (/^data:/i.test(bare)) return bare.slice(0, 5);
  const prefix = /^(?:[a-z][\w+.-]*:\/\/|https?:\/)/i.exec(bare)?.[0];
  if (!prefix) return bare;
  const rest = bare.slice(prefix.length);
  const end = rest.search(/[\\/]/);
  const authority = end < 0 ? rest : rest.slice(0, end);
  return prefix + authority.slice(authority.lastIndexOf('@') + 1) + (end < 0 ? '' : rest.slice(end));
}

/** 只将原始参数中实际存在的逻辑来源写入标题。 */
export function readSource(value: string, confirmedInternal = false): ReadSource {
  if (/^(?:https?:\/\/?|www\.)/i.test(value)) return 'web';
  if (/^file:\/\//i.test(value)) return 'file';
  const scheme = extractUriScheme(value) as ReadSource | undefined;
  if (scheme && hierarchical.test(value)) return Object.hasOwn(schemes, scheme) ? scheme : 'resource';
  if (confirmedInternal || /^(?:urn|data|mailto):/i.test(value)) return 'resource';
  return 'file';
}

/** SDK 对 local:// 接受错拼和带 cwd 前缀的 URL；盘符留给文件路径。 */
export function normalizeReadRequest(value: string): string {
  if (hierarchical.test(value)) return value;
  const prefixed = /[/\\](local:\/\/.*)$/is.exec(value);
  if (prefixed) return prefixed[1];
  return repairCollapsedScheme(value.replace(/^local:\/(?!\/)/i, 'local://'));
}

/** 过滤参数内可有括号；只保留在参数之外闭合的 Markdown 和代码标点。 */
export function withoutReadQuery(value: string, base: string, at: number): string {
  const suffixStart = value.length - (/[)\]}.,;]+$/.exec(value)?.[0].length ?? 0);
  if (at === -1 || suffixStart === value.length) return base;
  const groups: string[] = [];
  let tail = '';
  for (let i = at + 1; i < value.length; i++) {
    const char = value[i];
    const open = rightBracket[char];
    if (char === '(' || char === '[' || char === '{') groups.push(char);
    else if (open && groups.at(-1) === open) groups.pop();
    else if (i >= suffixStart) tail += char;
  }
  return base + tail;
}

/** 去掉文字内嵌的 URL 参数，同时保留周围代码、列表和 Markdown 标点。 */
export function stripEmbeddedReadAddresses(text: string): string {
  return text.replace(addressToken, value => withoutReadQuery(value, stripReadAddress(value), value.search(/[?#]/)));
}

/** 安全目标允许文件名中的冒号；也清理未被拆为多个调用的混合来源。 */
export function safeReadName(value: string, sanitize: (s: string) => string): string | undefined {
  return sanitize(stripEmbeddedReadAddresses(value.replace(controls, ''))).replace(controls, '') || undefined;
}

/** SDK 已消费的选择器才可从终态文件名移除。 */
export function sameReadPath(request: string, physical: string | undefined): boolean {
  if (!physical || !request) return false;
  const windows = windowsAbsolute.test(physical);
  const normalize = (p: string) => {
    const clean = posix.normalize(windows ? p.replaceAll('\\', '/') : p).replace(/\/$/, '');
    return windows ? clean.toLowerCase() : clean;
  };
  const name = normalize(request);
  const actual = normalize(physical);
  return name === actual || (!name.startsWith('/') && !/^[a-z]:/i.test(name) && actual.endsWith(`/${name}`));
}

/** file:// 的展示身份和 SDK 本地路径归并，未经确认时保留原路径拼写。 */
export function fileRequest(value: string): string {
  if (!/^file:\/\//i.test(value)) return value;
  const bare = stripReadAddress(value);
  const rest = bare.slice(7).replace(/^localhost(?=\/)/i, '');
  if (!rest.startsWith('/')) return `//${decodeReadPart(rest)}`;
  return decodeReadPart(rest.replace(/^\/(?=[a-z]:\/)/i, ''));
}

/** 把安全的行选择器与远程来源分开，不将 SSH/HTTP 端口解释成行号。 */
export function readAddressParts(input: string, source: ReadSource): { path: string; sel?: string } {
  const bare = stripReadAddress(input);
  if (source === 'web') {
    // 只有 pathname 中的选择器才适用于展示；查询和端口都不属于行号。
    const slash = bare.indexOf('/', /^https?:\/\//i.test(bare) ? bare.indexOf('://') + 3 : 0);
    if (!webTarget.test(bare) || slash === -1) return { path: bare };
    const parsed = tryExtractEmbeddedUrlSelector(bare);
    return parsed && parsed.path.length > slash ? { path: parsed.path, sel: parsed.sels.join(':') } : { path: bare };
  }
  if (source === 'resource' || source === 'attachment' || source === 'mcp') return { path: bare };
  return splitInternalUrlSel(bare, scheme => ({ selectors: 'lines', portAuthority: scheme === 'ssh' }));
}

/** 只在确证之前使用，避免把潜在的 SQL 键呈现在等待或错误行。 */
export function unconfirmedReadPath(value: string): { path: string; sel?: string } {
  const bare = value.split('?', 1)[0];
  const database = dbBoundary.exec(bare);
  if (database) return { path: database[1] };
  const range = splitPathAndSel(bare);
  const colon = bare.indexOf(':', Math.max(bare.lastIndexOf('/'), bare.lastIndexOf('\\'), windowsAbsolute.test(bare) ? 1 : 0) + 1);
  if (colon !== -1 && bare.indexOf(':', colon + 1) !== -1 && range.path.length > colon) return { path: bare.slice(0, colon) };
  return range;
}
