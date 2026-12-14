/** 流式核对原生用户节点与独立操作账本，只索引连续、已确认的净差异。 */
import {
  isPositiveInt,
  isRecord,
  type ManagedSession,
  sameTurnImage,
  type TurnImage,
} from "@omp-bot/contracts";
import type { RuntimeStore } from "./store.js";
import { scanNative } from "./store-jsonl.js";
import type { TurnDiffChange } from "./store-types.js";
import { type EvidenceEntry, readCompletedWrite, readWriteIntents } from "./turn-evidence-files.js";
import { turnPatch } from "./turn-patch.js";

interface LedgerEntry extends EvidenceEntry {
  /** 只有控制面真实确定回执才能确认写入，私有工件不能自行对账。 */
  readonly completed: boolean;
}

function netChange(entries: LedgerEntry[]) {
  const successors = new Map<string | null, LedgerEntry | null>();
  for (const entry of entries) {
    const previous = entry.intent.previousWriteId;
    successors.set(previous, successors.has(previous) ? null : entry);
  }
  let candidate = successors.get(null);
  let first: Buffer | null | undefined;
  let last: Buffer | null = null;
  let lastImage: TurnImage | null = null;
  let path: string | undefined;
  while (
    candidate?.completed &&
    (first === undefined || sameTurnImage(lastImage, candidate.intent.before))
  ) {
    const proof = readCompletedWrite(candidate);
    if (!proof) break;
    if (first === undefined) first = proof.before;
    last = proof.after;
    lastImage = candidate.intent.after;
    path = candidate.intent.path;
    // 删除已消费边，遇到任何环也绝不会再次合并。
    const next = candidate.intent.writeId;
    successors.delete(candidate.intent.previousWriteId);
    candidate = successors.get(next);
  }
  return path !== undefined && first !== undefined ? turnPatch(path, first, last) : undefined;
}

/** 被可信回执或租约恢复触发；未决、公认失败及外部修改绝不算作净改动。 */
export function indexTurnEvidence(
  store: RuntimeStore,
  session: ManagedSession,
  writeId?: string,
): void {
  let turns: string[];
  if (writeId) {
    const row = store.operation(writeId);
    if (
      row?.status !== "completed" ||
      row.sessionId !== session.sessionId ||
      row.operationKind.type !== "file_write" ||
      !row.operationKind.hasSideEffect
    )
      return;
    const separator = row.targetSummary.indexOf(":");
    if (separator < 1) return;
    turns = [row.targetSummary.slice(0, separator)];
  } else {
    turns = store.fileWriteTurnIds(session.sessionId);
  }
  if (turns.length === 0) return;
  const affected = new Set(turns);
  const entries = new Map<string, LedgerEntry[]>();
  for (const entry of readWriteIntents(session.artifactDir, session.sessionId)) {
    const { intent } = entry;
    if (!affected.has(intent.turnId)) continue;
    const ledger = store.operation(intent.writeId);
    if (
      !ledger ||
      ledger.sessionId !== session.sessionId ||
      ledger.leaseEpoch !== intent.leaseEpoch ||
      ledger.operationKind.type !== "file_write" ||
      !ledger.operationKind.hasSideEffect ||
      ledger.targetSummary !== `${intent.turnId}:${intent.path}` ||
      ledger.status === "failed" ||
      ledger.status === "cancelled"
    )
      continue;
    const current = entries.get(intent.turnId);
    const linked: LedgerEntry = { ...entry, completed: ledger.status === "completed" };
    if (current) current.push(linked);
    else entries.set(intent.turnId, [linked]);
  }
  const users =
    session.sessionFile && entries.size > 0
      ? readUserTimestamps(session.sessionFile, session, entries)
      : undefined;
  for (const turnId of affected) {
    const timestamp = users?.get(turnId);
    const paths = new Map<string, LedgerEntry[]>();
    for (const entry of entries.get(turnId) ?? []) {
      if (entry.intent.userTimestamp !== timestamp) continue;
      const key = entry.intent.pathKey;
      const neighbors = paths.get(key);
      if (neighbors) neighbors.push(entry);
      else paths.set(key, [entry]);
    }
    const changes: TurnDiffChange[] = [];
    for (const chain of paths.values()) {
      const change = netChange(chain);
      if (change) changes.push(change);
    }
    store.replaceTurnDiffs(session.sessionId, turnId, changes);
  }
}

function readUserTimestamps(
  file: string,
  session: ManagedSession,
  turns: ReadonlyMap<string, LedgerEntry[]>,
) {
  const users = new Map<string, number | null>();
  try {
    scanNative(file, session, ({ id, type, record }) => {
      if (!turns.has(id)) return;
      const { message } = record;
      users.set(
        id,
        !users.has(id) &&
          type === "message" &&
          isRecord(message) &&
          message.role === "user" &&
          message.attribution !== "agent" &&
          message.synthetic !== true &&
          isPositiveInt(message.timestamp)
          ? message.timestamp
          : null,
      );
    });
    return users;
  } catch {
    // 日志缺失或损坏不能替代为旧索引的确认证明。
    return undefined;
  }
}
