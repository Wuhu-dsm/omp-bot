/** Worker 私有日志的创建、严格恢复、实名移动和只读分叉。 */
import { cpSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { directoryIsEnterableSync, getAgentDir, getSessionsDir } from "@oh-my-pi/pi-utils";
import type { ManagedSession } from "@omp-bot/contracts";
import { ManagedFileStorage } from "./managed-file-storage.js";
import { ManagedNativeArtifacts } from "./managed-native-artifacts.js";
import { type JournalLocation, ManagedStorageFence } from "./managed-storage-fence.js";
import {
  assertManagedModel,
  assertManagedSessionId,
  findManagedJournal,
  inspectManagedJournal,
  isNativeSessionFile,
  readManagedHeader,
} from "./managed-storage-journal.js";
import {
  assertNativeSharedRoots,
  assertStorageTree,
  inspectStoragePath,
  ManagedStorageError,
  managedBucket,
  sameStoragePath,
} from "./managed-storage-paths.js";

export { ManagedStorageError } from "./managed-storage-paths.js";

const fences = new WeakMap<SessionManager, ManagedStorageFence>();

function canonicalCwd(path: string): string {
  const cwd = inspectStoragePath(path, "directory", true);
  if (!cwd.stat || !directoryIsEnterableSync(cwd.path))
    throw new ManagedStorageError("无法进入会话工作目录");
  return cwd.path;
}

function prepareLocation(config: ManagedSession, assertLive: () => void) {
  assertLive();
  assertManagedSessionId(config.sessionId);
  const cwd = canonicalCwd(config.cwd);
  const gui = inspectStoragePath(config.guiRoot, "directory").path;
  const agent = inspectStoragePath(config.agentDir, "directory").path;
  if (!sameStoragePath(inspectStoragePath(getAgentDir(), "directory").path, agent)) {
    throw new ManagedStorageError("受管配置目录与 SDK 活动配置目录不一致");
  }
  const tui = getSessionsDir();
  assertNativeSharedRoots(gui, tui);
  const bucket = managedBucket(cwd, gui, tui);
  return { cwd, gui, tui, bucket };
}

function adoptArtifacts(manager: SessionManager, fence: ManagedStorageFence): void {
  const file = manager.getSessionFile();
  if (!file || manager.getSessionId() !== fence.sessionId)
    fence.refuse("原生会话没有保留已授权的日志身份");
  manager.adoptArtifactManager(new ManagedNativeArtifacts(fence, file, fence.artifacts(file)));
}

async function ready(manager: SessionManager, fence: ManagedStorageFence): Promise<SessionManager> {
  try {
    fence.checkLive();
    await manager.ensureOnDisk();
    await manager.flush();
    adoptArtifacts(manager, fence);
    fences.set(manager, fence);
    return manager;
  } catch (error) {
    await manager.close().catch(() => undefined);
    throw error;
  }
}

/** 严格恢复指定日志；空文件配置仅在没有同 ID 日志时真正新建。 */
export async function openManagedSession(
  config: ManagedSession,
  assertLive: () => void,
): Promise<SessionManager> {
  try {
    const { cwd, gui, tui, bucket } = prepareLocation(config, assertLive);
    const existing = config.sessionFile ?? findManagedJournal(gui, config.sessionId);
    if (existing === null) {
      const fence = new ManagedStorageFence(
        config.sessionId,
        gui,
        tui,
        { cwd, bucket, file: null },
        assertLive,
      );
      const manager = SessionManager.create(cwd, bucket, new ManagedFileStorage(fence, tui), {
        sessionId: config.sessionId,
      });
      return await ready(manager, fence);
    }
    const journal = inspectStoragePath(existing, "file");
    const file = journal.path;
    if (
      !journal.stat ||
      !sameStoragePath(dirname(file), bucket) ||
      !isNativeSessionFile(file, config.sessionId)
    ) {
      throw new ManagedStorageError("恢复目标缺失、文件名不匹配或不在工作目录的会话桶中");
    }
    const header = await inspectManagedJournal(file);
    if (header.id !== config.sessionId || !sameStoragePath(canonicalCwd(header.cwd), cwd)) {
      throw new ManagedStorageError("日志头中的 ID 或工作目录与登记记录不一致");
    }
    const fence = new ManagedStorageFence(
      config.sessionId,
      gui,
      tui,
      { cwd, bucket, file },
      assertLive,
    );
    fence.artifacts(file);
    const manager = await SessionManager.open(file, bucket, new ManagedFileStorage(fence, tui), {
      initialCwd: cwd,
      suppressBreadcrumb: true,
      throwIfMissing: true,
    });
    try {
      if (!sameStoragePath(canonicalCwd(manager.getCwd()), cwd))
        fence.refuse("SDK 恢复到了其他工作目录");
      assertManagedModel(manager, config.modelId, config.modelIdentity);
      manager.isOwnedElsewhere(); // 真实 claim 异常直接隔离，不接受自动换 ID。
    } catch (error) {
      await manager.close().catch(() => undefined);
      throw error;
    }
    return await ready(manager, fence);
  } catch (error) {
    if (error instanceof ManagedStorageError) throw error;
    throw new ManagedStorageError("无法安全打开受管会话", false, { cause: error });
  }
}

/** 以工作目录实名移动日志；Git 工作树也是独立的真实目录。 */
export async function moveManagedSession(session: SessionManager, newCwd: string): Promise<void> {
  const fence = fences.get(session);
  if (!fence) throw new ManagedStorageError("不能移动不受本 Worker 管理的会话");
  const file = fence.location.file;
  if (!file) return fence.refuse("尚未绑定可移动的会话日志");
  const cwd = canonicalCwd(newCwd);
  const bucket = managedBucket(cwd, fence.guiRoot, fence.tuiRoot);
  const target: JournalLocation = { cwd, bucket, file: join(bucket, basename(file)) };
  try {
    await session.flush();
    fence.beginMove(target);
    await session.moveTo(cwd, bucket);
    fence.finishMove();
    await session.flush();
    adoptArtifacts(session, fence);
  } catch (error) {
    fence.refuse("会话移动未安全完成", error);
  }
}

/** 仅从显式的合法日志读取历史，在新租约 ID 下创建独立日志和工件副本。 */
export async function forkManagedSession(
  config: ManagedSession,
  sourceFile: string,
  assertLive: () => void,
): Promise<SessionManager> {
  const { cwd, gui, tui, bucket } = prepareLocation(config, assertLive);
  if (config.sessionFile !== null || findManagedJournal(gui, config.sessionId) !== null) {
    throw new ManagedStorageError("分叉目标必须是未使用的新会话 ID");
  }
  const source = inspectStoragePath(sourceFile, "file");
  if (!source.stat || !source.path.endsWith(".jsonl"))
    throw new ManagedStorageError("分叉源日志不存在");
  const header = await inspectManagedJournal(source.path);
  if (header.id === config.sessionId) throw new ManagedStorageError("分叉不能沿用源会话 ID");
  const artifacts = source.path.slice(0, -6);
  assertStorageTree(artifacts);
  const fence = new ManagedStorageFence(
    config.sessionId,
    gui,
    tui,
    { cwd, bucket, file: null },
    assertLive,
  );
  fence.checkLive();
  const manager = await SessionManager.forkFrom(
    source.path,
    cwd,
    bucket,
    new ManagedFileStorage(fence, tui),
    {
      sessionId: config.sessionId,
      suppressBreadcrumb: true,
      copyArtifacts: false, // SDK 会吞掉复制错误，不能把部分复制当作成功。
    },
  );
  try {
    const file = manager.getSessionFile();
    if (
      !file ||
      manager.getHeader()?.parentSession !== header.id ||
      readManagedHeader(source.path).id !== header.id
    ) {
      return fence.refuse("分叉源身份在复制期间发生变化");
    }
    const target = fence.artifacts(file);
    assertStorageTree(artifacts);
    if (inspectStoragePath(artifacts, "directory").stat) {
      fence.checkLive();
      cpSync(artifacts, target, { recursive: true, force: false, errorOnExist: true });
    }
  } catch (error) {
    await manager.close().catch(() => undefined);
    fence.refuse("无法完整复制会话附属目录", error);
  }
  return await ready(manager, fence);
}
