/** 只列出并读取已授权工作区内部的普通文件，不跟随符号链接。 */
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { WorkspaceEntry, WorkspaceText } from '../shared/desktop';

export type { WorkspaceEntry, WorkspaceText };

const textLimit = 1024 * 1024;
const mediaLimit = 20 * textLimit;
const maxTextLines = 12000;

const mediaMimes: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

/** 只允许已登记工作区或当前会话目录。 */
export function allowedRoot(cwd: string, known: readonly string[]): string {
  const path = resolve(cwd);
  const hit = known.find(item => item === path || (process.platform === 'win32' && item.toLowerCase() === path.toLowerCase()));
  if (!hit) throw new Error('无权浏览该目录');
  return hit;
}

function relativeParts(dir: string): string[] | undefined {
  const normalized = dir.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) return [];
  const parts = normalized.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return;
  return parts;
}

async function inside(root: string, dir: string): Promise<{ absolute: string; relativePath: string } | undefined> {
  if (!isAbsolute(root)) return;
  const parts = relativeParts(dir);
  if (!parts) return;
  const base = await realpath(root);
  const absolute = await realpath(resolve(base, ...parts));
  const rel = relative(base, absolute);
  if (rel.startsWith('..') || rel.split(sep).includes('..')) return;
  return { absolute, relativePath: rel.split(sep).join('/') };
}

/** 列出工作区某一层。拒绝越界、符号链接和不存在的目录。 */
export async function listWorkspace(root: string, dir = ''): Promise<WorkspaceEntry[]> {
  const located = await inside(root, dir);
  if (!located) throw new Error('无权浏览该目录');
  const stat = await lstat(located.absolute);
  if (!stat.isDirectory()) throw new Error('不是目录');
  const entries = await readdir(located.absolute, { withFileTypes: true });
  const items: WorkspaceEntry[] = [];
  for (const file of entries) {
    if (file.isSymbolicLink() || file.name === '.' || file.name === '..' || file.name === '.git') continue;
    const path = located.relativePath ? `${located.relativePath}/${file.name}` : file.name;
    if (file.isDirectory()) items.push({ name: file.name, path, kind: 'dir' });
    else if (file.isFile()) items.push({ name: file.name, path, kind: 'file' });
  }
  items.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, 'zh-CN') : a.kind === 'dir' ? -1 : 1));
  return items.slice(0, 500);
}

function decodeText(bytes: Buffer): string | undefined {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
  if (/[\x00-\x08\x0e-\x1f]/.test(text)) return undefined;
  return text;
}

/** 读取工作区内的文本或媒体预览。二进制和超限文件仅返回安全元信息。 */
export async function readWorkspaceText(root: string, file: string): Promise<WorkspaceText> {
  const located = await inside(root, file);
  if (!located || !located.relativePath) throw new Error('无权读取该文件');
  const stat = await lstat(located.absolute);
  if (!stat.isFile()) return { kind: 'binary', binary: true };
  const ext = extname(located.absolute).toLowerCase();
  const mime = mediaMimes[ext];
  const limit = mime ? mediaLimit : textLimit;
  if (stat.size > limit) return { kind: 'large', size: stat.size, binary: true };

  const bytes = await readFile(located.absolute);
  if (mime) {
    const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : 'video';
    const src = `data:${mime};base64,${bytes.toString('base64')}`;
    // SVG 兼具矢量图与 XML 源码，体积在文本上限内时一并返回源码以支持切换。
    const text = ext === '.svg' && stat.size <= textLimit ? decodeText(bytes) : undefined;
    return { kind, src, mime, size: stat.size, ...(text !== undefined ? { text } : {}) };
  }

  const text = decodeText(bytes);
  if (text === undefined) return { kind: 'binary', size: stat.size, binary: true };
  let lines = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10 && ++lines > maxTextLines) {
      return { kind: 'large', size: stat.size, binary: true };
    }
  }
  return { kind: 'text', text, size: stat.size };
}
