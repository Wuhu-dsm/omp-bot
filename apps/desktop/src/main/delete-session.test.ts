import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deleteSessionFile } from './delete-session';

async function withAgentDir(run: (root: string, agentDir: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'omp-delete-session-'));
  const agentDir = join(root, 'agent');
  await mkdir(join(agentDir, 'sessions', 'bucket-a'), { recursive: true });
  try {
    await run(root, agentDir);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('仅永久删除 sessions 目录内的 .jsonl 普通文件，并幂等处理缺失文件', () => withAgentDir(async (root, agentDir) => {
  const valid = join(agentDir, 'sessions', 'bucket-a', 'chat-1.jsonl');
  await writeFile(valid, '{"type":"session"}\n');
  await deleteSessionFile(agentDir, valid);
  expect(existsSync(valid)).toBe(false);
  // 已不存在的合法会话路径重复删除应静默成功。
  await expect(deleteSessionFile(agentDir, valid)).resolves.toBeUndefined();

  const outside = join(root, 'outside.jsonl');
  await writeFile(outside, 'keep');
  await expect(deleteSessionFile(agentDir, outside)).rejects.toThrow('会话文件路径无效');
  await expect(deleteSessionFile(agentDir, join(agentDir, 'sessions', '..', 'outside.jsonl'))).rejects.toThrow('会话文件路径无效');
  expect(existsSync(outside)).toBe(true);

  const nonJsonl = join(agentDir, 'sessions', 'bucket-a', 'notes.txt');
  await writeFile(nonJsonl, 'keep');
  await expect(deleteSessionFile(agentDir, nonJsonl)).rejects.toThrow('会话文件路径无效');
  expect(existsSync(nonJsonl)).toBe(true);

  const fakeDir = join(agentDir, 'sessions', 'bucket-a', 'dir.jsonl');
  await mkdir(fakeDir);
  await expect(deleteSessionFile(agentDir, fakeDir)).rejects.toThrow('会话文件路径无效');
  expect(existsSync(fakeDir)).toBe(true);
}));

test('拒绝删除指向目录外的符号链接会话文件', () => withAgentDir(async (root, agentDir) => {
  const outside = join(root, 'secret.jsonl');
  await writeFile(outside, 'keep');
  const linked = join(agentDir, 'sessions', 'bucket-a', 'link.jsonl');
  try {
    await symlink(outside, linked);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EPERM') return;
    throw err;
  }
  await expect(deleteSessionFile(agentDir, linked)).rejects.toThrow('会话文件路径无效');
  expect(existsSync(outside)).toBe(true);
}));

test('删除会话时同步清理同名制品目录与 omp-local 目录，但拒绝穿越符号链接目录', () => withAgentDir(async (root, agentDir) => {
  const tempRoot = join(root, 'temp');
  const sessionId = 'sess-clean-1';
  const valid = join(agentDir, 'sessions', 'bucket-a', 'chat-art.jsonl');
  const artifacts = join(agentDir, 'sessions', 'bucket-a', 'chat-art');
  const localDir = join(tempRoot, 'omp-local', sessionId);
  await mkdir(join(artifacts, 'local'), { recursive: true });
  await mkdir(localDir, { recursive: true });
  await writeFile(join(artifacts, 'local', 'a.txt'), 'art');
  await writeFile(join(localDir, 'b.txt'), 'local');
  await writeFile(valid, `${JSON.stringify({ type: 'session', id: sessionId })}\n`);

  await deleteSessionFile(agentDir, valid, undefined, tempRoot);
  expect(existsSync(valid)).toBe(false);
  expect(existsSync(artifacts)).toBe(false);
  expect(existsSync(localDir)).toBe(false);

  // 同名制品目录若被替换为符号链接指向外部目录，只删 .jsonl 绝不删除外部目录内容
  const outsideDir = join(root, 'external-dir');
  await mkdir(outsideDir, { recursive: true });
  await writeFile(join(outsideDir, 'keep.txt'), 'safe');
  const linkedSession = join(agentDir, 'sessions', 'bucket-a', 'chat-link.jsonl');
  const linkedArtifacts = join(agentDir, 'sessions', 'bucket-a', 'chat-link');
  await writeFile(linkedSession, '{"type":"session","id":"sess-link"}\n');
  await symlink(outsideDir, linkedArtifacts, 'junction');
  await deleteSessionFile(agentDir, linkedSession, 'sess-link', tempRoot);
  expect(existsSync(linkedSession)).toBe(false);
  expect(existsSync(join(outsideDir, 'keep.txt'))).toBe(true);
}));
