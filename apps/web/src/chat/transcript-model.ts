/** 只走过新增游标；冷历史与热消息用同一个标识合并。 */
import type { ProjectedMessage, ProjectedSessionEvent, UiEventEnvelope } from "@omp-bot/contracts";
import { applyMessageDelta, applySummary } from "./message-stream.js";
import { applyToolEvent, payload, updateToolArgs } from "./tool-stream.js";
import type {
  MessageRow,
  QueueEvent,
  StatusEvent,
  ToolRow,
  TranscriptRow,
} from "./transcript-types.js";

function messageRow(summary: ProjectedMessage): MessageRow {
  return { key: `message:${summary.messageId}`, kind: "message", summary };
}

// 冷历史和 Worker 投影使用一致的原生工具回执键，禁止按结果文本猜关系。
const toolReceiptPrefix = "toolResult:";

/** 仅处理一个会话的一代快照和其后的有序增量。 */
export class TranscriptModel {
  #history: readonly ProjectedMessage[] | undefined;
  #processed = 0;
  #firstInput: number | undefined;
  #lastInput: number | undefined;
  #cursor = -1;
  #messages = new Map<string, MessageRow>();
  #tools = new Map<string, ToolRow>();
  #coldById = new Map<string, MessageRow>();
  #cold: MessageRow[] = [];
  #live: TranscriptRow[] = [];
  #tail: TranscriptRow[] = [];
  #agentEnded = false;
  #turnEnded = false;
  #orderVersion = 0;

  /** 冷、热合并后的可见行数。 */
  get length(): number {
    return this.#cold.length + this.#tail.length;
  }

  /** 旧行位置只在更换快照或历史页时变化。 */
  get orderVersion(): number {
    return this.#orderVersion;
  }

  /** 常数时间定位一行，不创建整段行数组。 */
  at(index: number): TranscriptRow | undefined {
    return this.#cold[index] ?? this.#tail[index - this.#cold.length];
  }

  /** 历史换页后才按键定位一次阅读位置，流式更新不调用此方法。 */
  indexOf(key: string): number {
    const cold = this.#cold.findIndex((row) => row.key === key);
    if (cold !== -1) return cold;
    const hot = this.#tail.findIndex((row) => row.key === key);
    return hot === -1 ? -1 : this.#cold.length + hot;
  }

  /** 更新历史页与追加事件；返回是否改变了可观察的界面。 */
  sync(
    sessionId: string,
    history: readonly ProjectedMessage[],
    events: readonly UiEventEnvelope[],
  ): boolean {
    if (this.#processed && this.#isNewSnapshot(events)) this.#reset();
    const historyChanged = history !== this.#history;
    if (historyChanged) this.#setHistory(history);
    let changed = historyChanged;
    for (let index = this.#processed; index < events.length; index += 1) {
      const envelope = events[index];
      if (!envelope || envelope.sessionId !== sessionId || envelope.eventCursor <= this.#cursor)
        continue;
      this.#cursor = envelope.eventCursor;
      const { payload } = envelope;
      if (payload.type === "session_event" && payload.event.type !== "queue_update") {
        this.#apply(payload.event, this.#cursor);
        changed = true;
      }
    }
    this.#processed = events.length;
    this.#firstInput = events[0]?.eventCursor;
    this.#lastInput = events.at(-1)?.eventCursor;
    return changed;
  }

  #isNewSnapshot(events: readonly UiEventEnvelope[]): boolean {
    return (
      events.length < this.#processed ||
      events[0]?.eventCursor !== this.#firstInput ||
      events[this.#processed - 1]?.eventCursor !== this.#lastInput
    );
  }

  #reset(): void {
    this.#history = undefined;
    this.#processed = 0;
    this.#cursor = -1;
    this.#messages.clear();
    this.#tools.clear();
    this.#coldById.clear();
    this.#cold = [];
    this.#live = [];
    this.#tail = [];
    this.#agentEnded = false;
    this.#turnEnded = false;
  }

  #setHistory(history: readonly ProjectedMessage[]): void {
    const previous = this.#coldById;
    const ids = new Map<string, MessageRow>();
    const cold: MessageRow[] = [];
    for (const summary of history) {
      const { messageId } = summary;
      if (ids.has(messageId)) continue;
      const tool = this.#receiptTool(summary);
      if (tool) {
        this.#mergeReceipt(tool, summary);
        continue;
      }
      const row = this.#messages.get(messageId) ?? previous.get(messageId) ?? messageRow(summary);
      if (!row.settled || (row.summary.text === undefined && !row.summary.payloadRef)) {
        applySummary(row, summary);
      }
      ids.set(messageId, row);
      cold.push(row);
    }
    this.#history = history;
    this.#cold = cold;
    this.#coldById = ids;
    this.#tail = this.#live.filter(
      (row) =>
        row.kind !== "message" ||
        (!ids.has(row.summary.messageId) && !this.#receiptTool(row.summary)),
    );
    this.#orderVersion += 1;
  }

  #message(messageId: string, role: string): MessageRow {
    const existing = this.#messages.get(messageId);
    if (existing) return existing;
    const cold = this.#coldById.get(messageId);
    const row = cold ?? messageRow({ messageId, role });
    this.#messages.set(messageId, row);
    this.#live.push(row);
    if (!cold) this.#tail.push(row);
    return row;
  }

  #receiptTool(summary: ProjectedMessage): ToolRow | undefined {
    if (summary.role !== "toolResult" || !summary.messageId.startsWith(toolReceiptPrefix)) return;
    return this.#tools.get(summary.messageId.slice(toolReceiptPrefix.length));
  }

  #mergeReceipt(tool: ToolRow, summary: ProjectedMessage): MessageRow {
    tool.receipt ??= messageRow(summary);
    const row = tool.receipt;
    if (!row.summary.payloadRef || summary.payloadRef) applySummary(row, summary);
    return row;
  }

  #summarize(summary?: ProjectedMessage, terminal = true): MessageRow | undefined {
    if (!summary) return;
    const tool = this.#receiptTool(summary);
    const row = tool
      ? this.#mergeReceipt(tool, summary)
      : this.#message(summary.messageId, summary.role);
    if (!tool) applySummary(row, summary);
    if (terminal) row.settled = true;
    return row;
  }

  #tool(toolCallId: string, toolName: string): ToolRow {
    const existing = this.#tools.get(toolCallId);
    if (existing) return existing;
    const row: ToolRow = { key: `tool:${toolCallId}`, kind: "tool", name: toolName };
    this.#tools.set(toolCallId, row);
    this.#append(row);
    const receiptId = `${toolReceiptPrefix}${toolCallId}`;
    const existingReceipt = this.#messages.get(receiptId) ?? this.#coldById.get(receiptId);
    if (existingReceipt?.summary.role === "toolResult") {
      row.receipt = existingReceipt;
      if (this.#history) this.#setHistory(this.#history);
    }
    return row;
  }

  #append(row: TranscriptRow): void {
    this.#live.push(row);
    this.#tail.push(row);
  }

  #status(event: StatusEvent, cursor: number): void {
    this.#append({ key: `event:${cursor}`, kind: "status", event });
  }

  #apply(event: Exclude<ProjectedSessionEvent, QueueEvent>, cursor: number): void {
    switch (event.type) {
      case "message_start": {
        const row = this.#summarize(event.message, false);
        if (row) row.started = true;
        if (event.payloadRef || !row) this.#status(event, cursor);
        return;
      }
      case "message_update": {
        const delta = event.assistantMessageEvent;
        applyMessageDelta(this.#message(event.messageId, "assistant"), delta);
        if (delta.type === "toolcall_end") {
          const { id, name, arguments: args, payloadRef } = delta.toolCall;
          const tool = this.#tool(id, name);
          if (!tool.started && !tool.settled) updateToolArgs(tool, payload(args, payloadRef));
        }
        return;
      }
      case "message_end": {
        const row = this.#summarize(event.message);
        if (row) row.ended = true;
        if (event.payloadRef || !row) this.#status(event, cursor);
        return;
      }
      case "tool_execution_start":
      case "tool_execution_update":
      case "tool_stream_update":
      case "tool_execution_end":
        applyToolEvent(this.#tool(event.toolCallId, event.toolName), event, cursor);
        return;
      case "agent_start":
        this.#agentEnded = false;
        for (const id of event.resumedToolCallIds ?? []) {
          const tool = this.#tools.get(id);
          if (tool) tool.resumed = true;
        }
        break;
      case "turn_start":
        this.#turnEnded = false;
        break;
      case "turn_end":
        this.#summarize(event.message);
        for (const result of event.toolResults ?? []) this.#summarize(result);
        if (this.#turnEnded && !event.payloadRef) return;
        this.#turnEnded = true;
        break;
      case "agent_end":
        for (const summary of event.messages ?? []) this.#summarize(summary);
        if (this.#agentEnded && !event.messagesRef) return;
        this.#agentEnded = true;
        break;
      case "agent_pause":
        for (const summary of event.messages ?? []) this.#summarize(summary);
        break;
    }
    this.#status(event, cursor);
  }
}
