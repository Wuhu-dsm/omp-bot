/** M2-S1.5 只读能力诊断、作业投影、单项取消与条件休眠判定辅助模块。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { holdsOwnerRun } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import type { AsyncJobSnapshotItem } from "@oh-my-pi/pi-coding-agent/session/agent-session-types";
import { inspectNativeJobOutput, inspectedEvalSource } from "./native-job-output.ts";
import { jobOwnerPaths, redactNativeJobText, showNativeJob, usesNativeJobs } from "./native-jobs.ts";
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
import { hasAdvisorWork } from "./advisor-activity.ts";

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

  // Eval 委派内部入口与顶层 task 共用准入；工具桥目录不包含这两个原生辅助。
  if (activeSet.has("task") && activeSet.has("eval")) {
    for (const name of ["agent", "workpool"]) {
      capabilities.push({ name, source: "builtin", surface: "internal_helper", enabled: true, advertised: "unknown" });
    }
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

/** 原生取消立即发出 abort，但结束时间才说明作业已经收尾。 */
function cancelling(job: AsyncJobSnapshotItem): boolean {
  return job.status === "cancelled" && job.endTime === undefined;
}

/** 将 SDK 快照条目与底层作业对象投影为脱敏的协议作业条目。 */
function projectJobItem(
  session: AgentSession,
  sessionInstanceId: string,
  item: AsyncJobSnapshotItem,
  pendingIds: ReadonlySet<string>,
  display?: SessionListJobsParams["display"],
  ownerPath?: SessionJobItem["ownerPath"],
): SessionJobItem {
  const manager = session.asyncJobManager;
  const raw = manager?.getJob(item.id);
  const s2 = usesNativeJobs(session);
  const sanitize = (text: string) => s2 ? redactNativeJobText(text, session) : redactSdkText(text, session);
  const ownerId = raw?.ownerId ?? item.ownerId ?? session.sessionId;
  const ref: WorkerJobRef = {
    sessionInstanceId,
    ownerId,
    jobId: item.id,
    generation: raw?.generation ?? 0,
  };
  const stopping = s2 && cancelling(item);
  const projected: SessionJobItem = {
    ref,
    type: item.type,
    origin: normalizeOrigin(raw?.origin),
    status: stopping ? "running" : normalizeStatus(item.status),
    queued: !stopping && raw?.queued === true,
    label: sanitize(item.label),
    startedAt: item.startTime,
    endedAt: item.endTime,
    holdsRun: raw ? (!s2 || raw.status === "running") && holdsOwnerRun(raw) : false,
    toolCallId: raw && jobCalls.get(raw),
    pendingDelivery: pendingIds.has(item.id),
    resultConsumed: manager?.isJobResultConsumed?.(item.id) === true,
    originOwnerId: item.agentId && item.agentId !== ownerId ? item.agentId : undefined,
    deadlineAt: raw?.deadlineAt,
    intent: item.intent ? sanitize(item.intent) : undefined,
    completionPercent: item.completionPercent,
  };
  if (raw) showNativeJob(session, raw, projected, display, ownerPath);
  return projected;
}

/** 列出运行中与最近结束的作业；仅可见通知允许原生模型生成。 */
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
  const s2 = usesNativeJobs(session);
  // 先排除独立子代理条目，再限制本组最近记录，不让它们挤占命令记录。
  const tree = session.getAsyncJobTree({ recentLimit: s2 ? Infinity : recentLimit });
  const delivery = session.asyncJobManager?.getDeliveryState();
  const pendingIds = new Set(delivery?.pendingJobIds ?? []);
  const ownerPath = s2 ? jobOwnerPaths(session, tree) : undefined;
  const project = (item: AsyncJobSnapshotItem) => projectJobItem(
    session, sessionInstanceId, item, pendingIds, params?.display, item.ownerId ? ownerPath?.(item.ownerId) : undefined,
  );
  const running = (s2 ? tree?.running.filter(item => item.type !== "task") : tree?.running)?.map(project) ?? [];
  const recent: SessionJobItem[] = [];
  for (const item of tree?.recent ?? []) {
    if (s2 && item.type === "task") continue;
    if (s2 && cancelling(item)) running.push(project(item));
    else if (recent.length < recentLimit) recent.push(project(item));
  }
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
  if ((raw.ownerId ?? session.sessionId) !== ref.ownerId || raw.foreground || (raw.type === "task" && usesNativeJobs(session))) {
    return { state: "not_found" };
  }
  if (raw.generation !== ref.generation) return { state: "not_found" };
  return { state: "ok" };
}

/** 按作业引用只读查询单条作业详情（不授予文件访问权、尾部截断显式标明）。 */
export async function inspectSessionJob(
  session: AgentSession | null,
  sessionInstanceId: string | null,
  params: SessionInspectJobParams,
): Promise<SessionJobInspectionResult> {
  if (!session || !sessionInstanceId) return { status: "uninitialized" };
  const check = resolveLiveJob(session, sessionInstanceId, params.ref);
  if (check.state !== "ok") return { status: check.state };

  let inspection = session.inspectAsyncJob(params.ref.jobId);
  if (!inspection) return { status: "not_found" };

  const s2 = usesNativeJobs(session);
  const sanitize = (text: string) => s2 ? redactNativeJobText(text, session) : redactSdkText(text, session);
  const manager = session.asyncJobManager!;
  const job = manager.getJob(params.ref.jobId)!;
  const native = s2 ? await inspectNativeJobOutput(job, inspection.output, sanitize) : undefined;
  if (native) {
    const latest = resolveLiveJob(session, sessionInstanceId, params.ref);
    if (latest.state !== "ok") return { status: latest.state };
    inspection = session.inspectAsyncJob(params.ref.jobId);
    if (!inspection) return { status: "not_found" };
  }
  const item = projectJobItem(session, sessionInstanceId, job, new Set(manager.getDeliveryState().pendingJobIds));
  // S1.5 继续读取原有的控制器尾部，不改旧输出行为。
  const tail = job.resultTail;
  const legacy = native ? undefined : tail ? tail.lines.join("\n") + (tail.fragment ?? "") : inspection.output;
  const rawOutput = legacy === undefined ? undefined : sanitize(legacy);
  const outputTruncated = (tail?.from ?? 1) > 1 || (rawOutput !== undefined && rawOutput.length > MAX_INSPECT_OUTPUT_CHARS);

  const outputSources: JobOutputSourceRef[] = native?.outputSources ?? [];
  if (inspection.artifactId) {
    outputSources.push({ kind: "artifact", id: inspection.artifactId });
  }
  if (!native && inspection.streams) for (const stream of inspection.streams) {
    outputSources.push({
      kind: "stream",
      id: stream.id,
      label: sanitize(stream.kind === "pipe" ? `${stream.producer} | ${stream.consumer}` : stream.producer),
    });
  }

  const command = inspection.command ?? (s2 ? inspectedEvalSource(session, job) : undefined);
  return {
    status: "ok",
    ref: params.ref,
    item,
    commandSummary: command ? sanitize(command).slice(0, native ? 4000 : 1024) : undefined,
    cwd: inspection.cwd ? sanitize(inspection.cwd) : undefined,
    pids: inspection.pids ? [...inspection.pids] : undefined,
    exitCode: native && item.status === "running" ? undefined : reportedExit(job, inspection.exitCode),
    outputTail: native?.outputTail ?? rawOutput?.slice(-MAX_INSPECT_OUTPUT_CHARS),
    ...(native?.outputFirstLine !== undefined && { outputFirstLine: native.outputFirstLine }),
    outputTruncated: native?.outputTruncated ?? (rawOutput !== undefined ? outputTruncated : undefined),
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
  const s2 = usesNativeJobs(session);
  if (s2 && cancelling(raw)) return { outcome: "cancel_requested", ref: params.ref, status: "running" };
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
  return { outcome: "cancel_requested", ref: params.ref, status: s2 ? "running" : "cancelled" };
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
  if (hasAdvisorWork(session)) reasons.push("advisor_review");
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
