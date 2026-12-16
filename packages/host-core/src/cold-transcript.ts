/** 把活动父链投影为桌面可回看内容；正文检索不解析回看工具、图片或作业。 */
import { createHash } from "node:crypto";
import { DESKTOP_JOB, DESKTOP_TURN, type RecordedTurn } from "@omp-bot/protocol";
import { RecordedImages } from "./recorded-images.ts";
import { RecordedJobs } from "./recorded-jobs.ts";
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

/** 助手分块与实时增量一样直接相连；用户的独立内容项按行分隔。 */
function messageText(content: unknown, assistant: boolean): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (item?.type === "text" && typeof item.text === "string") parts.push(item.text);
    // 只有 SDK 明示面向用户的叙述属于正文，摘要、模型思考和签名都不进入冷历史。
    else if (assistant && item?.type === "thinking" && item.narration === true && typeof item.thinking === "string") {
      parts.push(item.thinking);
    }
  }
  return parts.join(assistant ? "" : "\n");
}

/** 正文搜索和无独立标题时的首问，都从同一条活动路径取值。 */
export function readTranscriptText(raw: string, mode: "plainText" | "firstQuestion" = "plainText"): string {
  const lines: string[] | undefined = mode === "plainText" ? [] : undefined;
  for (const row of readSessionPath(raw).rows) {
    if (row.type !== "message" || !row.message || typeof row.message !== "object") continue;
    const msg = row.message as Message;
    if (msg.role !== "user" && (!lines || msg.role !== "assistant")) continue;
    const text = messageText(msg.content, msg.role === "assistant");
    if (!/\S/.test(text)) continue;
    if (!lines) return text.trimStart().split("\n", 1)[0].trimEnd().slice(0, 80);
    lines.push(text);
  }
  return lines?.join("\n") ?? "";
}

/** 按活动路径绑定用户定位、回看快照及终态，最后才截取所需消息。 */
export function projectTranscript(raw: string, limit?: number): ColdTranscriptEntry[] {
  const { rows, unindexed } = readSessionPath(raw);
  const entries: ColdTranscriptEntry[] = [];
  const anchors = new Map<string, number>();
  let jobs: RecordedJobs | undefined;
  let images: RecordedImages | undefined;
  let snapshot: string | undefined;
  for (const row of rows) {
    if (row.type === "custom" && row.customType === DESKTOP_JOB) {
      (jobs ??= new RecordedJobs()).observe(row.data);
      continue;
    }
    if (row.type === "custom" && row.customType === DESKTOP_TURN) {
      const record = row.data as RecordedTurn | undefined;
      if (!record?.anchorId || !Array.isArray(record.activities)) continue;
      const first = anchors.get(record.anchorId);
      if (first === undefined) continue;
      images?.restore(record, first);
      const anchor = entries[first];
      anchor.recording = record;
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
    const text = messageText(msg.content, msg.role === "assistant");
    const outcome = msg.stopReason === "aborted" || msg.stopReason === "error" ? msg.stopReason : undefined;
    // 无正文的助手消息仍参与计量；缺失时不能高估生成速度。
    if (msg.role === "user" && !/\S/.test(text)) continue;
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
    entries.push(entry);
  }
  jobs?.merge(entries, anchors);
  return limit && limit > 0 && entries.length > limit ? entries.slice(-limit) : entries;
}
