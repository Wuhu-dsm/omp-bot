import type { ManagedModelIdentity, SessionSourceKind, UiErrorCode } from "@omp-bot/contracts";

/** 从关系索引读取的会话元数据。 */
export type SessionRow = {
  /** GUI 会话标识。 */
  sessionId: string;
  /** 受信工作目录。 */
  cwd: string;
  /** 唯一允许读取的原生 JSONL 文件。 */
  sessionFile: string | null;
  /** 上次确认的模型标识。 */
  modelId: string | null;
  /** 上次确认的结构化模型身份；旧数据或尚未就绪时为空。 */
  modelIdentity: ManagedModelIdentity | null;
  /** 会话创建方式。 */
  sourceKind: SessionSourceKind;
  /** 导入时保留的末尾历史节点。 */
  importBoundaryEntryId: string | null;
  /** 继承的最大定时任务标识，新建会话为零。 */
  inheritedThrough: number;
  /** 用户明确重新确认继承任务的时间。 */
  schedulesReconfirmedAt: string | null;
  /** 最后分配的租约纪元。 */
  leaseEpoch: number;
  /** 由外层确认退出前不可清空的写者 PID。 */
  writerPid: number | null;
  /** 已持久化的最新事件游标。 */
  cursor: number;
};

/** 注册受管会话时的输入行；未提供结构化模型身份时按空值登记。 */
export type RegisterSessionInput = Omit<
  SessionRow,
  "leaseEpoch" | "writerPid" | "cursor" | "modelIdentity"
> & {
  /** 可选的结构化模型身份。 */
  modelIdentity?: ManagedModelIdentity | null;
};

/** 导入或分叉会话时的注册输入。 */
export type RegisterCopyInput = Omit<
  RegisterSessionInput,
  "schedulesReconfirmedAt" | "inheritedThrough"
>;

/** 可候选派发的单次定时提示。 */
export type DuePrompt = {
  /** 提示归属的会话。 */
  sessionId: string;
  /** 原生十进制定时任务标识。 */
  scheduledPromptId: string;
  /** 在 JSONL 中读取的提示正文。 */
  text: string;
  /** 定时触发的时间戳。 */
  dueAt: number;
  /** 一次性投递纪元，不因重启或失败递增。 */
  deliveryEpoch: number;
};

/** 某一轮某一路径已归属的净差异。 */
export type TurnDiffChange = {
  /** 相对工作区的路径。 */
  path: string;
  /** 路径的净变化类型。 */
  status: "added" | "modified" | "deleted";
  /** 供只读审查的补丁。 */
  patch: string;
};

/** 向本地入口报告可分类的账本冲突。 */
export class StoreError extends Error {
  /** UI 入口可无歧义映射的错误分类。 */
  readonly code: UiErrorCode;
  /** 普通竞争仅跳过本次唤醒，不隔离会话。 */
  readonly retryable: boolean;

  constructor(code: UiErrorCode, message: string, retryable = false) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}
