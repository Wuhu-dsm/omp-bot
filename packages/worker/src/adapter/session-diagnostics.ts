/** M2-S1.5 只读能力诊断、作业投影、单项取消与条件休眠判定辅助模块。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { holdsOwnerRun } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import { jobCalls, reportedExit } from "./job-history.ts";
import {
  DESKTOP_POLICY_VERSION,
  type AsyncJobOrigin,
  type AsyncJobStatus,
  type CapabilityItem,
  type CapabilitySource,
  type JobOutputSourceRef,
  type RuntimeSleepIfIdleResult,
  type SessionCancelJobParams,
  type SessionCancelJobResult,
  type SessionCapabilitiesSnapshot,
  type SessionInspectJobParams,
  type SessionJobInspectionResult,
  type SessionJobItem,
  type SessionJobsListResult,
  type SessionJobsSummary,
  type SessionListJobsParams,
  type SessionServicesSummary,
  type SleepBusyReason,
  type WorkerJobRef,
} from "@omp-bot/protocol";
import { IMAGE_TOOL_NAME } from "./image-generation.ts";
import { redactSdkText } from "./session-events.ts";

/** 单条作业详情输出尾部的最大保留字符数（防止突破协议帧上限）。 */
const MAX_INSPECT_OUTPUT_CHARS = 16_384;
/** list_jobs 默认返回的最近结束作业条数。 */
const DEFAULT_RECENT_JOB_LIMIT = 10;

// SDK 的淘汰记录没有代次；只把本实例确实签发过的引用判为过期。
const issued = new WeakMap<AgentSession, Map<string, number>>();

/** 将 SDK 工具来源映射为协议能力来源分类。 */
function mapToolSource(name: string, rawSource: string | undefined): CapabilitySource {
  if (rawSource === "builtin") return "builtin";
  if (name === IMAGE_TOOL_NAME) return "explicit";
  return "other";
}

/** 归一化 SDK 作业来源字段。 */
function normalizeOrigin(origin: unknown): AsyncJobOrigin {
  if (origin === "command" || origin === "shellChild" || origin === "eval") return origin;
  return "other";
}

/** 归一化 SDK 作业状态字段。 */
function normalizeStatus(status: unknown): AsyncJobStatus {
  if (status === "running" || status === "completed" || status === "failed" || status === "cancelled") {
    return status;
  }
  return "unknown";
}

/** 只读采集当前会话能力快照；不触发初始化、联网、模型调用或工具执行。 */
export function readCapabilitiesSnapshot(
  session: AgentSession | null,
  sessionInstanceId: string | null,
  ompVersion: string,
): SessionCapabilitiesSnapshot {
  if (!session || !sessionInstanceId) {
    return {
      status: "uninitialized",
      sessionId: null,
      sessionInstanceId: null,
      policyVersion: DESKTOP_POLICY_VERSION,
      ompVersion,
      provider: null,
      modelId: null,
      capabilities: [],
      denials: [],
    };
  }

  const activeSet = new Set(session.getActiveToolNames());
  const mountedSet = new Set(session.getMountedToolCommandNames());
  const bridgeNames = session.getEvalBridgeToolNames();
  const advertisedBridgeSet = new Set(session.getAdvertisedEvalToolNames());
  const preludes = session.getEvalPreludes();
  const advertisedPreludeSet = new Set(session.getAdvertisedEvalPreludes().map((p) => p.name));

  const capabilities: CapabilityItem[] = [];
  for (const info of session.getAllToolInfos()) {
    const source = mapToolSource(info.name, info.sourceInfo?.source);
    const inActive = activeSet.has(info.name);
    const inMounted = mountedSet.has(info.name);
    capabilities.push({
      name: info.name,
      source,
      surface: inMounted ? "bash_mounted" : "top_level",
      enabled: inActive || inMounted,
      advertised: inActive || inMounted ? "advertised" : "hidden",
    });
  }

  for (const name of bridgeNames) {
    capabilities.push({
      name,
      source: name === IMAGE_TOOL_NAME ? "explicit" : "builtin",
      surface: "eval_bridge",
      enabled: true,
      advertised: advertisedBridgeSet.has(name) ? "advertised" : "hidden",
    });
  }

  for (const prelude of preludes) {
    capabilities.push({
      name: prelude.name,
      source: "builtin",
      surface: "eval_prelude",
      enabled: true,
      advertised: advertisedPreludeSet.has(prelude.name) ? "advertised" : "hidden",
    });
  }

  return {
    status: "ready",
    sessionId: session.sessionId,
    sessionInstanceId,
    policyVersion: DESKTOP_POLICY_VERSION,
    ompVersion,
    provider: session.model?.provider ?? null,
    modelId: session.model?.id ?? null,
    capabilities,
    denials: [],
  };
}

/** 读取当前会话全树后台作业摘要（未知时返回 known: false，不把未知当作零）。 */
export function readJobsSummary(session: AgentSession | null): SessionJobsSummary {
  const manager = session?.asyncJobManager;
  if (!session || !manager) {
    return { known: false, running: 0, pendingDelivery: 0 };
  }
  return { known: true, running: manager.getRunningJobs().length, pendingDelivery: manager.getDeliveryState().queued };
}

/** 将 SDK 快照条目与底层作业对象投影为脱敏的协议作业条目。 */
function projectJobItem(
  session: AgentSession,
  sessionInstanceId: string,
  item: {
    /** 作业 ID。 */ id: string;
    /** 作业类型。 */ type: "bash" | "task" | "eval" | "extension";
    /** 作业状态。 */ status: "running" | "completed" | "failed" | "cancelled";
    /** 展示名称。 */ label: string;
    /** 调用意图。 */ intent?: string;
    /** 启动时间。 */ startTime: number;
    /** 结束时间。 */ endTime?: number;
    /** 原始代理 ID。 */ agentId?: string;
    /** 当前所有者 ID。 */ ownerId?: string;
    /** 进度百分比。 */ completionPercent?: number;
  },
  pendingIds: ReadonlySet<string>,
): SessionJobItem {
  const manager = session.asyncJobManager;
  const raw = manager?.getJob(item.id);
  const sanitize = (text: string) => redactSdkText(text, session);
  const ownerId = raw?.ownerId ?? item.ownerId ?? session.sessionId;
  const ref: WorkerJobRef = {
    sessionInstanceId,
    ownerId,
    jobId: item.id,
    generation: raw?.generation ?? 0,
  };
  return {
    ref,
    type: item.type,
    origin: normalizeOrigin(raw?.origin),
    status: normalizeStatus(item.status),
    queued: raw?.queued === true,
    label: sanitize(item.label),
    startedAt: item.startTime,
    endedAt: item.endTime,
    holdsRun: raw ? holdsOwnerRun(raw) : false,
    toolCallId: raw && jobCalls.get(raw),
    pendingDelivery: pendingIds.has(item.id),
    resultConsumed: manager?.isJobResultConsumed?.(item.id) === true,
    originOwnerId: item.agentId && item.agentId !== ownerId ? item.agentId : undefined,
    deadlineAt: raw?.deadlineAt,
    intent: item.intent ? sanitize(item.intent) : undefined,
    completionPercent: item.completionPercent,
  };
}

/** 只读列出当前会话运行中和最近结束的作业（不消费结果、不续期、不含日志）。 */
export function listSessionJobs(
  session: AgentSession | null,
  sessionInstanceId: string | null,
  params?: SessionListJobsParams,
): SessionJobsListResult {
  if (!session || !sessionInstanceId) {
    return {
      status: "uninitialized",
      sessionInstanceId: null,
      running: [],
      recent: [],
      summary: { known: false, running: 0, pendingDelivery: 0 },
    };
  }
  const recentLimit =
    typeof params?.recentLimit === "number" && Number.isInteger(params.recentLimit) && params.recentLimit >= 0
      ? params.recentLimit
      : DEFAULT_RECENT_JOB_LIMIT;
  const tree = session.getAsyncJobTree({ recentLimit });
  const delivery = session.asyncJobManager?.getDeliveryState();
  const pendingIds = new Set(delivery?.pendingJobIds ?? []);
  const running = (tree?.running ?? []).map((item) => projectJobItem(session, sessionInstanceId, item, pendingIds));
  const recent = (tree?.recent ?? []).map((item) => projectJobItem(session, sessionInstanceId, item, pendingIds));
  let refs = issued.get(session);
  if (!refs) issued.set(session, refs = new Map());
  const manager = session.asyncJobManager;
  for (const id of refs.keys()) {
    if (!manager?.getJob(id) && !manager?.getEvictedJob(id)) refs.delete(id);
  }
  for (const { ref } of running) refs.set(ref.jobId, ref.generation);
  for (const { ref } of recent) refs.set(ref.jobId, ref.generation);
  return {
    status: "ready",
    sessionInstanceId,
    running,
    recent,
    summary: {
      known: Boolean(session.asyncJobManager),
      running: running.length,
      pendingDelivery: delivery?.queued ?? 0,
    },
  };
}

/** 校验作业引用是否匹配当前会话实例与 SDK 活态记录代次。 */
function resolveLiveJob(
  session: AgentSession,
  sessionInstanceId: string,
  ref: WorkerJobRef,
): { /** 状态结果。 */ state: "ok" | "not_found" | "expired" } {
  if (ref.sessionInstanceId !== sessionInstanceId) return { state: "not_found" };
  const manager = session.asyncJobManager;
  if (!manager) return { state: "not_found" };
  const raw = manager.getJob(ref.jobId);
  if (!raw) {
    const old = manager.getEvictedJob(ref.jobId);
    const expired = old?.reason === "expired" && (old.ownerId ?? session.sessionId) === ref.ownerId &&
      issued.get(session)?.get(ref.jobId) === ref.generation;
    return { state: expired ? "expired" : "not_found" };
  }
  if ((raw.ownerId ?? session.sessionId) !== ref.ownerId || raw.foreground) return { state: "not_found" };
  if (raw.generation !== ref.generation) return { state: "not_found" };
  return { state: "ok" };
}

/** 按作业引用只读查询单条作业详情（不授予文件访问权、尾部截断显式标明）。 */
export function inspectSessionJob(
  session: AgentSession | null,
  sessionInstanceId: string | null,
  params: SessionInspectJobParams,
): SessionJobInspectionResult {
  if (!session || !sessionInstanceId) return { status: "uninitialized" };
  const check = resolveLiveJob(session, sessionInstanceId, params.ref);
  if (check.state !== "ok") return { status: check.state };

  const inspection = session.inspectAsyncJob(params.ref.jobId);
  if (!inspection) return { status: "not_found" };

  const sanitize = (text: string) => redactSdkText(text, session);
  const manager = session.asyncJobManager!;
  const job = manager.getJob(params.ref.jobId)!;
  const item = projectJobItem(session, sessionInstanceId, job, new Set(manager.getDeliveryState().pendingJobIds));
  // Shell 派生的 inspection.output 是控制器状态行。实际输出在独立流的已保存尾部。
  const tail = job.resultTail;
  const output = tail ? tail.lines.join("\n") + (tail.fragment ?? "") : inspection.output;
  const rawOutput = output === undefined ? undefined : sanitize(output);
  const outputTruncated = (tail?.from ?? 1) > 1 || (rawOutput !== undefined && rawOutput.length > MAX_INSPECT_OUTPUT_CHARS);
  const outputTail = rawOutput?.slice(-MAX_INSPECT_OUTPUT_CHARS);

  const outputSources: JobOutputSourceRef[] = [];
  if (inspection.artifactId) {
    outputSources.push({ kind: "artifact", id: inspection.artifactId });
  }
  for (const stream of inspection.streams ?? []) {
    outputSources.push({
      kind: "stream",
      id: stream.id,
      label: sanitize(stream.kind === "pipe" ? `${stream.producer} | ${stream.consumer}` : stream.producer),
    });
  }

  return {
    status: "ok",
    ref: params.ref,
    item,
    commandSummary: inspection.command ? sanitize(inspection.command).slice(0, 1024) : undefined,
    cwd: inspection.cwd ? sanitize(inspection.cwd) : undefined,
    pids: inspection.pids ? [...inspection.pids] : undefined,
    exitCode: reportedExit(job, inspection.exitCode),
    outputTail,
    outputTruncated: rawOutput !== undefined ? outputTruncated : undefined,
    outputSources: outputSources.length > 0 ? outputSources : undefined,
  };
}

/** 在当前所有者范围内取消单条后台作业（受理不等于进程已退出）。 */
export function cancelSessionJob(
  session: AgentSession | null,
  sessionInstanceId: string | null,
  params: SessionCancelJobParams,
): SessionCancelJobResult {
  if (!session || !sessionInstanceId) return { outcome: "uninitialized" };
  const check = resolveLiveJob(session, sessionInstanceId, params.ref);
  if (check.state !== "ok") return { outcome: check.state };

  const raw = session.asyncJobManager?.getJob(params.ref.jobId);
  if (!raw || raw.ownerId !== session.getAgentId()) return { outcome: "not_found" };
  if (raw.status !== "running") {
    return {
      outcome: "already_settled",
      ref: params.ref,
      status: normalizeStatus(raw.status),
    };
  }
  const requested = session.cancelAsyncJob(params.ref.jobId);
  if (!requested) {
    const latest = session.asyncJobManager?.getJob(params.ref.jobId);
    return {
      outcome: latest && latest.status !== "running" ? "already_settled" : "not_found",
      ref: params.ref,
      status: latest ? normalizeStatus(latest.status) : undefined,
    };
  }
  return { outcome: "cancel_requested", ref: params.ref, status: "cancelled" };
}

/** 评估当前会话是否允许条件休眠；繁忙或状态未知时返回明确原因并不停机。 */
export function evaluateSleepIfIdle(
  session: AgentSession | null,
  isBusyStreaming: boolean,
  services: SessionServicesSummary = { known: !session, starting: 0, heldLeases: 0 },
): RuntimeSleepIfIdleResult {
  const jobs = session ? readJobsSummary(session) : { known: true, running: 0, pendingDelivery: 0 };
  const reasons: SleepBusyReason[] = [];
  if (isBusyStreaming || session?.isStreaming || session?.isRunActive) {
    reasons.push("streaming");
  }
  if (!jobs.known) reasons.push("jobs_unknown");
  if (jobs.running > 0) reasons.push("running_jobs");
  if (jobs.pendingDelivery > 0) reasons.push("pending_delivery");
  if (!services.known) reasons.push("services_unknown");
  if (services.starting > 0) reasons.push("services_starting");
  if (services.heldLeases > 0) reasons.push("services_held");

  if (reasons.length > 0) {
    return { outcome: "busy", reasons, jobs, services };
  }
  return { outcome: "sleeping", jobs, services };
}
