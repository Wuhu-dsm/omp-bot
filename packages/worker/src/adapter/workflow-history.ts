/** 从活跃会话分支还原 Precise / Goal 活跃态与会话全部目标历史记录。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { goalFromModeData } from "@oh-my-pi/pi-coding-agent/goals/state";
import { GoalBranchHistory } from "@omp-bot/protocol";
import type { WorkflowHistorySnapshot } from "../orchestrator/workflow-ports.ts";

/** 扫描当前会话分支的 mode_change 与 goal-completed 条目，还原精准/目标态及目标全量历史。 */
export function readSessionWorkflowHistory(session: AgentSession): WorkflowHistorySnapshot {
  const goals = new GoalBranchHistory(goalFromModeData);
  let mode: string | undefined;
  for (const entry of session.sessionManager.getBranch()) {
    if (entry.type === "mode_change") {
      // 与 buildSessionContext 一致，仅末次模式决定恢复资格，不额外构建整份消息上下文。
      mode = entry.mode;
      goals.modeChanged(mode, entry.data);
    } else if (entry.type === "custom" && entry.customType === "goal-completed") {
      goals.completed(entry.data);
    } else if (entry.type === "message" && entry.message.role === "assistant") {
      goals.assistant();
    }
  }
  const goal = goals.current;
  return {
    precise: mode === "precise",
    goal: goal && { enabled: mode === "goal", mode: "active", goal },
    goalTurns: goals.turns,
    goalHistory: goals.items(),
  };
}
