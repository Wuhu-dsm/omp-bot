/** 旧 JSONL 由 SDK 迁移，桌面序号只绑定到 SDK 实际读入的原始快照。 */
import { createHash } from "node:crypto";
import { SessionManager } from "@oh-my-pi/pi-coding-agent";
import { parseSessionEntries, visitEntriesFromFileStream } from "@oh-my-pi/pi-coding-agent/session/session-loader";
import { FileSessionStorage } from "@oh-my-pi/pi-coding-agent/session/session-storage";
import type { SessionStateSnapshot, UserEntryTarget } from "@omp-bot/protocol";

type MigratedUsers = NonNullable<SessionStateSnapshot["migratedUsers"]>;

function indexed(entry: { type: string; id?: unknown }): boolean {
  return entry.type !== "session" && typeof entry.id === "string" && entry.id.length > 0;
}

/** 仅旧日志需要全文摘要；已索引日志保持 SDK 原来的流式大文件路径。 */
export async function openExistingSession(filePath: string) {
  let unindexed = false;
  await visitEntriesFromFileStream(filePath, entry => {
    if (entry.type === "session") return;
    unindexed = !indexed(entry);
    return false;
  });
  if (!unindexed) return { sessionManager: await SessionManager.open(filePath), migratedUsers: undefined };

  let rawSnapshot: { hash: string; messageCount: number } | undefined;
  class LegacyStorage extends FileSessionStorage {
    override async readText(path: string): Promise<string> {
      const text = await super.readText(path);
      const entries = parseSessionEntries(text);
      rawSnapshot = entries.some(indexed) ? undefined : {
        hash: createHash("sha256").update(text, "utf8").digest("hex"),
        messageCount: entries.reduce((count, entry) => count + Number(entry.type === "message"), 0),
      };
      return text;
    }
  }
  const sessionManager = await SessionManager.open(filePath, undefined, new LegacyStorage());
  if (!rawSnapshot) return { sessionManager, migratedUsers: undefined };
  const entries: MigratedUsers["entries"] = [];
  let messageIndex = 0;
  for (const entry of sessionManager.getEntriesView()) {
    if (entry.type !== "message") continue;
    if (entry.message?.role === "user") entries.push({ messageIndex, entryId: entry.id });
    messageIndex++;
  }
  const migratedUsers = messageIndex === rawSnapshot.messageCount && entries.length
    ? { snapshot: rawSnapshot.hash, entries } : undefined;
  return { sessionManager, migratedUsers };
}

/** 仅解读标识；调用方必须再核对它仍在当前路径且是用户消息。 */
export function targetEntryId(target: UserEntryTarget, migrated?: MigratedUsers): string | undefined {
  if (typeof target === "string") return target;
  if (!target || migrated?.snapshot !== target.snapshot) return;
  return migrated.entries.find(entry => entry.messageIndex === target.messageIndex)?.entryId;
}
