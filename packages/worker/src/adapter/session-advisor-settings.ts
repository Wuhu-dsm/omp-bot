/** 热应用只调用 SDK 设置监听或名册重载，不重建主会话。 */
import { resolve } from 'node:path';
import type { AdvisorReloadRequest, AdvisorReloadResult } from '@omp-bot/protocol';
import type { AgentSession } from '@oh-my-pi/pi-coding-agent';
import { resolveAdvisorProjectDir } from './advisor-settings.ts';
 
/** 仅记住本会话已应用的两层修订；工作进程更替后仍以 SDK 读盘为准。 */
const applied = new WeakMap<AgentSession, { /** 全局名册修订。 */ user?: string; /** 项目名册修订。 */ project?: string }>();

function comparePath(path: string) {
  const normalized = resolve(path);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/** 仅作用于已初始化且属于目标仓库的会话。 */
export async function reloadSessionAdvisors(session: AgentSession | null,
  params: AdvisorReloadRequest): Promise<AdvisorReloadResult | null> {
  if (!session) return null;
  if (!params || !['read', 'toggle', 'roster'].includes(params.mode)) throw new Error('顾问设置操作无效。');
  const matched = !params.cwd || comparePath(resolveAdvisorProjectDir(params.cwd)) ===
    comparePath(resolveAdvisorProjectDir(session.sessionManager.getCwd()));
  if (matched) {
    if (params.mode === 'toggle') await session.settings.reloadFromDisk({ includeParents: true });
    else if (params.mode === 'roster') {
      const scope = params.cwd ? 'project' : 'user';
      const revisions = applied.get(session) ?? {};
      if (!params.revision || revisions[scope] !== params.revision) {
        await session.reloadAdvisorConfigs();
        revisions[scope] = params.revision;
        applied.set(session, revisions);
      }
    }
  }
  return { matched, enabled: session.isAdvisorEnabled(), tools: session.getAdvisorAvailableToolNames() };
}
