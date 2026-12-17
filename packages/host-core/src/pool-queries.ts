/** M2-S1.5 宿主控制面只读能力诊断与后台作业查询/取消路由模块（冷态零进程启动）。 */
import {
  DESKTOP_POLICY_VERSION,
  type HostJobRef,
  type ServiceDirectory, type ServiceItem, type ServiceStopResult,
  type SessionCancelJobResult,
  type SessionCapabilitiesSnapshot,
  type SessionCloneBranchParams,
  type SessionCloneBranchResult,
  type SessionJobInspectionResult,
  type SessionJobsListResult,
  type SessionListJobsParams,
  type WorkerCommandName,
  type WorkerJobRef,
} from "@omp-bot/protocol";
import type { TabSlot } from "./pool-guards.ts";
import { waitForSleepDecision } from "./pool-lifecycle.ts";
import { HostError } from "./types.ts";

/** 从 HostJobRef 剥离宿主路由字段，得到发往 Worker 的 WorkerJobRef。 */
function toWorkerJobRef(ref: HostJobRef): WorkerJobRef {
  return {
    sessionInstanceId: ref.sessionInstanceId,
    ownerId: ref.ownerId,
    jobId: ref.jobId,
    generation: ref.generation,
  };
}

/** 校验活跃 Worker 是否在 hello_ack.capabilities 中声明了目标命令；缺失则抛 VERSION_MISMATCH。 */
function assertWorkerCapability(slot: TabSlot, command: WorkerCommandName): void {
  const caps = slot.worker?.client.helloAck?.capabilities ?? [];
  if (!caps.includes(command)) {
    throw new HostError(
      "VERSION_MISMATCH",
      `当前 Worker 未声明必需命令能力 ${command}，请检查宿主与 Worker 版本一致性`,
      { tabId: slot.tabId, runtimeEpoch: slot.runtimeEpoch },
    );
  }
}

/** 校验宿主附加的纪元与当前会话实例；SDK 仍复核所有者和作业代次。 */
function targetsCurrentSession(slot: TabSlot, ref: HostJobRef): boolean {
  return slot.tabId === ref.tabId && slot.runtimeEpoch === ref.runtimeEpoch &&
    (slot.sessionInstanceId === null || slot.sessionInstanceId === ref.sessionInstanceId);
}

/** 只读查询 Tab 能力快照；无活动 Worker 时直接返回未激活，不拉起进程、不续空闲计时。 */
export async function querySessionCapabilities(
  slot: TabSlot,
): Promise<SessionCapabilitiesSnapshot> {
  if (slot.sleeping) await waitForSleepDecision(slot);
  if (!slot.worker || slot.status !== "ready" || slot.closing) {
    return {
      status: "inactive",
      sessionId: null,
      sessionInstanceId: null,
      policyVersion: DESKTOP_POLICY_VERSION,
      ompVersion: null,
      provider: null,
      modelId: null,
      capabilities: [],
      denials: [],
    };
  }
  assertWorkerCapability(slot, "session.get_capabilities");
  return slot.worker.client.call<SessionCapabilitiesSnapshot>("session.get_capabilities");
}

/** 只读列出 Tab 运行中与最近结束的后台作业；冷态直接返回未激活，不拉起进程、不续空闲计时。 */
export async function querySessionJobs(
  slot: TabSlot,
  params?: SessionListJobsParams,
): Promise<SessionJobsListResult> {
  if (slot.sleeping) await waitForSleepDecision(slot);
  if (!slot.worker || slot.status !== "ready" || slot.closing) {
    return {
      status: "inactive",
      sessionInstanceId: null,
      running: [],
      recent: [],
      summary: { known: false, running: 0, pendingDelivery: 0 },
    };
  }
  assertWorkerCapability(slot, "session.list_jobs");
  return slot.worker.client.call<SessionJobsListResult>(
    "session.list_jobs",
    params as unknown as Record<string, unknown>,
  );
}

/** 服务的查询与控制均不唤醒会话，也不跨过休眠边界复用旧引用。 */
function currentServiceClient(slot: TabSlot, epoch: number) {
  if (slot.runtimeEpoch !== epoch || slot.sleeping || slot.closing || slot.status !== "ready") return;
  return slot.worker?.client;
}

/** 查询途中重建的会话不能继续使用老实例的结果。 */
export async function queryProjectServices(slot: TabSlot, epoch: number): Promise<ServiceDirectory> {
  const client = currentServiceClient(slot, epoch);
  if (client) {
    assertWorkerCapability(slot, "session.list_services");
    const result = await client.call<ServiceDirectory>("session.list_services");
    if (currentServiceClient(slot, epoch) === client) return result;
  }
  return { status: "inactive", items: [] };
}

/** 同步核对目标后直接交原 Worker，绝不按名称降级。 */
export async function executeStopService(slot: TabSlot, epoch: number, item: ServiceItem): Promise<ServiceStopResult> {
  const client = currentServiceClient(slot, epoch);
  if (!client) return { outcome: "inactive" };
  assertWorkerCapability(slot, "session.stop_service");
  return client.call<ServiceStopResult>("session.stop_service", { item });
}

/** 按 HostJobRef 只读查询单条作业详情；核对 runtimeEpoch，冷态返回 inactive、旧纪元返回 not_found。 */
export async function queryInspectSessionJob(
  slot: TabSlot,
  ref: HostJobRef,
): Promise<SessionJobInspectionResult> {
  if (slot.sleeping) await waitForSleepDecision(slot);
  if (!slot.worker || slot.status !== "ready" || slot.closing) {
    return { status: "inactive" };
  }
  if (!targetsCurrentSession(slot, ref)) {
    return { status: "not_found" };
  }
  assertWorkerCapability(slot, "session.inspect_job");
  return slot.worker.client.call<SessionJobInspectionResult>("session.inspect_job", {
    ref: toWorkerJobRef(ref),
  });
}

/** 在活跃会话运行期间无损克隆分支：核对纪元与能力位，不唤醒冷会话、不中断在途运行。 */
export async function executeCloneBranch(
  slot: TabSlot,
  epoch: number,
  params: SessionCloneBranchParams,
): Promise<SessionCloneBranchResult> {
  if (slot.sleeping) await waitForSleepDecision(slot);
  if (slot.runtimeEpoch !== epoch || !slot.worker || slot.status !== "ready" || slot.closing) {
    throw new HostError("TAB_NOT_FOUND", "当前会话进程已不可用，无法执行活会话分支", {
      tabId: slot.tabId, runtimeEpoch: slot.runtimeEpoch,
    });
  }
  assertWorkerCapability(slot, "session.clone_branch");
  return slot.worker.client.call<SessionCloneBranchResult>(
    "session.clone_branch",
    params as unknown as Record<string, unknown>,
  );
}

/** 按 HostJobRef 取消单条后台作业；核对 runtimeEpoch，冷态返回 inactive、旧纪元返回 not_found。 */
export async function executeCancelSessionJob(
  slot: TabSlot,
  ref: HostJobRef,
): Promise<SessionCancelJobResult> {
  if (slot.sleeping) await waitForSleepDecision(slot);
  if (!slot.worker || slot.status !== "ready" || slot.closing) {
    return { outcome: "inactive" };
  }
  if (!targetsCurrentSession(slot, ref)) {
    return { outcome: "not_found" };
  }
  assertWorkerCapability(slot, "session.cancel_job");
  return slot.worker.client.call<SessionCancelJobResult>("session.cancel_job", {
    ref: toWorkerJobRef(ref),
  });
}
