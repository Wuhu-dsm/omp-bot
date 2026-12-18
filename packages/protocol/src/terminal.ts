/** 交互式终端 PTY 与后台服务只读日志流协议契约（M3-S3）。 */
import type { ServiceItem } from "./services.ts";

/** 向活跃 Agent 交互式 PTY 写入输入数据参数。 */
export interface TerminalWriteParams {
  /** 运行期唯一终端会话标识。 */
  terminalId: string;
  /** 要写入 PTY 标准输入的 UTF-8 文本或控制序列。 */
  data: string;
}

/** 调整活跃 Agent 交互式 PTY 尺寸参数。 */
export interface TerminalResizeParams {
  /** 运行期唯一终端会话标识。 */
  terminalId: string;
  /** 终端列数（>= 2）。 */
  cols: number;
  /** 终端行数（>= 2）。 */
  rows: number;
}

/** 仅终止指定 Agent 交互式 PTY 命令参数（不中断整轮对话）。 */
export interface TerminalKillParams {
  /** 运行期唯一终端会话标识。 */
  terminalId: string;
}

/** Agent 交互式 PTY 开启事件负载。 */
export interface TerminalOpenedPayload {
  /** 运行期唯一终端会话标识。 */
  terminalId: string;
  /** 对应的模型 Bash 工具调用标识（用于与对话流工具行双向联动）。 */
  toolCallId?: string;
  /** 已脱敏的原始执行命令摘要。 */
  command: string;
  /** 进程启动时的工作目录。 */
  cwd: string;
  /** 初始列数。 */
  cols: number;
  /** 初始行数。 */
  rows: number;
  /** 启动时间戳（毫秒）。 */
  startedAt: number;
}

/** Agent 交互式 PTY 实时输出数据块负载（经 16ms / 有界合批）。 */
export interface TerminalDataPayload {
  /** 运行期唯一终端会话标识。 */
  terminalId: string;
  /** UTF-8 终端输出片段（含 ANSI 转义序列）。 */
  chunk: string;
}

/** Agent 交互式 PTY 结束事件负载。 */
export interface TerminalClosedPayload {
  /** 运行期唯一终端会话标识。 */
  terminalId: string;
  /** 对应的模型 Bash 工具调用标识。 */
  toolCallId?: string;
  /** 进程退出码（被中止或超时时可能缺省）。 */
  exitCode?: number;
  /** 是否由用户手动终止或中止信号取消。 */
  cancelled: boolean;
  /** 是否因超时结束。 */
  timedOut: boolean;
}

/** 读取后台项目服务只读日志参数。 */
export interface SessionReadServiceLogsParams {
  /** 守护进程服务单元标识。 */
  serviceId: string;
  /** 服务实例代次（防止跨重启误读）。 */
  generation: string;
  /** 本次读取的最大尾部行数，默认 400。 */
  lines?: number;
  /** 上次读取的已写字节位置；非跟随读取始终返回完整尾窗。 */
  cursor?: number;
}

/** 后台项目服务只读日志读取结果。 */
export interface SessionReadServiceLogsResult {
  /** 当前查询状态。 */
  status: "ready" | "inactive" | "not_found" | "changed" | "unknown";
  /** 脱敏后的完整日志尾窗，保留 ANSI 色彩；空字符串表示当前无可见输出。 */
  text?: string;
  /** 守护进程本次读取对应的已写字节位置，不是分片起点。 */
  cursor?: number;
  /** 已脱敏的服务启动命令。 */
  command?: string;
  /** 本次读取附带的最新服务状态快照。 */
  service?: ServiceItem;
}

/** 校验 terminal.write 参数结构。 */
export function isTerminalWriteParams(input: unknown): input is TerminalWriteParams {
  const value = input as Partial<TerminalWriteParams> | undefined;
  return typeof value?.terminalId === "string" && value.terminalId.length > 0 && typeof value.data === "string";
}

/** 校验 terminal.resize 参数结构。 */
export function isTerminalResizeParams(input: unknown): input is TerminalResizeParams {
  const value = input as Partial<TerminalResizeParams> | undefined;
  return (
    typeof value?.terminalId === "string" &&
    value.terminalId.length > 0 &&
    typeof value.cols === "number" &&
    Number.isInteger(value.cols) &&
    value.cols >= 2 &&
    value.cols <= 500 &&
    typeof value.rows === "number" &&
    Number.isInteger(value.rows) &&
    value.rows >= 2 &&
    value.rows <= 200
  );
}

/** 校验 terminal.kill 参数结构。 */
export function isTerminalKillParams(input: unknown): input is TerminalKillParams {
  const value = input as Partial<TerminalKillParams> | undefined;
  return typeof value?.terminalId === "string" && value.terminalId.length > 0;
}

/** 校验 session.read_service_logs 参数结构。 */
export function isSessionReadServiceLogsParams(input: unknown): input is SessionReadServiceLogsParams {
  const value = input as Partial<SessionReadServiceLogsParams> | undefined;
  return (
    typeof value?.serviceId === "string" &&
    value.serviceId.length > 0 &&
    typeof value.generation === "string" &&
    value.generation.length > 0 &&
    (value.lines === undefined || (typeof value.lines === "number" && Number.isInteger(value.lines) && value.lines > 0 && value.lines <= 4000)) &&
    (value.cursor === undefined || (typeof value.cursor === "number" && Number.isInteger(value.cursor) && value.cursor >= 0))
  );
}
