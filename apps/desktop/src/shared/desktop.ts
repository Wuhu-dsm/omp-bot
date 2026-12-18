/** 主进程和沙箱共享的最小可序列化接口。 */
import type { FileTarget, LocalFile } from './local-file';
import type { ComposerAsset, InputApi } from './input';
import type { GitDiffScope, GitFileDiffDetail, GitReviewSummary } from './git-review';
export type { GitDiffFileItem, GitDiffScope, GitFileDiffDetail, GitFileStatus, GitReviewSummary, GitStagingState } from './git-review';
import type { LocalTerminalApi } from './terminal';
export type { LocalTerminalApi, LocalTerminalEvent, LocalTerminalInfo } from './terminal';
import type { AdvisorSettingsChange, AdvisorSettingsSnapshot, AgentSettingsChange, AgentSettingsResult, SubagentCommand } from '@omp-bot/protocol';
import type {
  ComputerPreferences, ContextPreviewPage, ContextPreviewQuery, GoalModeSnapshot, ImageAnchor, ModelSummary, OfflineCatalog,
  PauseModeSnapshot, PlanModeSnapshot, PreciseModeSnapshot, ProviderApi, ProviderScope, HostJobRef, ScheduleSnapshot,
  ServiceDirectory, ServiceItem, ServiceStopResult, SessionCancelJobResult, SessionCloneBranchParams,
  SessionCloneBranchResult, SessionGoalActionParams, SessionJobInspectionResult, SessionJobsListResult,
  SessionInitParams, SessionPauseSetParams, SessionPlanEnterParams, SessionPlanReviewResolveParams,
  SessionPlanReviewResolveResult, SessionPlanSaveParams, SessionPlanSaveResult, SessionPlanUpdateDraftParams,
  SessionPlanUpdateDraftResult, SessionPreciseToggleParams, SessionPromptParams, SessionReadServiceLogsParams,
  SessionReadServiceLogsResult, SessionScheduleAddParams, SessionScheduleAddResult, SessionScheduleCancelParams,
  SessionScheduleCancelResult, SessionScheduleRunNowParams, SessionScheduleRunNowResult, SessionStateSnapshot,
  TerminalKillParams, TerminalResizeParams, TerminalWriteParams, UiResponseBody, UsageOverviewSnapshot,
  UsageStatsRange, UsageTodaySummary, UsageWrappedSnapshot, WorktreeRequest, WorktreeResult,
} from '@omp-bot/protocol';
import type { ColdSearchHit, ColdSessionSummary, ColdTranscriptEntry, HostControlEvent, TabDescriptor } from '../main/host-types';
export type { ColdSearchHit, ColdSessionSummary, ColdTranscriptEntry, HostControlEvent, TabDescriptor };
import type {
  DiscoveredProviderModel,
  FetchProviderModelsInput,
  ProviderSummary,
  SaveProviderInput,
} from './custom-providers';
export { PROVIDER_THINKING_EFFORTS } from './custom-providers';
export type {
  DiscoveredProviderModel,
  FetchProviderModelsInput,
  ProviderApiFormat,
  ProviderModelConfig,
  ProviderModelOverride,
  ProviderModelThinking,
  ProviderSummary,
  ProviderThinkingEffort,
  ProviderThinkingMode,
  SaveProviderInput,
} from './custom-providers';

/** 工作区目录中的一项。 */
export interface WorkspaceEntry {
  /** 显示名。 */ name: string;
  /** 相对工作区根的路径，使用 /。 */ path: string;
  /** 目录或普通文件。 */ kind: 'dir' | 'file';
}

/** 工作区文件预览结果（兼容文本、媒体与二进制元信息）。 */
export interface WorkspaceText {
  /** 识别出的预览类型。 */ kind?: 'text' | 'image' | 'audio' | 'video' | 'binary' | 'large';
  /** 可显示的 UTF-8/UTF-16 正文（SVG 同时携带源码与图像源）。 */ text?: string;
  /** 图像或音视频的本地安全 data URI。 */ src?: string;
  /** 真实文件大小（字节）。 */ size?: number;
  /** 媒体 MIME 类型。 */ mime?: string;
  /** 非文本或超过上限。 */ binary?: boolean;
}

/** 桌面冷读会话摘要：当会话位于已链接工作树时附带所属主仓库根目录。 */
export interface DesktopColdSessionSummary extends ColdSessionSummary {
  /** 所属主仓库根目录；非链接工作树会话省略。 */ projectCwd?: string;
}

/** Eval 图片仅能按本会话本次调用读取。 */
export interface EvalImageScope {
  /** 已投递的会话路径，未落盘时为运行会话身份。 */ session: string;
  /** 包含图片的那次 Eval 调用。 */ callId: string;
}

export type Mode = 'steer' | 'followUp';
/** 桌面端可选的低开销 2D 像素动态背景主题。 */
export type BackgroundTheme = 'vice' | 'kingdom' | 'hyrule' | 'gameboy';
/** 默认采用 GTA 6 风格的罪恶海滨背景。 */
export const DEFAULT_BACKGROUND_THEME: BackgroundTheme = 'vice';
/** 校验输入值是否为已支持的动态背景主题标识。 */
export function isBackgroundTheme(value: unknown): value is BackgroundTheme {
  return value === 'vice' || value === 'kingdom' || value === 'hyrule' || value === 'gameboy';
}
/** 系统通知只接受事件类型，文案由主进程决定。 */
export type SessionNotice = 'complete' | 'failed' | 'review' | 'request';
export interface Preferences {
  /** 用户显式启用的电脑操作与原生前台策略。 */ computer?: ComputerPreferences;
  /** 工作台配色。 */
  theme: 'dark' | 'light';
  /** 动态背景主题（支持深浅双主题联动，默认 GTA 6 罪恶海滨）。 */
  background: BackgroundTheme;
  /** 发送组合键。 */
  sendKey: 'enter' | 'ctrl_enter';
  /** 运行中新增消息默认时机。 */
  mode: Mode;
  /** 用户通过系统目录选择器添加的路径。 */
  workspaces: string[];
  /** 置顶的项目工作区目录路径列表。 */
  pinnedProjects?: string[];
  /** 按项目工作区路径保存的侧栏自定义展示别名。 */
  projectNames?: Record<string, string>;
  /** 仅从左侧项目列表移除关联的工作区路径，不删除本地文件。 */
  hiddenProjects?: string[];
  /** 最近使用的项目，仅从已知目录中恢复，不能据此授予访问权限。 */
  recentProject?: string;
  /** 上次手动点选的模型身份；新会话从当前目录解析模型摘要。 */
  defaultModel?: Pick<ModelSummary, 'provider' | 'id'>;
  /** 底栏取消勾选的供应商，不保存账号或额度。 */
  hiddenUsageProviders?: string[];
  /** 是否在底部状态栏隐藏「今日 Token」轻入口。 */
  hideTodayToken?: boolean;
  /** 按会话文件路径保存别名。 */
  titles: Record<string, string>;
  /** 置顶的会话路径。 */
  pinned: string[];
  /** 仅从列表隐藏，不删除文件。 */
  hidden: string[];
  /** 存在未读回复的会话文件路径，不保存临时标识。 */
  unread: string[];
}
export interface Repository {
  /** 分支或游离提交。 */
  head: string;
  /** 本地分支名。 */
  branches: string[];
  /** 分支尚无首个提交，不能建立工作树。 */ unborn?: boolean;
  /** 已有工作树目录。 */
  trees: {
    /** 工作树名。 */ name: string;
    /** 本机路径。 */ cwd: string;
    /** 主进程已核验为本应用创建。 */ managed?: boolean;
  }[];
}
export interface ProcessSample {
  /** 系统进程号。 */
  pid: number;
  /** Windows 专用工作集或 macOS 物理内存足迹（字节），缺失时不估算。 */
  bytes: number | null;
  /** 分组。 */
  group: 'worker' | 'workbench' | 'helper';
  /** 进程显示名。 */
  name: string;
  /** 归属会话。 */
  tabId?: string;
}
export interface Resources {
  /** 物理内存字节数。 */
  total: number;
  /** 去重后的进程列表。 */
  processes: ProcessSample[];
}
export interface Registration {
  /** 稳定会话槽标识。 */
  tabId: string;
  /** 经宿主登记的工作目录。 */
  cwd: string;
  /** 可选已索引会话。 */
  sessionPath?: string;
}
export interface Desktop {
  /** 主进程持有文件与剪贴板读取权限。 */ input: InputApi;
  /** 不依赖聊天会话的供应商设置。 */
  providers: ProviderApi;
  /** 自绘窗口控制。 */
  window: {
    /** 最小化。 */ minimize(): Promise<void>;
    /** 切换最大化。 */ toggleMaximize(): Promise<void>;
    /** 关闭到系统托盘，保留工作台和运行中的任务。 */ close(): Promise<void>;
    /** 查询最大化状态。 */ isMaximized(): Promise<boolean>;
    /** 监听窗口状态。 */ onMaximized(cb: (maximized: boolean) => void): () => void;
    /** 主窗口当前可见、未最小化且聚焦。 */ isForeground(): Promise<boolean>;
    /** 只推送前台状态变化。 */ onForeground(cb: (value: boolean) => void): () => void;
    /** 派发会话通知，传空值撤回。 */ setSessionNotice(tabId: string, kind: SessionNotice | null): Promise<void>;
    /** 点击仍有效的通知时定位会话。 */ onSessionNoticeClick(cb: (tabId: string) => void): () => void;
    /** 将纯文本写入系统剪贴板。 */ copyText(text: string): Promise<void>;
  };
  /** 冷态阅读，不启动内核。 */
  cold: {
    /** 全部历史。 */ listSessions(): Promise<DesktopColdSessionSummary[]>;
    /** 正文与元信息检索。 */ searchSessions(query: string): Promise<ColdSearchHit[]>;
    /** 已索引的历史记录。 */ readTranscript(path: string): Promise<ColdTranscriptEntry[]>;
    /** 永久删除本地已索引会话文件。 */ deleteSession(path: string): Promise<void>;

    /** 仅解析窗口已收到的图片快照；Eval 还须提供原会话和调用。 */ readImage(ref: string, scope?: EvalImageScope): Promise<string | null>;
    /** 另存本窗口获准的生成图片；取消返回假，无效或保存失败时拒绝。 */ saveImage(ref: string): Promise<boolean>;
    /** 同一次离线读取的可选模型和启用词谱。 */ models(scope?: ProviderScope): Promise<OfflineCatalog>;
  };
  /** 工作目录选择和资源查询。 */
  workspace: {
    /** 默认工作区。 */ current(): Promise<string>;
    /** 不激活对话，由内核发现、修改或生成需要复核的定义。 */
    agentSettings(cwd: string, change: AgentSettingsChange, scope?: Pick<ProviderScope, 'tabId' | 'sessionPath'>): Promise<AgentSettingsResult>;
    /** 在宿主核验的工作区读取、保存或重试应用 OMP 顾问设置。 */
    advisorSettings(scope: ProviderScope, change: AdvisorSettingsChange): Promise<AdvisorSettingsSnapshot>;
    /** 原生目录选择器。 */ pickDirectory(): Promise<string | null>;
    /** 在系统访达或文件管理器中定位显示已登记的项目目录。 */ revealDirectory(cwd: string): Promise<void>;
    /** 从左侧项目列表移除已登记的工作区关联，绝不删除磁盘文件。 */ removeDirectory(cwd: string): Promise<void>;
    /** 查询本机仓库，普通目录返回空。 */ repository(cwd: string): Promise<Repository | null>;
    /** 只读查询工作区实时 Git 差异摘要（不启动内核、不改写仓库）。 */
    gitDiffSummary(scope: ProviderScope, mode: GitDiffScope, baseRef?: string): Promise<GitReviewSummary>;
    /** 只读读取单个 Git 改动文件的前后纯文本详情。 */
    gitFileDiff(scope: ProviderScope, path: string, mode: GitDiffScope, baseRef?: string, oldPath?: string): Promise<GitFileDiffDetail>;
    /** 新建工作树；仅首发可携带当前目录下的草稿附件票据。 */
    createWorktree(cwd: string, request: WorktreeRequest, assetIds: string[]): Promise<WorktreeResult>;
    /** 按确认时的完整目录和分支复核后清理。 */
    removeWorktree(source: string, target: string, branch: string): Promise<void>;
    /** 当前进程内存快照。 */ resources(): Promise<Resources>;
    /** 仅返回本会话已登记且确实存在的普通文件引用。 */ existingFiles(chatId: string, paths: string[]): Promise<string[]>;
    /** 打开本会话中出现的文件，不启动内核。 */ previewFile(target: FileTarget): Promise<LocalFile>;
    /** 在默认浏览器中打开磁盘文件。 */ openInBrowser(target: FileTarget): Promise<void>;
    /** 注册临时网页，历史快照不授予静态资源目录。 */ mountPage(html: string, target?: FileTarget): Promise<string>;
    /** 撤销临时网页来源。 */ releasePage(url: string): Promise<void>;
    /** 列出已登记工作区的一层目录。 */ listEntries(cwd: string, dir?: string): Promise<WorkspaceEntry[]>;
    /** 读取工作区内的文本预览。 */ readEntry(cwd: string, file: string): Promise<WorkspaceText>;
    /** 在抽屉区域显示内嵌浏览器，默认打开 google.com。 */ browserShow(bounds: { x: number; y: number; width: number; height: number }, url?: string): Promise<void>;
    /** 隐藏内嵌浏览器。 */ browserHide(): Promise<void>;
  };
  /** 本机偏好。 */
  prefs: {
    /** 读取已保存偏好。 */ get(): Promise<Preferences>;
    /** 工作区与隐藏列表由具名工作区操作维护。 */ update(patch: Partial<Omit<Preferences, 'workspaces' | 'hiddenProjects'>>): Promise<void>;
  };
  /** 具名会话操作，不暴露任意命令通道。 */
  host: {
    /** 懒注册。 */ registerTab(input: Registration): Promise<TabDescriptor>;
    /** 唤醒内核。 */ activateTab(id: string): Promise<TabDescriptor>;
    /** 列表快照。 */ listTabs(): Promise<TabDescriptor[]>;
    /** 空闲休眠。 */ sleepTab(id: string): Promise<void>;
    /** 销毁会话槽位。 */ closeTab(id: string): Promise<void>;
    /** 建立持久化会话。 */ initSession(id: string, params: SessionInitParams): Promise<SessionStateSnapshot>;
    /** 只接收本窗口文件凭据，系统路径由主进程核定。 */
    sendPrompt(id: string, params: SessionPromptParams & {
      /** 页面不能直接提交文件路径。 */ attachments?: never;
      /** 页面不能绕过主进程指定 Worker 的附件下标。 */ imagePositions?: never;
      /** 当前草稿的附件引用。 */ assets?: ComposerAsset[];
      /** 已发送正文坐标中的图片凭据。 */ imageAnchors?: ImageAnchor[];
    }): Promise<void>;
    /** 停止当前轮。 */ abortSession(id: string): Promise<void>;
    /** 仅向原轮的指定实例补充消息或发送停止请求。 */
    controlSubagent(id: string, epoch: number, command: SubagentCommand): Promise<boolean>;
    /** 在不中断当前流式运行的前提下，从指定已完成历史节点克隆独立分支。 */
    cloneBranch(id: string, epoch: number, params: SessionCloneBranchParams): Promise<SessionCloneBranchResult>;
    /** 进入只读计划模式并按需临时切换 @plan 模型。 */
    planEnter(id: string, params?: SessionPlanEnterParams): Promise<PlanModeSnapshot>;
    /** 退出计划模式并还原进入前的工具集与模型。 */
    planExit(id: string): Promise<PlanModeSnapshot>;
    /** 实时写回当前会话的 local:// 计划草案。 */
    planUpdateDraft(id: string, params: SessionPlanUpdateDraftParams): Promise<SessionPlanUpdateDraftResult>;
    /** 结算当前计划审阅决策（compact / execute / keep / refine）。 */
    planReviewResolve(id: string, params: SessionPlanReviewResolveParams): Promise<SessionPlanReviewResolveResult>;
    /** 另存当前计划文件；pickPath 为真时弹出系统保存框（取消返回 null）。 */
    planSave(id: string, params?: SessionPlanSaveParams & {
      /** 是否通过系统保存框选择导出路径。 */ pickPath?: boolean;
      /** 系统保存框默认建议文件名。 */ suggestedName?: string;
    }): Promise<SessionPlanSaveResult | null>;
    /** 开关或切换精准模式。 */ preciseToggle(id: string, params?: SessionPreciseToggleParams): Promise<PreciseModeSnapshot>;
    /** 控制目标自治模式生命周期（引导访谈可携带当前草稿附件凭据）。 */
    goalAction(id: string, params: SessionGoalActionParams & {
      /** 页面不能直接提交文件路径。 */ attachments?: never;
      /** 页面不能绕过主进程指定 Worker 的附件下标。 */ imagePositions?: never;
      /** 引导目标访谈首轮随附的草稿附件引用。 */ assets?: ComposerAsset[];
      /** 相对于引导目标描述的图片凭据。 */ imageAnchors?: ImageAnchor[];
    }): Promise<GoalModeSnapshot>;
    /** 设置当前会话全局暂停闸门状态。 */ pauseSet(id: string, params: SessionPauseSetParams): Promise<PauseModeSnapshot>;
    /** 列出待触发定时提示。 */ scheduleList(id: string): Promise<ScheduleSnapshot>;
    /** 添加跨休眠定时提示。 */ scheduleAdd(id: string, params: SessionScheduleAddParams): Promise<SessionScheduleAddResult>;
    /** 取消单条或全部定时提示。 */ scheduleCancel(id: string, params?: SessionScheduleCancelParams): Promise<SessionScheduleCancelResult>;
    /** 立即派发指定定时提示。 */ scheduleRunNow(id: string, params: SessionScheduleRunNowParams): Promise<SessionScheduleRunNowResult>;
    /** 按原生对应界面获取作业，不传任意查询或生成参数。 */
    listSessionJobs(id: string, display?: 'overview' | 'full'): Promise<SessionJobsListResult>;
    /** 非消费式输出检查。 */ inspectSessionJob(ref: HostJobRef): Promise<SessionJobInspectionResult>;
    /** 按实例和代次停止单项。 */ cancelSessionJob(ref: HostJobRef): Promise<SessionCancelJobResult>;
    /** 当前项目服务与影响范围。 */ listProjectServices(id: string, epoch: number): Promise<ServiceDirectory>;
    /** 再次复核租约和实例。 */ stopProjectService(id: string, epoch: number, item: ServiceItem): Promise<ServiceStopResult>;
    /** 只读拉取后台服务脱敏日志。 */ readProjectServiceLogs(id: string, epoch: number, params: SessionReadServiceLogsParams): Promise<SessionReadServiceLogsResult>;
    /** 向活跃 Agent 交互式 PTY 写入用户输入。 */ terminalWrite(id: string, epoch: number, params: TerminalWriteParams): Promise<boolean>;
    /** 调整活跃 Agent 交互式 PTY 尺寸。 */ terminalResize(id: string, epoch: number, params: TerminalResizeParams): Promise<boolean>;
    /** 仅终止指定 Agent 交互式 PTY 命令。 */ terminalKill(id: string, epoch: number, params: TerminalKillParams): Promise<boolean>;
    /** 活跃模型。 */ listModels(id: string): Promise<ModelSummary[]>;
    /** 分页查看当前内核中最近已结算的上下文，缺失或过期返回空值。 */
    previewContext(id: string, query: ContextPreviewQuery): Promise<ContextPreviewPage | null>;
    /** 按归属回传答复。 */ respondUi(id: string, epoch: number, requestId: string, response: UiResponseBody): Promise<boolean>;
    /** 实时推送。 */ onEvent(cb: (event: HostControlEvent) => void): () => void;
  };
  /** 零内核本机多标签自用终端（不启动会话 Worker，关闭标签与退出即清理）。 */
  terminal: LocalTerminalApi;
  /** 自定义模型供应商配置（models.yml），密钥仅留在主进程与配置文件。 */
  customProviders: {
    /** 列出所有已配置供应商的脱敏摘要。 */ list(): Promise<ProviderSummary[]>;
    /** 新增或更新供应商并刷新冷态模型目录。 */ save(input: SaveProviderInput): Promise<{ providers: ProviderSummary[]; models: ModelSummary[] }>;
    /** 删除指定供应商并刷新冷态模型目录。 */ remove(id: string): Promise<{ providers: ProviderSummary[]; models: ModelSummary[] }>;
    /** 测试连接并从上游拉取可用模型列表。 */ fetchModels(input: FetchProviderModelsInput): Promise<DiscoveredProviderModel[]>;
  };
  /** 本地会话用量统计、53 周热力图与年度回顾（与 omp 终端共享 ~/.omp/stats.db）。 */
  usageStats: {
    /** 查询指定时间范围的总览、时间序列、热力图与模型/项目明细。 */ overview(range: UsageStatsRange, sync?: boolean): Promise<UsageOverviewSnapshot>;
    /** 查询指定年份的年度回顾（对齐 omp /wrapped）。 */ wrapped(year?: number, sync?: boolean): Promise<UsageWrappedSnapshot>;
    /** 查询今日轻量汇总（用于底部状态栏常驻显示）。 */ today(sync?: boolean): Promise<UsageTodaySummary>;
  };
}

declare global {
  interface Window {
    /** 受限桌面操作。 */ ompDesktop: Desktop;
  }
}
