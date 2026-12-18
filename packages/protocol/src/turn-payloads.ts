import type { ComputerActivity } from "./computer.ts";
import type { InputReceipt } from "./input.ts";
import type { ReadFacts } from "./read.ts";
import type { ToolPresentation } from "./specialized.ts";

/** 消息结束时的桌面展示内容。 */
export interface MessageEndPayload {
  /** 正文，不包含推理内容。 */
  text: string;
  /** 原生后续消息实际送达的定时项编号，不消耗普通插话的附件回执。 */
  scheduleId?: number;
  /** 用户实际送达的原位图片回执，坐标与脱敏后的正文对应。 */
  positionedInputs?: InputReceipt[];
  /** SDK 报告的用量；没有计量时不填。 */
  usage?: {
    /** 输入词元数。 */
    input: number;
    /** 输出词元数。 */
    output: number;
    /** SDK 记录的本次模型请求耗时（毫秒），不含工具执行和等待审批。 */
    durationMs?: number;
    /** SDK 报告的美元费用。 */
    cost?: number;
  };
  /** 本条助手消息是否发起工具调用；false 表示无后续工具调用的最终回复。 */
  toolUse?: boolean;
  /** 已脱敏的失败原因。 */
  error?: string;
}

/** 用于工具预览的只读文本快照。 */
export interface ToolSnapshot {
  /** 操作实际指向的文件路径。 */ path: string;
  /** 读取时或改动后的内容。 */ text: string;
  /** 改动前内容，新建文件为空字符串。 */ before?: string;
  /** 单段读取的首行（从 1 开始）。 */ start?: number;
  /** 单段读取的末行。 */ end?: number;
}

/** SDK 按内容寻址的图片快照，不包含工作区路径或图像字节。 */
export interface ToolImageRef {
  /** SDK Blob 引用。 */ ref: string;
  /** 图片的实际媒体类型。 */ mimeType: string;
}

/** 工具进度或结束事件的桌面展示内容。 */
export interface ToolEventPayload {
  /** 与磁盘授权分离的当次读取事实。 */
  read?: ReadFacts;
  /** 用户未批准本次调用，工具没有执行。 */
  denied?: true;
  /** 当前可见的累计输出。 */
  text?: string;
  /** 相对于上一事件追加的输出。 */
  delta?: string;
  /** SDK 报告的实际退出码。 */
  exitCode?: number;
  /** 可获得的单文件操作快照。 */ snapshot?: ToolSnapshot;
  /** 批量编辑中有完整前后版本且写入成功的各项，受单帧总量约束。 */ snapshots?: ToolSnapshot[];
  /** 无完整文本快照时，SDK 确认的实际读取路径。 */
  readPath?: string;
  /** 无法定位文本行的原因；按实际读取时的限制解释历史记录。 */
  rangeIssue?: "summary" | "unverified" | {
    /** 当时允许保存的最大全文字节数。 */ limitBytes: number;
  };
  /** 生成工具按结果顺序返回的图片。 */ generatedImages?: ToolImageRef[];
  /** 成功的 Eval 调用按 SDK 结果顺序返回的图片，仅供按需读取。 */ evalImages?: ToolImageRef[];
  /** 读取时的图片。 */ image?: ToolImageRef;
  /** 原生电脑调用和确认状态，仅替换本次调用。 */ computer?: ComputerActivity[];
  /** 专用卡片的原生结果事实，与原始输出并存。 */ presentation?: ToolPresentation;
}
