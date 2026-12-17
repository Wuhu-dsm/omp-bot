/** M3-S2 宿主控制面计划模式路由模块（审阅期防休眠与能力位核验）。 */
import {
  WORKFLOW_PLAN_CAPABILITY,
  type PlanModeSnapshot,
  type SessionPlanEnterParams,
  type SessionPlanReviewResolveParams,
  type SessionPlanReviewResolveResult,
  type SessionPlanSaveParams,
  type SessionPlanSaveResult,
  type SessionPlanUpdateDraftParams,
  type SessionPlanUpdateDraftResult,
} from "@omp-bot/protocol";
import type { TabSlot } from "./pool-guards.ts";
import { waitForSleepDecision } from "./pool-lifecycle.ts";
import type { RunningWorker } from "./process-tree.ts";
import { HostError } from "./types.ts";

/** 核验目标 Worker 握手声明了 workflow.plan 能力位，缺省抛出 VERSION_MISMATCH。 */
function assertPlanCapability(slot: TabSlot, worker: RunningWorker): void {
  const caps = worker.client.helloAck?.capabilities ?? [];
  if (!caps.includes(WORKFLOW_PLAN_CAPABILITY)) {
    throw new HostError(
      "VERSION_MISMATCH",
      `当前会话内核未声明 ${WORKFLOW_PLAN_CAPABILITY} 能力，无法使用计划模式`,
      { tabId: slot.tabId, runtimeEpoch: slot.runtimeEpoch },
    );
  }
}

/** 要求当前 Tab 已唤醒并就绪（不用于需要自动唤醒的 planEnter）。 */
async function requireReadyPlanWorker(slot: TabSlot): Promise<RunningWorker> {
  if (slot.sleeping) await waitForSleepDecision(slot);
  if (!slot.worker || slot.status !== "ready" || slot.closing) {
    throw new HostError("TAB_NOT_FOUND", "当前会话进程未就绪，请先唤醒会话", {
      tabId: slot.tabId, runtimeEpoch: slot.runtimeEpoch,
    });
  }
  assertPlanCapability(slot, slot.worker);
  return slot.worker;
}

/** 进入计划模式（允许冷会话按需唤醒 Worker）。 */
export async function executePlanEnter(
  slot: TabSlot,
  getWorker: () => Promise<RunningWorker>,
  params?: SessionPlanEnterParams,
): Promise<PlanModeSnapshot> {
  const worker = await getWorker();
  assertPlanCapability(slot, worker);
  const snapshot = await worker.client.call<PlanModeSnapshot>(
    "session.plan_enter",
    params as unknown as Record<string, unknown>,
  );
  slot.planActive = snapshot.status !== "inactive";
  return snapshot;
}

/** 退出计划模式（冷态直接返回 inactive，不唤醒进程）。 */
export async function executePlanExit(slot: TabSlot): Promise<PlanModeSnapshot> {
  if (slot.sleeping) await waitForSleepDecision(slot);
  if (!slot.worker || slot.status !== "ready" || slot.closing) {
    slot.planActive = false;
    return { status: "inactive" };
  }
  assertPlanCapability(slot, slot.worker);
  const snapshot = await slot.worker.client.call<PlanModeSnapshot>("session.plan_exit");
  slot.planActive = snapshot.status !== "inactive";
  return snapshot;
}

/** 将源码区修改的计划文本实时同步回当前会话的 local:// 文件。 */
export async function executePlanUpdateDraft(
  slot: TabSlot,
  params: SessionPlanUpdateDraftParams,
): Promise<SessionPlanUpdateDraftResult> {
  const worker = await requireReadyPlanWorker(slot);
  return worker.client.call<SessionPlanUpdateDraftResult>(
    "session.plan_update_draft",
    params as unknown as Record<string, unknown>,
  );
}

/** 结算当前计划审阅决策（compact / execute / keep / refine）。 */
export async function executePlanReviewResolve(
  slot: TabSlot,
  params: SessionPlanReviewResolveParams,
): Promise<SessionPlanReviewResolveResult> {
  const worker = await requireReadyPlanWorker(slot);
  const result = await worker.client.call<SessionPlanReviewResolveResult>(
    "session.plan_review_resolve",
    params as unknown as Record<string, unknown>,
  );
  slot.planActive = result.plan.status !== "inactive";
  return result;
}

/** 另存当前计划文件到本地路径，不关闭审阅态。 */
export async function executePlanSave(
  slot: TabSlot,
  params?: SessionPlanSaveParams,
): Promise<SessionPlanSaveResult> {
  const worker = await requireReadyPlanWorker(slot);
  return worker.client.call<SessionPlanSaveResult>(
    "session.plan_save",
    params as unknown as Record<string, unknown>,
  );
}
