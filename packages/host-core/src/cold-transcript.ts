/** 把活动父链投影为桌面可回看内容；正文检索不解析回看工具、图片或作业。 */
import { createHash } from "node:crypto";
import {
  DESKTOP_JOB, DESKTOP_LOCAL_SHELL, DESKTOP_SUBAGENT, DESKTOP_TURN, DESKTOP_TURN_DIFF, projectAdvisorNotes,
  GoalBranchHistory, type LocalShellFact, type PlanModeSnapshot, type PreciseModeSnapshot,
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

/** 按活动路径绑定用户定位、回看快照及终态，最后才截取所需消息。 */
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
  const goals = new GoalBranchHistory();
  const coldSchedule = parseLatestSchedules(raw);
  for (const row of rows) {
    if (row.type === "mode_change") {
      goals.modeChanged(row.mode, row.data);
      const data = row.data as Record<string, unknown> | undefined;
      coldPrecise = row.mode === "precise" ? { enabled: true } : undefined;
      if (row.mode === "plan" || row.mode === "plan_paused") {
        coldPlan = { status: "planning", ...(typeof data?.planFilePath === "string" && { planFilePath: data.planFilePath }) };
      } else {
        const approved = row.mode === "none" && typeof data?.approvedPlanFilePath === "string" && data.approvedPlanFilePath;
        coldPlan = approved ? { status: "inactive", approvedPlanFilePath: approved } : undefined;
      }
      continue;
    }
    if (row.type === "custom" && row.customType === "goal-completed") {
      goals.completed(row.data);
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
    if (msg.role === "assistant") goals.assistant();
    entries.push(entry);
  }
  jobs?.merge(entries, anchors);
  const sliced = limit && limit > 0 && entries.length > limit ? entries.slice(-limit) : entries;
  const finalColdGoal = goals.snapshot();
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
