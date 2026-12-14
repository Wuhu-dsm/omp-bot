/** 主进程不得通过重定向的目录、数据库或日志文件写进共享配置。 */
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

/** 逐级检查而非仅 realpath 末尾，否则悬空连接点会被当作可新建路径。 */
export function privateDirectory(path: string): string {
  const parent = dirname(path);
  const base = parent === path ? path : join(privateDirectory(parent), basename(path));
  const stat = lstatSync(base, { throwIfNoEntry: false });
  if (!stat) return base;
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("受管目录存在重定向或类型不符");
  const real = realpathSync.native(base);
  if (relative(base, real) !== "") throw new Error("受管目录不可重定向");
  return real;
}

/** SQLite 打开前也检查可能被原生库写入的同名侧文件。 */
export function checkDatabaseLocation(file: string): void {
  const path = resolve(file);
  privateDirectory(dirname(path));
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const stat = lstatSync(path + suffix, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1))
      throw new Error("数据库或附属文件不是私有普通文件");
  }
}
