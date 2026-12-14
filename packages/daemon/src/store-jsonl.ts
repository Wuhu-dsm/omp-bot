import { closeSync, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { TextDecoder } from "node:util";
import { isRecord } from "@omp-bot/contracts";
import {
  explicitDefaultModel,
  incompatibleSession,
  type NativeHistoryEntry,
  type NativeHistoryPage,
  type NativeSessionHeader,
  type NativeSessionIdentity,
  type NativeSessionSnapshot,
  parseHistoryEntry,
  parseNativeHeader,
  parseNativeSchedules,
  parseTitleSlot,
} from "./store-native-types.js";
import { StoreError } from "./store-types.js";

/** 按打开时的长度分块读取；不复制全文，也不修复末尾的半条 JSONL。 */
function* nativeRecords(file: string): Generator<Record<string, unknown>> {
  const entry = lstatSync(file, { bigint: true });
  if (!entry.isFile() || entry.nlink !== 1n) throw incompatibleSession();
  const fd = openSync(file, "r");
  try {
    const stat = fstatSync(fd, { bigint: true });
    const size = Number(stat.size);
    if (
      stat.dev !== entry.dev ||
      stat.ino !== entry.ino ||
      stat.nlink !== 1n ||
      !Number.isSafeInteger(size)
    ) {
      throw incompatibleSession();
    }
    const buffer = Buffer.allocUnsafe(Math.min(size, 64 * 1024));
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const pending: Buffer[] = [];
    let remaining = size;
    while (remaining > 0) {
      const bytes = readSync(fd, buffer, 0, Math.min(buffer.length, remaining), null);
      if (bytes === 0) throw incompatibleSession();
      remaining -= bytes;
      const data = buffer.subarray(0, bytes);
      let start = 0;
      for (let end = data.indexOf(10); end !== -1; end = data.indexOf(10, start)) {
        const tail = data.subarray(start, end);
        start = end + 1;
        if (pending.length === 0) {
          const record = decodeRecord(decoder, tail);
          if (record) yield record;
          continue;
        }
        pending.push(tail);
        const record = decodeRecord(decoder, Buffer.concat(pending));
        pending.length = 0;
        if (record) yield record;
      }
      if (start < bytes) pending.push(Buffer.from(data.subarray(start)));
    }
    if (pending.length > 0) throw incompatibleSession();
  } finally {
    closeSync(fd);
  }
}

function decodeRecord(
  decoder: TextDecoder,
  bytes: Uint8Array,
): Record<string, unknown> | undefined {
  try {
    const line = decoder.decode(bytes);
    if (line.trim().length === 0) return undefined;
    const value: unknown = JSON.parse(line);
    if (isRecord(value)) return value;
  } catch {
    // 解码和语法错误统一标记只读，不能回退到更旧的快照。
  }
  throw incompatibleSession();
}

/** 扫描同一个已打开的文件快照，并在头通过核验后访问历史记录。 */
export function scanNative(
  file: string,
  expected: NativeSessionIdentity,
  visit: (entry: NativeHistoryEntry) => void,
): NativeSessionHeader {
  let first = true;
  let title: string | undefined;
  let header: NativeSessionHeader | undefined;
  for (const record of nativeRecords(file)) {
    if (first && record.type === "title") title = parseTitleSlot(record);
    else if (!header) header = parseNativeHeader(record, expected, title);
    else visit(parseHistoryEntry(record));
    first = false;
  }
  if (!header) throw incompatibleSession();
  return header;
}

/** 只读核验完整文件并获取最新快照；定时热路径可跳过模型索引。 */
export function readNativeSession(
  file: string,
  expected: NativeSessionIdentity,
  recoverModel = true,
): NativeSessionSnapshot {
  let latest: Record<string, unknown> | undefined;
  const models = recoverModel ? new Map<string, string | null>() : undefined;
  let leaf: unknown;
  let lastSelf: string | null = null;
  const header = scanNative(file, expected, (entry) => {
    if (entry.type === "custom" && entry.record.customType === "scheduled_prompts")
      latest = entry.record;
    if (!models) return;
    if (models.has(entry.id)) throw incompatibleSession();
    const inherited = entry.parentId === null ? null : (models.get(entry.parentId) ?? null);
    const change = explicitDefaultModel(entry);
    models.set(entry.id, change === undefined ? inherited : change);
    leaf = entry.record.activeLeafId === undefined ? entry.id : entry.record.activeLeafId;
    if (leaf === entry.id) lastSelf = entry.id;
  });
  const selected =
    typeof leaf === "string" && models?.has(leaf) ? leaf : leaf === null ? null : lastSelf;
  const modelId = selected === null ? null : (models?.get(selected) ?? null);
  return { header, schedules: parseNativeSchedules(latest), modelId };
}

/** 直接分页读取原生历史，不创建 Worker，也不另存会话正文。 */
export function readNativeHistory(
  file: string,
  expected: NativeSessionIdentity,
  afterEntryId: string | undefined,
  limit: number,
): NativeHistoryPage {
  let found = afterEntryId === undefined;
  let hasMore = false;
  const entries: NativeHistoryEntry[] = [];
  const header = scanNative(file, expected, (entry) => {
    if (!found) {
      found = entry.id === afterEntryId;
    } else if (entries.length < limit) {
      entries.push(entry);
    } else {
      hasMore = true;
    }
  });
  if (!found) throw new StoreError("invalid_payload", "历史游标不属于此会话");
  return { header, entries, nextEntryId: hasMore ? (entries.at(-1)?.id ?? null) : null };
}
