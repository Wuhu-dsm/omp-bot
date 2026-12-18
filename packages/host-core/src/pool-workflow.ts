/** M3-S4 宿主控制面自主模式与全局控制路由模块（Precise / Goal / Pause / Schedule）。 */
import {
  WORKFLOW_MODES_CAPABILITY,
  type GoalModeSnapshot,
  type PauseModeSnapshot,
  type PreciseModeSnapshot,
  type ScheduleSnapshot,
  type SessionGoalActionParams,
  type SessionPauseSetParams,
  type SessionPreciseToggleParams,
  type SessionScheduleAddParams,
  type SessionScheduleAddResult,
  type SessionScheduleCancelParams,
  type SessionScheduleCancelResult,
  type SessionScheduleRunNowParams,
  type SessionScheduleRunNowResult,
} from "@omp-bot/protocol";
import type { TabSlot } from "./pool-guards.ts";
import { waitForSleepDecision } from "./pool-lifecycle.ts";
import type { RunningWorker } from "./process-tree.ts";
import { HostError } from "./types.ts";

/** 核验目标 Worker 握手声明了 workflow.modes 能力位。 */
function assertWorkflowCapability(slot: TabSlot, worker: RunningWorker): void {
  const caps = worker.client.helloAck?.capabilities ?? [];
  if (!caps.includes(WORKFLOW_MODES_CAPABILITY)) {
    throw new HostError(
      "VERSION_MISMATCH",
      `当前会话内核未声明 ${WORKFLOW_MODES_CAPABILITY} 能力，请重建会话内核`,
      { tabId: slot.tabId, runtimeEpoch: slot.runtimeEpoch },
    );
  }
}

/** 要求当前 Tab 已唤醒并就绪（不自动拉起沉睡进程）。 */
async function requireReadyWorker(slot: TabSlot): Promise<RunningWorker | undefined> {
  if (slot.sleeping) await waitForSleepDecision(slot);
  if (!slot.worker || slot.status !== "ready" || slot.closing) return undefined;
  assertWorkflowCapability(slot, slot.worker);
  return slot.worker;
}

/** 同步目标活跃标志至 TabSlot。 */
export function isGoalBlockingStatus(snapshot: GoalModeSnapshot | undefined): boolean {
  return Boolean(snapshot && (snapshot.status === "active" || snapshot.status === "guided"));
}

/** 切换精准模式（允许冷会话按需唤醒 Worker）。 */
export async function executePreciseToggle(
  slot: TabSlot,
  getWorker: () => Promise<RunningWorker>,
  params?: SessionPreciseToggleParams,
): Promise<PreciseModeSnapshot> {
  if (params?.enabled === false) {
    const ready = await requireReadyWorker(slot);
    if (!ready) return { enabled: false };
    return ready.client.call<PreciseModeSnapshot>("session.precise_toggle", { enabled: false });
  }
  const worker = await getWorker();
  assertWorkflowCapability(slot, worker);
  return worker.client.call<PreciseModeSnapshot>(
    "session.precise_toggle",
    params as unknown as Record<string, unknown>,
  );
}

/** 执行目标自治模式操作（create/guided/resume 按需唤醒；pause/drop/get 冷态安全处理）。 */
export async function executeGoalAction(
  slot: TabSlot,
  getWorker: () => Promise<RunningWorker>,
  params: SessionGoalActionParams,
): Promise<GoalModeSnapshot> {
  if (params.op === "get" || params.op === "pause") {
    const ready = await requireReadyWorker(slot);
    if (!ready) return { status: "inactive", turns: 0, tokensUsed: 0 };
    const snap = await ready.client.call<GoalModeSnapshot>("session.goal_action", params as unknown as Record<string, unknown>);
    slot.goalActive = isGoalBlockingStatus(snap);
    return snap;
  }
  const worker = await getWorker();
  assertWorkflowCapability(slot, worker);
  const snap = await worker.client.call<GoalModeSnapshot>(
    "session.goal_action",
    params as unknown as Record<string, unknown>,
  );
  slot.goalActive = isGoalBlockingStatus(snap);
  return snap;
}

/** 设置当前会话全局暂停闸门（冷态仅更新槽位并返回未暂停）。 */
export async function executePauseSet(
  slot: TabSlot,
  params: SessionPauseSetParams,
): Promise<PauseModeSnapshot> {
  const ready = await requireReadyWorker(slot);
  if (!ready) {
    slot.agentPaused = false;
    return { paused: false };
  }
  return ready.client.call<PauseModeSnapshot>(
    "session.pause_set", params as unknown as Record<string, unknown>, undefined,
    (snap) => { if (slot.worker === ready && !slot.closing) slot.agentPaused = snap.paused; },
  );
}

/** 热态以原生应答为准（含空列表），休眠与失败仅保留只读快照。 */
export async function executeScheduleList(slot: TabSlot): Promise<ScheduleSnapshot> {
  const ready = await requireReadyWorker(slot);
  if (!ready || slot.worker !== ready || slot.closing) {
    const cold = !slot.closing && !slot.startingPromise && (slot.status === "asleep" || slot.status === "crashed");
    return (cold ? slot.schedule : undefined) ?? { items: [] };
  }
  const snapshot = await ready.client.call<ScheduleSnapshot>("session.schedule_list", undefined, undefined, (state) => {
    if (slot.worker === ready && !slot.closing) slot.schedule = state;
  });
  return slot.worker === ready && !slot.closing ? snapshot : { items: [] };
}

/** 添加跨休眠定时提示（冷会话自动唤醒以落盘至 session JSONL）。 */
export async function executeScheduleAdd(
  slot: TabSlot,
  getWorker: () => Promise<RunningWorker>,
  params: SessionScheduleAddParams,
): Promise<SessionScheduleAddResult> {
  const worker = await getWorker();
  assertWorkflowCapability(slot, worker);
  return worker.client.call<SessionScheduleAddResult>(
    "session.schedule_add",
    params as unknown as Record<string, unknown>,
  );
}

/** 取消单条或全部定时提示（冷会话按需唤醒以持久化删除记录）。 */
export async function executeScheduleCancel(
  slot: TabSlot,
  getWorker: () => Promise<RunningWorker>,
  params: SessionScheduleCancelParams,
): Promise<SessionScheduleCancelResult> {
  const worker = await getWorker();
  assertWorkflowCapability(slot, worker);
  return worker.client.call<SessionScheduleCancelResult>("session.schedule_cancel", params);
}

/** 立即派发指定定时提示（冷会话按需唤醒并投递）。 */
export async function executeScheduleRunNow(
  slot: TabSlot,
  getWorker: () => Promise<RunningWorker>,
  params: SessionScheduleRunNowParams,
): Promise<SessionScheduleRunNowResult> {
  const worker = await getWorker();
  assertWorkflowCapability(slot, worker);
  return worker.client.call<SessionScheduleRunNowResult>(
    "session.schedule_run_now",
    params as unknown as Record<string, unknown>,
  );
}
