/** 受管子代理的定向单停：按代次、所有者与作业集合执行原子核对，不依赖 SDK 私有补丁。 */
import type { AsyncJobManagerApi } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import { agentRunOf, type AgentKillScope } from "@oh-my-pi/pi-coding-agent/async/job-control";
import type { InterruptReason } from "@oh-my-pi/pi-coding-agent/session/messages";

/** 受管子代理单停的结构化结果。 */
export interface ObservedAgentStopOutcome {
  /** 目标原生代理 ID。 */
  id: string;
  /** 停止动作结果分类。 */
  status: "cancelled" | "not_found" | "already_completed";
  /** 脱敏状态说明。 */
  message: string;
}

/** 外部控制面请求停止特定子代理实例时携带的身份围栏。 */
export interface ObservedAgentStopTarget {
  /** 观测到的原生代理注册代次。 */
  generation: number;
  /** 期望的直接父级所有者 ID。 */
  ownerId: string;
  /** WorkPool 批次作业 ID（其命名不遵循 agentRunOf 规则）。 */
  jobId?: string;
}

/** 仅当注册代次、父级所有者及在途作业归属全部一致时，中止并释放目标子代理。 */
export async function stopObservedAgentRun(
  scope: AgentKillScope,
  manager: AsyncJobManagerApi | undefined,
  id: string,
  reason: InterruptReason,
  target: ObservedAgentStopTarget,
): Promise<ObservedAgentStopOutcome> {
  const registry = scope.agentRegistry;
  const ref = registry?.get(id);
  if (ref?.kind !== "sub" || ref.generation !== target.generation || ref.parentId !== target.ownerId || id === target.ownerId) {
    return { id, status: "not_found", message: `Agent ${id} is no longer the selected run.` };
  }
  const jobs = (manager?.getRunningJobs() ?? []).filter(
    (job) => agentRunOf(job) === id || (job.type === "task" && job.id === target.jobId && job.agentId === id),
  );
  if (jobs.some((job) => job.ownerId !== target.ownerId)) {
    return { id, status: "not_found", message: `Agent ${id} is not owned by ${target.ownerId}.` };
  }

  const cancelRegistration = async (): Promise<ObservedAgentStopOutcome> => {
    const lifecycle = scope.agentLifecycle?.();
    try {
      if (ref.status === "running" && ref.session) {
        await ref.session.abort({ reason });
      }
      if (lifecycle) {
        const released = await lifecycle.release(id, ref, { tombstone: true });
        if (!released && registry?.get(id) !== ref) {
          return { id, status: "already_completed", message: `Agent ${id} already left this run.` };
        }
      } else if (registry?.get(id) === ref) {
        await ref.session?.dispose();
        registry.unregister(id, ref);
      }
      return { id, status: "cancelled", message: `Cancelled agent ${id}.` };
    } catch (error) {
      return {
        id,
        status: "not_found",
        message: error instanceof Error ? error.message : String(error),
      };
    }
  };

  // 先发起注册中止，再同步取消关联作业，避免等待 abort 阻塞作业取消。
  const registration = cancelRegistration();
  let cancelledJob = false;
  for (const job of jobs) {
    if (manager?.getJob(job.id)?.generation === job.generation && manager.cancel(job.id, { ownerId: target.ownerId })) {
      cancelledJob = true;
    }
  }
  const outcome = await registration;
  if (outcome.status === "cancelled" || !cancelledJob) return outcome;
  return { id, status: "cancelled", message: `Cancelled the job running agent ${id}.` };
}
