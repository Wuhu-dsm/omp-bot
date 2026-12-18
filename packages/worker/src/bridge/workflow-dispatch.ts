/** M3-S4 自主模式与全局控制命令分发辅助（保持 dispatcher.ts 精简在 400 行以内）。 */
import {
  isGoalActionParams,
  isPauseSetParams,
  isScheduleAddParams,
  isScheduleCancelParams,
  isScheduleRunNowParams,
  type SessionPreciseToggleParams,
  type WorkerCommandName,
} from "@omp-bot/protocol";
import type { SdkSessionController } from "../adapter/sdk-types.ts";

/** M3-S4 非串行直通命令集合（流式运行或全局暂停期间均须即时响应）。 */
export const WORKFLOW_MODE_COMMANDS = new Set<WorkerCommandName>([
  "session.precise_toggle",
  "session.goal_action",
  "session.pause_set",
  "session.schedule_list",
  "session.schedule_add",
  "session.schedule_cancel",
  "session.schedule_run_now",
]);

/** 若命令属于 M3-S4 自主模式/全局控制域则执行并返回结果，否则返回 undefined。 */
export async function dispatchWorkflowCommand(
  controller: SdkSessionController,
  command: WorkerCommandName,
  params?: Record<string, unknown>,
): Promise<{ /** 是否已由本分发器处理。 */ handled: true; /** 命令执行返回数据。 */ data: unknown } | { /** 未命中本域。 */ handled: false }> {
  switch (command) {
    case "session.precise_toggle":
      return { handled: true, data: await controller.preciseToggle(params as SessionPreciseToggleParams | undefined) };
    case "session.goal_action":
      if (!isGoalActionParams(params)) throw new Error("session.goal_action 参数无效");
      return { handled: true, data: await controller.goalAction(params) };
    case "session.pause_set":
      if (!isPauseSetParams(params)) throw new Error("session.pause_set 参数无效");
      return { handled: true, data: controller.pauseSet(params) };
    case "session.schedule_list":
      return { handled: true, data: controller.scheduleList() };
    case "session.schedule_add":
      if (!isScheduleAddParams(params)) throw new Error("session.schedule_add 需要提供时间 when 与提示词 text");
      return { handled: true, data: await controller.scheduleAdd(params) };
    case "session.schedule_cancel":
      if (!isScheduleCancelParams(params)) throw new Error("请指定一个有效的定时编号或明确取消全部");
      return { handled: true, data: controller.scheduleCancel(params) };
    case "session.schedule_run_now":
      if (!isScheduleRunNowParams(params)) throw new Error("session.schedule_run_now 需要有效的定时编号 id");
      return { handled: true, data: await controller.scheduleRunNow(params) };
    default:
      return { handled: false };
  }
}
