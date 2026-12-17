/** 校验并归并单轮文件改动摘要与结算后迟到追记，不信任磁盘上畸形条目。 */
import type { RecordedTurn, ToolSnapshot, TurnDiffFile, TurnDiffSummary } from "@omp-bot/protocol";

const states = new Set<TurnDiffFile["state"]>(["created", "updated", "deleted", "unverified"]);
const reasons = new Set<NonNullable<TurnDiffFile["reason"]>>(["binary", "too_large", "unverified"]);
const sources = new Set<TurnDiffSummary["source"]>(["journal", "tool-snapshots"]);

function validSnapshot(value: unknown): value is ToolSnapshot {
  if (!value || typeof value !== "object") return false;
  const snap = value as Record<string, unknown>;
  if (typeof snap.path !== "string" || !snap.path || typeof snap.text !== "string") return false;
  if (snap.before !== undefined && typeof snap.before !== "string") return false;
  if (snap.start !== undefined && (!Number.isInteger(snap.start) || (snap.start as number) < 1)) return false;
  if (snap.end !== undefined && (!Number.isInteger(snap.end) || (snap.end as number) < 1)) return false;
  return true;
}

function validCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function sanitizeFile(raw: unknown): TurnDiffFile | undefined {
  if (!raw || typeof raw !== "object") return;
  const item = raw as Record<string, unknown>;
  if (typeof item.path !== "string" || !item.path || /[\x00-\x1f\x7f]/.test(item.path)) return;
  if (typeof item.state !== "string" || !states.has(item.state as TurnDiffFile["state"])) return;
  if (item.added !== undefined && !validCount(item.added)) return;
  if (item.removed !== undefined && !validCount(item.removed)) return;
  if (item.redacted !== undefined && item.redacted !== true) return;
  if (item.reason !== undefined && (typeof item.reason !== "string" || !reasons.has(item.reason as NonNullable<TurnDiffFile["reason"]>))) return;
  if (item.snapshot !== undefined && !validSnapshot(item.snapshot)) return;
  let tools: string[] | undefined;
  if (item.tools !== undefined) {
    if (!Array.isArray(item.tools) || !item.tools.every(t => typeof t === "string" && t.length > 0 && t.length <= 64)) return;
    tools = item.tools.slice(0, 12);
  }
  return {
    path: item.path,
    state: item.state as TurnDiffFile["state"],
    ...(item.added !== undefined && { added: item.added }),
    ...(item.removed !== undefined && { removed: item.removed }),
    ...(item.redacted === true && { redacted: true }),
    ...(item.reason !== undefined && { reason: item.reason as NonNullable<TurnDiffFile["reason"]> }),
    ...(tools?.length && { tools }),
    ...(item.snapshot !== undefined && { snapshot: item.snapshot }),
  };
}

/** 仅接受结构完整的脱敏轮次改动摘要，过滤非法字段与脏数据。 */
export function parseTurnDiff(raw: unknown): TurnDiffSummary | undefined {
  if (!raw || typeof raw !== "object") return;
  const data = raw as Record<string, unknown>;
  if (typeof data.source !== "string" || !sources.has(data.source as TurnDiffSummary["source"])) return;
  if (!Array.isArray(data.files)) return;
  if (data.turnId !== undefined && (typeof data.turnId !== "string" || !data.turnId)) return;
  if (data.anchorId !== undefined && (typeof data.anchorId !== "string" || !data.anchorId)) return;
  if (data.partial !== undefined && data.partial !== true) return;
  const files: TurnDiffFile[] = [];
  for (const entry of data.files) {
    const clean = sanitizeFile(entry);
    if (!clean) return;
    files.push(clean);
  }
  let totals: TurnDiffSummary["totals"];
  if (data.totals !== undefined) {
    if (!data.totals || typeof data.totals !== "object") return;
    const t = data.totals as Record<string, unknown>;
    if (!validCount(t.added) || !validCount(t.removed)) return;
    totals = { added: t.added, removed: t.removed };
  }
  return {
    source: data.source as TurnDiffSummary["source"],
    files,
    ...(data.turnId !== undefined && { turnId: data.turnId }),
    ...(data.anchorId !== undefined && { anchorId: data.anchorId }),
    ...(totals && { totals }),
    ...(data.partial === true && { partial: true }),
  };
}

/** 绑定活动路径上的完整结算轮，并接收后续迟到追记覆盖更新。 */
export class RecordedTurnDiffs {
  private readonly byAnchor = new Map<string, RecordedTurn>();
  private readonly byTurn = new Map<string, RecordedTurn>();

  /** 校验结算条目自带的轮次改动，非完整半轮不参与迟到覆盖。 */
  bind(record: RecordedTurn): void {
    if (record.turnDiff !== undefined) {
      const clean = parseTurnDiff(record.turnDiff);
      if (clean) record.turnDiff = clean;
      else delete record.turnDiff;
    }
    if (record.partial) return;
    this.byAnchor.set(record.anchorId, record);
    if (typeof record.turnId === "string" && record.turnId) this.byTurn.set(record.turnId, record);
  }

  /** 将迟到追记按 anchorId 或 turnId 覆盖合并回活动路径上的原轮。 */
  append(raw: unknown): void {
    const clean = parseTurnDiff(raw);
    if (!clean) return;
    const target = (clean.anchorId ? this.byAnchor.get(clean.anchorId) : undefined)
      ?? (clean.turnId ? this.byTurn.get(clean.turnId) : undefined);
    if (!target) return;
    if (clean.turnId && target.turnId && clean.turnId !== target.turnId) return;
    if (clean.anchorId && clean.anchorId !== target.anchorId) return;
    target.turnDiff = clean;
  }
}
