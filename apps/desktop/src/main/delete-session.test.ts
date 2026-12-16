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
