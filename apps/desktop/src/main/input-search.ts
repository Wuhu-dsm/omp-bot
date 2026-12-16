/** 只枚举宿主已授权的当前工作区文件名，不读取内容、不启动内核。 */
import { lstat, readdir, realpath } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const limit = 32;
const compare = new Intl.Collator('zh-CN', { numeric: true }).compare;

function queryPath(query: string): string | undefined {
  const path = query.replaceAll('\\', '/').replace(/^\.\//, '');
  if (path.startsWith('/') || /[:\u0000-\u001f\u007f]/u.test(path) || path.split('/').some(part => part === '..' || part === '.')) return;
  return path.normalize('NFC').toLowerCase();
}

async function entries(path: string): Promise<Dirent[]> {
  // 再查目录本身，避免把 Windows junction 或扫描中被替换的链接当成可访问子目录。
  try {
    if (!(await lstat(path)).isDirectory() || await realpath(path) !== path) return [];
    return await readdir(path, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES' || code === 'EPERM' || code === 'ELOOP') return [];
    throw error;
  }
}

/** 按文件名或相对路径补全；结果保留原文件名与正斜杠，绝不返回绝对路径。 */
export async function searchInputs(cwd: string, query: string): Promise<string[]> {
  const needle = queryPath(query);
  if (needle === undefined || !isAbsolute(cwd)) return [];
  const root = await realpath(cwd);
  const pathQuery = needle.includes('/');
  const results: { rank: number; path: string }[] = [];
  const order = (a: typeof results[number], b: typeof results[number]) => a.rank - b.rank || compare(a.path, b.path);
  const pending = [''];
  while (pending.length) {
    const directory = pending.pop()!;
    for (const file of await entries(join(root, directory))) {
      if (file.isSymbolicLink() || /[:"\\\u0000-\u001f\u007f]/u.test(file.name)) continue;
      const path = directory ? `${directory}/${file.name}` : file.name;
      const key = path.normalize('NFC').toLowerCase();
      if (file.isDirectory()) {
        if (file.name !== '.git' && (!pathQuery || needle.startsWith(`${key}/`) || `${key}/`.startsWith(needle))) pending.push(path);
        continue;
      }
      if (!file.isFile()) continue;
      const name = file.name.normalize('NFC').toLowerCase();
      const rank = pathQuery ? (key.startsWith(needle) ? 0 : -1) :
        name === needle ? 0 : key.startsWith(needle) ? 1 : name.startsWith(needle) ? 2 : key.includes(needle) ? 3 : -1;
      if (rank < 0) continue;
      const candidate = { path, rank };
      if (results.length === limit && order(candidate, results[limit - 1]) >= 0) continue;
      const index = results.findIndex(other => order(candidate, other) < 0);
      if (index < 0) results.push(candidate);
      else results.splice(index, 0, candidate);
      if (results.length > limit) results.pop();
    }
  }
  return results.map(result => result.path);
}
