/** 只枚举宿主已授权的当前工作区文件名，不读取内容、不启动内核。 */
import { lstat, readdir, realpath } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const limit = 32;
const compare = new Intl.Collator('zh-CN', { numeric: true }).compare;
/** 始终跳过的版本控制目录。 */
const vcsDirs = new Set(['.git', '.hg', '.svn']);
/** 默认跳过的高噪声依赖、构建产物与缓存目录；显式输入目录前缀时仍可按需进入。 */
const ignoredDirs = new Set([
  'node_modules', '.pnpm-store', '.yarn', '.bun', 'dist', 'out', 'coverage',
  '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '.vite', '.parcel-cache',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.venv', 'venv', 'target',
]);

/** 冷搜索预算与取消控制参数。 */
export interface SearchInputsOptions {
  /** 新输入到来或窗口切换时立即中止扫描。 */
  signal?: AbortSignal;
  /** 单次扫描最多访问的目录项数量（默认 20,000）。 */
  maxEntries?: number;
  /** 最大目录遍历深度（默认 16）。 */
  maxDepth?: number;
  /** 单次扫描耗时上限（毫秒，默认 1,500）。 */
  maxDurationMs?: number;
}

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

/** 按文件名或相对路径广度优先补全；跳过高噪声目录并受上限与取消信号保护。 */
export async function searchInputs(cwd: string, query: string, options: SearchInputsOptions = {}): Promise<string[]> {
  const needle = queryPath(query);
  if (needle === undefined || !isAbsolute(cwd) || options.signal?.aborted) return [];
  const root = await realpath(cwd);
  if (options.signal?.aborted) return [];
  const maxEntries = options.maxEntries ?? 20_000;
  const maxDepth = options.maxDepth ?? 16;
  const deadline = Date.now() + (options.maxDurationMs ?? 1_500);
  const pathQuery = needle.includes('/');
  const results: { rank: number; path: string }[] = [];
  const order = (a: typeof results[number], b: typeof results[number]) => a.rank - b.rank || compare(a.path, b.path);
  const queue: { dir: string; depth: number }[] = [{ dir: '', depth: 0 }];
  let head = 0;
  let visited = 0;
  while (head < queue.length) {
    if (options.signal?.aborted) return [];
    if (visited >= maxEntries || Date.now() > deadline) break;
    const { dir: directory, depth } = queue[head++]!;
    for (const file of await entries(join(root, directory))) {
      if (options.signal?.aborted) return [];
      visited += 1;
      if (visited > maxEntries) break;
      if (file.isSymbolicLink() || /[:"\\\u0000-\u001f\u007f]/u.test(file.name)) continue;
      const path = directory ? `${directory}/${file.name}` : file.name;
      const key = path.normalize('NFC').toLowerCase();
      if (file.isDirectory()) {
        if (depth >= maxDepth) continue;
        const lowerName = file.name.toLowerCase();
        if (vcsDirs.has(lowerName)) continue;
        const explicitIgnored = pathQuery && needle.startsWith(`${key}/`);
        if (ignoredDirs.has(lowerName) && !explicitIgnored) continue;
        if (!pathQuery || needle.startsWith(`${key}/`) || `${key}/`.startsWith(needle)) {
          queue.push({ dir: path, depth: depth + 1 });
        }
        continue;
      }
      if (!file.isFile()) continue;
      const name = file.name.normalize('NFC').toLowerCase();
      const rank = pathQuery ? (key.startsWith(needle) ? 0 : -1) :
        name === needle ? 0 : key.startsWith(needle) ? 1 : name.startsWith(needle) ? 2 : key.includes(needle) ? 3 : -1;
      if (rank < 0) continue;
      const candidate = { path, rank };
      if (results.length === limit && order(candidate, results[limit - 1]!) >= 0) continue;
      const index = results.findIndex(other => order(candidate, other) < 0);
      if (index < 0) results.push(candidate);
      else results.splice(index, 0, candidate);
      if (results.length > limit) results.pop();
    }
  }
  return options.signal?.aborted ? [] : results.map(result => result.path);
}
