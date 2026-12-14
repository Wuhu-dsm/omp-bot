import {
  type DesktopNotice,
  type HostChunk,
  hasOnlyKeys,
  isNonEmptyString,
  isNonNegativeInt,
  isPositiveInt,
  isRecord,
  validateUiEventEnvelope,
  validateWireFrameBudget,
} from "@omp-bot/contracts";

/** 私有 IPC 通道不交给网页。 */
export const CHANNEL = {
  request: "omp-desktop:request",
  more: "omp-desktop:more",
  listen: "omp-desktop:listen",
  notice: "omp-desktop:notice",
} as const;

/** 主进程发送给网页的固定提示，不透传内部错误。 */
export const DESKTOP_ERROR = {
  request: "桌面工作台未能完成请求",
  invalid: "桌面请求无效或不被允许",
  control: "控制面未能完成请求",
  disconnected: "控制面已断开；不会自动重发请求",
  stale: "核对证据已变化，请重新打开核对",
  nativeBusy: "请先完成已打开的系统对话框",
} as const;

const HOST_ERRORS = [
  "工件不可用或内容校验失败",
  "会话历史不可读",
  "控制面未受理操作",
  "此请求正在处理",
  "尚无可采纳的迟到回执",
  "请求正文超过 64 KiB",
  "交互已撤销或已处理",
  "原请求未开放此审批范围",
  "本地服务繁忙，请稍后重试",
  "客户端请求已受理",
  "请求与当前会话或租约状态不符",
  "本地请求格式无效",
  "操作没有匹配的未知结果或迟到回执",
  "会话正在只读隔离，不能修改",
  "会话版本不兼容，不能修改",
] as const;
type HostErrorMessage = (typeof HOST_ERRORS)[number];
type ErrorMessage = (typeof DESKTOP_ERROR)[keyof typeof DESKTOP_ERROR] | HostErrorMessage;
const publicErrors: readonly string[] = [...Object.values(DESKTOP_ERROR), ...HOST_ERRORS];

/** 后续分片须绑定原响应和准确位置，不能跳页或重读。 */
export interface ReplyCursor {
  /** 本文档中的响应标识。 */
  readonly id: number;
  /** 下一分片从零开始的序号。 */
  readonly index: number;
}

/** 通向预加载的最终线级分片。 */
export interface ReplyChunk extends HostChunk, ReplyCursor {}

/** 核对分片读取游标，仅接受已编排的后续页。 */
export function isReplyCursor(value: unknown): value is ReplyCursor {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, "id", "index") &&
    isPositiveInt(value.id) &&
    isPositiveInt(value.index)
  );
}

/** 核对 Utility 的分片及最终 JSON 字节预算。 */
export function isHostChunk(value: unknown): value is HostChunk {
  return isRecord(value) && hasOnlyKeys(value, "id", "chunk", "last") && isChunk(value);
}

/** 预加载重验原生响应分片，不接收不匹配的顺序或响应号。 */
export function isReplyChunk(value: unknown, index: number, id?: number): value is ReplyChunk {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, "id", "index", "chunk", "last") &&
    isNonNegativeInt(value.index) &&
    value.index === index &&
    (id === undefined || value.id === id) &&
    isChunk(value)
  );
}

function isChunk(value: Record<string, unknown>): boolean {
  return (
    isPositiveInt(value.id) &&
    typeof value.chunk === "string" &&
    value.chunk !== "" &&
    typeof value.last === "boolean" &&
    validateWireFrameBudget(value).ok
  );
}

/** 只接受契约定义的事件及两类本地通知。 */
export function isDesktopNotice(value: unknown): value is DesktopNotice {
  if (!isRecord(value)) return false;
  if (value.type === "focus") {
    return (
      hasOnlyKeys(value, "type", "sessionId") &&
      isNonEmptyString(value.sessionId) &&
      validateWireFrameBudget(value).ok
    );
  }
  if (value.type === "disconnected") return hasOnlyKeys(value, "type");
  return validateUiEventEnvelope(value).ok;
}

/** 只有明确选择的公共错误可以越过主进程边界。 */
export class DesktopError extends Error {
  constructor(message: ErrorMessage) {
    super(message);
  }
}

/** 将主进程错误转换成安全提示。 */
export function safeErrorMessage(error: unknown): string {
  return error instanceof DesktopError ? error.message : DESKTOP_ERROR.request;
}

/** 所有分片到齐后解码，工具大小限额则由逐个事件的契约检查施加。 */
export function decodeReply(text: string, source: "host" | "desktop"): unknown {
  const decoded: unknown = JSON.parse(text);
  if (isRecord(decoded)) {
    if (decoded.ok === true && hasOnlyKeys(decoded, "ok", "value") && "value" in decoded) {
      return decoded.value;
    }
    if (
      decoded.ok === false &&
      hasOnlyKeys(decoded, "ok", "message") &&
      typeof decoded.message === "string"
    ) {
      if (source === "host") {
        const known = HOST_ERRORS.find((message) => message === decoded.message);
        throw new DesktopError(known ?? DESKTOP_ERROR.control);
      }
      if (publicErrors.includes(decoded.message)) throw new Error(decoded.message);
    }
  }
  throw new DesktopError(DESKTOP_ERROR.request);
}

/** 预加载只保留公共提示，不显示 Electron 的通道错误、堆栈或原始载荷。 */
export function rendererError(error: unknown): Error {
  return new Error(
    error instanceof Error && publicErrors.includes(error.message)
      ? error.message
      : DESKTOP_ERROR.request,
  );
}
