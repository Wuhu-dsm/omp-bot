/** 聚合单会话共享的互斥模式守卫、Plan 编排宿主与 M3-S4 自主模式宿主。 */
import type { AgentSession, ModelRegistry } from "@oh-my-pi/pi-coding-agent";
import type { EventBody, InputAttachment, InputImagePosition, SessionStateSnapshot, SleepBusyReason } from "@omp-bot/protocol";
import { WorkflowModeGuard } from "../orchestrator/mode-guard.ts";
import type { DesktopStream } from "./desktop-stream.ts";
import { attachAdapterPlanHost, type AdapterPlanHost } from "./plan-port.ts";
import { attachAdapterWorkflowHost, type AdapterWorkflowHost } from "./workflow-port.ts";

/** 单会话的完整工作流编排宿主集合（Plan + Precise / Goal / Pause / Schedule）。 */
export interface SessionWorkflowHosts {
  /** 计划模式宿主。 */ readonly plan: AdapterPlanHost;
  /** 自主模式与全局控制宿主。 */ readonly workflow: AdapterWorkflowHost;
  /** 进入计划模式前先有序退出精准或目标模式。 */
  preparePlanEnter(): Promise<void>;
  /** 合并全部工作流状态至会话快照。 */
  stateSnapshot(): Pick<SessionStateSnapshot, "plan" | "precise" | "goal" | "pause" | "schedule">;
  /** 检查是否因活跃工作流或暂停态禁止空闲休眠。 */
  sleepBlocker(): SleepBusyReason | undefined;
  /** 轮次结束结算（Plan 提案 + Goal 续跑/计数 + 到期定时补发）。 */
  onTurnSettled(): Promise<void>;
  /** 释放全部宿主句柄与全局暂停闸门。 */
  dispose(): void;
}

/** 构造并初始化共享互斥守卫的会话级工作流宿主集合。 */
export async function attachSessionWorkflowHosts(options: {
  /** 底层活跃 SDK 会话。 */ session: AgentSession;
  /** 当前会话模型注册表。 */ modelRegistry: ModelRegistry;
  /** 桌面事件流（绑定原始 SDK 事件观察）。 */ events: DesktopStream;
  /** 工具变更后重新核验并绑定审批作用域。 */ rebindTools: () => Promise<void>;
  /** 协议事件推送函数。 */ emit: (event: EventBody) => void;
  /** 派发受管轮次（统一经由 OmpSdkAdapter.prompt）。 */
  dispatchTurn: (message: string, options?: {
    /** 发起时间。 */ startedAt?: number;
    /** 流式排队策略。 */ streamingBehavior?: "followUp";
    /** 是否按 synthetic 开发者内部提示投递。 */ synthetic?: boolean;
    /** 随轮次附带的已核验附件。 */ attachments?: InputAttachment[];
    /** 已核验的图片位置及同批附件下标。 */ imagePositions?: InputImagePosition[];
  }) => Promise<void>;
}): Promise<SessionWorkflowHosts> {
  const { session, modelRegistry, events, rebindTools, emit, dispatchTurn } = options;
  const guard = new WorkflowModeGuard();
  const plan = attachAdapterPlanHost({
    session, modelRegistry, rebindTools, emit, guard,
    dispatchTurn: (message, startedAt) => dispatchTurn(message, { startedAt }),
  });
  const workflow = attachAdapterWorkflowHost({
    session, guard, rebindTools, emit,
    exitOtherActiveMode: async () => {
      if (plan.orchestrator.isActive) await plan.orchestrator.exit();
    },
    dispatchTurn: (message, opts) => dispatchTurn(message, opts),
  });
  events.setRawObserver(raw => workflow.observeRawEvent(raw));
  await plan.orchestrator.reconcileFromHistory();
  await workflow.reconcileAfterInit();
  return {
    plan,
    workflow,
    async preparePlanEnter() {
      workflow.orchestrator.exitPreciseIfActive();
      await workflow.orchestrator.exitGoalIfActive();
    },
    stateSnapshot() {
      return {
        plan: plan.orchestrator.getSnapshot(),
        precise: workflow.orchestrator.getPreciseSnapshot(),
        goal: workflow.orchestrator.getGoalSnapshot(),
        pause: workflow.orchestrator.getPauseSnapshot(),
        schedule: workflow.orchestrator.getScheduleSnapshot(),
      };
    },
    sleepBlocker() {
      if (workflow.orchestrator.isPaused) return "agent_paused";
      if (plan.orchestrator.isActive) return "plan_active";
      if (workflow.orchestrator.isGoalActive) return "goal_active";
      return undefined;
    },
    async onTurnSettled() {
      await plan.onTurnSettled();
      await workflow.onTurnSettled();
    },
    dispose() {
      events.setRawObserver(undefined);
      workflow.dispose();
      plan.dispose();
    },
  };
}
