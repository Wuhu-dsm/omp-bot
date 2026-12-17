/** 从活跃会话分支还原 Precise / Goal 活跃态与会话全部目标历史记录。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { goalFromModeData } from "@oh-my-pi/pi-coding-agent/goals/state";
import type { GoalHistoryItem } from "@omp-bot/protocol";
import type { KernelGoalState, WorkflowHistorySnapshot } from "../orchestrator/workflow-ports.ts";

/** 扫描当前会话分支的 mode_change 与 goal-completed 条目，还原精准/目标态及目标全量历史。 */
export function readSessionWorkflowHistory(session: AgentSession): WorkflowHistorySnapshot {
  const branch = session.sessionManager.getBranch();
  let precise = false;
  let goal: KernelGoalState | undefined;
  let goalTurns = 0;
  let countingGoal = false;
  const historyMap = new Map<string, GoalHistoryItem>();
  let activeGoalId: string | undefined;

  for (const entry of branch) {
    if (entry.type === "mode_change") {
      const mode = (entry as { mode?: string }).mode;
      const data = (entry as { data?: Record<string, unknown> }).data;
      if (mode === "precise") {
        precise = true;
        countingGoal = false;
      } else if (mode === "goal" || mode === "goal_paused") {
        precise = false;
        const parsed = goalFromModeData(data);
        if (parsed) {
          const same = goal?.goal.id === parsed.id;
          if (!same) goalTurns = 0;
          goal = {
            enabled: mode === "goal" && parsed.status === "active",
            mode: "active",
            goal: {
              id: parsed.id,
              objective: parsed.objective,
              status: parsed.status,
              tokensUsed: parsed.tokensUsed,
              tokenBudget: parsed.tokenBudget,
              timeUsedSeconds: parsed.timeUsedSeconds,
              updatedAt: parsed.updatedAt,
            },
          };
          const prev = historyMap.get(parsed.id);
          historyMap.set(parsed.id, {
            id: parsed.id,
            objective: parsed.objective,
            status: parsed.status,
            turns: prev?.turns ?? 0,
            tokensUsed: parsed.tokensUsed,
            ...(parsed.tokenBudget !== undefined ? { tokenBudget: parsed.tokenBudget } : {}),
            ...(parsed.timeUsedSeconds !== undefined ? { timeUsedSeconds: parsed.timeUsedSeconds } : {}),
            createdAt: prev?.createdAt ?? parsed.updatedAt,
            updatedAt: parsed.updatedAt,
          });
          activeGoalId = parsed.id;
          countingGoal = true;
        }
      } else {
        precise = false;
        if (mode === "none") {
          const parsed = goalFromModeData(data);
          if (parsed) {
            const prev = historyMap.get(parsed.id);
            historyMap.set(parsed.id, {
              id: parsed.id,
              objective: parsed.objective,
              status: parsed.status,
              turns: prev?.turns ?? goalTurns,
              tokensUsed: parsed.tokensUsed,
              ...(parsed.tokenBudget !== undefined ? { tokenBudget: parsed.tokenBudget } : {}),
              ...(parsed.timeUsedSeconds !== undefined ? { timeUsedSeconds: parsed.timeUsedSeconds } : {}),
              createdAt: prev?.createdAt ?? parsed.updatedAt,
              updatedAt: parsed.updatedAt,
            });
          }
          if (!parsed || parsed.status === "complete" || parsed.status === "dropped") {
            goal = undefined;
            countingGoal = false;
            goalTurns = 0;
            activeGoalId = undefined;
          }
        }
      }
    } else if (entry.type === "custom" && (entry as { customType?: string }).customType === "goal-completed") {
      const d = (entry as { data?: Record<string, unknown> }).data;
      if (d && typeof d.objective === "string") {
        const targetId = typeof d.id === "string" && d.id ? d.id : (activeGoalId ?? [...historyMap.keys()].at(-1) ?? `completed-${historyMap.size + 1}`);
        const prev = historyMap.get(targetId);
        historyMap.set(targetId, {
          id: targetId,
          objective: d.objective,
          status: "complete",
          turns: prev?.turns ?? goalTurns,
          tokensUsed: typeof d.tokensUsed === "number" ? d.tokensUsed : (prev?.tokensUsed ?? 0),
          ...(typeof d.tokenBudget === "number" ? { tokenBudget: d.tokenBudget } : (prev?.tokenBudget !== undefined ? { tokenBudget: prev.tokenBudget } : {})),
          ...(typeof d.timeUsedSeconds === "number" ? { timeUsedSeconds: d.timeUsedSeconds } : {}),
          createdAt: prev?.createdAt ?? (typeof d.updatedAt === "number" ? d.updatedAt : undefined),
          updatedAt: typeof d.updatedAt === "number" ? d.updatedAt : prev?.updatedAt,
        });
      }
    } else if (countingGoal && entry.type === "message") {
      const role = (entry as { message?: { role?: string } }).message?.role;
      if (role === "assistant") {
        goalTurns++;
        if (activeGoalId) {
          const cur = historyMap.get(activeGoalId);
          if (cur) historyMap.set(activeGoalId, { ...cur, turns: cur.turns + 1 });
        }
      }
    }
  }

  return {
    precise,
    goal,
    goalTurns,
    goalHistory: historyMap.size > 0 ? [...historyMap.values()] : undefined,
  };
}
