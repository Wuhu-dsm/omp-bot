/** 普通 SQLite 只读连接也会建立或更改 WAL 辅助文件，不能在原目录直接打开。 */
import { constants, Database, SQLiteError } from "bun:sqlite";
import { copyFileSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { configFileStat, sameFileGeneration } from "./preflight-files.js";

/** 按 SQLite 可读的一致视图验库，绝不让 SQLite 打开原库的可写辅助文件。 */
export function checkExistingDatabase(
  file: string,
  projectConfigDir: string,
  check: (db: Database) => void,
): void {
  const main = configFileStat(file);
  const walPath = `${file}-wal`;
  const journalPath = `${file}-journal`;
  const wal = configFileStat(walPath);
  const journal = configFileStat(journalPath);
  const shm = configFileStat(`${file}-shm`);
  if (!main) {
    if (wal || journal || shm) throw new Error("数据库缺失但存在辅助文件");
    return;
  }
  if (journal && journal.size > 0n) throw new Error("数据库有待确认的回滚日志");

  const assertUnchanged = () => {
    if (
      !sameFileGeneration(main, configFileStat(file)) ||
      !sameFileGeneration(wal, configFileStat(walPath)) ||
      !sameFileGeneration(journal, configFileStat(journalPath))
    ) {
      throw new Error("数据库在预检期间发生变化，请重试");
    }
  };
  if (wal && wal.size > 0n) {
    // immutable 会跳过 WAL；必须检查已提交 WAL 中尚未 checkpoint 的版本和模式。
    withWalSnapshot(file, projectConfigDir, (snapshot) => {
      assertUnchanged();
      checkDatabase(snapshot, false, check);
    });
  } else {
    checkDatabase(file, true, check);
  }
  assertUnchanged();
}

function contains(directory: string, file: string): boolean {
  const suffix = relative(directory, file);
  return !isAbsolute(suffix) && suffix !== ".." && !suffix.startsWith(`..${sep}`);
}

function withWalSnapshot(
  file: string,
  projectConfigDir: string,
  check: (snapshot: string) => void,
): void {
  const temp = realpathSync.native(tmpdir());
  if (contains(dirname(file), temp) || contains(projectConfigDir, temp)) {
    throw new Error("预检临时目录不能位于配置目录内");
  }
  let dir: string;
  try {
    dir = mkdtempSync(join(temp, "omp-bot-preflight-"));
  } catch {
    throw new Error("无法创建预检数据库临时目录");
  }
  try {
    const snapshot = join(dir, "shared.db");
    try {
      copyFileSync(file, snapshot);
      copyFileSync(`${file}-wal`, `${snapshot}-wal`);
    } catch {
      throw new Error("无法取得数据库和 WAL 的只读快照");
    }
    check(snapshot);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function checkDatabase(file: string, immutable: boolean, check: (db: Database) => void): void {
  try {
    const db = immutable
      ? new Database(
          `${pathToFileURL(file).href}?immutable=1`,
          constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI,
        )
      : new Database(file, { readonly: true });
    try {
      db.exec("PRAGMA trusted_schema = OFF; PRAGMA temp_store = MEMORY;");
      if (
        db.query<{ integrity_check: string }, []>("PRAGMA integrity_check(1)").get()
          ?.integrity_check !== "ok"
      ) {
        throw new Error("数据库完整性检查失败");
      }
      check(db);
    } finally {
      db.close(true);
    }
  } catch (error) {
    // 不输出 SQLite 原始诊断，防止其包含原配置内容。
    if (error instanceof SQLiteError) throw new Error("数据库损坏、不可读或格式无法识别");
    throw error;
  }
}
