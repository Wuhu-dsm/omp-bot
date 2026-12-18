/** 把活动父链投影为桌面可回看内容；正文检索不解析回看工具、图片或作业。 */
import { createHash } from "node:crypto";
import {
  DESKTOP_JOB, DESKTOP_LOCAL_SHELL, DESKTOP_SUBAGENT, DESKTOP_TURN, DESKTOP_TURN_DIFF, projectAdvisorNotes,
  type GoalHistoryItem, type GoalModeSnapshot, type LocalShellFact, type PlanModeSnapshot, type PreciseModeSnapshot,
  type RecordedTurn, type ScheduleSnapshot, type ScheduledPromptItem, type SubagentEvent,
} from "@omp-bot/protocol";
import { RecordedSubagents } from "./recorded-subagents.ts";
import { RecordedImages } from "./recorded-images.ts";
import { RecordedJobs } from "./recorded-jobs.ts";
import { RecordedTurnDiffs } from "./recorded-turn-diffs.ts";
import { hasNativeUserMedia, RecordedInputs } from "./recorded-inputs.ts";
import { readSessionPath } from "./session-path.ts";
import type { ColdTranscriptEntry } from "./types.ts";

interface Message {
  /** SDK 消息角色。 */
  role?: string;
  /** 消息正文块；工具参数和不公开的思考不作为正文。 */
  content?: unknown;
  /** 回复使用的模型。 */
  model?: string;
  /** 回复使用的供应商。 */
  provider?: string;
  /** SDK 的终止原因。 */
  stopReason?: string;
  /** 模型请求耗时，不从整轮时间或首个词元时间推算。 */
  duration?: number;
  /** SDK 保存的令牌及费用。 */
  usage?: {
    /** 输入词元。 */
    input: number;
    /** 输出词元。 */
    output: number;
    /** 供应商用量计费。 */
    cost?: {
      /** 预计总费用。 */
      total?: number;
    };
  };
}

/** 裁去用户消息附带媒体分隔符产生的末尾纯空行，保留内部换行与末尾行内空格。 */
function trimUserTrailingBlankLines(text: string): string {
  return text.replace(/(?:\r?\n[ \t]*)+$/u, "");
}

/** 助手分块与实时增量一样直接相连；用户的独立内容项按行分隔。 */
function messageText(content: unknown, assistant: boolean): string {
  if (typeof content === "string") return assistant ? content : trimUserTrailingBlankLines(content);
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (item?.type === "text" && typeof item.text === "string") parts.push(item.text);
    // 只有 SDK 明示面向用户的叙述属于正文，摘要、模型思考和签名都不进入冷历史。
    else if (assistant && item?.type === "thinking" && item.narration === true && typeof item.thinking === "string") {
      parts.push(item.thinking);
    }
  }
  if (assistant) return parts.join("");
  while (parts.length > 0 && !/\S/.test(parts[parts.length - 1])) parts.pop();
  return trimUserTrailingBlankLines(parts.join("\n"));
}

/** 正文搜索和无独立标题时的首问，都从同一条活动路径取值。 */
export function readTranscriptText(raw: string, mode: "plainText" | "firstQuestion" = "plainText"): string {
  const lines: string[] | undefined = mode === "plainText" ? [] : undefined;
  const { rows } = readSessionPath(raw);
  const inputs = new RecordedInputs(rows);
  for (const row of rows) {
    if (row.type !== "message" || !row.message || typeof row.message !== "object") continue;
    const msg = row.message as Message;
    if (msg.role !== "user" && (!lines || msg.role !== "assistant")) continue;
    const text = (msg.role === "user" ? inputs.text(row.id) : undefined) ?? messageText(msg.content, msg.role === "assistant");
    if (!/\S/.test(text)) continue;
    if (!lines) return text.trimStart().split("\n", 1)[0].trimEnd().slice(0, 80);
    lines.push(text);
  }
  return lines?.join("\n") ?? "";
}

/** 仅读 Worker 持久化的脱敏字段，不以原生 Bash 正文补全缺失记录。 */
function localShellFact(data: unknown): LocalShellFact | undefined {
  const shell = data as LocalShellFact | undefined;
  if (!shell) return;
  const { id, mode, cwd, command, started, status, output, ended, exitCode, truncated } = shell;
  if (typeof id !== "string" || !id || (mode !== "context" && mode !== "private") ||
      (status !== "succeeded" && status !== "failed" && status !== "stopped") ||
      !Number.isFinite(started) || !Number.isFinite(ended) ||
      typeof cwd !== "string" || typeof command !== "string" || typeof output !== "string") return;
  return {
    id, mode, cwd, command, started, status, output, ended,
    ...(typeof exitCode === "number" && Number.isSafeInteger(exitCode) && { exitCode }),
    ...(truncated === true && { truncated }),
  };
}

/** 按活动路径绑定用户定位、回看快照及终态，最后才截取所需消息。 */
function parseColdGoal(data: Record<string, unknown> | undefined): Omit<GoalModeSnapshot, "turns"> | undefined {
  const g = (data?.goal && typeof data.goal === "object" ? data.goal : data) as Record<string, unknown> | undefined;
  if (!g || typeof g.id !== "string" || typeof g.objective !== "string") return undefined;
  const status = g.status;
  if (status !== "active" && status !== "paused" && status !== "budget-limited" && status !== "complete" && status !== "dropped") return undefined;
  return {
    status,
    id: g.id,
    objective: g.objective,
    tokensUsed: typeof g.tokensUsed === "number" && Number.isFinite(g.tokensUsed) ? g.tokensUsed : 0,
    ...(typeof g.tokenBudget === "number" && Number.isFinite(g.tokenBudget) ? { tokenBudget: g.tokenBudget } : {}),
    ...(typeof g.timeUsedSeconds === "number" && Number.isFinite(g.timeUsedSeconds) ? { timeUsedSeconds: g.timeUsedSeconds } : {}),
    ...(typeof g.updatedAt === "number" && Number.isFinite(g.updatedAt) ? { updatedAt: g.updatedAt } : {}),
  };
}

/** 扫描整文件最新 scheduled_prompts 快照（与 OMP 分支无关语义一致）。 */
function parseLatestSchedules(raw: string): ScheduleSnapshot | undefined {
  let latest: ScheduledPromptItem[] | undefined;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.includes('"scheduled_prompts"')) continue;
    try {
      const row = JSON.parse(line) as { type?: string; customType?: string; data?: { prompts?: unknown } };
      if (row.type !== "custom" || row.customType !== "scheduled_prompts") continue;
      const list = Array.isArray(row.data?.prompts) ? row.data.prompts : [];
      latest = list
        .filter((item): item is ScheduledPromptItem => Boolean(
          item && typeof item === "object" &&
          Number.isSafeInteger((item as ScheduledPromptItem).id) &&
          typeof (item as ScheduledPromptItem).text === "string" &&
          Number.isFinite((item as ScheduledPromptItem).dueAt) &&
          Number.isFinite((item as ScheduledPromptItem).createdAt),
        ))
        .map(item => ({ id: item.id, text: item.text, dueAt: item.dueAt, createdAt: item.createdAt }))
        .sort((a, b) => a.dueAt - b.dueAt || a.id - b.id);
    } catch {}
  }
  return latest && latest.length > 0 ? { items: latest } : undefined;
}

export function projectTranscript(raw: string, limit?: number): ColdTranscriptEntry[] {
  const { rows, unindexed } = readSessionPath(raw);
  const inputs = new RecordedInputs(rows);
  const entries: ColdTranscriptEntry[] = [];
  const anchors = new Map<string, number>();
  let jobs: RecordedJobs | undefined;
  let agents: RecordedSubagents | undefined;
  let diffs: RecordedTurnDiffs | undefined;
  let images: RecordedImages | undefined;
  let snapshot: string | undefined;
  let coldPlan: PlanModeSnapshot | undefined;
  let coldPrecise: PreciseModeSnapshot | undefined;
  let coldGoal: GoalModeSnapshot | undefined;
  let countingGoal = false;
  const goalHistoryMap = new Map<string, GoalHistoryItem>();
  let activeGoalId: string | undefined;
  const coldSchedule = parseLatestSchedules(raw);
  for (const row of rows) {
    if (row.type === "mode_change") {
      const data = row.data as Record<string, unknown> | undefined;
      if (row.mode === "plan" || row.mode === "plan_paused") {
        coldPlan = { status: "planning", ...(typeof data?.planFilePath === "string" && { planFilePath: data.planFilePath }) };
        coldPrecise = undefined;
      } else if (row.mode === "precise") {
        coldPrecise = { enabled: true };
        coldPlan = undefined;
        countingGoal = false;
      } else if (row.mode === "goal" || row.mode === "goal_paused") {
        coldPrecise = undefined;
        coldPlan = undefined;
        const parsed = parseColdGoal(data);
        if (parsed && parsed.id && parsed.objective && parsed.status !== "inactive") {
          const prev = goalHistoryMap.get(parsed.id);
          const turns = coldGoal?.id === parsed.id ? coldGoal.turns : (prev?.turns ?? 0);
          coldGoal = { ...parsed, turns };
          goalHistoryMap.set(parsed.id, {
            id: parsed.id,
            objective: parsed.objective,
            status: parsed.status,
            turns,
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
        const approved = typeof data?.approvedPlanFilePath === "string" ? data.approvedPlanFilePath : undefined;
        coldPlan = approved ? { status: "inactive", approvedPlanFilePath: approved } : undefined;
        coldPrecise = undefined;
        const parsedGoal = parseColdGoal(data);
        if (parsedGoal && parsedGoal.id && parsedGoal.objective && parsedGoal.status !== "inactive") {
          const prev = goalHistoryMap.get(parsedGoal.id);
          goalHistoryMap.set(parsedGoal.id, {
            id: parsedGoal.id,
            objective: parsedGoal.objective,
            status: parsedGoal.status,
            turns: prev?.turns ?? coldGoal?.turns ?? 0,
            tokensUsed: parsedGoal.tokensUsed,
            ...(parsedGoal.tokenBudget !== undefined ? { tokenBudget: parsedGoal.tokenBudget } : {}),
            ...(parsedGoal.timeUsedSeconds !== undefined ? { timeUsedSeconds: parsedGoal.timeUsedSeconds } : {}),
            createdAt: prev?.createdAt ?? parsedGoal.updatedAt,
            updatedAt: parsedGoal.updatedAt,
          });
        }
        if (!parsedGoal || parsedGoal.status === "complete" || parsedGoal.status === "dropped") {
          coldGoal = undefined;
          countingGoal = false;
          activeGoalId = undefined;
        }
      }
      continue;
    }
    if (row.type === "custom" && row.customType === "goal-completed") {
      const d = row.data as Record<string, unknown> | undefined;
      if (d && typeof d.objective === "string") {
        const targetId = typeof d.id === "string" && d.id ? d.id : (activeGoalId ?? [...goalHistoryMap.keys()].at(-1) ?? `completed-${goalHistoryMap.size + 1}`);
        const prev = goalHistoryMap.get(targetId);
        goalHistoryMap.set(targetId, {
          id: targetId,
          objective: d.objective,
          status: "complete",
          turns: prev?.turns ?? 0,
          tokensUsed: typeof d.tokensUsed === "number" ? d.tokensUsed : (prev?.tokensUsed ?? 0),
          ...(typeof d.tokenBudget === "number" ? { tokenBudget: d.tokenBudget } : (prev?.tokenBudget !== undefined ? { tokenBudget: prev.tokenBudget } : {})),
          ...(typeof d.timeUsedSeconds === "number" ? { timeUsedSeconds: d.timeUsedSeconds } : {}),
          createdAt: prev?.createdAt ?? (typeof d.updatedAt === "number" ? d.updatedAt : undefined),
          updatedAt: typeof d.updatedAt === "number" ? d.updatedAt : prev?.updatedAt,
        });
      }
      continue;
    }
    if (row.type === "custom_message" && row.customType === "advisor" && row.display === true) {
      const previous = entries.at(-1);
      if (previous && row.id) {
        const notes = projectAdvisorNotes(row.details);
        if (notes.length) (previous.advisorCards ??= []).push({ id: row.id, at: Date.parse(row.timestamp ?? "") || 0, notes });
      }
      continue;
    }
    if (row.type === "custom" && row.customType === DESKTOP_LOCAL_SHELL) {
      const localShell = localShellFact(row.data);
      if (localShell) entries.push({ role: "localShell", text: "", entryId: row.id, localShell });
      continue;
    }
    if (row.type === "custom" && row.customType === DESKTOP_SUBAGENT) {
      agents?.append(row.data as SubagentEvent);
      continue;
    }
    if (row.type === "custom" && row.customType === DESKTOP_JOB) {
      (jobs ??= new RecordedJobs()).observe(row.data);
      continue;
    }
    if (row.type === "custom" && row.customType === DESKTOP_TURN_DIFF) {
      diffs?.append(row.data);
      continue;
    }
    if (row.type === "custom" && row.customType === DESKTOP_TURN) {
      const record = row.data as RecordedTurn | undefined;
      if (!record?.anchorId || !Array.isArray(record.activities)) continue;
      const first = anchors.get(record.anchorId);
      if (first === undefined) continue;
      if (record.turnId || record.activities.length) (agents ??= new RecordedSubagents()).bind(record, entries.length - first - 1);
      (diffs ??= new RecordedTurnDiffs()).bind(record);
      // 首轮缺少原生结果时也必须撤下未核实的图片，不能跳过验证。
      if (images || record.activities.length) (images ??= new RecordedImages()).restore(record, first);
      const anchor = entries[first];
      anchor.recording = inputs.record(record);
      anchor.messageCount = entries.length - first;
      anchor.settlementId = row.id;
      // 前缀保留读写回执和正文，不再呈现来自被截断轮的用量。
      if (record.partial) for (let i = first; i < entries.length; i++) delete entries[i].usage;
      continue;
    }
    if (row.type !== "message" || !row.message || typeof row.message !== "object") continue;
    const msg = row.message as Message;
    if (msg.role === "toolResult") {
      (images ??= new RecordedImages()).observe(msg, entries.length);
      continue;
    }
    if (msg.role !== "user" && msg.role !== "assistant") continue;
    const authored = msg.role === "user" ? inputs.text(row.id) : undefined;
    const text = authored ?? messageText(msg.content, msg.role === "assistant");
    const outcome = msg.stopReason === "aborted" || msg.stopReason === "error" ? msg.stopReason : undefined;
    // 空正文的图片消息仍为实际用户条目；无正文的助手仍参与计量。
    if (msg.role === "user" && authored === undefined && !/\S/.test(text) && !hasNativeUserMedia(msg.content)) continue;
    const { usage, duration } = msg;
    const entryId = typeof row.id === "string" && row.id ? row.id : undefined;
    const entry: ColdTranscriptEntry = {
      outcome, entryId, role: msg.role, text, provider: msg.provider, modelId: msg.model,
      usage: msg.role === "assistant" && usage && Number.isSafeInteger(usage.input) && usage.input >= 0 &&
        Number.isSafeInteger(usage.output) && usage.output >= 0 ? {
          input: usage.input, output: usage.output,
          ...(typeof duration === "number" && Number.isFinite(duration) && duration > 0 && { durationMs: duration }),
          cost: Number.isFinite(usage.cost?.total) ? usage.cost?.total : undefined,
        } : undefined,
      timestamp: typeof row.timestamp === "string" ? row.timestamp : undefined,
    };
    if (msg.role === "user") {
      if (entryId) anchors.set(entryId, entries.length);
      else if (unindexed) entry.legacyTarget = {
        snapshot: snapshot ??= createHash("sha256").update(raw).digest("hex"), messageIndex: row.messageIndex!,
      };
    }
    if (countingGoal && msg.role === "assistant" && coldGoal) {
      coldGoal = { ...coldGoal, turns: coldGoal.turns + 1 };
      if (activeGoalId) {
        const cur = goalHistoryMap.get(activeGoalId);
        if (cur) goalHistoryMap.set(activeGoalId, { ...cur, turns: cur.turns + 1 });
      }
    }
    entries.push(entry);
  }
  jobs?.merge(entries, anchors);
  const sliced = limit && limit > 0 && entries.length > limit ? entries.slice(-limit) : entries;
  const coldGoalHistory = goalHistoryMap.size > 0 ? [...goalHistoryMap.values()].reverse() : undefined;
  const finalColdGoal: GoalModeSnapshot | undefined = coldGoal
    ? { ...coldGoal, ...(coldGoalHistory ? { history: coldGoalHistory } : {}) }
    : coldGoalHistory
      ? { status: "inactive", turns: 0, tokensUsed: 0, history: coldGoalHistory }
      : undefined;
  if (sliced.length > 0 && (coldPlan || coldPrecise || finalColdGoal || coldSchedule)) {
    sliced[sliced.length - 1] = {
      ...sliced[sliced.length - 1],
      ...(coldPlan ? { plan: coldPlan } : {}),
      ...(coldPrecise ? { precise: coldPrecise } : {}),
      ...(finalColdGoal ? { goal: finalColdGoal } : {}),
      ...(coldSchedule ? { schedule: coldSchedule } : {}),
    };
  }
  return sliced;
}
