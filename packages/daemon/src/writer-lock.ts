import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checkDatabaseLocation } from "./private-paths.js";

/** 持有独立回滚日志数据库的排他事务；关闭连接或进程退出后由操作系统释放。 */
export function acquireLock(file: string): () => void {
  checkDatabaseLocation(file);
  const db = new DatabaseSync(resolve(file), { timeout: 0 });
  try {
    // WAL 的 EXCLUSIVE 不能排除读者，不允许被业务库替代。
    if (db.prepare("PRAGMA journal_mode").get()?.journal_mode !== "delete") {
      throw new Error("排他锁只允许使用独立的回滚日志数据库");
    }
    db.exec("BEGIN EXCLUSIVE");
    db.prepare("PRAGMA schema_version").get();
  } catch (error) {
    db.close();
    throw error;
  }
  return () => db.close();
}

/** 仅将系统确认不存在的正 PID 判为退出；存活、复用与权限不明均保留围栏。 */
export function isConfirmedDead(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0 || pid > 0x7fff_ffff) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}
