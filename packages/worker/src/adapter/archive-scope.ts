import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { assertSessionIdFormat } from "@oh-my-pi/pi-coding-agent/session/session-listing";
import { cfgArchiveEnabled } from "@oh-my-pi/pi-coding-agent/tools/settings";
import { getAgentDir } from "@oh-my-pi/pi-utils/dirs";
import {
  archiveBoundary, checkArchiveDatabases, checkArchiveScan, checkSessionsRoot, findArchiveSession, hasArchiveGrant,
} from "./archive-boundary.ts";

const boundSessions = new WeakSet<AgentSession>();

/** 创建会话时从主配置重新授权，不继承同进程 SDK 设置单例中的旧授权。 */
export async function authorizeArchive(
  root: string | undefined, settings: AgentSession["settings"],
): Promise<boolean> {
  if (!root || !cfgArchiveEnabled.get(settings)) return false;
  const boundary = archiveBoundary(root);
  if (!boundary || !hasArchiveGrant(boundary)) return false;
  try {
    await checkSessionsRoot(boundary.sessions);
    return true;
  } catch {
    return false;
  }
}

/** 为已授权的原生 Archive 加上配置根边界，不公开其原生文件路径入口。 */
export function bindArchiveScope(session: AgentSession): void {
  if (boundSessions.has(session)) return;
  boundSessions.add(session);
  const boundary = archiveBoundary(getAgentDir());
  const getPreludes = session.getEvalPreludes.bind(session);
  const boundArchives = new WeakSet<object>();
  const bind = (): void => {
    const archive = getPreludes().find(prelude => prelude.name === "archive");
    const invoke = archive?.invoke;
    if (!archive || !invoke || boundArchives.has(archive)) return;
    const nativeEnabled = archive.enabled;
    // SDK 的 Eval 执行器还直接持有原生定义，旧内核不能靠保留函数绕过回调。
    archive.enabled = () => !session.isDisposed && !!boundary && hasArchiveGrant(boundary) &&
      nativeEnabled?.call(archive) !== false;
    const denied = () => new Error("当前会话未授权访问 Archive。");
    archive.invoke = async (parameters, context) => {
      if (!boundary || !getPreludes().includes(archive)) throw denied();
      const args = parameters && typeof parameters === "object" && "action" in parameters ? parameters : undefined;
      const action = args?.action;
      let guarded = parameters;
      switch (action) {
        case "session":
        case "messages":
        case "transcript": {
          const id = args && "id" in args ? args.id : undefined;
          const invalidId = "Archive 仅接受会话 ID，不接受文件路径。";
          if (typeof id !== "string") throw new Error(invalidId);
          try {
            assertSessionIdFormat(id);
          } catch {
            throw new Error(invalidId);
          }
          // 仅向原生入口提交已在配置根内唯一解析的 ID 对应路径。
          guarded = { ...args, id: await findArchiveSession(boundary, id) };
          if (action === "session") checkArchiveDatabases(boundary, undefined, "index");
          break;
        }
        case "projects":
        case "sessions":
        case "search":
          await checkArchiveScan(boundary.sessions, false);
          checkArchiveDatabases(boundary, undefined, action === "search" ? "search" : "index");
          break;
        case "grep":
        case "calls":
        case "stats":
          await checkArchiveScan(boundary.sessions, !!args && "subagents" in args && args.subagents === true);
          break;
        case "prompts":
        case "recaps":
          checkArchiveDatabases(boundary, action === "recaps" ? session.sessionManager.getRecapJournalPath() : undefined);
          break;
        default:
          throw new Error("Archive 操作未获准。");
      }
      if (!getPreludes().includes(archive)) throw denied();
      context.signal?.throwIfAborted();
      const result = await invoke.call(archive, guarded, context);
      if (!archive.enabled?.()) throw denied();
      return result;
    };
    boundArchives.add(archive);
  };
  bind();
  cfgArchiveEnabled.listen(session, enabled => {
    if (enabled) bind();
  });
}
