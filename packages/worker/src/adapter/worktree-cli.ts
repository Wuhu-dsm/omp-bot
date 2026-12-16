/** 一次性工作树 Worker：在已授权目录中运行，不启动模型会话。 */
import { createInterface } from 'node:readline';
import type { WorktreeRequest } from '@omp-bot/protocol';
import { createWorktree } from './worktree-create.ts';
import { restrictWorktreeGitScope } from './worktree-create-git.ts';

function parseRequest(line: string | undefined): WorktreeRequest {
  let value: unknown;
  try {
    value = JSON.parse(line ?? '');
  } catch {
    throw new Error('无法读取工作树创建请求');
  }
  if (typeof value !== 'object' || value === null) throw new Error('工作树创建请求格式无效');
  const { head, base, branch, sessionPath } = value as Record<string, unknown>;
  if (typeof head !== 'string' || !head || typeof base !== 'string' || !base
    || (branch !== undefined && (typeof branch !== 'string' || !branch))
    || (sessionPath !== undefined && (typeof sessionPath !== 'string' || !sessionPath || sessionPath.includes('\0')))) {
    throw new Error('工作树创建请求缺少有效的分支或会话路径');
  }
  return { head, base, branch, sessionPath };
}

function writeMessage(message: object): Promise<void> {
  const written = Promise.withResolvers<void>();
  process.stdout.write(`${JSON.stringify(message)}\n`, error => error ? written.reject(error) : written.resolve());
  return written.promise;
}

/** 读取一条创建请求，按需等待确认为真的清源回复，随后返回一个终止帧。 */
export async function runWorktreeCli(agentDir: string): Promise<void> {
  const lines = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
  const input = lines[Symbol.asyncIterator]();
  const closeInput = () => {
    lines.close();
    process.stdin.destroy();
  };
  try {
    const request = parseRequest((await input.next()).value);
    restrictWorktreeGitScope();
    const result = await createWorktree(process.cwd(), agentDir, request, async () => {
      await writeMessage({ confirm: true });
      return (await input.next()).value === 'true';
    }, closeInput);
    await writeMessage({ result });
  } catch (error) {
    await writeMessage({ error: error instanceof Error ? error.message : '无法创建工作树' });
  } finally {
    closeInput();
  }
}
