/** 只在当前分支合并作业证据，不把历史当作授权或可执行指令。 */
import type { RecordedJobOutcome } from "@omp-bot/protocol";
import type { ColdTranscriptEntry } from "./types.ts";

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

/** 接收已沿活动父链投影的事实，不单独解释分支关系。 */
export class RecordedJobs {
  private readonly evidence: RecordedJobOutcome[] = [];

  /** 收集当前活动路径上的独立启动及终态证据。 */
  public observe(data: unknown): void {
    const job = data as RecordedJobOutcome | undefined;
    if (job?.anchorId && job.jobId && Number.isInteger(job.generation)) this.evidence.push(job);
  }

  /** 等到结算绑定后补全作业；改发插话保留的前缀不恢复旧轮作业。 */
  public merge(entries: ColdTranscriptEntry[], anchors: ReadonlyMap<string, number>): void {
    for (const job of this.evidence) {
      const indexOfAnchor = anchors.get(job.anchorId);
      if (indexOfAnchor === undefined) continue;
      const entry = entries[indexOfAnchor];
      if (entry.recording?.partial) continue;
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
