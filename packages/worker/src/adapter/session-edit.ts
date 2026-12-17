/** 同文件改发：SDK 负责导航和写入，确认新用户条目落盘前不投影新事件。 */
import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import type { AudioContent, ImageContent } from "@oh-my-pi/pi-ai";
import type { PromptOptions } from "@oh-my-pi/pi-coding-agent/session/agent-session-types";
import type { SessionEntry } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import { extractFileMentions } from "@oh-my-pi/pi-coding-agent/utils/file-mentions";
import { SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { generateId } from "@oh-my-pi/pi-coding-agent/session/session-migrations";
import type { EventBody, InputReceipt, RecordedTurn } from "@omp-bot/protocol";
import { entryInputs, insertionRecord, retainInsertionPrefix } from "./desktop-history.ts";
import { EditResultUnknown } from "./sdk-types.ts";
import { readJobsSummary } from "./session-diagnostics.ts";

interface PreservedAttachments {
  /** 原用户消息保留的图像内容块。 */ images?: ImageContent[];
  /** 原用户消息保留的音频内容块。 */ audios?: AudioContent[];
  /** 原用户消息富文本中正文之后的附件尾部片段。 */ richSuffix?: NonNullable<PromptOptions["richText"]>;
  /** 原用户消息已核实的附件回执。 */ receipts?: InputReceipt[];
}

/** 改发前从原用户条目及结算中提取既有附件，避免编辑文字时静默丢失图片。 */
function extractPreservedAttachments(
  message: Extract<AgentMessage, { role: "user" }>,
  branch: readonly SessionEntry[],
  index: number,
  targetId: string,
  model: AgentSession["model"],
): PreservedAttachments | undefined {
  const parts = Array.isArray(message.content) ? message.content : [];
  const rawImages = parts.filter((part): part is ImageContent => part.type === "image");
  const rawAudios = parts.filter((part): part is AudioContent => part.type === "audio");
  const richText = (message as { richText?: PromptOptions["richText"] }).richText;
  const richSuffix = Array.isArray(richText) && richText.length > 1 ? richText.slice(1) : undefined;
  const rawReceipts = entryInputs(branch, index, targetId);
  const supportsImage = Boolean(model?.input.includes("image"));
  const images = rawImages.length && supportsImage ? rawImages : undefined;
  const audios = rawAudios.length ? rawAudios : undefined;
  const receipts = rawReceipts?.map(item =>
    !supportsImage && item.kind === "image" && item.delivery === "original"
      ? { ...item, delivery: "reference" as const }
      : item);
  if (!images?.length && !audios?.length && !richSuffix?.length && !receipts?.length) return undefined;
  return {
    ...(images?.length && { images }),
    ...(audios?.length && { audios }),
    ...(richSuffix?.length && { richSuffix }),
    ...(receipts?.length && { receipts }),
  };
}

const navigation = { requireIdle: true, summarize: false } as const;
const recoveryType = "omp-bot.edit-recovery.v1";

/** 改发只接纳当前空闲实例，作业交付或写入不明时不得裁剪路径。 */
export function assertEditIdle(session: AgentSession, busy: boolean, writing: boolean): void {
  const input = session.getQueuedMessages();
  if (busy || session.isRunActive || session.isBusyForSnapshot || session.isAborting ||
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
  private preserved?: PreservedAttachments;
  /** 已经确认新用户条目，后续失败或停止均不得回退。 */
  public committed = false;

  constructor(private readonly session: AgentSession, private readonly targetId: string | undefined,
    private readonly emit: (event: EventBody) => void) {
    this.manager = session.sessionManager;
  }

  /** 从忙闲复核后的原叶导航，按实际保留路径补写可回看的半轮。 */
  async navigate(recheck: () => void): Promise<void> {
    const manager = this.manager;
    const branch = manager.getBranchView();
    const index = this.targetId === undefined ? -1 : branch.findIndex(entry => entry.id === this.targetId);
    const target = branch[index];
    if (target?.type !== "message" || target.message.role !== "user") {
      throw new Error("无法在当前对话路径定位要编辑的用户消息");
    }
    this.preserved = extractPreservedAttachments(target.message, branch, index, target.id, this.session.model);
    const oldLeaf = manager.getLeafId()!;
    const retained: RecordedTurn | undefined = insertionRecord(branch, index);
    this.oldLeaf = oldLeaf;
    const restoreWriters = preserveLeafWhilePreparing(manager, oldLeaf);
    this.detach = restoreWriters;
    const result = await this.session.navigateTree(target.id, navigation);
    if (result.cancelled) throw new Error("无法切换到所选消息之前");
    this.navigated = true;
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
  literalInput(text: string): string[] | undefined {
    if (!text.includes("@") || !extractFileMentions(text).length) return;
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
          user.richText = user.richText?.map(part => typeof part === "string" ? restore(part) : part);
        }
        return Reflect.apply(target, receiver, args);
      },
    });
    return [text.replace(/@(?!s:)/g, "\\@")];
  }

  /** 原用户消息已核实的附件回执，改发时重新写入新轮次结算。 */
  public get preservedReceipts(): InputReceipt[] | undefined {
    return this.preserved?.receipts;
  }

  /** 构造改发提示选项：无原附件时沿用纯文本转义，有原附件时保留媒体与富文本尾部。 */
  promptOptions(text: string): Pick<PromptOptions, "richText" | "images" | "audios"> {
    const escaped = this.literalInput(text);
    if (!this.preserved) return { richText: escaped };
    const head = escaped?.[0] ?? text;
    const richText = this.preserved.richSuffix ? [head, ...this.preserved.richSuffix] : escaped;
    return {
      ...(richText && { richText }),
      ...(this.preserved.images?.length && { images: this.preserved.images }),
      ...(this.preserved.audios?.length && { audios: this.preserved.audios }),
    };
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
