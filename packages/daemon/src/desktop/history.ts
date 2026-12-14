/** 冷读只使用已登记原生日志；缓存展示摘要，禁止向界面返回配置、原始请求或模型元数据。 */
import { statSync } from "node:fs";
import {
  type DesktopHistory,
  type DesktopSession,
  type DesktopSnapshot,
  isRecord,
  type ProjectedMessage,
  type UiEventEnvelope,
  type WorkbenchUsage,
} from "@omp-bot/contracts";
import type { ControlPlane } from "../control.js";
import type { SessionRow } from "../store.js";
import { scanNative } from "../store-jsonl.js";
import type { NativeHistoryEntry } from "../store-native-types.js";
import { HistoryPage } from "./history-page.js";

function visibleText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (!isRecord(item)) continue;
    if (item.type === "text" && typeof item.text === "string") parts.push(item.text);
    if (item.type === "toolCall" && typeof item.name === "string")
      parts.push(`调用工具 ${item.name}`);
  }
  return parts.join("");
}

function project(
  entry: NativeHistoryEntry,
  counts: Map<string, number>,
  skip: boolean,
): ProjectedMessage | undefined {
  const msg = entry.record.message;
  if (entry.type !== "message" || !isRecord(msg)) return;
  const { role, timestamp, toolCallId } = msg;
  if (role !== "user" && role !== "assistant" && role !== "toolResult") return;
  let key = entry.id;
  if (role === "toolResult" && typeof toolCallId === "string") key = `toolResult:${toolCallId}`;
  else if (typeof timestamp === "number" && Number.isFinite(timestamp))
    key = `${role}:${timestamp}`;
  const index = counts.get(key) ?? 0;
  counts.set(key, index + 1);
  if (skip) return;
  const text = visibleText(msg.content);
  if (!text) return;
  return { messageId: index ? `${key}:${index}` : key, role, text };
}

interface Preview {
  /** 首条用户消息或原生标题。 */
  title: string;
  /** 最后确认的活跃时间。 */
  updatedAt: number;
  /** 原生进程实际报告的最近用量。 */
  usage?: WorkbenchUsage;
}

/** 只保留每会话一个轻量摘要。消息页按需读取，不启动或恢复执行器。 */
export class DesktopHistoryIndex {
  readonly #previews = new Map<string, Preview>();
  readonly #live = new Map<string, Pick<DesktopSnapshot, "queue" | "pause">>();
  /** 队列和暂停随租约而非单个渲染器存活，不从 running 布尔值推断。 */
  live(id: string) {
    return this.#live.get(id);
  }
  /** 已物化的会话首次访问时读取，故障会话仍留在侧栏供用户定位。 */
  #preview(row: SessionRow): Preview {
    const saved = this.#previews.get(row.sessionId);
    if (saved) return saved;
    const data: Preview = { title: "", updatedAt: row.sessionFile ? 0 : Date.now() };
    if (row.sessionFile) {
      try {
        data.updatedAt = statSync(row.sessionFile).mtimeMs;
        const header = scanNative(row.sessionFile, row, (entry) => {
          if (data.title || entry.type !== "message") return;
          const msg = entry.record.message;
          if (isRecord(msg) && msg.role === "user")
            data.title = visibleText(msg.content).trim().slice(0, 52);
        });
        if (header.title?.trim()) data.title = header.title.trim().slice(0, 100);
      } catch {
        /* 恢复已将不兼容日志隔离；这里不臆造标题。 */
      }
    }
    this.#previews.set(row.sessionId, data);
    return data;
  }
  /** 只从已投影的可信事件更新标题和用量，断线不重写历史。 */
  observe({ sessionId, emittedAt, payload }: UiEventEnvelope) {
    if (payload.type === "worker_state" && payload.snapshot.exitConfirmed)
      this.#live.delete(sessionId);
    if (payload.type !== "session_event") return;
    const { event } = payload;
    if (event.type === "queue_update") {
      this.#live.set(sessionId, { ...this.live(sessionId), queue: event });
    } else if (event.type === "agent_pause") {
      this.#live.set(sessionId, { ...this.live(sessionId), pause: event });
    } else if (event.type === "agent_start" || event.type === "agent_end") {
      const queue = this.live(sessionId)?.queue;
      if (queue) this.#live.set(sessionId, { queue });
      else this.#live.delete(sessionId);
    }
    const preview = this.#previews.get(sessionId);
    if (!preview) return;
    if (event.type === "message_end" && event.message?.role === "user" && !preview.title)
      preview.title = (event.message.text ?? event.message.payloadRef?.previewText ?? "")
        .trim()
        .slice(0, 52);
    if (event.type === "agent_end" && event.sessionUsage) {
      const usage = { ...event.sessionUsage } as WorkbenchUsage;
      for (const name of [
        "input",
        "output",
        "cacheRead",
        "cacheWrite",
        "subagentCostUsd",
        "advisorCostUsd",
      ] as const) {
        const value = event.telemetry?.[name];
        if (typeof value === "number" && value >= 0) Object.assign(usage, { [name]: value });
      }
      preview.usage = usage;
    }
    if (event.type === "message_end" || event.type === "agent_end")
      preview.updatedAt = Date.parse(emittedAt);
  }
  /** 不将写者 PID、原生日志和私有路径透传给页面。 */
  summary(plane: ControlPlane, row: SessionRow): DesktopSession {
    const { sessionId, cwd, modelId } = row;
    const { title, updatedAt } = this.#preview(row);
    const { pendingUiRequests, pendingOutcomeUnknown } = plane.snapshot(sessionId);
    return {
      sessionId,
      cwd,
      modelId,
      title: title || `新会话 ${sessionId.slice(0, 6)}`,
      updatedAt,
      ...plane.activity(sessionId),
      pendingCount: pendingUiRequests.length,
      unknownCount: pendingOutcomeUnknown.length,
    };
  }
  /** 水位取样到页面构造均为同步，分页时同一毫秒的消息重号从头计算。 */
  page(row: SessionRow, after?: string): DesktopHistory {
    const counts = new Map<string, number>();
    const page = new HistoryPage(row.sessionId, after);
    if (row.sessionFile)
      scanNative(row.sessionFile, row, (entry) => {
        if (page.full) return;
        const message = project(entry, counts, page.advance());
        if (message) page.add(message);
      });
    const { usage } = this.#preview(row);
    return {
      messages: page.messages,
      next: page.next,
      latestCursor: row.cursor,
      ...(usage ? { usage } : {}),
    };
  }
}
