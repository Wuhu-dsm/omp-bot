/** 视图只消费投影后的页面状态；内核生命周期和事件序号由宿主决定。 */
import type { Choices } from './model-options';
import type { FileReference, ImageAnchor, InputReceipt, LocalShellFact, RecordedJobOutcome, SessionServicesSummary } from '@omp-bot/protocol';
import type { ComposerAsset } from '../shared/input';
import type {
  AdvisorCard, AdvisorSummary, AnswerRow, GoalModeSnapshot, MagicKeyword, MessageEndPayload, ModelOptions, ModelSummary, PauseModeSnapshot,
  PlanModeSnapshot, PreciseModeSnapshot, ScheduledPromptItem, SessionInitParams, SessionJobsSummary,
  SessionPlanReviewResolveParams, SessionPlanReviewResolveResult, SessionPlanSaveResult, SessionPromptParams,
  SubagentEvent, SubagentOrigin, ToolEventPayload, ToolSnapshot, TurnDiffSummary, TurnSettlement, UiResponseBody,
  UserEntryTarget,
} from '@omp-bot/protocol';
import type { Desktop, HostControlEvent, Mode, Preferences, Repository, SessionNotice, TabDescriptor } from '../shared/desktop';
export type { ModelSummary, Mode, Preferences, Repository, UiResponseBody };
export type Request = Extract<HostControlEvent, { kind: 'ui_request' }>;
export type Permission = NonNullable<SessionPromptParams['permission']>;
export type Setting = 'providers' | 'modelCatalog' | 'usageStats'
  | 'agents' | 'models' | 'advisorSettings' | 'computer'
  | 'general' | 'theme' | 'background' | 'sendKey' | 'mode' | 'shortcuts' | 'appearance';
export interface Project {
  /** 目录名。 */ name: string;
  /** 完整路径，未选项目为空。 */ cwd: string;
}

/** 临时会话只在宿主登记时分配真实工作目录。 */
export const noProject: Project = { cwd: '', name: '临时会话' };

/** 只从当前可用目录取新会话的模型；回退不改写用户偏好。 */
export function newChatModel(models: ModelSummary[], preferred: Preferences['defaultModel']): ModelSummary | undefined {
  return (preferred && models.find(m => m.provider === preferred.provider && m.id === preferred.id)) ?? models[0];
}

export interface Draft {
  /** 正文，不包含图片标记。 */ text: string;
  /** 已授权图片在正文中的有序 UTF-16 偏移；同位置保持引用顺序。 */ imageAnchors?: ImageAnchor[];
  /** 只保留已授权文件的凭据与折叠的粘贴。 */ files: ComposerAsset[];
  /** 当前模型。 */ model?: ModelSummary;
  /** 计划模式内手动临时选中的模型（退出或批准执行后清空，不覆盖原模型与全局默认）。 */ planModel?: ModelSummary;
  /** 每个提供商和模型独立的思考模式、手动位置与速度。 */ choices: Choices;
  /** 工具能力选择。 */ permission: Permission;
  /** 完整输入投影的选区（包括图片标记宽度及折叠的指令前缀）。 */ selection?: [number, number, 'forward' | 'backward' | 'none'];
}
export interface RunningConfig {
  /** 当前运行轮使用的模型供应商。 */ provider?: string;
  /** 当前运行轮使用的模型标识。 */ modelId?: string;
  /** 当前运行轮使用的思考等级。 */ thinkingLevel?: ModelOptions['thinkingLevel'];
  /** 当前运行轮使用的响应速度。 */ modelSpeed?: ModelOptions['modelSpeed'];
  /** 当前运行轮使用的工具权限。 */ permission: Permission;
}
export interface Pending extends Draft {
  /** 本地未交付消息标识。 */ id: string;
  /** 投递策略。 */ mode: Mode;
}
/** 与完整原文区分：读取结果可能只有摘要、图片或错误说明。 */
export interface Snapshot extends ToolSnapshot {
  /** 当次读取的安全来源与实际结果，旧快照可能缺失。 */ read?: ToolEventPayload['read'];
  /** 本次失败，文本缺失时不能显示为空文件。 */ failed?: true;
  /** 此次事件有可由主进程复核的本地授权路径。 */ localPath?: string;
  /** 展示实际工具结果，不添加源文件行号。 */ result?: true;
  /** 按需打开的图片快照。 */ image?: ToolEventPayload['image'];
  /** 读取时未能定位原文行号的原因。 */ rangeIssue?: ToolEventPayload['rangeIssue'];
  /** 打开生成图时复用已加载的图像；仅当前预览持有，不写入轮次。 */ generatedSrc?: string;
  /** 只读图像预览地址，不能获得生成图片的保存权限。 */ imageSrc?: string;
}
export interface Tool {
  /** 调用标识。 */ id: string;
  /** 工具名。 */ name: string;
  /** SDK 在派发前从参数中提取的简短意图。 */ intent?: string;
  /** 可见的脱敏入参。 */ args: Record<string, unknown>;
  /** 开始时的安全来源，结束后替换为真实读取事实。 */ read?: ToolEventPayload['read'];
  /** 同一批内也能区分工具结束的先后。 */ completion?: number;
  /** 工具可见输出。 */ output: string;
  /** 批量操作的独立版本证据，顺序与工具结果一致。 */ snapshots?: Snapshot[];
  /** 执行状态。 */ status: 'running' | 'success' | 'error';
  /** 调用时间。 */ started: number;
  /** 结束时间。 */ ended?: number;
  /** 实际退出码。 */ exitCode?: number;
  /** 文件操作快照。 */ snapshot?: Snapshot;
  /** 生图结果按原顺序显示，正文和历史都只存引用。 */ generatedImages?: ToolEventPayload['generatedImages'];
  /** 真实 Eval 调用返回的有序图片引用。 */ evalImages?: ToolEventPayload['evalImages'];
  /** 当前调用的电脑操作活动。 */ computer?: ToolEventPayload['computer'];
  /** 与工具结果同源的专业展示。 */ presentation?: ToolEventPayload['presentation'];
  /** 嵌套在当前父调用内的子工具调用列表（不计入主工具组计数）。 */ nested?: Tool[];
  /** 若当前调用属于某父工具内部子调用，则记录父调用标识。 */ parentToolCallId?: string;
}
export type Answer = AnswerRow;
/** 运行中乐观展示的已发送附件，待正式回执到达后无缝替换。 */
export interface PendingInput {
  /** 附件类型。 */ kind: InputReceipt['kind'];
  /** 安全展示名称。 */ name: string;
  /** 预期或继承的投递方式；待核实时省略。 */ delivery?: InputReceipt['delivery'];
  /** 已落盘的会话内协议引用（用于编辑保留的原附件）。 */ ref?: string;
  /** 图片在可见原文中的 UTF-16 偏移，旧式附件不填。 */ offset?: number;
  /** 发送瞬间保留的本地缩略图数据网址，用于即时渲染与过渡防闪烁。 */ thumbnail?: string;
  /** 本窗口内已授权的文件标识，供大图无缩略图时按需预览。 */ assetId?: string;
}
export type Block =
  | { /** 文本段落。 */ kind: 'text'; /** 原始正文。 */ text: string }
  | { /** 活动行。 */ kind: 'tool'; /** 单次调用。 */ tool: Tool }
  | { /** 派发的固定位置。 */ kind: 'subagent-batch'; /** 同批实例的标识。 */ batchId: string }
  | { /** 有序的子代理事实。 */ kind: 'subagent-event'; /** 实际收到的事件。 */ event: SubagentEvent }
  | { /** 原生顾问意见。 */ kind: 'advisor'; /** 同一份原生记录可冷读或实时提交。 */ card: AdvisorCard }
  | {
      /** 问答记录。 */ kind: 'answers';
      /** 回显内容。 */ rows: Answer[];
      /** 定向审批的实际来源。 */ origin?: SubagentOrigin;
      /** 已关联的工具审批，不独立切断执行组。 */ toolCallId?: string;
    }
  | {
      /** 运行中补充。 */ kind: 'user';
      /** 补充原文。 */ text: string;
      /** 已送达的插话在活动路径上的位置。 */ userEntry?: UserEntryTarget;
      /** 运行中尚未结算的插话乐观附件，结算后清除。 */ pendingInputs?: PendingInput[];
    }
  | {
      /** 上下文自动压缩分隔块。 */ kind: 'compaction';
      /** 压缩前上下文词元数。 */ tokensBefore?: number;
      /** 压缩后上下文词元数。 */ tokensAfter?: number;
      /** 压缩原因说明。 */ reason?: string;
    };
export interface Turn {
  /** 此轮实际留存的后台作业终态，不作为当前控制依据。 */ jobs?: RecordedJobOutcome[];
  /** 稳定轮标识。 */ id: string;
  /** Worker 轮标识，用于回填结束后的派发事实。 */ workerTurnId?: string;
  /** SDK 记录中的分叉锚点，不用窗口生成的随机标识定位历史。 */ anchorId?: string;
  /** 对应这条路径的桌面结算标识。 */ settlementId?: string;
  /** 轮首用户请求的真实位置，与旧记录的助手分叉点不同。 */ userEntry?: UserEntryTarget;
  /** 本轮结束时内核实际报告的上下文。 */ context?: TurnSettlement['context'];
  /** 用户原文。 */ user: string;
  /** 已经投递给本轮的附件，按用户条目关联。 */ inputs?: TurnSettlement['inputs'];
  /** 运行中尚未结算的轮首乐观附件，结算后清除。 */ pendingInputs?: PendingInput[];
  /** 按协议引用缓存的过渡缩略图，避免结算瞬间闪回图标后再加载原图。 */ inputThumbnails?: Record<string, string>;
  /** 独立的本机命令，不与模型工具混合。 */ localShell?: LocalShellFact;
  /** 时间顺序的执行与正文。 */ blocks: Block[];
  /** 开始时间戳。 */ started: number;
  /** 整轮完成时间。 */ ended?: number;
  /** 从磁盘恢复的静态快照，不恢复正在运行的所有权。 */ replayed?: true;
  /** 当前模型的临时进度，不混入正文与冷历史。 */
  progress?:
    | {
        /** 公开思考阶段。 */ kind: 'thinking';
        /** 本段开始时间戳。 */ started: number;
        /** 结束后保持本段用时。 */ ended?: number;
        /** 当前消息内的块序号。 */ id?: number;
        /** 仅 SDK 明示时按摘要显示。 */ summary?: boolean;
        /** 可见文字。 */ text: string;
      }
    | {
        /** 正在生成参数，还未执行。 */ kind: 'tool';
        /** 若已知，显示工具名。 */ name?: string;
        /** 按调用隔离草稿计数动效。 */ id?: string;
        /** 已收到的 Write 草稿行数。 */ writeLines?: number;
      }
    | { /** 上个工具已结束，正在等下一次模型响应。 */ kind: 'waiting' };
  /** 当前消息已接收的最后思考块，防止旧块迟到抢回标题。 */ thinkingThrough?: number;
  /** 当前消息已追加的文本块下标，供末帧补文使用。 */ messageBlock?: number;
  /** 当前消息在连续正文中的起始偏移。 */ messageOffset?: number;
  /** 本轮累计收到的有效工具终态数。 */ completions?: number;
  /** 活跃轮已产出无后续工具调用的最终正文，可提前展示本轮改动卡（不受后台任务阻塞）。 */ diffReady?: boolean;
  /** 本轮全树净文件改动摘要（来自 OMP 原生 ChangeJournal，含主代理、后台任务及递归子代理）。 */ turnDiff?: TurnDiffSummary;
  /** 终态提示。 */ error?: string;
  /** 本轮已知用量，耗时只累加 SDK 消息的模型请求耗时。 */ usage?: MessageEndPayload['usage'];
  /** 当前模型请求未结算，或本轮有消息没有可靠词元数。 */ usageCoverage?: 'pending' | 'incomplete';
  /** 窗口内的评价。 */ vote?: 'up' | 'down';
  /** 按块序号保存的独立问答评价。 */ answerVotes?: Record<number, 'up' | 'down' | undefined>;
}
/** 本轮平均生成速度；沿用 SDK 的 100 毫秒统计下限，不使用整轮墙钟。 */
export function generationRate(turn: Turn): number | undefined {
  if (turn.usageCoverage || !turn.usage) return;
  const { output, durationMs } = turn.usage;
  if (!Number.isSafeInteger(output) || output <= 0 || durationMs === undefined ||
    !Number.isFinite(durationMs) || durationMs < 100) return;
  return output * 1000 / durationMs;
}

/** 只有编辑成功提交或主动取消才释放，与输入器和待发项相互独立。 */
export interface MessageEdit {
  /** 会话内稳定轮标识。 */ turnId: string;
  /** 编辑插话时的回看位置，轮首省略。 */ blockIndex?: number;
  /** 只能用这份真实历史定位提交，不能以视图位置寻址。 */ target: UserEntryTarget;
  /** 保留换行及空格的编辑稿。 */ text: string;
  /** 原消息已核实的附件列表，改发重跑时保留并乐观展示。 */ inputs?: InputReceipt[];
  /** 原有原位图片按出现顺序的新偏移，不新增、删除或交换原件。 */ imageOffsets?: number[];
  /** 已加载的原附件缩略图，独立于主输入框的授权凭据。 */ thumbnails?: Turn['inputThumbnails'];
}
export interface Chat extends Project {
  /** 会话标识。 */ id: string;
  /** 若会话在已链接工作树运行，则指向所属主仓库根目录，供侧栏归组与最近项目使用。 */ projectCwd?: string;
  /** 显示标题。 */ title: string;
  /** 持久化路径。 */ path?: string;
  /** 最后活跃毫秒。 */ updated: number;
  /** 是否置顶。 */ pinned: boolean;
  /** 宿主快照。 */ tab?: TabDescriptor;
  /** 当前内核纪元的顾问摘要，不从历史意见推导。 */ advisors?: AdvisorSummary;
  /** 有尚未查看的回复，与历史是否加载无关。 */ unread?: boolean;
  /** 未加载冷历史时不创建数组。 */ turns?: Turn[];
  /** 表示投递、启动中或运行中。 */ running: boolean;
  /** 当前运行轮锁定的模型与参数快照，用于运行中切换配置时自动转为下一轮排队。 */ runningConfig?: RunningConfig;
  /** 等待用户交互。 */ requests: Request[];
  /** 多请求并发时停驻区当前选中的请求标识。 */ activeRequestId?: string;
  /** 当前是否正在保活上下文缓存（仅实时展示，不落盘）。 */ warming?: boolean;
  /** 从停驻卡定位到对话流工具调用的高亮目标。 */
  locatedCall?: { /** 目标调用标识。 */ id: string; /** 若为嵌套子调用，记录父调用标识。 */ parentId?: string; /** 触发序号。 */ seq: number };
  /** 待发队列。 */ queue: Pending[];
  /** 已提交宿主、尚无同轮用户消息事件的插话数。 */ pendingSteers?: number;
  /** 需手动恢复。 */ paused: boolean;
  /** 写保护。 */ blocked?: 'offline' | 'unknown';
  /** 独立草稿。 */ draft: Draft;
  /** 原位编辑中的历史用户消息。 */ editing?: MessageEdit;
  /** 当前内核纪元的作业状态，非当前会话也持续更新。 */ jobs?: SessionJobsSummary;
  /** 命名服务有独立的租约，不随普通作业结算清空。 */ services?: SessionServicesSummary;
  /** 尚未落盘的分叉位置；隐藏来源只移除导航，不丢失锚点。 */ fork?: SessionInitParams['fork'];
  /** 只在本窗口保留的分支来源。 */ source?: string;
  /** M3-S2 计划模式与待审阅快照。 */ plan?: PlanModeSnapshot;
  /** 单调递增的计划抽屉打开信号（收到新提案或主动打开时自增）。 */ planDrawerSeq?: number;
  /** M3-S4 精准模式状态快照。 */ precise?: PreciseModeSnapshot;
  /** M3-S4 目标自治模式状态快照。 */ goal?: GoalModeSnapshot;
  /** 单调递增的目标全貌弹窗打开信号（执行 /goal show 时自增）。 */ goalDetailSeq?: number;
  /** M3-S4 全局暂停闸门状态快照（与队列 paused 独立）。 */ agentPause?: PauseModeSnapshot;
  /** M3-S4 待触发跨休眠定时提示列表。 */ schedules?: ScheduledPromptItem[];
}
export interface Preview {
  /** 所属会话。 */ chatId: string;
  /** 工具快照或按需读取的正文引用；对象身份同时标识焦点来源。 */ snapshot: Snapshot | FileReference;
  /** 是否查看差异。 */ diff: boolean;
}
export interface Workbench {
  /** 受限客户端。 */ client: Desktop;
  /** 偏好快照。 */ prefs: Preferences;
  /** 偏好保存错误。 */ saveError?: string;
  /** 当前会话，空为欢迎页。 */ active?: string;
  /** 主窗口是否在前台。 */ foreground: boolean;
  /** 已确认主流显示到底的当前会话。 */ reading?: string;
  /** 点击通知后待消费的末项定位目标。 */ jumpToLatest?: string;
  /** 主对话流报告实际阅读位置。 */ reportReading(id: string, atBottom: boolean): void;
  /** 仅对用户未查看的会话派发实时提醒。 */ notifySession(id: string, kind: SessionNotice): void;
  /** 会话导航列表。 */ chats: Chat[];
  /** 已知项目。 */ projects: Project[];
  /** 已链接工作树到所属主仓库根目录的映射，保证侧栏与偏好归属一致。 */ worktreeParents: Record<string, string>;
  /** 欢迎页目标。 */ project: Project;
  /** 当前仓库信息。 */ repo: Repository | null;
  /** 首发前只保留基线选择，未创建任何工作树。 */
  worktree?: { /** 起点分支或游离提交。 */ base: string; /** 显式指定的新分支。 */ branch?: string };
  /** 工作树正在创建、迁移或清理。 */ worktreeBusy?: boolean;
  /** 选择基线；传空退出新工作树模式。 */ planWorktree(base?: string, branch?: string): void;
  /** 迁移已有会话的原生 /wt 命令。 */ moveWorktree(branch?: string): void;
  /** 仅清理用户已明确确认的应用工作树。 */ removeWorktree(tree: Repository['trees'][number]): Promise<boolean>;
  /** 欢迎页草稿。 */ welcome: Draft;
  /** 模型摘要。 */ models: ModelSummary[];
  /** 新项目目录尚未返回，不能误报为无模型。 */ loadingModels?: boolean;
  /** 当前工作区启用的原生词形及色谱。 */ magicKeywords: readonly MagicKeyword[];
  /** 收起侧栏。 */ collapsed: boolean;
  /** 右侧概览面板是否显示。 */ overviewOpen: boolean;
  /** 弹窗状态。 */ modal?: 'search' | Setting;
  /** 只读预览。 */ preview?: Preview;
  /** 从侧栏添加项目，或为当前草稿改选本机目录。 */ pickDirectory(mode: 'new' | 'retarget'): Promise<void>;
  /** 切换指定项目在侧栏的置顶状态。 */ togglePinProject(cwd: string): Promise<void>;
  /** 修改或恢复指定项目在侧栏的展示别名。 */ renameProject(cwd: string, alias: string): Promise<void>;
  /** 在系统访达或文件管理器中显示项目目录。 */ revealProject(cwd: string): Promise<void>;
  /** 从侧栏项目列表移除工作区关联（不删除磁盘文件），并安全切换选中项目。 */ removeProject(cwd: string): Promise<boolean>;
  /** 打开指定目标的草稿；省略目标时沿用最近项目。 */ newChat(target?: Project): void;
  /** 在输入器中主动改选当前草稿的目标。 */ choose(project: Project): void;
  /** 进入冷历史、已开会话或欢迎页。 */ open(id?: string): void;
  /** 设置覆盖层。 */ show(modal?: 'search' | Setting): void;
  /** 侧栏显示控制。 */ collapse(value: boolean): void;
  /** 切换右侧概览面板显隐。 */ toggleOverview(): void;
  /** 显式设置右侧概览面板显隐。 */ setOverviewOpen(open: boolean): void;
  /** 立即保存偏好。 */ prefer(patch: Partial<Pick<Preferences,
    'theme' | 'background' | 'mode' | 'sendKey' | 'hiddenUsageProviders' | 'hideTodayToken' | 'computer'>>): void;
  /** 供应商变更后同步模型目录与当前草稿引用。 */ applyModels(models: ModelSummary[]): void;
  /** 会话操作；返回操作是否成功。 */ manage(id: string, action: 'pin' | 'rename' | 'sleep' | 'hide' | 'delete', title?: string): Promise<boolean>;
  /** 更新当前草稿的非模型字段。 */ edit(patch: Partial<Omit<Draft, 'model'>>): void;
  /** 手动切换当前模型，同时记作新会话默认。 */ chooseModel(model: ModelSummary): void;
  /** 提交当前草稿。 */ submit(): void;
  /** 在轮首或已送达插话处打开独立编辑稿。 */ beginEdit(turnId: string, blockIndex?: number): void;
  /** 仅修改历史编辑稿，原位图片按原回执顺序移动。 */ changeEdit(text: string, imageOffsets?: number[]): void;
  /** 放弃编辑，不提交请求。 */ cancelEdit(): void;
  /** 仅在本会话空闲时改发。 */ sendEdit(): void;
  /** 停止本轮。 */ stop(): void;
  /** 修改或撤回单个待发项。 */ pending(id: string, patch?: Partial<Pending>): void;
  /** 手动继续。 */ resume(): void;
  /** 断连后显式重连。 */ reconnect(): void;
  /** 回传指定请求卡片（支持多请求任意顺序答复）。 */ respond(req: Request, response: UiResponseBody, rows: Answer[]): Promise<boolean>;
  /** 在多请求停驻区中切换当前活跃请求。 */ selectRequest(chatId: string, requestId: string): void;
  /** 在对话流中滚动定位并临时高亮目标工具调用。 */ locateToolCall(chatId: string, callId: string, parentId?: string): void;
  /** 展示只读文件。 */ inspect(preview?: Preview): void;
  /** 从完整轮或指定问答记录创建分支（运行中会话走活会话无损克隆）。 */ fork(turnId: string, through?: number): void;
  /** 从侧栏菜单为指定会话（运行中或冷态）创建独立分支。 */ forkSession(chatId: string): Promise<void>;
  /** 评价整轮回复或单组问答。 */ vote(turnId: string, value: 'up' | 'down', answerIndex?: number): void;
  /** 进入计划模式（可选附带首条规划任务）。 */ planEnter(task?: string): Promise<void>;
  /** 退出计划模式并恢复原工具与原模型。 */ planExit(): Promise<void>;
  /** 切换计划模式开关（附带任务时确保开启并发送）。 */ planToggle(task?: string): Promise<void>;
  /** 打开当前会话右侧计划审阅/草案抽屉。 */ planOpenDrawer(): void;
  /** 实时写回源码编辑后的计划文本至 local:// 草案。 */ planUpdateDraft(content: string, reviewId?: string): Promise<void>;
  /** 结算当前计划审阅决策（压缩/清空/保留执行或批注打回）。 */
  planResolveReview(params: SessionPlanReviewResolveParams): Promise<SessionPlanReviewResolveResult | undefined>;
  /** 另存当前计划正文到本地文件（不关闭审阅）。 */
  planSave(options?: { /** 显式保存路径。 */ targetPath?: string; /** 最新正文。 */ content?: string; /** 是否弹出系统保存框。 */ pickPath?: boolean }): Promise<SessionPlanSaveResult | null>;
  /** 开关或切换精准模式（可附带任务）。 */ preciseToggle(enabled?: boolean, task?: string): Promise<void>;
  /** 已点选目标指令、等待下一条正文。空字符串表示欢迎页。 */ goalCompose?: string;
  /** 进入目标撰写：先退出计划或精准模式，下一条普通正文成为目标说明。 */ beginGoalCompose(): Promise<void>;
  /** 取消尚未发送的目标撰写。 */ cancelGoalCompose(): void;
  /** 创建并启动目标自治模式。 */ goalCreate(objective: string, tokenBudget?: number): Promise<void>;
  /** 启动引导目标访谈，图片坐标相对于去掉斜杠前缀的描述。 */
  goalGuided(initialPrompt?: string, files?: ComposerAsset[], imageAnchors?: ImageAnchor[]): Promise<void>;
  /** 暂停当前目标自治。 */ goalPause(): Promise<void>;
  /** 恢复当前暂停目标。 */ goalResume(): Promise<void>;
  /** 放弃当前目标或退出引导访谈。 */ goalDrop(): Promise<void>;
  /** 动态调整或清除当前目标词元预算上限（null 表示不限）。 */ goalBudget(tokenBudget: number | null): Promise<void>;
  /** 打开右侧概览并展开当前目标全貌弹窗（供 /goal show 调用）。 */ goalShow(): void;
  /** 切换当前会话全局暂停闸门。 */ pauseToggle(paused?: boolean): Promise<void>;
  /** 添加跨休眠定时提示。 */ scheduleAdd(when: string, text: string): Promise<void>;
  /** 取消单条或全部定时提示。 */ scheduleCancel(id?: number, all?: boolean): Promise<void>;
  /** 立即派发指定定时提示。 */ scheduleRunNow(id: number): Promise<void>;
}
