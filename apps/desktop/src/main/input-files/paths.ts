/** 路径必须来自系统，授权时锁定各层身份；再次访问拒绝链接、替换和修改。 */
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { isAbsolute, join, parse, resolve, sep } from 'node:path';

/** 授权时观察到的磁盘对象。目录变更内容不影响其身份。 */
export interface PinnedPath {
  /** 完整的本机路径。 */ path: string;
  /** 精确设备、对象与版本。 */ info: BigIntStats;
  /** 父目录的原始身份链。 */ parent?: PinnedPath;
}

/** 禁止 UNC、设备路径、备用数据流和含歧义的路径组件。 */
export function localPath(path: string): string {
  if (typeof path !== 'string' || !isAbsolute(path) || /^[\\/]{2}|[\u0000-\u001f\u007f]/.test(path)
    || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path))
    || path.replace(/^[a-z]:[\\/]/i, '').includes(':')
    || path.split(process.platform === 'win32' ? /[\\/]/ : '/').some(part => part === '.' || part === '..'
      || (process.platform === 'win32' && (/[. ]$/.test(part)
        || /^(?:con|conin\$|conout\$|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:[. ]|$)/i.test(part))))) {
    throw new Error('仅支持明确的本机文件或目录路径');
  }
  return resolve(path);
}

/** 读取对象元数据，不跟随末级符号链接。 */
export async function pathInfo(path: string): Promise<BigIntStats> {
  try { return await lstat(path, { bigint: true }); }
  catch { throw new Error('附件已失效或无法访问，请重新选择'); }
}

/** 判断是同一文件版本或同一目录对象。 */
export function sameObject(expected: BigIntStats, current: BigIntStats) {
  return expected.dev === current.dev && expected.ino === current.ino
    && (expected.isDirectory() ? current.isDirectory() : current.isFile()
      && expected.size === current.size && expected.mtimeNs === current.mtimeNs && expected.ctimeNs === current.ctimeNs);
}

/** 从系统路径建立授权；不能用链接或特殊对象进入其他目录。 */
export async function pinPath(target: string): Promise<PinnedPath> {
  const path = localPath(target);
  const { root } = parse(path);
  let pin: PinnedPath = { path: root, info: await pathInfo(root) };
  for (const part of path.slice(root.length).split(sep)) {
    if (!pin.info.isDirectory()) throw new Error('不能通过符号链接或非目录访问附件');
    if (!part) break;
    const child = join(pin.path, part);
    pin = { path: child, info: await pathInfo(child), parent: pin };
  }
  if (!pin.info.isDirectory() && !pin.info.isFile()) throw new Error('不能添加符号链接或特殊文件');
  return pin;
}

/** 从根开始逐级复核，遇到已换对象的父目录不再尝试访问子项。 */
export async function verifyPath(entry: PinnedPath): Promise<void> {
  if (entry.parent) await verifyPath(entry.parent);
  if (!sameObject(entry.info, await pathInfo(entry.path))) throw new Error('附件已改变，请重新选择');
}

/** 先打开并核对文件句柄，再复验路径链；读取与拷贝均使用该句柄。 */
export async function openPinned(entry: PinnedPath) {
  await verifyPath(entry);
  if (!entry.info.isFile()) throw new Error('请选择普通文件');
  const noFollow = process.platform === 'win32' ? 0 : (constants.O_NOFOLLOW ?? 0);
  const handle = await open(entry.path, constants.O_RDONLY | noFollow | (constants.O_NONBLOCK ?? 0))
    .catch(() => { throw new Error('附件已失效或无法访问，请重新选择'); });
  try {
    if (!sameObject(entry.info, await handle.stat({ bigint: true }))) throw new Error('附件已改变，请重新选择');
    await verifyPath(entry);
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}
