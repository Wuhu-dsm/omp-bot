/** 冷 Worker 承担原生配置操作；Electron 主进程仅约束传输与并发。 */
import { execFile } from 'node:child_process';
import { normalize } from 'node:path';
import type { HostControlFacade } from '@omp-bot/host-core';
import type {
  AdvisorReloadRequest, AdvisorSettingsChange, AdvisorSettingsSnapshot, AgentSettingsChange, AgentSettingsResult,
} from '@omp-bot/protocol';

const queues = new Map<string, Promise<void>>();

type ColdAdvisorChange = Exclude<AdvisorSettingsChange, { type: 'advisor_apply' }>;
type SettingsReply<T> = { /** Worker 已完成。 */ ok: true; /** 请求结果。 */ result: T }
  | { /** Worker 拒绝操作。 */ ok: false; /** 面向用户的中文说明。 */ error: string };

function request<T>(executable: string, agentDir: string, cwd: string, change: AgentSettingsChange | ColdAdvisorChange) {
  let body: string;
  try { body = JSON.stringify(change); } catch {
    return Promise.reject(new Error('设置请求无效。'));
  }
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const child = execFile(executable, ['--agent-settings', agentDir], {
    cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024,
    timeout: change.type === 'generate' ? 120_000 : 30_000,
  }, (error, stdout) => {
    // 进程错误可能含启动参数、原生输出及敏感配置，只返回受控中文内容。
    if (error) {
      reject(new Error(error.killed ? '设置操作未能及时确认，请重新读取设置。' : '无法运行设置，请检查会话内核。'));
      return;
    }
    let reply: SettingsReply<T>;
    try { reply = JSON.parse(stdout); } catch {
      reject(new Error('设置返回无效，请重新读取设置。'));
      return;
    }
    if (reply?.ok === true && reply.result) resolve(reply.result);
    else if (reply?.ok === false && typeof reply.error === 'string') reject(new Error(reply.error));
    else reject(new Error('设置返回无效，请重新读取设置。'));
  });
  // 子进程提前关闭标准输入时，由 execFile 的退出回执处理，不让 EPIPE 中止主进程。
  child.stdin?.on('error', () => {});
  child.stdin?.end(body);
  return promise;
}

/** 设置提交、回读及热应用按同一配置根串行。 */
function enqueue<T>(agentDir: string, run: () => Promise<T>): Promise<T> {
  const normalized = normalize(agentDir);
  const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
  const result = Promise.resolve(queues.get(key)).then(run);
  const settled = result.then(() => {}, () => {});
  queues.set(key, settled);
  void settled.then(() => { if (queues.get(key) === settled) queues.delete(key); });
  return result;
}

/** 草稿只读且独立运行，不占用设置队列。 */
export function runAgentSettings(executable: string, agentDir: string, cwd: string, change: AgentSettingsChange): Promise<AgentSettingsResult> {
  if (!change || typeof change.type !== 'string' || change.type.startsWith('advisor_')) return Promise.reject(new Error('设置请求无效。'));
  const run = () => request<AgentSettingsResult>(executable, agentDir, cwd, change);
  return change.type === 'generate' ? run() : enqueue(agentDir, run);
}

/** 变更写入原生配置后才应用；显式重试只读配置、不重写文件。 */
export async function runAdvisorSettings(executable: string, agentDir: string, cwd: string, change: AdvisorSettingsChange,
  host: Pick<HostControlFacade, 'reloadAdvisors'>, tabId?: string): Promise<AdvisorSettingsSnapshot> {
  if (!change || !['advisor_read', 'advisor_toggle', 'advisor_save', 'advisor_apply'].includes(change.type)) {
    throw new Error('顾问设置操作无效。');
  }
  const scope = change.type === 'advisor_toggle' ? 'toggle' : change.type === 'advisor_read' ? undefined : change.scope;
  if (change.type !== 'advisor_read' && scope !== 'toggle' && scope !== 'user' && scope !== 'project') {
    throw new Error('顾问设置范围无效。');
  }
  return enqueue(agentDir, async () => {
    const snapshot = await request<AdvisorSettingsSnapshot>(executable, agentDir, cwd,
      change.type === 'advisor_apply' ? { type: 'advisor_read' } : change);
    if (scope) {
      const params: AdvisorReloadRequest = scope === 'toggle' ? { mode: 'toggle' }
        : { mode: 'roster', revision: snapshot.layers[scope].revision, ...(scope === 'project' && { cwd }) };
      snapshot.application = (await host.reloadAdvisors(params)).application;
    }
    if (tabId) {
      const { current } = await host.reloadAdvisors({ mode: 'read' }, tabId);
      if (current) {
        snapshot.effectiveEnabled = current.enabled;
        snapshot.tools = current.tools;
      }
    }
    return snapshot;
  });
}
