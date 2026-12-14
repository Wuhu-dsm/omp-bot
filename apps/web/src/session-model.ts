import type {
  ArtifactRef,
  ExtensionUIRequest,
  MirroredUiState,
  ProjectedSessionEvent,
  UiEventEnvelope,
  UnknownOperationLedgerRecord,
  WorkbenchUsage,
  WorkerLifecycleSnapshot,
} from "@omp-bot/contracts";

/** 工作台上的同会话编辑模式，不发送未接通的终端命令。 */
export type ComposerMode = "standard" | "steer" | "follow_up";

/** 编辑框的选区，供同会话模拟粘贴使用。 */
export type EditorSelection = readonly [start: number, end: number];

/** 扩展信号展示的就近提示。 */
export interface EditorNotice {
  /** 事件游标用于识别独立通知。 */
  readonly cursor: number;
  /** 用户可见的通知正文。 */
  readonly message: string;
  /** 对应的提示级别。 */
  readonly level: "info" | "warning" | "error";
}

/** 扩展放在编辑框旁边的纯文本内容。 */
export interface EditorWidget {
  /** 不解释标记的纯文本行。 */
  readonly lines: readonly string[];
  /** 位于编辑框上方还是下方。 */
  readonly placement: "aboveEditor" | "belowEditor";
}

/** 快照与有序增量形成的单会话工作台视图。 */
export interface SessionView {
  /** 会话是否已核对过最新快照。 */
  readonly phase: "unloaded" | "loading" | "ready" | "error";
  /** 本轮重新读取历史的周期。 */
  readonly epoch: number;
  /** 之前已经连续确认的事件水位。 */
  readonly cursor: number;
  /** 当前快照之后的有序增量。 */
  readonly events: readonly UiEventEnvelope[];
  /** 原始待答请求，仅允许按本视图中的当前租约应答。 */
  readonly pending: ReadonlyMap<string, ExtensionUIRequest>;
  /** 尚不可确定结果的独立操作。 */
  readonly unknown: ReadonlyMap<string, UnknownOperationLedgerRecord>;
  /** 当前内核生命周期与隔离。 */
  readonly worker: WorkerLifecycleSnapshot | undefined;
  /** 代理是否正在执行轮次。 */
  readonly running: boolean;
  /** 上一次尚未恢复的暂停。 */
  readonly pause: Extract<ProjectedSessionEvent, { type: "agent_pause" }> | undefined;
  /** 最近的真实队列状态。 */
  readonly queue: Extract<ProjectedSessionEvent, { type: "queue_update" }> | undefined;
  /** 热流中的上下文用量和费用。 */
  readonly usage: WorkbenchUsage | undefined;
  /** 会话流内出现的工件，按身份去重。 */
  readonly artifacts: ReadonlyMap<string, ArtifactRef>;
  /** 用户输入和工具展开态的同步镜像。 */
  readonly mirror: MirroredUiState;
  /** 同会话的常规发送、插话或追问选择。 */
  readonly mode: ComposerMode;
  /** 扩展当前设置的会话副标题。 */
  readonly title: string | undefined;
  /** 工作中提示，空值时使用默认说明。 */
  readonly working: string | undefined;
  /** 扩展提供的状态栏条目。 */
  readonly statuses: ReadonlyMap<string, string>;
  /** 扩展提供的纯文本挂件。 */
  readonly widgets: ReadonlyMap<string, EditorWidget>;
  /** 最近尚未关闭的非阻塞通知。 */
  readonly notice: EditorNotice | undefined;
  /** 本次恢复失败的说明。 */
  readonly error: string | undefined;
}

/** 只为实际打开或收到信号的会话分配独立状态。 */
export function createSessionView(mirror: MirroredUiState): SessionView {
  return {
    phase: "unloaded",
    epoch: 0,
    cursor: 0,
    events: [],
    pending: new Map(),
    unknown: new Map(),
    worker: undefined,
    running: false,
    pause: undefined,
    queue: undefined,
    usage: undefined,
    artifacts: new Map(),
    mirror,
    mode: "standard",
    title: undefined,
    working: undefined,
    statuses: new Map(),
    widgets: new Map(),
    notice: undefined,
    error: undefined,
  };
}
