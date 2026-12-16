/** 桌面回看信息作为 SDK 自定义条目附在本轮之后，不进入模型消息，也不另开 JSONL 写者。 */
import { SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import {
  DESKTOP_TURN, type EventBody, type MessageEndPayload, type RecordedTurn, type SessionInitParams,
  type SessionPromptParams, type TurnSettlement, type UiRequestBody, type UiResponseBody,
} from "@omp-bot/protocol";
import { contextSnapshot } from "./context-snapshot.ts";
import type { ReadContextPreview } from "./context-preview.ts";
import { redactSdkText } from "./session-events.ts";

/** 收集已脱敏的终态事件。正文以 SDK 消息为准，活动用正文和插话的个数定位。 */
export class DesktopRecording {
  private readonly activities: RecordedTurn["activities"] = [];
  private readonly first: number;
  private seenUser = false;
  private after = 0;
  private ended?: number;

  constructor(private readonly session: AgentSession, private readonly started: number,
    private readonly permission: SessionPromptParams["permission"], private readonly selection: RecordedTurn["selection"]) {
    this.first = session.sessionManager.getEntriesView().length;
  }

  /** 推理、增量和 UI 请求本身不持久化；只保留可回看的边界。 */
  public observe(event: EventBody): void {
    switch (event.type) {
      case "message_end": {
        const message = event.payload as MessageEndPayload;
        if (event.role === "user" && !this.seenUser) this.seenUser = true;
        else if (message.text?.trim()) this.after++;
        break;
      }
      case "tool_start":
      case "tool_end":
        this.activities.push({ after: this.after, at: Date.now(), event });
        break;
      case "agent_end":
        this.ended = Date.now();
        break;
    }
  }

  /** 仅消费回答回显，永不持久化原始表单值或权限令牌。 */
  public answered(request: UiRequestBody, response: UiResponseBody): void {
    if (request.fireAndForget || request.meta?.secret) return;
    const rows = response.receipt ?? (response.cancelled ? request.meta?.questions?.map(q => ({
      title: q.title, text: "未作答", operation: undefined,
    })) : undefined);
    if (!rows?.length) return;
    const clean = (s: string) => redactSdkText(s, this.session);
    this.activities.push({ after: this.after, at: Date.now(), rows: rows.map(row => ({
      title: clean(row.title), text: clean(row.text), operation: row.operation === undefined ? undefined : clean(row.operation),
    })) });
  }

  /** SDK 写完原始消息后再落回看条目。预览只与结算事件一起交给进程内调用方。 */
  public async finish(stopped: boolean): Promise<{
    /** 可向桌面发送的结算事件。 */ event: EventBody;
    /** 只在内核内持有的预览读取函数。 */ preview?: ReadContextPreview;
  } | undefined> {
    if (this.ended === undefined) return;
    const manager = this.session.sessionManager;
    const entries = manager.getEntriesView();
    let anchorId: string | undefined;
    for (let i = this.first; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.type === "message" && entry.message.role === "user") {
        anchorId = entry.id;
        break;
      }
    }
    if (!anchorId) return { event: { type: "agent_end" } };
    const sampled = contextSnapshot(this.session, anchorId);
    const settlement: TurnSettlement = {
      anchorId, started: this.started, ended: this.ended, context: sampled?.context,
    };
    manager.appendCustomEntry(DESKTOP_TURN, {
      ...settlement, permission: this.permission, selection: this.selection, activities: this.activities, stopped: stopped || undefined,
    } satisfies RecordedTurn);
    await manager.flush();
    return { event: { type: "agent_end", settlement }, preview: sampled?.preview };
  }
}

/** 只取截止点所在的祖先链；整轮取桌面结算条目，旧历史直接以助手消息为截止点。 */
export async function branchSession(fork: NonNullable<SessionInitParams["fork"]>, cwd: string, dir: string) {
  const manager = await SessionManager.open(fork.sourcePath, dir, undefined, { throwIfMissing: true, suppressBreadcrumb: true });
  const anchor = manager.getEntry(fork.anchorId);
  if (anchor?.type !== "message") throw new Error("无法定位分支来源消息");
  const entries = manager.getEntriesView();
  const marker = entries.find(e => e.type === "custom" && e.customType === DESKTOP_TURN &&
    (e.data as RecordedTurn).anchorId === fork.anchorId);
  let leaf = marker?.id ?? anchor.id;
  let partial: RecordedTurn | undefined;
  if (fork.answerIndex !== undefined) {
    if (marker?.type !== "custom") throw new Error("无法定位分支问答记录");
    const record = marker.data as RecordedTurn;
    let index = 0;
    const cut = record.activities.findIndex(a => a.rows && a.rows[0]?.operation === undefined && index++ === fork.answerIndex);
    if (cut < 0) throw new Error("无法定位所选问答");
    // Ask 的真实工具返回值（含表单字段而非显示标签）才是模型继承的内容。
    const activities = record.activities.slice(0, cut + 1);
    const call = activities.findLast(a => a.event?.type === "tool_start" && a.event.toolName === "ask")?.event;
    if (!call) throw new Error("没有可继承的问答调用");
    const start = entries.indexOf(anchor);
    const result = entries.findIndex((e, i) => i > start && e.type === "message" && e.message.role === "toolResult" &&
      e.message.toolCallId === call.toolCallId);
    if (result < 0 || result >= entries.indexOf(marker)) throw new Error("没有可继承的问答结果");
    leaf = entries[result].id;
    const end = record.activities.find(a => a.event?.type === "tool_end" && a.event.toolCallId === call.toolCallId);
    if (end && !activities.includes(end)) activities.push(end);
    partial = { anchorId: record.anchorId, started: record.started, ended: record.ended, activities };
  } else if (!marker && anchor.message.role !== "assistant") {
    throw new Error("分支来源尚未完成结算");
  }
  if (manager.getCwd() !== cwd) manager.setCwdWithoutRelocation(cwd);
  if (!manager.createBranchedSession(leaf, { trigger: "fork" })) throw new Error("无法创建独立分支文件");
  if (partial) manager.appendCustomEntry(DESKTOP_TURN, partial);
  await manager.setSessionName(fork.title, "user");
  await manager.flush();
  return manager;
}
