/** 桌面只发布工作台用例，原生目录授权、对账裁决和关停不属于渲染侧命令。 */
import type { ArtifactRef } from "./artifacts.js";
import type { ProjectedMessage, ProjectedSessionEvent, SessionUsage } from "./events.js";
import type { OperationOutcomePayload, UnknownOperationLedgerRecord } from "./outcomes.js";
import type {
  UiCommandEnvelope,
  UiEventEnvelope,
  UiReconciliationDecision,
  UiReconnectSnapshot,
} from "./ui-protocol.js";
import type { WorkerLifecycleSnapshot } from "./worker-lifecycle.js";

/** 已由宿主确认的检出位置，非 Git 项目没有分支。 */
export interface Checkout {
  /** 物理目录。 */
  readonly cwd: string;
  /** 当前分支或分离的提交标识。 */
  readonly branch: string | null;
}

/** 项目和可选择的现有检出，不隐含创建工作树或切换分支权限。 */
export interface DesktopProject extends Checkout {
  /** 同一仓库中可验证的现有工作树。 */
  readonly worktrees: readonly Checkout[];
}

/** 侧栏单条会话的只读摘要。 */
export interface DesktopSession {
  /** GUI 会话标识。 */
  readonly sessionId: string;
  /** 当前会话的物理工作目录。 */
  readonly cwd: string;
  /** 已解析的模型路由。 */
  readonly modelId: string | null;
  /** 显示标题。 */
  readonly title: string;
  /** 最近变更时间戳，单位为毫秒。 */
  readonly updatedAt: number;
  /** 执行进程状态。 */
  readonly worker: WorkerLifecycleSnapshot;
  /** 尚需人工回答的请求数。 */
  readonly pendingCount: number;
  /** 尚待核对的未知操作数。 */
  readonly unknownCount: number;
  /** 包含启动、执行、排队和人工等待，不包含空闲热槽。 */
  readonly running: boolean;
}

/** 桌面首次连接或刷新侧栏的数据。 */
export interface DesktopList {
  /** 宿主启动时指定的默认项目。 */
  readonly project: DesktopProject;
  /** 所有已登记的会话，按最近活动倒序。 */
  readonly sessions: readonly DesktopSession[];
  /** 活跃及尚未确认退出的执行进程数。 */
  readonly activeWorkers: number;
  /** 当前进程准入上限。 */
  readonly maxActiveWorkers: number;
}

/** 仅传递可证明的指标，缺失不视作零。 */
export interface WorkbenchUsage extends SessionUsage {
  /** 累计输入令牌。 */
  readonly input?: number;
  /** 累计输出令牌。 */
  readonly output?: number;
  /** 从缓存读出的令牌。 */
  readonly cacheRead?: number;
  /** 写入缓存的令牌。 */
  readonly cacheWrite?: number;
  /** 已知子任务开销，美元。 */
  readonly subagentCostUsd?: number;
  /** 已知顾问开销，美元。 */
  readonly advisorCostUsd?: number;
}

/** 原生历史的显示页，禁止携带原始记录。 */
export interface DesktopHistory {
  /** 本页按时间排列的投影。 */
  readonly messages: readonly ProjectedMessage[];
  /** 后续页面游标，空表示结束。 */
  readonly next: string | null;
  /** 会话最新已知用量。 */
  readonly usage?: WorkbenchUsage;
  /** 读取时的事件水位。 */
  readonly latestCursor?: number;
}

type RuntimeProjection<T extends ProjectedSessionEvent["type"]> = Extract<
  ProjectedSessionEvent,
  {
    /** 原生会话事件的判别类型。 */
    type: T;
  }
>;

/** 同一水位的租约状态与待处理快照。 */
export interface DesktopSnapshot extends UiReconnectSnapshot {
  /** 当前执行进程状态。 */
  readonly worker: WorkerLifecycleSnapshot;
  /** 是否仍有未结束的执行。 */
  readonly running: boolean;
  /** 水位时尚未解除的暂停，保留让出、等待及唤醒来源。 */
  readonly pause?: RuntimeProjection<"agent_pause">;
  /** 水位时尚未消费的队列，已采纳前缀仍不可取消。 */
  readonly queue?: RuntimeProjection<"queue_update">;
}

/** 通过身份、长度和摘要核对的单页原始字节。 */
export interface ArtifactPage {
  /** 标准编码的原始字节，不在多字节字符中间解码。 */
  readonly base64: string;
  /** 下一页从零开始的字节偏移。 */
  readonly next: number | null;
}

/** 只有冲突集为空，命令才已受理。 */
export interface DesktopCommandResult {
  /** 当前共用同一目录的其他执行会话。 */
  readonly conflicts: readonly DesktopSession[];
}

interface BySession {
  /** 目标会话标识。 */
  readonly sessionId: string;
}
interface ByOperation extends BySession {
  /** 需要核对的账本操作标识。 */
  readonly operationId: string;
}
interface ByDirectory {
  /** 主进程选择的目录或已授权物理位置。 */
  readonly cwd: string;
}

interface Requests {
  /** 读取启动信息。 */
  list: object;
  /** 让宿主打开系统目录选择器。 */
  pick: object;
  /** 查看已授权目录的检出位置。 */
  project: ByDirectory;
  /** 仅登记，不启动执行进程。 */
  create: ByDirectory;
  /** 获取当前水位待答及未知操作。 */
  snapshot: BySession;
  /** 从已有记录读取原生历史。 */
  history: BySession & {
    /** 上一页返回的游标。 */
    readonly after?: string;
  };
  /** 分页核验并读取已有引用。 */
  artifact: BySession & {
    /** 当前会话中的工件。 */
    readonly ref: ArtifactRef;
    /** 起始字节偏移。 */
    readonly offset: number;
  };
  /** 只允许普通会话命令与单次审批。 */
  command: {
    /** 经过渲染端安全子集校验的信封。 */
    readonly envelope: UiCommandEnvelope;
    /** 已明确接受共享风险的其他会话集合。 */
    readonly confirmed?: readonly string[];
  };
  /** 请求宿主弹出原生核对框，不携带决定。 */
  review: ByOperation;
  /** 仅 Main 可提交系统选择的路径。 */
  authorize: ByDirectory;
  /** 仅 Main 查询核对证据。 */
  candidate: ByOperation;
  /** 仅 Main 在原生弹窗确认后提交。 */
  decide: ByOperation & {
    /** 由宿主确认的动作，终态仍从账本读取。 */
    readonly decision: UiReconciliationDecision;
  };
}
interface Results {
  /** 启动信息。 */
  list: DesktopList;
  /** 取消时为空。 */
  pick: DesktopProject | null;
  /** 已验证的项目信息。 */
  project: DesktopProject;
  /** 新登记的会话。 */
  create: DesktopSession;
  /** 同步快照。 */
  snapshot: DesktopSnapshot;
  /** 消息页。 */
  history: DesktopHistory;
  /** 工件页。 */
  artifact: ArtifactPage;
  /** 命令准入结果。 */
  command: DesktopCommandResult;
  /** 真实原生对话框结果。 */
  review: "cancelled" | UiReconciliationDecision;
  /** 授权后的物理目录信息。 */
  authorize: DesktopProject;
  /** 只有仍为未知的操作可供核对。 */
  candidate: {
    /** 原操作。 */
    readonly record: UnknownOperationLedgerRecord;
    /** 真实迟到回执。 */
    readonly late?: OperationOutcomePayload;
  };
  /** 对账结果通过账本事件广播。 */
  decide: null;
}

type Request<K extends keyof Requests> = {
  [P in K]: Requests[P] & {
    /** 唯一请求类别。 */
    readonly type: P;
  };
}[K];
/** 渲染侧可调用的窄接口。 */
export type DesktopRequest = Request<Exclude<keyof Requests, "authorize" | "candidate" | "decide">>;
/** 宿主与控制面之间的私有接口。 */
export type HostRequest = Request<Exclude<keyof Requests, "pick" | "review">>;
/** 桌面请求的对应返回值。 */
export type DesktopResult<R extends DesktopRequest> = Results[R["type"]];
/** 宿主请求的对应返回值。 */
export type HostResult<R extends HostRequest> = Results[R["type"]];
/** 由控制面或原生通知发起的界面更新。 */
export type DesktopNotice =
  | UiEventEnvelope
  | (BySession & {
      /** 只定位，不代用户操作。 */
      readonly type: "focus";
    })
  | {
      /** 控制面断开，禁止自动重发。 */
      readonly type: "disconnected";
    };
/** 沙箱暴露的完整接口。 */
export interface DesktopBridge {
  /** 发起受限请求。 */
  request<R extends DesktopRequest>(request: R): Promise<DesktopResult<R>>;
  /** 注册通知接收函数并返回注销函数。 */
  subscribe(listener: (event: DesktopNotice) => void): () => void;
}
/** 从主进程到控制面的私有信封。 */
export interface HostCall {
  /** 只用于匹配响应，不是操作幂等键。 */
  readonly id: number;
  /** 可信宿主请求。 */
  readonly request: HostRequest;
}
/** 可靠有序端口上的分片响应。 */
export interface HostChunk {
  /** 原请求编号。 */
  readonly id: number;
  /** 响应 JSON 的一段文本。 */
  readonly chunk: string;
  /** 最后一段到达才能反序列化。 */
  readonly last: boolean;
}
