/** 可信宿主提供目录，界面只能引用已登记的会话。 */
import { mkdirSync, readdirSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { ManagedSession } from "@omp-bot/contracts";
import { checkDatabaseLocation, privateDirectory } from "./private-paths.js";
import type { SessionRow } from "./store.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const runtime = join(root, "runtime/bun-worker");

/** 开发态与打包态均不依赖进程的当前目录。 */
export const workerEntry = join(root, "packages/worker/src/main.ts");
export const workerArgs = [
  "--smol",
  "--no-install",
  "--no-env-file",
  `--config=${join(runtime, "bunfig.toml")}`,
  `--tsconfig-override=${join(runtime, "tsconfig.json")}`,
];

function contains(parent: string, child: string): boolean {
  const suffix = relative(parent, child);
  return !isAbsolute(suffix) && suffix !== ".." && !suffix.startsWith(`..${sep}`);
}

/** 固定数据根和 SDK 配置根，数据库、锁、工件均不得落入共享配置。 */
export function prepareRoots(dataDir: string, agentDir: string) {
  const personal = resolve(agentDir);
  const data = resolve(dataDir);
  if (contains(personal, data) || contains(data, personal))
    throw new Error("配置目录与数据目录必须分离");
  const canonical = privateDirectory(data);
  const agent = privateDirectory(personal);
  // 共享根本身正常并不代表 sessions 没有反向指向工作台私有区。
  privateDirectory(join(agent, "sessions"));
  if (contains(agent, canonical) || contains(canonical, agent))
    throw new Error("配置与数据目录物理重合");
  const guiRoot = join(canonical, "sessions");
  const lockDir = join(canonical, "locks");
  const artifacts = join(canonical, "artifacts");
  const database = join(canonical, "omp-bot.sqlite");
  const natives = join(canonical, "natives");
  for (const path of [guiRoot, lockDir, artifacts, natives]) privateDirectory(path);
  checkDatabaseLocation(database);
  for (const dir of [guiRoot, lockDir, artifacts]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  return { agentDir: agent, guiRoot, lockDir, artifacts, database };
}

/** 只在上次未确认 ready 时查找已物化但尚未登记的文件。 */
export function findMaterialized(guiRoot: string, sessionId: string): string | null {
  let result: string | null = null;
  for (const dir of readdirSync(guiRoot, { withFileTypes: true })) {
    if (!dir.isDirectory() || dir.isSymbolicLink()) continue;
    const bucket = join(guiRoot, dir.name);
    for (const entry of readdirSync(bucket, { withFileTypes: true })) {
      if (!entry.name.endsWith(`_${sessionId}.jsonl`)) continue;
      if (result || !entry.isFile() || entry.isSymbolicLink())
        throw new Error("无法唯一确定会话文件");
      result = join(bucket, entry.name);
    }
  }
  return result;
}

/** 按持久身份组装单会话启动授权，不使用请求中的路径。 */
export function bindSession(
  row: SessionRow,
  roots: { agentDir: string; guiRoot: string; artifacts: string },
): ManagedSession {
  const { sessionId, cwd, sessionFile, modelId, modelIdentity } = row;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId)) throw new Error("会话标识不可用于工件索引");
  return {
    sessionId,
    cwd,
    sessionFile,
    modelId,
    modelIdentity,
    agentDir: roots.agentDir,
    guiRoot: roots.guiRoot,
    artifactDir: join(roots.artifacts, sessionId),
  };
}
