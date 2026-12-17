/** 冷 Worker 承担本地统计同步与 SQLite 聚合；主进程串行化同目录同步请求并隔离错误细节。 */
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join, normalize, resolve as resolvePath } from 'node:path';
import type {
  UsageOverviewSnapshot,
  UsageStatsRange,
  UsageStatsReply,
  UsageStatsRequest,
  UsageTodaySummary,
  UsageWrappedSnapshot,
} from '@omp-bot/protocol';

const queues = new Map<string, Promise<void>>();

function runRequest<T>(executable: string, agentDir: string, payload: UsageStatsRequest): Promise<T> {
  let body: string;
  try {
    body = JSON.stringify(payload);
  } catch {
    return Promise.reject(new Error('用量统计请求无效。'));
  }
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const defaultAgentDir = resolvePath(join(homedir(), '.omp', 'agent'));
  const resolvedAgentDir = resolvePath(agentDir);
  const isolated = process.platform === 'win32'
    ? resolvedAgentDir.toLowerCase() !== defaultAgentDir.toLowerCase()
    : resolvedAgentDir !== defaultAgentDir;
  const env = isolated
    ? { ...process.env, HOME: dirname(resolvedAgentDir), USERPROFILE: dirname(resolvedAgentDir), PI_CONFIG_DIR: undefined }
    : process.env;
  const child = execFile(
    executable,
    ['--usage-stats', agentDir],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 60_000, env },
    (error, stdout) => {
      if (error) {
        reject(new Error(error.killed ? '统计同步超时，请稍后重试。' : '无法启动本地用量统计，请检查会话内核。'));
        return;
      }
      let reply: UsageStatsReply;
      try {
        reply = JSON.parse(stdout) as UsageStatsReply;
      } catch {
        reject(new Error('本地用量统计返回无效，请稍后重试。'));
        return;
      }
      if (reply?.ok === true && reply.data) resolve(reply.data as T);
      else if (reply?.ok === false && typeof reply.error === 'string') reject(new Error(reply.error));
      else reject(new Error('本地用量统计返回无效，请稍后重试。'));
    },
  );
  child.stdin?.on('error', () => {});
  child.stdin?.end(body);
  return promise;
}

/** 按配置目录串行化写库同步，防止并发打开 stats.db 时相互阻塞。 */
function queued<T>(agentDir: string, task: () => Promise<T>): Promise<T> {
  const normalized = normalize(agentDir);
  const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
  const result = Promise.resolve(queues.get(key)).then(task);
  const settled = result.then(() => {}, () => {});
  queues.set(key, settled);
  void settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key);
  });
  return result;
}

/** 创建暴露给渲染进程的本地用量统计只读动作组。 */
export function createUsageStats(executable: string, agentDir: string) {
  return {
    overview: (range: UsageStatsRange, sync = true) =>
      queued(agentDir, () => runRequest<UsageOverviewSnapshot>(executable, agentDir, { kind: 'overview', range, sync })),
    wrapped: (year?: number, sync = true) =>
      queued(agentDir, () => runRequest<UsageWrappedSnapshot>(executable, agentDir, { kind: 'wrapped', year, sync })),
    today: (sync = true) =>
      queued(agentDir, () => runRequest<UsageTodaySummary>(executable, agentDir, { kind: 'today', sync })),
  };
}
