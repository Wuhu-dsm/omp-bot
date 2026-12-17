/** 永久删除受管 sessions 目录内的单个 .jsonl 会话文件及其附属制品目录，拒绝越界与符号链接。 */
import { lstat, open, realpath, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

function isWithin(root: string, target: string) {
  const rel = relative(root, target);
  return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel);
}

/** 从会话文件前 8 KiB 中尽量提取原生 sessionId，用于清理 Windows 长路径回退的 omp-local 目录。 */
async function readHeaderSessionId(target: string): Promise<string | undefined> {
  let handle;
  try {
    handle = await open(target, 'r');
    const buf = Buffer.allocUnsafe(8 * 1024);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    for (const line of buf.toString('utf8', 0, bytesRead).split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const record = JSON.parse(trimmed) as { type?: unknown; id?: unknown };
        if (record.type === 'session' && typeof record.id === 'string' && record.id) return record.id;
      } catch {
        break;
      }
    }
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => {});
  }
}

/** 仅清理位于真实上级目录内的非符号链接普通目录，绝不穿越符号链接或越界删除。 */
async function removeSafeDirectory(parentRoot: string, targetDir: string): Promise<void> {
  if (!isWithin(parentRoot, targetDir)) return;
  let info;
  try {
    info = await lstat(targetDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
  if (info.isSymbolicLink() || !info.isDirectory()) return;
  const realParent = await realpath(parentRoot).catch(() => undefined);
  const realTarget = await realpath(targetDir).catch(() => undefined);
  if (!realParent || !realTarget || !isWithin(realParent, realTarget)) return;
  await rm(targetDir, { recursive: true, force: true });
}

/** 仅允许删除 agentDir/sessions 下直接落盘的 .jsonl 普通文件并顺带清理同名制品目录；文件已不存在时视为成功。 */
export async function deleteSessionFile(
  agentDir: string,
  sessionPath: string,
  sessionId?: string,
  tempRoot = tmpdir(),
): Promise<void> {
  if (typeof sessionPath !== 'string' || !sessionPath.trim()) throw new Error('会话文件路径无效');
  const sessionsRoot = resolve(agentDir, 'sessions');
  const target = resolve(sessionPath);
  if (!isWithin(sessionsRoot, target) || !target.endsWith('.jsonl')) {
    throw new Error('会话文件路径无效');
  }
  let info;
  try {
    info = await lstat(target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
  if (info.isSymbolicLink() || !info.isFile()) throw new Error('会话文件路径无效');
  const realRoot = await realpath(sessionsRoot);
  const realParent = await realpath(dirname(target));
  if (realParent !== realRoot && !isWithin(realRoot, realParent)) {
    throw new Error('会话文件路径无效');
  }
  const id = sessionId || await readHeaderSessionId(target);
  try {
    await unlink(target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
  // 顺带回收同名制品目录与 Windows 长路径回退的 %TEMP%/omp-local/<safeId> 目录。
  const artifactsDir = target.slice(0, -'.jsonl'.length);
  await removeSafeDirectory(sessionsRoot, artifactsDir).catch(() => {});
  if (id) {
    const safeId = id.replace(/[^a-zA-Z0-9_.-]/g, '_');
    if (safeId && safeId !== '.' && safeId !== '..') {
      const localBase = resolve(tempRoot, 'omp-local');
      await removeSafeDirectory(localBase, join(localBase, safeId)).catch(() => {});
    }
  }
}
