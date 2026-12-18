/** 只列出并读取已授权工作区内部的普通文件，不跟随符号链接。 */
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { WorkspaceEntry, WorkspaceText } from '../shared/desktop';

export type { WorkspaceEntry, WorkspaceText };

const textLimit = 256 * 1024;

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
    if (file.isSymbolicLink() || file.name === '.' || file.name === '..') continue;
    const path = located.relativePath ? `${located.relativePath}/${file.name}` : file.name;
    if (file.isDirectory()) items.push({ name: file.name, path, kind: 'dir' });
    else if (file.isFile()) items.push({ name: file.name, path, kind: 'file' });
  }
  items.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, 'zh-CN') : a.kind === 'dir' ? -1 : 1));
  return items.slice(0, 500);
}

/** 读取工作区内的文本预览。二进制和超限文件不返回正文。 */
export async function readWorkspaceText(root: string, file: string): Promise<WorkspaceText> {
  const located = await inside(root, file);
  if (!located || !located.relativePath) throw new Error('无权读取该文件');
  const stat = await lstat(located.absolute);
  if (!stat.isFile() || stat.size > textLimit) return { binary: true };
  const bytes = await readFile(located.absolute);
  if (bytes.includes(0)) return { binary: true };
  return { text: bytes.toString('utf8') };
}