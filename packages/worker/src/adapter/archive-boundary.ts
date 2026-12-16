/** 在原生 Archive 枚举或打开任何历史前，核对显式授权与独立根内的数据路径。 */
import { Database } from "bun:sqlite";
import { type Dirent, lstatSync, readFileSync, realpathSync } from "node:fs";
import { lstat, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { getAgentDir, getHistoryDbPath, getSessionsDir, getTranscriptIndexDbPath, MAIN_CONFIG_FILENAMES } from "@oh-my-pi/pi-utils/dirs";

/** SDK 锁定到同一独立配置根时使用的原生输入路径。 */
export interface ArchiveBoundary {
  /** Worker 当前使用的配置路径。 */
  readonly root: string;
  /** 绑定时解析的真实配置根，用于识别联接换目标。 */
  readonly canonical: string;
  /** 原生会话历史目录。 */
  readonly sessions: string;
  /** 原生提示与回顾历史库。 */
  readonly history: string;
  /** 原生转录索引库。 */
  readonly index: string;
}

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";
const outside = (path: string): boolean => path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path);
const unsafe = (): Error => new Error("当前配置根的 Archive 历史包含链接或越界路径。");

/** 固定原生读取的配置根与数据根，禁止默认共享根及把数据重定向出配置根的布局。 */
export function archiveBoundary(root: string): ArchiveBoundary | undefined {
  if (relative(root, getAgentDir())) return;
  const sessions = getSessionsDir();
  const history = getHistoryDbPath();
  const index = getTranscriptIndexDbPath();
  if ([sessions, history, index].some(path => relative(root, dirname(path)))) return;
  try {
    const canonical = realpathSync(root);
    const shared = join(homedir(), ".omp", "agent");
    let sharedCanonical: string;
    try {
      sharedCanonical = realpathSync(shared);
    } catch (error) {
      if (!isMissing(error)) return;
      sharedCanonical = resolve(shared);
    }
    if (outside(relative(sharedCanonical, canonical))) return { root, canonical, sessions, history, index };
  } catch {
    // 无法核实独立根时不得授权。
  }
}

/** 按 SDK 主配置名优先级读取实时显式授权；不接受缓存、项目配置、历史迁移值或链接。 */
export function hasArchiveGrant(boundary: ArchiveBoundary): boolean {
  try {
    if (relative(boundary.root, getAgentDir()) || relative(boundary.canonical, realpathSync(boundary.root))) return false;
    for (const name of MAIN_CONFIG_FILENAMES) {
      const file = join(boundary.canonical, name);
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (!stat) continue;
      if (!stat.isFile() || stat.nlink !== 1) return false;
      const main: unknown = Bun.YAML.parse(readFileSync(file, "utf8"));
      if (!main || typeof main !== "object" || !Object.hasOwn(main, "archive") || !("archive" in main)) return false;
      const { archive } = main;
      return !!archive && typeof archive === "object" && Object.hasOwn(archive, "enabled") &&
        "enabled" in archive && archive.enabled === true;
    }
  } catch {
    // 缺失、损坏或无法读取主配置均不构成授权。
  }
  return false;
}

async function archiveStat(path: string) {
  return lstat(path).catch(error => {
    if (!isMissing(error)) throw error;
  });
}

/** 根目录不存在时视为空历史；存在时只接受真实目录。 */
export async function checkSessionsRoot(sessions: string): Promise<boolean> {
  const stat = await archiveStat(sessions);
  if (!stat) return false;
  if (!stat.isDirectory()) throw unsafe();
  return true;
}

async function entries(dir: string): Promise<Dirent[]> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (!isMissing(error)) throw error;
    return [];
  }
}

/** 只通过真实项目目录和本根常规文件按完整 ID 查找，不调用跟随文件链接的 SDK 搜索。 */
export async function findArchiveSession(boundary: ArchiveBoundary, id: string): Promise<string> {
  const { canonical, sessions } = boundary;
  let candidate: string | undefined;
  const suffix = `_${id}.jsonl`;
  const unmatched = () => new Error("当前配置根中没有唯一的匹配会话。");
  if (await checkSessionsRoot(sessions)) {
    for (const bucket of await entries(sessions)) {
      if (!bucket.isDirectory() || bucket.isSymbolicLink()) continue;
      const dir = join(sessions, bucket.name);
      for (const entry of await entries(dir)) {
        if (!entry.isFile() || entry.isSymbolicLink() || entry.name.length <= suffix.length ||
          !entry.name.endsWith(suffix)) continue;
        if (candidate) throw unmatched();
        candidate = join(dir, entry.name);
      }
    }
  }
  if (!candidate) throw unmatched();
  const file = await archiveStat(candidate);
  if (!file?.isFile() || file.nlink !== 1) throw unmatched();
  const real = await realpath(candidate);
  const fromRoot = relative(boundary.root, candidate);
  if (relative(join(canonical, fromRoot), real)) throw unmatched();
  return real;
}

/** 与 SDK 一样只检查转录；需要子代理记录时再沿对应会话目录向下。 */
async function checkTranscripts(dir: string, subagents: boolean): Promise<void> {
  for (const entry of await entries(dir)) {
    if (!/\.jsonl$/i.test(entry.name)) continue;
    if (!entry.isFile()) throw unsafe();
    const file = join(dir, entry.name);
    const stat = await archiveStat(file);
    if (!stat) continue;
    if (!stat.isFile() || stat.nlink !== 1) throw unsafe();
    if (!subagents) continue;
    const stem = entry.name.slice(0, -6);
    if (!stem || stem === "." || stem === "..") continue;
    const child = join(dir, stem);
    const childStat = await archiveStat(child);
    if (childStat?.isSymbolicLink()) throw unsafe();
    if (childStat?.isDirectory()) await checkTranscripts(child, true);
  }
}

/** 原生批量扫描不能传入筛选文件表；发现不安全的候选时拒绝整个查询。 */
export async function checkArchiveScan(sessions: string, subagents: boolean): Promise<void> {
  if (!await checkSessionsRoot(sessions)) return;
  await Promise.all((await entries(sessions)).map(async bucket => {
    if (bucket.isSymbolicLink()) throw unsafe();
    if (!bucket.isDirectory()) return;
    const dir = join(sessions, bucket.name);
    if (await checkSessionsRoot(dir)) await checkTranscripts(dir, subagents);
  }));
}

function checkDatabase(path: string): boolean {
  const main = lstatSync(path, { throwIfNoEntry: false });
  if (main && (!main.isFile() || main.nlink !== 1)) throw unsafe();
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const sidecar = lstatSync(`${path}${suffix}`, { throwIfNoEntry: false });
    if (sidecar && (!sidecar.isFile() || sidecar.nlink !== 1)) throw unsafe();
  }
  return !!main;
}

/** 核对原生库及索引里持久化的路径，避免搜索绕开当前目录扫描去读取根外历史。 */
export function checkArchiveDatabases(boundary: ArchiveBoundary, recap: string | undefined, mode?: "index" | "search"): void {
  if (recap && relative(boundary.history, recap)) throw unsafe();
  checkDatabase(boundary.history);
  if (!mode || !checkDatabase(boundary.index) || mode !== "search") return;
  using db = new Database(boundary.index, { readonly: true });
  const files = db.query("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'files'").get();
  if (!files) return;
  for (const { path } of db.query<{ path: string }, []>("SELECT path FROM files").iterate()) {
    if (typeof path !== "string" || !isAbsolute(path) || path !== normalize(path)) throw unsafe();
    const name = relative(boundary.sessions, path);
    if (outside(name) || !name.endsWith(".jsonl") || name.split(sep).length !== 2) throw unsafe();
  }
}
