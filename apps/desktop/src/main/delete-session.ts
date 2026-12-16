/** 永久删除受管 sessions 目录内的单个 .jsonl 会话文件，拒绝越界与符号链接。 */
import { lstat, realpath, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

function isWithin(root: string, target: string) {
  const rel = relative(root, target);
  return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel);
}

/** 仅允许删除 agentDir/sessions 下直接落盘的 .jsonl 普通文件；文件已不存在时视为成功。 */
export async function deleteSessionFile(agentDir: string, sessionPath: string): Promise<void> {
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
  try {
    await unlink(target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
}
