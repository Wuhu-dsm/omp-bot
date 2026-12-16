/** 只在当前分支合并作业证据，不把历史当作授权或可执行指令。 */
import { DESKTOP_JOB, type RecordedJobOutcome, type RecordedTurn } from "@omp-bot/protocol";
import type { ColdTranscriptEntry } from "./types.ts";

interface Marker {
  id: unknown;
  entry: ColdTranscriptEntry;
  record: RecordedTurn;
  count: number;
}

/** 同一作业允许补齐调用身份或推进到有时间依据的终态，不覆盖已知终态。 */
function combine(original: RecordedJobOutcome, next: RecordedJobOutcome): RecordedJobOutcome {
  if (original.startedAt !== next.startedAt || (original.toolCallId && next.toolCallId &&
    original.toolCallId !== next.toolCallId)) return original;
  const terminal = next.endedAt !== undefined &&
    (next.status === "failed" || next.status === "cancelled" || next.status === "completed");
  const row = original.status === "unknown" && terminal ? next : original;
  const toolCallId = original.toolCallId ?? next.toolCallId;
  return row.toolCallId === toolCallId ? row : { ...row, toolCallId };
}

/** 以活跃父子链为准；没有分支信息的旧结算条目保持原有顺序。 */
export class RecordedJobs {
  private readonly parents = new Map<string, string | null>();
  private readonly turns: Marker[] = [];
  private readonly evidence: { id: string; job: RecordedJobOutcome }[] = [];
  private leaf?: string;

  /** 头部、标题槽和截断行不属于 SDK 父子链。 */
  public observe(entry: Record<string, unknown>): void {
    const { id, parentId } = entry;
    if (typeof id !== "string" || (typeof parentId !== "string" && parentId !== null)) return;
    this.leaf = id;
    this.parents.set(id, parentId);
    if (entry.type !== "custom" || entry.customType !== DESKTOP_JOB) return;
    const job = entry.data as RecordedJobOutcome;
    if (job?.anchorId && job.jobId && Number.isInteger(job.generation)) this.evidence.push({ id, job });
  }

  /** 等到读完分支关系，再将真实结算附到用户锚点。 */
  public bind(entry: ColdTranscriptEntry, record: RecordedTurn, count: number, id: unknown): void {
    this.turns.push({ id, entry, record, count });
  }

  /** 启动证据可以独立于结算标记；无终态不猜测，且不能借用兄弟分支结果。 */
  public merge(entries: ColdTranscriptEntry[]): void {
    const visible = new Set<string>();
    for (let id = this.leaf; id && !visible.has(id); id = this.parents.get(id) ?? undefined) visible.add(id);
    for (const { id, entry, record, count } of this.turns) {
      if (typeof id === "string" && this.parents.has(id) && !visible.has(id)) continue;
      entry.recording = record;
      entry.messageCount = count;
    }
    if (!this.evidence.length) return;
    const anchors = new Map<string, ColdTranscriptEntry>();
    for (const entry of entries) {
      if (entry.role === "user" && entry.entryId && visible.has(entry.entryId)) anchors.set(entry.entryId, entry);
    }
    for (const { id, job } of this.evidence) {
      if (!visible.has(id)) continue;
      const entry = anchors.get(job.anchorId);
      if (!entry) continue;
      const target = entry.recording ?? entry;
      const jobs = target.jobs;
      const index = jobs?.findIndex(row => row.jobId === job.jobId && row.generation === job.generation) ?? -1;
      if (index < 0) {
        // 独立终态必须有启动证据；旧结算中的快照同样是有效证据。
        if (job.status === "unknown" && job.endedAt === undefined) (target.jobs ??= []).push(job);
      } else if (jobs) {
        jobs[index] = combine(jobs[index], job);
      }
    }
  }
}
