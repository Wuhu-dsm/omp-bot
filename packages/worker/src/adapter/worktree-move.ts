/** 使用锁定 SDK 搬迁已关闭的原生会话日志和资源。 */
import type { Stats } from 'node:fs';
import { cp, lstat, mkdir, realpath, rename, rm, rmdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { resolveLocalRoot } from '@oh-my-pi/pi-coding-agent/internal-urls';
import { CURRENT_SESSION_VERSION } from '@oh-my-pi/pi-coding-agent/session/session-entries';
import { readSessionHeaderPrefix } from '@oh-my-pi/pi-coding-agent/session/session-header-id';
import { visitEntriesFromFileStream } from '@oh-my-pi/pi-coding-agent/session/session-loader';
import { SessionManager, SessionMoveRefusedError } from '@oh-my-pi/pi-coding-agent/session/session-manager';
import { sessionDirForCwd, sessionDirNamesForCwd } from '@oh-my-pi/pi-coding-agent/session/session-paths';
import { FileSessionStorage } from '@oh-my-pi/pi-coding-agent/session/session-storage';
import { gitInfo } from '@oh-my-pi/pi-natives/vcs';
import { getAgentDir, getSessionsDir, setAgentDir } from '@oh-my-pi/pi-utils/dirs';

const suffix = '.jsonl';
const samePath = (a: string, b: string) => relative(a, b) === '';
const resourceDir = (path: string) => path.slice(0, -suffix.length);
const wrongOwner = () => new Error('会话不属于当前工作树');
const invalidJournal = () => new Error('会话档案无效，不能迁移');

async function statIfPresent(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function isRealDirectory(path: string, stat: Stats) {
  return stat.isDirectory() && samePath(await realpath(path), path);
}

/** 搬迁受管 local:// 目录，支持跨卷（如工作区盘符与 Windows %TEMP% 盘符不同）时的拷贝回退。 */
async function moveLocalRoot(fromDir: string, toDir: string): Promise<boolean> {
  const fromStat = await statIfPresent(fromDir);
  if (!fromStat) return false;
  if (!(await isRealDirectory(fromDir, fromStat))) throw new Error('会话本地资源目录无效，不能迁移');
  const toStat = await statIfPresent(toDir);
  if (toStat) throw new Error('目标已有会话本地资源，不能覆盖');
  await mkdir(dirname(toDir), { recursive: true });
  try {
    await rename(fromDir, toDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await cp(fromDir, toDir, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false });
    await rm(fromDir, { recursive: true, force: true });
  }
  return true;
}

async function checkSource(agentDir: string, sessionPath: string, from: string) {
  if (!isAbsolute(sessionPath) || !sessionPath.endsWith(suffix)) throw invalidJournal();
  const sessions = resolve(getSessionsDir(agentDir));
  const path = resolve(sessionPath);
  const bucket = dirname(path);
  if (!samePath(dirname(bucket), sessions) || !sessionDirNamesForCwd(from).has(basename(bucket))) throw wrongOwner();

  const sessionsStat = await statIfPresent(sessions);
  if (!sessionsStat) throw invalidJournal();
  if (!(await isRealDirectory(sessions, sessionsStat))) throw wrongOwner();
  const bucketStat = await statIfPresent(bucket);
  if (!bucketStat) throw invalidJournal();
  if (!(await isRealDirectory(bucket, bucketStat))) throw wrongOwner();

  const stat = await statIfPresent(path);
  if (!stat?.isFile() || stat.nlink !== 1) throw invalidJournal();
  const { header } = await readSessionHeaderPrefix(path) ?? {};
  const version = header?.version ?? 1;
  if (!header?.id || typeof header.cwd !== 'string' || !isAbsolute(header.cwd)
      || !Number.isInteger(version) || version < 1 || version > CURRENT_SESSION_VERSION) {
    throw invalidJournal();
  }
  if (!samePath(header.cwd, from)) throw wrongOwner();

  const artifacts = await statIfPresent(resourceDir(path));
  if (artifacts && !artifacts.isDirectory()) throw new Error('会话资源目录无效，不能迁移');
  return { sessions, path, id: header.id, hasArtifacts: artifacts !== undefined };
}

/** 建树前只读核对档案的配置根、项目归属及格式，供 Git 创建工作树绑定原会话 ID。 */
export async function checkWorktreeSession(agentDir: string, sessionPath: string, from: string): Promise<{ path: string; id: string }> {
  const { path, id } = await checkSource(agentDir, sessionPath, from);
  await visitEntriesFromFileStream(path, entry => {
    if (!entry || typeof entry.type !== 'string') throw invalidJournal();
  }, {
    throwIfMissing: true,
    onMalformedRecord: () => { throw invalidJournal(); },
  });
  return { path, id };
}

async function verifyWorktrees(from: string, to: string): Promise<void> {
  const source = gitInfo(from);
  const target = gitInfo(to);
  if (!source || !target || !samePath(source.repoRoot, from) || !samePath(target.repoRoot, to)) {
    throw new Error('会话迁移只支持本地 Git 工作树根目录');
  }
  const [sourceCommon, targetCommon] = await Promise.all([realpath(source.commonDir), realpath(target.commonDir)]);
  if (!samePath(sourceCommon, targetCommon)) throw new Error('当前目录与目标不是同一 Git 仓库');
  if (samePath(source.gitDir, target.gitDir)) throw new Error('目标不能是当前 Git 工作树');
}

async function checkVacant(path: string): Promise<void> {
  const bucket = dirname(path);
  const stat = await statIfPresent(bucket);
  if (stat && !(await isRealDirectory(bucket, stat))) throw new Error('目标会话目录无效，不能迁移');
  if (stat && (await statIfPresent(path) || await statIfPresent(resourceDir(path)))) {
    throw new Error('目标已有会话档案或资源，不能覆盖');
  }
}

async function verifyJournal(path: string, cwd: string, source: { id: string; hasArtifacts: boolean }) {
  const stat = await statIfPresent(path);
  if (!stat?.isFile() || stat.nlink !== 1) throw invalidJournal();
  const { header } = await readSessionHeaderPrefix(path) ?? {};
  if (header?.id !== source.id || typeof header.cwd !== 'string' || !samePath(header.cwd, cwd)) {
    throw wrongOwner();
  }
  if (source.hasArtifacts && !(await statIfPresent(resourceDir(path)))?.isDirectory()) {
    throw new Error('未找到原会话资源目录');
  }
}

/** 冷态迁移原生会话；返回前确认新日志已持久化，失败时按 SDK 快照恢复原归属。 */
export async function moveWorktreeSession(agentDir: string, sessionPath: string, from: string, to: string): Promise<string> {
  await verifyWorktrees(from, to);
  // SDK 的 BlobStore 查全局运行配置；一次性 Worker 必须使用与日志相同的配置根。
  if (getAgentDir() !== agentDir) setAgentDir(agentDir);
  const source = await checkSource(agentDir, sessionPath, from);
  const targetDir = sessionDirForCwd(to, source.sessions);
  const target = join(targetDir, basename(source.path));

  const oldArtifactsLocal = join(resourceDir(source.path), 'local');
  const newArtifactsLocal = join(resourceDir(target), 'local');
  const oldLocalRoot = resolveLocalRoot({ getArtifactsDir: () => resourceDir(source.path), getSessionId: () => source.id });
  const newLocalRoot = resolveLocalRoot({ getArtifactsDir: () => resourceDir(target), getSessionId: () => source.id });
  // 跨过 Windows 180 字符阈值时，local:// 会在 <artifacts>/local 与 %TEMP%/omp-local/<id> 之间切换。
  // 当两侧均位于各自 <artifacts>/local 时，manager.moveTo() 已随资源目录整体迁走，不得对同路径重复搬移。
  const transferFrom = samePath(oldLocalRoot, oldArtifactsLocal) ? newArtifactsLocal : oldLocalRoot;
  const localTransfer = !samePath(transferFrom, newLocalRoot)
    ? { from: transferFrom, to: newLocalRoot }
    : undefined;

  const manager = await SessionManager.open(source.path, dirname(source.path), new FileSessionStorage(source.sessions), {
    throwIfMissing: true, suppressBreadcrumb: true,
  });
  let rollback: (() => Promise<void>) | undefined;
  let movedLocal: { from: string; to: string } | undefined;
  try {
    if (manager.getSessionId() !== source.id || !samePath(manager.getCwd(), from)) throw wrongOwner();
    if (manager.loadedMalformedRecords > 0) throw invalidJournal();
    await checkVacant(target);

    const snapshot = manager.captureState();
    rollback = () => manager.rollbackMove(snapshot);
    await manager.moveTo(to, targetDir);
    if (manager.getSessionFile() !== target) throw new Error('迁移期间会话路径发生变化');
    await verifyJournal(target, to, source);
    await checkVacant(source.path);
    if (localTransfer && await moveLocalRoot(localTransfer.from, localTransfer.to)) {
      movedLocal = localTransfer;
    }
    await manager.close();
    return target;
  } catch (error) {
    const issues = [error];
    if (rollback) {
      try {
        if (movedLocal) {
          await moveLocalRoot(movedLocal.to, movedLocal.from);
          if (!source.hasArtifacts) await rmdir(dirname(movedLocal.to)).catch(() => {});
          movedLocal = undefined;
        }
        if (manager.getSessionFile() !== source.path) {
          if (manager.getSessionFile() !== target || manager.getSessionId() !== source.id) {
            throw new Error('迁移期间 SDK 检测到档案被替换');
          }
          await checkVacant(source.path);
          await rollback();
          await checkVacant(target);
        }
        await verifyJournal(source.path, from, source);
      } catch (rollbackError) {
        issues.push(rollbackError);
      }
    }
    try {
      await manager.close();
    } catch (closeError) {
      issues.push(closeError);
    }
    if (issues.length > 1) {
      throw new AggregateError(issues, `会话迁移失败，无法确认已恢复。请检查原档案 ${source.path} 和目标档案 ${target}`);
    }
    if (error instanceof SessionMoveRefusedError) {
      throw new Error('会话正在使用或档案已变化，不能迁移', { cause: error });
    }
    if (rollback) throw new Error('会话迁移失败，原会话仍在当前工作树', { cause: error });
    throw error;
  }
}
