/** 工具记录中的来源只用于展示，不产生文件授权。 */
import type { ReadSource } from '@omp-bot/protocol';
import type { Tool } from '../model';

const url = /\b(?:[a-z][\w+.-]*:\/\/|https?:\/(?!\/)|www\.)[^\s'"`<>]+/gi;
const uri = /^([a-z][\w+.-]*:\/\/|https?:\/(?!\/))/i;
const privateFields = /\?[^\s'"`<>]*|(?:^|(?<=[\s'"`=(\[{]))([^\s'"`<>]+?\.(?:sqlite3?|db3?)):[^\s'"`<>]+/gi;

function legacyAddress(address: string): string {
  const base = address.split(/[?#]/, 1)[0];
  const scheme = uri.exec(base)?.[0] ?? '';
  const rest = base.slice(scheme.length);
  const slash = rest.indexOf('/');
  const authority = slash < 0 ? rest : rest.slice(0, slash);
  const tail = slash < 0 ? '' : rest.slice(slash);
  if (scheme.toLowerCase() === 'mcp://') {
    if (uri.test(rest)) return scheme + legacyAddress(rest);
    if (authority.includes('%')) {
      let decoded: string;
      try { decoded = decodeURIComponent(authority); } catch { return scheme + '[REDACTED]' + tail; }
      if (uri.test(decoded)) return scheme + legacyAddress(decoded + tail);
    }
  }
  return scheme + authority.slice(authority.lastIndexOf('@') + 1) + tail;
}

/** 旧记录只有入参与快照；显示路径、错误时移除地址凭据、查询与库键。 */
export function legacyReadText(text: string): string {
  return text.replace(url, legacyAddress).replace(privateFields, (_, path?: string) => path ?? '');
}

/** 新协议的目标不存在时，不回退到临时文件、原始参数或批量子项。 */
export function readTarget(tool: Tool): string {
  const read = tool.read ?? tool.snapshot?.read;
  if (read) return read.target ?? '';
  const requested = tool.args.path ?? tool.args.file_path ?? tool.args.filePath;
  const path = typeof requested === 'string' && /^(?:[a-z][\w+.-]*:\/\/|https?:\/|www\.)/i.test(requested)
    ? requested : tool.snapshot?.path ?? (typeof requested === 'string' ? requested : '');
  return legacyReadText(path).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '');
}

/** 仅从已经安全的身份取短文件名；不推断行选择器或文件类型。 */
export function shortFileTarget(path: string): string {
  const bare = path.replace(/[/\\]+$/, '');
  return bare.slice(Math.max(bare.lastIndexOf('/'), bare.lastIndexOf('\\')) + 1) || path;
}

/** 网络来源保留主机，内部来源保留协议，目录保留斜杠。 */
export function shortReadTarget(path: string, source: ReadSource | undefined, directory: boolean): string {
  const scheme = uri.exec(path)?.[0] ?? '';
  let target: string;
  if (source === 'web' || /^https?:/i.test(scheme) || (!scheme && /^www\./i.test(path))) {
    const address = path.slice(scheme.length).replace(/\/+$/, '');
    const slash = address.indexOf('/');
    target = slash < 0 ? address : `${address.slice(0, slash)}/${shortFileTarget(address)}`;
  } else if (scheme && scheme.toLowerCase() !== 'file://') {
    const address = path.slice(scheme.length).replace(/\/+$/, '');
    if (scheme.toLowerCase() === 'mcp://' && uri.test(address)) {
      target = scheme + shortReadTarget(address, undefined, false);
    } else {
      const slash = address.indexOf('/');
      target = scheme + (slash < 0 ? address : `${address.slice(0, slash)}/${shortFileTarget(address)}`);
    }
  } else target = shortFileTarget(path);
  return directory && target ? withDirectorySlash(target) : target;
}

/** 已确认的目录统一显示斜杠，保留根目录本身。 */
export function withDirectorySlash(name: string): string {
  return `${name.replace(/[/\\]+$/, '')}/`;
}