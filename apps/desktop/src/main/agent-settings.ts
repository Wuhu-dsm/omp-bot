/** 冷 Worker 承担原生配置操作；Electron 主进程仅约束传输与并发。 */
import { execFile } from 'node:child_process';
import { normalize } from 'node:path';
import type { AgentSettingsChange, AgentSettingsReply, AgentSettingsResult } from '@omp-bot/protocol';

const queues = new Map<string, Promise<void>>();

function request(executable: string, agentDir: string, cwd: string, change: AgentSettingsChange) {
  let body: string;
  try { body = JSON.stringify(change); } catch {
    return Promise.reject(new Error('设置请求无效。'));
  }
  const { promise, resolve, reject } = Promise.withResolvers<AgentSettingsResult>();
  const child = execFile(executable, ['--agent-settings', agentDir], {
    cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024,
    timeout: change.type === 'generate' ? 120_000 : 30_000,
  }, (error, stdout) => {
    // 进程错误可能含启动参数、原生输出及敏感配置，只返回受控中文内容。
    if (error) {
      reject(new Error(error.killed ? '设置操作未能及时确认，请重新读取设置。' : '无法运行子代理设置，请检查会话内核。'));
      return;
    }
    let reply: AgentSettingsReply;
    try { reply = JSON.parse(stdout); } catch {
      reject(new Error('子代理设置返回无效，请重新读取设置。'));
      return;
    }
    if (reply?.ok === true && reply.result) resolve(reply.result);
    else if (reply?.ok === false && typeof reply.error === 'string') reject(new Error(reply.error));
    else reject(new Error('子代理设置返回无效，请重新读取设置。'));
  });
  // 子进程提前关闭标准输入时，由 execFile 的退出回执处理，不让 EPIPE 中止主进程。
  child.stdin?.on('error', () => {});
  child.stdin?.end(body);
  return promise;
}

/** 按全局根串行化读写及回读；草稿只读且独立运行，不占用设置队列。 */
export function runAgentSettings(executable: string, agentDir: string, cwd: string, change: AgentSettingsChange): Promise<AgentSettingsResult> {
  if (!change || typeof change.type !== 'string') return Promise.reject(new Error('设置请求无效。'));
  if (change.type === 'generate') return request(executable, agentDir, cwd, change);
  const normalized = normalize(agentDir);
  const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
  const result = Promise.resolve(queues.get(key)).then(() => request(executable, agentDir, cwd, change));
  const settled = result.then(() => {}, () => {});
  queues.set(key, settled);
  void settled.then(() => { if (queues.get(key) === settled) queues.delete(key); });
  return result;
}
