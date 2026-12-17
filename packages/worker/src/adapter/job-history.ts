/** 从作业可见起由同一 SDK 写者保存桌面证据，不向模型投递消息。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { AsyncJob } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import {
  DESKTOP_JOB, DESKTOP_SUBAGENT, DESKTOP_TURN_DIFF, type JobOutputSourceRef,
  type RecordedJobOutcome, type SubagentEvent, type TurnDiffSummary,
} from "@omp-bot/protocol";
import { redactSdkText } from "./session-events.ts";

/** 历史只能回看事实，不能取回当时的操作权。 */
export function agentSnapshot(event: SubagentEvent): SubagentEvent {
  if (event.canControl === undefined) return event;
  const { canControl: _, ...fact } = event;
  return fact;
}

/** 同名 ID 可再次分配，调用身份只能跟随实际登记对象。 */
export const jobCalls = new WeakMap<AsyncJob, string>();

/** 优先使用 SDK 检查结果；只从锁定版本明确记录的结构补取退出码。 */
export function reportedExit(job: AsyncJob, reported?: number): number | undefined {
  if (reported !== undefined) return reported;
  if (job.type === "eval") {
    const cells = job.latestDetails?.cells;
    // Eval 没有整批退出码，只有恰好一个单元时才能使用它的结果。
    if (!Array.isArray(cells) || cells.length !== 1) return;
    const code: unknown = cells[0]?.exitCode;
    return typeof code === "number" && Number.isFinite(code) ? code : undefined;
  }
  if (job.origin !== "shellChild" || job.status !== "failed") return;
  // 锁定版 OMP（已核对至 19.7.1）只把 Shell 派生作业的非零退出码写入控制器状态首行。
  const code = /^exit (-?\d+)(?:\n\n|$)/.exec(job.errorText ?? "");
  return code ? Number(code[1]) : undefined;
}

interface Origin {
  /** 从接纳主消息时的 SDK 条目边界查找首个用户锚点，非桌面轮不记录。 */
  cursor?: number;
  /** 本轮桌面标识，用于后台作业收尾时触发轮次改动刷新。 */
  turnId?: string;
  /** 首条已落盘用户消息的条目标识。 */
  anchorId?: string;
  /** 只在主轮结算前收集快照；释放后各作业仍可独立追加事实。 */
  snapshots?: Set<Evidence>;
}

interface Evidence {
  /** 实际登记作业的轮次；迟到的派生沿用父作业的归属。 */
  origin: Origin;
  /** 同一作业代次已交给写者的最新事实。 */
  row?: RecordedJobOutcome;
  /** 等待父作业取得真实调用身份的派生。 */
  unboundChildren?: AsyncJob[];
}

/** 与单个会话写者同寿命，不在进程间共享作业或落盘队列。 */
export class JobHistory {
  private readonly evidence = new WeakMap<AsyncJob, Evidence>();
  private readonly detachPromotion?: () => void;
  private current: Origin = {};
  private onJobSettled?: (turnId?: string) => void;
  private pending?: Promise<void>;
  private dirty = false;
  private failure?: Error;
  private closed = false;

  constructor(private readonly session: AgentSession) {
    const manager = session.asyncJobManager;
    if (!manager) return;
    const backgroundJob = manager.backgroundJob;
    manager.backgroundJob = (id, options) => {
      const job = manager.getJob(id);
      const visible = backgroundJob.call(manager, id, options);
      // SDK 在这个边界才把前台占位作业公开；未转后台的作业不留下证据。
      if (visible && job) this.capture(job);
      return visible;
    };
    this.detachPromotion = () => { manager.backgroundJob = backgroundJob; };
  }

  /** 插话、暂停和恢复不换轮；晚到作业仍保有原锚点。 */
  public begin(record: boolean): void {
    this.current.snapshots = undefined;
    this.current = record ? { cursor: this.session.sessionManager.getEntriesView().length, snapshots: new Set() } : {};
  }

  /** 将当前轮的桌面标识绑定到作业归属对象。 */
  public bindTurnId(turnId: string): void {
    this.current.turnId = turnId;
  }

  /** 注册后台作业进入终态时的回调，供轮次改动跟踪器刷新迟到写入。 */
  public setOnJobSettled(handler?: (turnId?: string) => void): void {
    this.onJobSettled = handler;
  }

  /** 确认停止请求只影响本轮作业。 */
  public owns(job: AsyncJob): boolean { return this.evidence.get(job)?.origin === this.current; }

  /** 父作业在后续轮次中产生的子进程仍属于原轮。 */
  public register(job: AsyncJob, parent?: AsyncJob): void {
    const ancestor = parent && this.evidence.get(parent);
    if (parent && !ancestor) return;
    this.evidence.set(job, { origin: ancestor?.origin ?? this.current });
    if (parent && ancestor) {
      const call = jobCalls.get(parent);
      if (call) jobCalls.set(job, call);
      else (ancestor.unboundChildren ??= []).push(job);
    }
    this.capture(job);
  }

  /** 只有实际派发回执能补充调用身份；不能靠最近一次工具调用推断。 */
  public associate(job: AsyncJob, toolCallId: string): void {
    if (!this.closed && this.owns(job)) this.bindCall(job, toolCallId);
  }

  /** 在正常结算条目保留截至结算的快照，供从该条目截断的分支回看。 */
  public settle(): RecordedJobOutcome[] | undefined {
    if (this.failure) throw this.failure;
    const snapshots = this.current.snapshots;
    this.current.snapshots = undefined;
    if (!snapshots?.size) return;
    return Array.from(snapshots, evidence => evidence.row!);
  }

  /** 落盘中或写入失败均阻止条件休眠，不能把未确认写入当成成功。 */
  public get writing(): boolean { return !!(this.pending || this.failure); }

  /** 显式关闭时先等已经提交的追加完成。 */
  public async close(): Promise<void> {
    this.closed = true;
    this.detachPromotion?.();
    await this.pending;
    if (this.failure) throw this.failure;
  }

  private findAnchor(origin: Origin): string | undefined {
    if (origin.anchorId || origin.cursor === undefined) return origin.anchorId;
    const entries = this.session.sessionManager.getEntriesView();
    for (; origin.cursor < entries.length; origin.cursor++) {
      const entry = entries[origin.cursor];
      if (entry?.type === "message" && entry.message.role === "user") return origin.anchorId = entry.id;
    }
  }

  private bindCall(job: AsyncJob, toolCallId: string): void {
    if (jobCalls.has(job)) return;
    const evidence = this.evidence.get(job)!;
    jobCalls.set(job, toolCallId);
    if (evidence.row) this.append(evidence, { ...evidence.row, toolCallId });
    else this.capture(job);
    for (const child of evidence.unboundChildren ?? []) this.bindCall(child, toolCallId);
    evidence.unboundChildren = undefined;
  }

  private capture(job: AsyncJob): void {
    const evidence = this.evidence.get(job);
    if (this.closed || job.foreground || !evidence || evidence.row) return;
    const anchorId = this.findAnchor(evidence.origin);
    if (!anchorId) return;
    evidence.origin.snapshots?.add(evidence);
    this.append(evidence, {
      anchorId, jobId: job.id, generation: job.generation, type: job.type, origin: job.origin ?? "other",
      label: redactSdkText(job.label, this.session).slice(0, 512), toolCallId: jobCalls.get(job),
      status: "unknown", startedAt: job.startTime,
    });
    if (job.endTime === undefined) void job.promise.then(() => this.end(job, evidence));
    else this.end(job, evidence);
  }

  private end(job: AsyncJob, evidence: Evidence): void {
    if (this.closed || job.endTime === undefined || job.status === "running") return;
    const same = this.session.asyncJobManager?.getJob(job.id) === job;
    const detail = same ? this.session.inspectAsyncJob(job.id) : undefined;
    const refs: JobOutputSourceRef[] = [];
    if (detail?.artifactId) refs.push({ kind: "artifact", id: detail.artifactId });
    for (const stream of detail?.streams ?? []) refs.push({ kind: "stream", id: stream.id });
    if (!refs.length && job.resultTail) refs.push({ kind: "stream", id: String(job.resultTail.streamId) });
    this.append(evidence, { ...evidence.row!, status: job.status, endedAt: job.endTime,
      exitCode: reportedExit(job, detail?.exitCode), outputSources: refs.length ? refs : undefined });
    this.onJobSettled?.(evidence.origin.turnId);
  }

  /** 已结算的主轮不再改写；迟到的委派事实交给同一 SDK 写者。 */
  public appendSubagent(event: SubagentEvent): void {
    if (!this.closed) this.persist(DESKTOP_SUBAGENT, agentSnapshot(event));
  }

  /** 主轮结算后若有迟到后台作业或子代理改写文件，经同一 SDK 写者追记最新摘要。 */
  public appendTurnDiff(diff: TurnDiffSummary): void {
    if (!this.closed) this.persist(DESKTOP_TURN_DIFF, diff);
  }

  private append(evidence: Evidence, row: RecordedJobOutcome): void {
    evidence.row = row;
    this.persist(DESKTOP_JOB, row);
  }

  private persist(type: string, row: RecordedJobOutcome | SubagentEvent | TurnDiffSummary): void {
    const manager = this.session.sessionManager;
    try {
      // 立即挂到此刻的 SDK 父链，等待刷盘期间不能让证据跨过其他轮次的结算边界。
      manager.appendCustomEntry(type, row);
    } catch (error) {
      this.failure = new Error("后台作业记录未能保存", { cause: error });
      return;
    }
    this.dirty = true;
    this.pending ??= Promise.resolve().then(async () => {
      try {
        while (this.dirty) {
          this.dirty = false;
          await manager.flush();
        }
      } catch (error) {
        this.failure = new Error("后台作业记录未能保存", { cause: error });
      } finally {
        this.pending = undefined;
      }
    });
  }
}
