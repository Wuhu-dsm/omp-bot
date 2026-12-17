/** 用真实临时 Git 工作树和 SDK 档案验证冷迁移，不启动推理。 */
import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { appendFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { InternalUrlRouter, resolveLocalRoot } from '@oh-my-pi/pi-coding-agent/internal-urls';
import { SessionManager } from '@oh-my-pi/pi-coding-agent/session/session-manager';
import { sessionDirForCwd } from '@oh-my-pi/pi-coding-agent/session/session-paths';
import { FileSessionStorage } from '@oh-my-pi/pi-coding-agent/session/session-storage';
import { getAgentDir, getSessionsDir, setAgentDir } from '@oh-my-pi/pi-utils/dirs';
import { checkWorktreeSession, moveWorktreeSession } from './worktree-move.ts';

let root: string;
let previousAgent: string;
let previousAgentEnv: string | undefined;
let agentDir: string;
let sessions: string;
let from: string;
let to: string;
let storage: FileSessionStorage;
const tempLocalDirs: string[] = [];

function git(cwd: string, ...args: string[]): void {
  const result = Bun.spawnSync(['git', '-c', 'user.name=Worktree Test', '-c', 'user.email=worktree@example.invalid',
    '-c', `core.hooksPath=${join(root, 'no-hooks')}`, ...args], {
    cwd, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'no-git-config') },
  });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'omp-worktree-move-')));
  previousAgent = getAgentDir();
  previousAgentEnv = process.env.PI_CODING_AGENT_DIR;
  agentDir = join(root, 'agent');
  setAgentDir(agentDir);
  sessions = getSessionsDir(agentDir);
  storage = new FileSessionStorage(sessions);
  from = join(root, 'source');
  to = join(root, 'worktree');
  await mkdir(from);
  git(from, 'init', '-q', '-b', 'main');
  git(from, 'commit', '-q', '--allow-empty', '-m', 'start');
  git(from, 'worktree', 'add', '-q', '-b', 'wt/test', to);
});

afterEach(async () => {
  setAgentDir(previousAgent);
  if (previousAgentEnv === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentEnv;
  await rm(root, { recursive: true, force: true });
  while (tempLocalDirs.length) {
    await rm(tempLocalDirs.pop()!, { recursive: true, force: true }).catch(() => {});
  }
});

async function writeSession(cwd = from, dir = sessionDirForCwd(cwd, sessions)) {
  const manager = SessionManager.create(cwd, dir, storage);
  const path = manager.getSessionFile()!;
  const id = manager.getSessionId();
  try {
    manager.appendMessage({ role: 'user', timestamp: 1, content: '保留这段历史与 local://附件.txt' });
    const artifacts = manager.getArtifactsDir()!;
    await mkdir(artifacts, { recursive: true });
    await writeFile(join(artifacts, 'meta.txt'), 'artifact');
    const local = resolveLocalRoot({ getArtifactsDir: () => artifacts, getSessionId: () => id });
    if (!local.startsWith(root)) tempLocalDirs.push(local);
    await mkdir(local, { recursive: true });
    await writeFile(join(local, '附件.txt'), '迁移后的附件原文');
    await manager.ensureOnDisk();
    return { path, id, artifacts, local };
  } finally {
    await manager.close();
  }
}

it('通过冷重开保留同一 SDK 会话、历史和 local:// 附件，移走旧档案', async () => {
  const source = await writeSession();
  const target = await moveWorktreeSession(agentDir, source.path, from, to);
  expect(target).toBe(join(sessionDirForCwd(to, sessions), basename(source.path)));
  await expect(lstat(source.path)).rejects.toHaveProperty('code', 'ENOENT');
  await expect(lstat(source.artifacts)).rejects.toHaveProperty('code', 'ENOENT');

  const reopened = await SessionManager.open(target, dirname(target), storage, { throwIfMissing: true, suppressBreadcrumb: true });
  try {
    expect(reopened.getSessionId()).toBe(source.id);
    expect(reopened.getCwd()).toBe(to);
    expect(reopened.buildSessionContext().messages).toEqual([
      { role: 'user', timestamp: 1, content: '保留这段历史与 local://附件.txt' },
    ]);
    const attachment = InternalUrlRouter.instance().locateSync('local://附件.txt', {
      localProtocolOptions: { getArtifactsDir: () => reopened.getArtifactsDir(), getSessionId: () => reopened.getSessionId() },
    });
    const expectedLocal = resolveLocalRoot({
      getArtifactsDir: () => reopened.getArtifactsDir(), getSessionId: () => reopened.getSessionId(),
    });
    expect(attachment).toBe(join(expectedLocal, '附件.txt'));
    expect(await readFile(attachment!, 'utf8')).toBe('迁移后的附件原文');
  } finally {
    await reopened.close();
  }
});

it.skipIf(process.platform !== 'win32')('Windows 跨 180 字符路径阈值双向迁移工作树后 local:// 附件仍可读', async () => {
  // 优先在临时目录创建短目录（避免非提权环境下写盘根目录报 EPERM），路径过长时再回退盘根目录。
  const shortParent = tmpdir().length <= 42 ? tmpdir() : root.slice(0, 3);
  const shortRoot = await realpath(await mkdtemp(join(shortParent, 'ow-')));
  try {
    const shortAgent = join(shortRoot, 'a');
    setAgentDir(shortAgent);
    const shortSessions = getSessionsDir(shortAgent);
    const shortStorage = new FileSessionStorage(shortSessions);
    const shortTree = join(shortRoot, 's');
    const longTree = join(shortRoot, 'long-worktree-' + 'x'.repeat(70));
    await mkdir(shortTree);
    git(shortTree, 'init', '-q', '-b', 'main');
    git(shortTree, 'commit', '-q', '--allow-empty', '-m', 'start');
    git(shortTree, 'worktree', 'add', '-q', '-b', 'wt/long', longTree);

    const mgr = SessionManager.create(shortTree, sessionDirForCwd(shortTree, shortSessions), shortStorage);
    const srcPath = mgr.getSessionFile()!;
    const id = mgr.getSessionId();
    const shortLocal = resolveLocalRoot({ getArtifactsDir: () => mgr.getArtifactsDir(), getSessionId: () => id });
    expect(shortLocal.length).toBeLessThan(180);
    await mkdir(shortLocal, { recursive: true });
    await writeFile(join(shortLocal, '跨阈值.txt'), '短长双向内容');
    await mgr.ensureOnDisk();
    await mgr.close();

    // 短路径 -> 长路径（< 180 -> >= 180）
    const movedLong = await moveWorktreeSession(shortAgent, srcPath, shortTree, longTree);
    const longLocal = resolveLocalRoot({ getArtifactsDir: () => movedLong.slice(0, -'.jsonl'.length), getSessionId: () => id });
    expect(longLocal.startsWith(tmpdir())).toBe(true);
    tempLocalDirs.push(longLocal);
    expect(await readFile(join(longLocal, '跨阈值.txt'), 'utf8')).toBe('短长双向内容');

    // 长路径 -> 短路径（>= 180 -> < 180）
    const movedBack = await moveWorktreeSession(shortAgent, movedLong, longTree, shortTree);
    const backLocal = resolveLocalRoot({ getArtifactsDir: () => movedBack.slice(0, -'.jsonl'.length), getSessionId: () => id });
    expect(backLocal.length).toBeLessThan(180);
    expect(await readFile(join(backLocal, '跨阈值.txt'), 'utf8')).toBe('短长双向内容');
  } finally {
    await rm(shortRoot, { recursive: true, force: true }).catch(() => {});
  }
});

it('迁移时从原配置根解析 SDK 图像 Blob，换 cwd 后仍可读取', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j/5sAAAAASUVORK5CYII=', 'base64');
  const manager = SessionManager.create(from, sessionDirForCwd(from, sessions), storage);
  const path = manager.getSessionFile()!;
  try {
    const { ref } = await manager.putBlob(png);
    manager.appendMessage({ role: 'user', timestamp: 1, content: [{ type: 'image', mimeType: 'image/png', data: ref }] });
    await manager.ensureOnDisk();
  } finally {
    await manager.close();
  }

  setAgentDir(join(root, 'another-agent'));
  const target = await moveWorktreeSession(agentDir, path, from, to);
  const reopened = await SessionManager.open(target, dirname(target), storage, { throwIfMissing: true, suppressBreadcrumb: true });
  try {
    expect(reopened.buildSessionContext().messages[0]).toMatchObject({
      content: [{ type: 'image', mimeType: 'image/png', data: png.toString('base64') }],
    });
  } finally {
    await reopened.close();
  }
});

it('会话档案不在当前项目历史桶、或档案头属于别的项目时均拒绝', async () => {
  const inWrongBucket = await writeSession(from, join(sessions, 'other-project'));
  const wrongOwner = await writeSession(to, sessionDirForCwd(from, sessions));
  for (const source of [inWrongBucket, wrongOwner]) {
    const bytes = await readFile(source.path);
    await expect(moveWorktreeSession(agentDir, source.path, from, to)).rejects.toThrow('不属于当前工作树');
    expect(await readFile(source.path)).toEqual(bytes);
  }
});

it('拒绝迁移到不同 Git 仓库的根目录', async () => {
  const source = await writeSession();
  const other = join(root, 'other');
  await mkdir(other);
  git(other, 'init', '-q', '-b', 'main');
  await expect(moveWorktreeSession(agentDir, source.path, from, other)).rejects.toThrow('不是同一 Git 仓库');
  expect(await readFile(join(source.local, '附件.txt'), 'utf8')).toBe('迁移后的附件原文');
});

it('拒绝缺失、目录、伪造头或含坏记录的转录，原件不重新写入', async () => {
  const bucket = sessionDirForCwd(from, sessions);
  const session = await writeSession();
  const absent = join(bucket, 'missing.jsonl');
  const directory = join(bucket, 'directory.jsonl');
  const invalid = join(bucket, 'invalid.jsonl');
  await mkdir(directory);
  await writeFile(invalid, '{"type":"message"}\n');
  await appendFile(session.path, '{"broken":\n');
  for (const path of [absent, directory, invalid, session.path]) {
    await expect(checkWorktreeSession(agentDir, path, from)).rejects.toThrow('会话档案无效');
    await expect(moveWorktreeSession(agentDir, path, from, to)).rejects.toThrow('会话档案无效');
  }
  expect(await readFile(invalid, 'utf8')).toBe('{"type":"message"}\n');
  expect(await readFile(session.path, 'utf8')).toEndWith('{"broken":\n');
});

it('拒绝通过目录链接读取其他配置的会话资源', async () => {
  const source = await writeSession();
  const outside = join(root, 'outside-profile');
  await rename(source.artifacts, outside);
  await symlink(outside, source.artifacts, 'junction');
  await expect(moveWorktreeSession(agentDir, source.path, from, to)).rejects.toThrow('会话资源目录无效');
  expect(await readFile(join(outside, 'meta.txt'), 'utf8')).toBe('artifact');
});

it('拒绝覆盖移动目标中已有的同名档案或资源', async () => {
  const source = await writeSession();
  const targetDir = sessionDirForCwd(to, sessions);
  const target = join(targetDir, basename(source.path));
  const targetArtifacts = join(targetDir, basename(source.artifacts));
  await mkdir(targetArtifacts, { recursive: true });
  await writeFile(join(targetArtifacts, '保留.txt'), '已有资源');
  await expect(moveWorktreeSession(agentDir, source.path, from, to)).rejects.toThrow('目标已有会话档案或资源');
  expect(await readFile(join(targetArtifacts, '保留.txt'), 'utf8')).toBe('已有资源');

  await rm(targetArtifacts, { recursive: true });
  await writeFile(target, '已有档案');
  await expect(moveWorktreeSession(agentDir, source.path, from, to)).rejects.toThrow('目标已有会话档案或资源');
  expect(await readFile(target, 'utf8')).toBe('已有档案');
  expect(await readFile(join(source.local, '附件.txt'), 'utf8')).toBe('迁移后的附件原文');
});

it('目标日志在搬完文件后写入失败，原会话依然可以冷重开并读到资源', async () => {
  const source = await writeSession();
  const target = join(sessionDirForCwd(to, sessions), basename(source.path));
  const publish = FileSessionStorage.prototype.writeLinesAtomic;
  const intercept = spyOn(FileSessionStorage.prototype, 'writeLinesAtomic').mockImplementation(async function (
    this: FileSessionStorage, path, lines, options,
  ) {
    if (path === target) throw new Error('目标会话日志写入失败');
    await publish.call(this, path, lines, options);
  });
  try {
    await expect(moveWorktreeSession(agentDir, source.path, from, to)).rejects.toThrow('会话迁移失败，原会话仍在当前工作树');
  } finally {
    intercept.mockRestore();
  }
  await expect(lstat(target)).rejects.toHaveProperty('code', 'ENOENT');
  const reopened = await SessionManager.open(source.path, dirname(source.path), storage, { throwIfMissing: true, suppressBreadcrumb: true });
  try {
    expect(reopened.getSessionId()).toBe(source.id);
    expect(reopened.getCwd()).toBe(from);
    expect(reopened.buildSessionContext().messages[0]).toMatchObject({ content: '保留这段历史与 local://附件.txt' });
    const reopenedLocal = resolveLocalRoot({
      getArtifactsDir: () => reopened.getArtifactsDir(), getSessionId: () => reopened.getSessionId(),
    });
    expect(await readFile(join(reopenedLocal, '附件.txt'), 'utf8')).toBe('迁移后的附件原文');
  } finally {
    await reopened.close();
  }
});
