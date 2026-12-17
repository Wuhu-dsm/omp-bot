/** 基于 OMP 原生 ChangeJournal 重放单轮净改动、增删行统计与脱敏快照。 */
import * as path from "node:path";
import type { ChangeJournal, ChangeRecord, RecordedWrite } from "@oh-my-pi/pi-coding-agent/commit/selective/journal";
import { changedRegionsWithin } from "@oh-my-pi/pi-coding-agent/commit/selective/attribution";
import type { TurnDiffFile, TurnDiffSummary } from "@omp-bot/protocol";
import { MAX_SNAPSHOT } from "./tool-snapshot.ts";

/** 单轮全部内联快照总字节上限，避免超大改动撑爆单帧 IPC 或历史条目。 */
export const MAX_TURN_SNAPSHOT_TOTAL = 1536 * 1024;
/** 单段精确行对比的编辑上限；超过则退化为单块替换，防止大文件卡顿。 */
const MAX_DIFF_EDITS = 4096;
/** 单文件保留的参与工具种类上限。 */
const MAX_TOOLS = 12;

interface IndexedRecord {
  /** 在整份 journal.read() 中的原始位置。 */
  index: number;
  /** 原始变更记录。 */
  record: ChangeRecord;
}

interface ReplayedEntry extends IndexedRecord {
  /** 重放得到的前后快照；二进制、超大或缺失 blob 时为空。 */
  write?: RecordedWrite;
}

interface ContiguousSegment {
  /** 本连续段写入前的内容，null 表示文件尚不存在。 */
  before: string | null;
  /** 本连续段写入后的内容，null 表示文件被删除。 */
  after: string | null;
}

/** 构造单轮差异时的附加选项。 */
export interface BuildTurnDiffOptions {
  /** 所属主轮标识。 */
  turnId?: string;
  /** 已结算主轮的首条用户消息锚点。 */
  anchorId?: string;
  /** 覆盖单文件快照字节上限（测试使用）。 */
  maxFileSnapshotBytes?: number;
  /** 覆盖单轮总快照字节上限（测试使用）。 */
  maxTurnSnapshotBytes?: number;
}

/** 与桌面端 diffLines 和 git --numstat 一致的按行拆分（空串 0 行，忽略末尾单换行哨兵）。 */
function splitLines(text: string | null): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (normalized.endsWith("\n")) lines.pop();
  return lines;
}

/** 计算两版文本之间的精确新增/删除行数。 */
export function countLineDiff(before: string | null, after: string | null): {
  /** 新增行数。 */ added: number;
  /** 删除行数。 */ removed: number;
} {
  if (before === after) return { added: 0, removed: 0 };
  const a = splitLines(before);
  const b = splitLines(after);
  const shorter = Math.min(a.length, b.length);
  let head = 0;
  while (head < shorter && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < shorter - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  if (midA.length === 0 && midB.length === 0) return { added: 0, removed: 0 };
  const regions = changedRegionsWithin(midA, midB, MAX_DIFF_EDITS);
  if (!regions) return { added: midB.length, removed: midA.length };
  let added = 0;
  let removed = 0;
  for (const region of regions) {
    removed += region.i2 - region.i1;
    added += region.j2 - region.j1;
  }
  return { added, removed };
}

function canonicalKey(filePath: string): string {
  const normalized = path.normalize(filePath);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function cleanPathText(rawPath: string, sanitize: (text: string) => string): string {
  return sanitize(rawPath).replace(/[\x00-\x1f\x7f]/g, "");
}

function collectTools(entries: readonly ReplayedEntry[]): string[] | undefined {
  const seen = new Set<string>();
  const tools: string[] = [];
  for (const { record } of entries) {
    const name = record.tool.trim();
    if (!name || name.length > 64 || seen.has(name)) continue;
    seen.add(name);
    tools.push(name);
    if (tools.length >= MAX_TOOLS) break;
  }
  return tools.length ? tools : undefined;
}

/** 将同一 exact path 的记录拆分为互不干扰的可重放链段（遇 base 另起，遇无 edit 断开）。 */
async function replayPathChain(
  journal: ChangeJournal,
  pathEntries: readonly IndexedRecord[],
  turnIndices: ReadonlySet<number>,
): Promise<Map<number, RecordedWrite>> {
  const replayed = new Map<number, RecordedWrite>();
  const chunks: IndexedRecord[][] = [];
  let current: IndexedRecord[] | undefined;
  for (const entry of pathEntries) {
    if (entry.record.edit === undefined) {
      current = undefined;
      continue;
    }
    if (entry.record.base !== undefined) {
      current = [entry];
      chunks.push(current);
    } else if (current) {
      current.push(entry);
    }
  }
  for (const chunk of chunks) {
    let lastTurnPos = -1;
    for (let i = 0; i < chunk.length; i++) {
      if (turnIndices.has(chunk[i].index)) lastTurnPos = i;
    }
    if (lastTurnPos < 0) continue;
    const prefix = chunk.slice(0, lastTurnPos + 1);
    const writes = await journal.snapshots(prefix.map(item => item.record));
    if (!writes || writes.length !== prefix.length) continue;
    for (let i = 0; i < prefix.length; i++) {
      if (turnIndices.has(prefix[i].index)) replayed.set(prefix[i].index, writes[i]);
    }
  }
  return replayed;
}

/** 仅串联本轮连续无外部 gap 的写入段，避免将并发会话或外部进程的改动计入本轮。 */
function collapseSegments(entries: readonly ReplayedEntry[]): {
  segments: ContiguousSegment[];
  hasGap: boolean;
} {
  const raw: ContiguousSegment[] = [];
  let hasGap = false;
  for (const entry of entries) {
    const write = entry.write!;
    const prev = raw.at(-1);
    if (prev && prev.after === write.before) {
      prev.after = write.after;
    } else {
      if (prev) hasGap = true;
      raw.push({ before: write.before, after: write.after });
    }
  }
  return { segments: raw.filter(seg => seg.before !== seg.after), hasGap };
}

function resolveState(segments: readonly ContiguousSegment[]): TurnDiffFile["state"] {
  const first = segments[0];
  const last = segments[segments.length - 1];
  if (first.before === null && last.after !== null) return "created";
  if (first.before !== null && last.after === null) return "deleted";
  return "updated";
}

/** 从全量 ChangeJournal 记录中提取归属本轮的净文件改动摘要。 */
export async function buildTurnDiffFromJournal(
  journal: ChangeJournal,
  allRecords: readonly ChangeRecord[],
  turnIndices: ReadonlySet<number>,
  sanitize: (text: string) => string,
  options: BuildTurnDiffOptions = {},
): Promise<TurnDiffSummary | undefined> {
  if (turnIndices.size === 0 || allRecords.length === 0) return undefined;
  const maxFileBytes = options.maxFileSnapshotBytes ?? MAX_SNAPSHOT;
  const maxTurnBytes = options.maxTurnSnapshotBytes ?? MAX_TURN_SNAPSHOT_TOTAL;

  // 按 exact record.path 分组，确保每条增量链严格沿用 ChangeJournal 写入时的键。
  const byExactPath = new Map<string, IndexedRecord[]>();
  const touchedExactPaths = new Set<string>();
  for (let index = 0; index < allRecords.length; index++) {
    const record = allRecords[index];
    let list = byExactPath.get(record.path);
    if (!list) byExactPath.set(record.path, list = []);
    list.push({ index, record });
    if (turnIndices.has(index)) touchedExactPaths.add(record.path);
  }
  if (touchedExactPaths.size === 0) return undefined;

  // 重放本轮触及的路径，再按规范化路径合并（兼容 Windows 大小写差异）。
  const byCanonical = new Map<string, ReplayedEntry[]>();
  for (const exactPath of touchedExactPaths) {
    const chain = byExactPath.get(exactPath)!;
    const writes = await replayPathChain(journal, chain, turnIndices);
    const key = canonicalKey(exactPath);
    let bucket = byCanonical.get(key);
    if (!bucket) byCanonical.set(key, bucket = []);
    for (const item of chain) {
      if (turnIndices.has(item.index)) bucket.push({ ...item, write: writes.get(item.index) });
    }
  }

  const files: TurnDiffFile[] = [];
  let totalAdded = 0;
  let totalRemoved = 0;
  let hasCounted = false;
  let partial = false;
  let snapshotBudgetUsed = 0;

  for (const bucket of byCanonical.values()) {
    bucket.sort((a, b) => a.index - b.index);
    const cleanPath = cleanPathText(bucket[0].record.path, sanitize);
    if (!cleanPath) {
      partial = true;
      continue;
    }
    const tools = collectTools(bucket);
    const hasUnreplayable = bucket.some(entry => entry.write === undefined);
    if (hasUnreplayable) {
      partial = true;
      files.push({ path: cleanPath, state: "unverified", reason: "unverified", tools });
      continue;
    }

    const { segments, hasGap } = collapseSegments(bucket);
    if (segments.length === 0) continue;
    if (hasGap) partial = true;

    let added = 0;
    let removed = 0;
    let redacted = false;
    for (const seg of segments) {
      const beforeRaw = seg.before ?? "";
      const afterRaw = seg.after ?? "";
      if (sanitize(beforeRaw) !== beforeRaw || sanitize(afterRaw) !== afterRaw) {
        redacted = true;
        break;
      }
      const counts = countLineDiff(seg.before, seg.after);
      added += counts.added;
      removed += counts.removed;
    }

    const lastSeg = segments[segments.length - 1];
    const cleanBefore = sanitize(lastSeg.before ?? "");
    const cleanAfter = sanitize(lastSeg.after ?? "");
    const beforeBytes = Buffer.byteLength(cleanBefore, "utf8");
    const afterBytes = Buffer.byteLength(cleanAfter, "utf8");
    const withinBudget = Math.max(beforeBytes, afterBytes) <= maxFileBytes
      && snapshotBudgetUsed + beforeBytes + afterBytes <= maxTurnBytes;

    let reason: TurnDiffFile["reason"];
    let snapshot: TurnDiffFile["snapshot"];
    if (withinBudget) {
      snapshotBudgetUsed += beforeBytes + afterBytes;
      snapshot = { path: cleanPath, before: cleanBefore, text: cleanAfter };
    } else {
      reason = "too_large";
    }

    const item: TurnDiffFile = {
      path: cleanPath,
      state: resolveState(segments),
      ...(tools && { tools }),
      ...(snapshot && { snapshot }),
      ...(reason && { reason }),
    };
    if (redacted) {
      item.redacted = true;
      partial = true;
    } else {
      item.added = added;
      item.removed = removed;
      totalAdded += added;
      totalRemoved += removed;
      hasCounted = true;
    }
    files.push(item);
  }

  if (files.length === 0) return undefined;
  files.sort((a, b) => a.path.localeCompare(b.path));
  return {
    source: "journal",
    files,
    ...(options.turnId && { turnId: options.turnId }),
    ...(options.anchorId && { anchorId: options.anchorId }),
    ...(hasCounted && { totals: { added: totalAdded, removed: totalRemoved } }),
    ...(partial && { partial: true }),
  };
}
