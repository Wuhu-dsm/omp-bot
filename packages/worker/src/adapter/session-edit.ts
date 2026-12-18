/** 同文件改发：SDK 负责导航和写入，确认新用户条目落盘前不投影新事件。 */
import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import { richTextToLlmText } from "@oh-my-pi/pi-coding-agent/atoms";
import { extractFileMentions } from "@oh-my-pi/pi-coding-agent/utils/file-mentions";
import { SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { generateId } from "@oh-my-pi/pi-coding-agent/session/session-migrations";
import type { EventBody, RecordedTurn } from "@omp-bot/protocol";
import { entryInputs, insertionRecord, retainInsertionPrefix } from "./desktop-history.ts";
import { EditResultUnknown } from "./sdk-types.ts";
import { readJobsSummary } from "./session-diagnostics.ts";
import { hasAdvisorWork } from "./advisor-activity.ts";
import { editInputSelection, prepareEditedInput } from "./session-edit-input.ts";
import type { PreparedInput } from "./input-media.ts";
import type { UserPart } from "./positioned-user-input.ts";

type RichValue = Extract<UserPart, { type: "paste" }>["content"];

/** 纯文字和附件的字面 @ 都不能借改发触发隐式读取。 */
function mapEditText(part: RichValue, map: (text: string) => string): RichValue {
  if (typeof part === "string") return map(part);
  if (Array.isArray(part)) return part.map(child => mapEditText(child, map));
  const atom = part as Exclude<UserPart, string>;
  if (atom.type === "md") return { ...atom, data: map(atom.data) };
  if (atom.type === "paste") return { ...atom, content: mapEditText(atom.content, map) };
  return atom;
}

const navigation = { requireIdle: true, summarize: false } as const;
const recoveryType = "omp-bot.edit-recovery.v1";

/** 改发只接纳当前空闲实例，作业交付或写入不明时不得裁剪路径。 */
export function assertEditIdle(session: AgentSession, busy: boolean, writing: boolean): void {
  const input = session.getQueuedMessages();
  if (busy || session.isRunActive || session.isBusyForSnapshot || session.isAborting || hasAdvisorWork(session) ||
      session.queuedMessageCount || input.steering.length || input.followUp.length) {
    throw new Error("会话正在运行，不能编辑并重发");
  }
  const jobs = readJobsSummary(session);
  if (!jobs.known || jobs.running || jobs.pendingDelivery || writing) {
    throw new Error("请等后台作业结束并完成交付后再改发");
  }
}

/** 以当前路径上的实际用户条目指定一次改发，不持有用户文本或附件副本。 */
export class SessionEdit {
  private readonly manager: SessionManager;
  private readonly events: EventBody[] = [];
  private oldLeaf?: string;
  private navigated = false;
  private detach?: () => void;
  private publishing?: Promise<void>;
  private failure?: EditResultUnknown;
  private input?: PreparedInput;
  /** 已经确认新用户条目，后续失败或停止均不得回退。 */
  public committed = false;

  constructor(private readonly session: AgentSession, private readonly targetId: string | undefined,
    private readonly emit: (event: EventBody) => void) {
    this.manager = session.sessionManager;
  }

  /** 从忙闲复核后的原叶导航，按实际保留路径补写可回看的半轮。 */
  async navigate(recheck: () => void, text: string, offsets?: number[]): Promise<void> {
    const manager = this.manager;
    const branch = manager.getBranchView();
    const index = this.targetId === undefined ? -1 : branch.findIndex(entry => entry.id === this.targetId);
    const target = branch[index];
    if (target?.type !== "message" || target.message.role !== "user") {
      throw new Error("无法在当前对话路径定位要编辑的用户消息");
    }
    const receipts = entryInputs(branch, index, target.id);
    const selection = editInputSelection(target.message, receipts, text, offsets);
    recheck();
    const oldLeaf = manager.getLeafId()!;
    const retained: RecordedTurn | undefined = insertionRecord(branch, index);
    this.oldLeaf = oldLeaf;
    const restoreWriters = preserveLeafWhilePreparing(manager, oldLeaf);
    this.detach = restoreWriters;
    const result = await this.session.navigateTree(target.id, navigation);
    if (result.cancelled) throw new Error("无法切换到所选消息之前");
    this.navigated = true;
    this.input = await prepareEditedInput(this.session, target.message, receipts, text, selection, result);
    recheck();
    const partialSettlementId = retained && retainInsertionPrefix(manager, retained, oldLeaf);
    const previous = manager.onEntryAppended;
    manager.onEntryAppended = entry => {
      try {
        previous?.call(manager, entry);
      } finally {
        if (!this.publishing && entry.type === "message" && entry.message.role === "user" &&
            manager.getLeafId() === entry.id) {
          this.detach?.();
          this.detach = undefined;
          this.publishing = this.publish(entry.id, partialSettlementId);
        }
      }
    };
    this.detach = () => {
      restoreWriters();
      manager.onEntryAppended = previous;
    };
  }

  /** 锁定版 OMP（已核对至 19.7.1）即使禁用模板也会自动读取 @文件。只在本次预处理转义，保留 SDK 的密钥识别与脱敏。 */
  private escapeLiteralInput(rich: readonly UserPart[]): readonly UserPart[] {
    const text = richTextToLlmText(rich);
    if (!text.includes("@") || !extractFileMentions(text).length) return rich;
    const { agent } = this.session;
    const prompt = agent.prompt;
    const detach = this.detach;
    this.detach = () => { agent.prompt = prompt; detach?.(); };
    // AgentSession 完成预处理后才交给 Agent。落盘、事件与模型共用这一份已脱敏的用户消息。
    const restore = (value: string) => value.replace(/\\@(?!s:)/g, "@");
    agent.prompt = new Proxy(prompt, {
      apply(target, receiver, args: [AgentMessage[], unknown]) {
        const user = args[0].find(message => message.role === "user");
        if (user) {
          agent.prompt = prompt;
          if (typeof user.content === "string") user.content = restore(user.content);
          else for (const block of user.content) if (block.type === "text") block.text = restore(block.text);
          if (user.richText) user.richText = mapEditText(user.richText, restore) as readonly UserPart[];
        }
        return Reflect.apply(target, receiver, args);
      },
    });
    return mapEditText(rich, value => value.replace(/@(?!s:)/g, "\\@")) as readonly UserPart[];
  }

  /** 导航完成后应用本轮文字的字面转义；原生媒体原子不经过文本解析。 */
  promptInput(): PreparedInput {
    const input = this.input!;
    const original = input.options.richText!;
    const richText = this.escapeLiteralInput(original);
    return richText === original ? input : { ...input, options: { ...input.options, richText } };
  }

  /** 保持 SDK 事件顺序，所有新轮事件都晚于 edit_committed。 */
  forward(event: EventBody): void {
    if (this.committed) this.emit(event);
    else if (!this.failure) this.events.push(event);
  }

  /** 工具不能在新路径尚未确认时开启需要宿主参与的交互。 */
  async canInteract(): Promise<boolean> {
    await this.publishing;
    return this.committed;
  }

  /** 等 SDK 排空异步持久化；只在确定没有新用户条目时恢复原叶。 */
  async finish(): Promise<void> {
    try {
      if (this.oldLeaf === undefined) return;
      await this.session.waitForIdle();
      await this.publishing;
      if (this.failure) throw this.failure;
      if (this.committed || (!this.navigated && this.manager.getLeafId() === this.oldLeaf)) return;
      this.detach?.();
      this.detach = undefined;
      await this.restore(this.oldLeaf);
    } catch (error) {
      if (error instanceof EditResultUnknown) throw error;
      throw new EditResultUnknown(error);
    } finally {
      this.detach?.();
      this.events.length = 0;
    }
  }

  private async publish(userEntryId: string, partialSettlementId?: string): Promise<void> {
    try {
      // SDK 可延迟创建无助手消息的文件；改发写入第一条用户时也必须可冷读。
      await this.manager.ensureOnDisk();
      await this.manager.flush();
      this.committed = true;
      this.emit({ type: "edit_committed", userEntryId, partialSettlementId });
      for (const event of this.events) this.emit(event);
    } catch (error) {
      this.failure = new EditResultUnknown(error);
    } finally {
      this.events.length = 0;
    }
  }

  private async restore(oldLeaf: string): Promise<void> {
    const manager = this.manager;
    const editedLeaf = manager.getLeafId();
    manager.branch(oldLeaf);
    // 直接导航到旧叶若是用户消息会再次绕过它。自定义标记既提供精确落点，也持久化选叶。
    const marker = manager.appendCustomEntry(recoveryType);
    if (editedLeaf === null) manager.resetLeaf();
    else manager.branch(editedLeaf);
    const result = await this.session.navigateTree(marker, navigation);
    if (result.cancelled || !manager.getBranchView().some(entry => entry.id === marker)) {
      throw new Error("无法恢复改发前的对话路径");
    }
    await manager.flush();
  }
}

/** SDK 导航会重记模型预设和 Eval 快照；准备阶段的这些条目不得抢先成为磁盘活动叶。 */
function preserveLeafWhilePreparing(manager: SessionManager, oldLeaf: string): () => void {
  const preset = manager.appendModelPreset;
  const custom = manager.appendCustomMessageEntry;
  const metadata = manager.appendCustomEntry;
  const init = manager.appendSessionInit;
  const ttsr = manager.appendTtsrInjection;
  const compact = manager.appendCompaction;
  const thinking = manager.appendThinkingLevelChange;
  const credential = manager.appendCredentialPin;
  let scratch: SessionManager | undefined;
  const append = (record: (target: SessionManager) => unknown): string => {
    // 仍由 SDK 构建、规范化条目，再经同一 SDK 写者追加。离支条目记录旧的活动叶。
    const journal = scratch ??= SessionManager.inMemory(manager.getCwd());
    record(journal);
    const entry = journal.getEntriesView().at(-1)!;
    const id = generateId({ has: candidate => manager.getEntry(candidate) !== undefined });
    manager.ingestReplicatedEntry({ ...entry, id, parentId: manager.getLeafId(), activeLeafId: oldLeaf });
    manager.branch(id);
    return id;
  };
  manager.appendModelPreset = (...args) => { append(journal => journal.appendModelPreset(...args)); };
  manager.appendCustomMessageEntry = (...args) => append(journal => journal.appendCustomMessageEntry(...args));
  manager.appendCustomEntry = (...args) => append(journal => journal.appendCustomEntry(...args));
  manager.appendSessionInit = (...args) => append(journal => journal.appendSessionInit(...args));
  manager.appendTtsrInjection = (...args) => append(journal => journal.appendTtsrInjection(...args));
  manager.appendCompaction = (...args) => append(journal => journal.appendCompaction(...args));
  manager.appendThinkingLevelChange = (...args) => append(journal => journal.appendThinkingLevelChange(...args));
  manager.appendCredentialPin = (...args) => append(journal => journal.appendCredentialPin(...args));
  return () => {
    manager.appendModelPreset = preset;
    manager.appendCustomMessageEntry = custom;
    manager.appendCustomEntry = metadata;
    manager.appendSessionInit = init;
    manager.appendTtsrInjection = ttsr;
    manager.appendCompaction = compact;
    manager.appendThinkingLevelChange = thinking;
    manager.appendCredentialPin = credential;
  };
}
