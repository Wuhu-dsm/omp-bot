/** 桌面回看信息作为 SDK 自定义条目附在本轮之后，不进入模型消息，也不另开 JSONL 写者。 */
import { SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { realpath, stat } from "node:fs/promises";
import { InternalUrlRouter } from "@oh-my-pi/pi-coding-agent/internal-urls/router";
import type { SessionEntry } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import { generateId } from "@oh-my-pi/pi-coding-agent/session/session-migrations";
import {
  DESKTOP_TURN, protocolReference, recordReferences, type EventBody, type MessageEndPayload, type RecordedTurn,
  type SessionCloneBranchParams, type SessionCloneBranchResult, type SessionInitParams,
  type SessionPromptParams, type TurnSettlement, type UiRequestBody, type UiResponseBody, type InputReceipt,
} from "@omp-bot/protocol";
import { contextSnapshot } from "./context-snapshot.ts";
import type { ReadContextPreview } from "./context-preview.ts";
import { redactSdkText, textContent } from "./session-events.ts";
import { agentSnapshot, type JobHistory } from "./job-history.ts";
import { isDurableSubagentStream } from "./subagent-evidence.ts";
import type { TurnDiffTracker } from "./turn-diff-tracker.ts";
import { projectPositionedUser, type NativeUser } from "./positioned-user-input.ts";

/** 只定位 SDK 明确允许链接的本机资源；缺失引用不能使本轮结算失败。 */
async function linkedFiles(session: AgentSession, refs: Set<string>): Promise<TurnSettlement["linkedFiles"]> {
  const router = InternalUrlRouter.instance();
  const files: NonNullable<TurnSettlement["linkedFiles"]> = [];
  for (const uri of refs) {
    const ref = protocolReference(uri);
    if (!ref || ref.scheme === "local" || !router.spec(ref.scheme)?.linkable) continue;
    try {
      const target = await router.locate(uri, {
        cwd: session.sessionManager.getCwd(), sessionId: session.sessionId, sessionFile: session.sessionFile,
        sessionStorage: session.sessionManager.getStorage(), settings: session.settings,
        skills: session.skills, containSkillPaths: true,
      });
      if (!target || /^[\\/]{2}/.test(target)) continue;
      const path = await realpath(target);
      if ((await stat(path)).isFile() && redactSdkText(path, session) === path) files.push({ uri, path });
    } catch {
      // 未加载的技能、失效的代理输出等继续按正文显示。
    }
  }
  return files.length ? files : undefined;
}

/** 收集已脱敏的终态事件。正文以 SDK 消息为准，活动用正文和插话的个数定位。 */
export class DesktopRecording {
  private readonly activities: RecordedTurn["activities"] = [];
  private references?: Set<string>;
  private seenUsers = 0;
  private pending?: InputReceipt[];
  private queued?: WeakMap<NativeUser, InputReceipt[]>;
  private attachments?: Map<number, Omit<NonNullable<TurnSettlement["inputs"]>[number], "entryId">>;
  private after = 0;
  private ended?: number;
  private readonly previousLeaf: string | null;
  private readonly cursor: number;

  constructor(private readonly session: AgentSession, private readonly started: number,
    private readonly permission: SessionPromptParams["permission"], private readonly selection: RecordedTurn["selection"],
    private turnId?: string) {
    const manager = session.sessionManager;
    this.previousLeaf = manager.getLeafId();
    this.cursor = manager.getEntriesView().length;
  }

  /** 结算一经挂上父链，后续事实只能独立追记。 */
  public owns(turnId: string): boolean { return turnId === this.turnId; }

  /** 直发票据由首个用户事件认领，队列票据由 SDK 提供的消息身份认领。 */
  public submit(items?: InputReceipt[], queued = false) {
    if (!items?.length) return;
    if (!queued) this.pending = items;
    let user: NativeUser | undefined;
    return {
      queued: (messages: readonly AgentMessage[]) => {
        user = messages.find((message): message is NativeUser => message.role === "user");
        if (user) (this.queued ??= new WeakMap()).set(user, items);
      },
      cancel: () => {
        if (user) this.queued?.delete(user);
        else if (this.pending === items) this.pending = undefined;
      },
    };
  }

  /** 以 SDK 实际交付顺序确认本机回执，但投影只返回作者正文与图片位置。 */
  public projectUser(user: NativeUser): MessageEndPayload | undefined {
    const items = this.queued?.get(user) ?? (this.seenUsers === 0 ? this.pending : undefined);
    if (!items) return;
    if (this.pending === items) this.pending = undefined;
    this.queued?.delete(user);
    const projected = projectPositionedUser(user, items, text => redactSdkText(text, this.session));
    const confirmed = projected?.payload.positionedInputs;
    let cursor = 0;
    const updated = items.some(item => item.offset !== undefined) ? items.map(item => {
      if (item.offset === undefined) return item;
      const { offset: _offset, ...legacy } = item;
      return confirmed?.[cursor++] ?? legacy;
    }) : items;
    const displayText = projected && projected.payload.text !== projected.nativeText ? projected.payload.text : undefined;
    (this.attachments ??= new Map()).set(this.seenUsers, { items: updated, ...(displayText !== undefined && { displayText }) });
    return projected?.payload;
  }

  /** 推理、增量和 UI 请求本身不持久化；只保留可回看的边界。 */
  public observe(event: EventBody): void {
    switch (event.type) {
      case "message_end": {
        const message = event.payload as MessageEndPayload;
        if (event.role === "user") {
          if (this.seenUsers++ > 0 && (message.text?.trim() || message.positionedInputs?.length)) this.after++;
        } else if (message.text?.trim()) {
          this.after++;
          if (event.role === "assistant" && /(?:skill|rule|agent|memory|omp|history):\/\//i.test(message.text)) {
            recordReferences(message.text, this.references ??= new Set());
          }
        }
        break;
      }
      case "subagent": {
        const fact = event.subagent;
        if (fact && this.owns(fact.turnId)) {
          if (fact.kind === "stream" && (!fact.stream || !isDurableSubagentStream(fact.stream))) break;
          this.activities.push({
            after: this.after, at: fact.at, event: { type: "subagent", subagent: agentSnapshot(fact) },
          });
        }
        break;
      }
      case "tool_start":
      case "tool_end":
      case "compaction":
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
    const origin = request.meta?.subagent;
    if (origin && !this.owns(origin.turnId)) return;
    this.activities.push({ after: this.after, at: Date.now(),
      subagent: origin && { agentId: origin.agentId, turnId: origin.turnId, name: clean(origin.name) },
      toolCallId: request.meta?.toolCallId,
      rows: rows.map(row => ({
        title: clean(row.title), text: clean(row.text), operation: row.operation === undefined ? undefined : clean(row.operation),
      })),
    });
  }

  /** 先持久化再发结算；只有内核持有预览，历史条目只保存统计。 */
  public async finish(stopped: boolean, history: JobHistory, diffs?: TurnDiffTracker): Promise<{
    /** 可向桌面发送的结算事件。 */ event: EventBody;
    /** 只在内核内持有的预览读取函数。 */ preview?: ReadContextPreview;
  } | undefined> {
    if (this.ended === undefined) return;
    const manager = this.session.sessionManager;
    const branch = manager.getBranchView();
    const boundary = this.previousLeaf === null ? 0 : branch.findIndex(e => e.id === this.previousLeaf) + 1;
    // SDK 工具切树时，不能误把换入的已有祖先当成本轮新输入。
    const written = boundary === 0 && this.cursor > 0
      ? new Set(manager.getEntriesView().slice(this.cursor).map(e => e.id)) : undefined;
    const userEntryIds = userIds(branch, boundary, branch.length, written);
    const anchorId = userEntryIds[0];
    if (!anchorId) return { event: { type: "agent_end" } };
    const sampled = contextSnapshot(this.session, anchorId);
    const settlement: TurnSettlement = {
      anchorId, userEntryIds, started: this.started, ended: this.ended, context: sampled?.context,
    };
    if (this.attachments?.size) {
      for (const [index, input] of this.attachments) {
        const entryId = userEntryIds[index];
        if (entryId) (settlement.inputs ??= []).push({ entryId, ...input });
      }
    }
    if (this.references) settlement.linkedFiles = await linkedFiles(this.session, this.references);
    const jobs = history.settle();
    const turnId = this.turnId;
    const turnDiff = turnId ? await diffs?.sampleTurn(turnId, anchorId) : undefined;
    if (turnDiff) settlement.turnDiff = turnDiff;
    const settlementId = manager.appendCustomEntry(DESKTOP_TURN, {
      ...settlement, turnId, permission: this.permission, selection: this.selection, activities: this.activities,
      stopped: stopped || undefined, jobs: jobs?.[0]?.anchorId === anchorId ? jobs : undefined,
    } satisfies RecordedTurn);
    if (turnId) diffs?.bindSettlement(turnId, anchorId, turnDiff);
    this.turnId = undefined;
    await manager.flush();
    return { event: { type: "agent_end", settlement: { ...settlement, settlementId } }, preview: sampled?.preview };
  }
}

/** 用户条目以 SDK 实际的活动路径及写入顺序为准，不匹配文案或时间。 */
function userIds(entries: readonly SessionEntry[], start: number, end: number, written?: ReadonlySet<string>): string[] {
  const ids: string[] = [];
  for (let i = start; i < end; i++) {
    const entry = entries[i];
    if (entry.type === "message" && entry.message.role === "user" && (!written || written.has(entry.id))) ids.push(entry.id);
  }
  return ids;
}

function desktopTurn(entry: SessionEntry | undefined): RecordedTurn | undefined {
  if (entry?.type !== "custom" || entry.customType !== DESKTOP_TURN) return;
  const record = entry.data as RecordedTurn | undefined;
  if (record?.anchorId && Array.isArray(record.activities)) return record;
}

/** 导航前取得待裁剪结算；这里只查目标所处的当前路径，不读取兄弟分支。 */
export function insertionRecord(branch: readonly SessionEntry[], targetIndex: number): RecordedTurn | undefined {
  for (let i = targetIndex + 1; i < branch.length; i++) {
    const record = desktopTurn(branch[i]);
    if (!record) continue;
    const anchor = branch.findIndex(entry => entry.id === record.anchorId);
    if (anchor === targetIndex) return;
    if (anchor >= 0 && anchor < targetIndex) return record;
  }
}

/** 在目标用户条目之后的桌面结算中查找该条目的已核实附件回执。 */
export function entryInputs(branch: readonly SessionEntry[], targetIndex: number, targetId: string): InputReceipt[] | undefined {
  for (let i = targetIndex + 1; i < branch.length; i++) {
    const record = desktopTurn(branch[i]);
    if (!record?.inputs?.length) continue;
    const hit = record.inputs.find(item => item.entryId === targetId);
    if (hit?.items.length) return hit.items;
  }
}

/** 仅写入 SDK 导航后仍存在的半轮边界，不继承被截轮的状态、计费或作业。 */
export function retainInsertionPrefix(manager: SessionManager, record: RecordedTurn, oldLeaf: string): string | undefined {
  const branch = manager.getBranchView();
  const anchor = branch.findIndex(entry => entry.id === record.anchorId);
  if (anchor < 0) return;
  const toolResults = new Set<string>();
  const positioned = new Set(record.inputs?.filter(input => input.items.some(item => item.offset !== undefined)).map(input => input.entryId));
  let visible = 0;
  for (let i = anchor + 1; i < branch.length; i++) {
    const entry = branch[i];
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role === "toolResult") toolResults.add(message.toolCallId);
    else if ((message.role === "user" || message.role === "assistant") &&
        (textContent(message.content)?.trim() || (message.role === "user" && positioned.has(entry.id)))) visible++;
  }
  const open = new Set<string>();
  let retainedOpen = 0;
  const activities: RecordedTurn["activities"] = [];
  for (const activity of record.activities) {
    const event = activity.event;
    const toolId = event?.subagent?.toolCallId ?? event?.parentToolCallId ?? event?.toolCallId;
    const retainedTool = toolId !== undefined && toolResults.has(toolId);
    if (event?.type === "tool_start" && !event.parentToolCallId && toolId && !open.has(toolId)) {
      open.add(toolId);
      if (retainedTool) retainedOpen++;
    }
    if (event?.type === "tool_end" && !event.parentToolCallId && toolId && open.delete(toolId) && retainedTool) retainedOpen--;
    if (retainedTool) activities.push(activity.after <= visible ? activity : { ...activity, after: visible });
    else if (activity.rows && activity.after <= visible && (!open.size || retainedOpen)) activities.push(activity);
  }
  const id = generateId({ has: candidate => manager.getEntry(candidate) !== undefined });
  const userEntryIds = userIds(branch, anchor, branch.length);
  // 先作为离支条目写入。即使在新用户落盘前断线，半轮记录本身也不会切换冷读叶。
  manager.ingestReplicatedEntry({
    id, type: "custom", customType: DESKTOP_TURN, parentId: manager.getLeafId(),
    activeLeafId: oldLeaf, timestamp: new Date().toISOString(),
    data: { anchorId: record.anchorId, userEntryIds,
      inputs: record.inputs?.filter(input => userEntryIds.includes(input.entryId)),
      started: record.started, ended: record.started, activities, partial: true } satisfies RecordedTurn,
  });
  manager.branch(id);
  return id;
}

/** 在活跃会话运行期间无损克隆分支：不改原会话叶节点、写者锁与流式状态。 */
export async function cloneLiveBranch(
  session: AgentSession,
  params: SessionCloneBranchParams,
): Promise<SessionCloneBranchResult> {
  const title = params.title.trim() || "分支会话";
  const { leaf, partial } = forkPoint(session.sessionManager, { ...params, sourcePath: session.sessionFile ?? "" });
  const clone = session.sessionManager.cloneCurrentSession({ persist: true });
  let branched = false;
  try {
    const sessionPath = clone.createBranchedSession(leaf, { trigger: "fork" });
    if (!sessionPath) throw new Error("无法创建独立分支文件");
    branched = true;
    if (partial) clone.appendCustomEntry(DESKTOP_TURN, partial);
    await clone.setSessionName(title, "user");
    await clone.flush();
    return { sessionId: clone.getSessionId(), sessionPath, title };
  } finally {
    if (branched) await clone.close();
  }
}

/** 只取截止点所在的祖先链；整轮取桌面结算条目，旧历史直接以助手消息为截止点。 */
export async function branchSession(fork: NonNullable<SessionInitParams["fork"]>, cwd: string, dir: string) {
  const manager = await SessionManager.open(fork.sourcePath, dir, undefined, { throwIfMissing: true, suppressBreadcrumb: true });
  try {
    const { leaf, partial } = forkPoint(manager, fork);
    if (manager.getCwd() !== cwd) manager.setCwdWithoutRelocation(cwd);
    if (!manager.createBranchedSession(leaf, { trigger: "fork" })) throw new Error("无法创建独立分支文件");
    if (partial) manager.appendCustomEntry(DESKTOP_TURN, partial);
    await manager.setSessionName(fork.title, "user");
    await manager.flush();
    return manager;
  } catch (error) {
    await manager.close();
    throw error;
  }
}

function forkPoint(manager: SessionManager, fork: NonNullable<SessionInitParams["fork"]>) {
  const anchor = manager.getEntry(fork.anchorId);
  if (anchor?.type !== "message") throw new Error("无法定位分支来源消息");
  const marker = fork.settlementId === undefined
    ? manager.getBranchView().findLast(entry => desktopTurn(entry)?.anchorId === fork.anchorId)
    : manager.getEntry(fork.settlementId);
  const record = desktopTurn(marker);
  const entries = marker && manager.getBranch(marker.id);
  const anchorIndex = entries?.indexOf(anchor) ?? -1;
  if ((marker && (record?.anchorId !== fork.anchorId || anchorIndex < 0)) || (!marker && fork.settlementId !== undefined)) {
    throw new Error("无法定位分支结算记录");
  }
  let leaf = marker?.id ?? anchor.id;
  let partial: RecordedTurn | undefined;
  if (fork.answerIndex !== undefined) {
    if (!record || !entries) throw new Error("无法定位分支问答记录");
    let index = 0;
    const cut = record.activities.findIndex(a => a.rows && a.rows[0]?.operation === undefined && index++ === fork.answerIndex);
    if (cut < 0) throw new Error("无法定位所选问答");
    // Ask 的真实工具返回值（含表单字段而非显示标签）才是模型继承的内容。
    const activities = record.activities.slice(0, cut + 1);
    const call = activities.findLast(a => a.event?.type === "tool_start" && a.event.toolName === "ask")?.event;
    if (!call) throw new Error("没有可继承的问答调用");
    const result = entries.findIndex((e, i) => i > anchorIndex && e.type === "message" && e.message.role === "toolResult" &&
      e.message.toolCallId === call.toolCallId);
    if (result < 0) throw new Error("没有可继承的问答结果");
    leaf = entries[result].id;
    const end = record.activities.find(a => a.event?.type === "tool_end" && a.event.toolCallId === call.toolCallId);
    if (end && !activities.includes(end)) activities.push(end);
    partial = { anchorId: record.anchorId, userEntryIds: userIds(entries, anchorIndex, result + 1),
      started: record.started, ended: record.started, activities, partial: true };
  } else if (!marker && anchor.message.role !== "assistant") {
    throw new Error("分支来源尚未完成结算");
  }
  return { leaf, partial };
}
