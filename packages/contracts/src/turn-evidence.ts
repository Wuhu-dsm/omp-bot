/** Worker 与控制面的只读证据格式；文件正文只以独立字节镜像保存。 */
import { hasOnlyKeys, isNonEmptyString, isPositiveInt, isRecord } from "./validators.js";

/** 私有工件目录下与普通展示工件隔离的子树。 */
export const TURN_EVIDENCE_DIR = "turn-evidence";
/** 单次捕获允许持久化的最大字节数。 */
export const TURN_IMAGE_MAX_BYTES = 16 * 1024 * 1024;

/** 已投递原生用户节点；轮次 ID 直接使用节点 ID。 */
export interface TurnOwner {
  /** 原生 JSONL 用户节点 ID。 */
  readonly turnId: string;
  /** 提交与原生用户消息共用的毫秒时间戳。 */
  readonly userTimestamp: number;
}

/** 镜像使用本意图目录内固定的 before.bin、after.bin，null 表示路径不存在。 */
export interface TurnImage {
  /** 镜像原始字节数。 */
  readonly bytes: number;
  /** 原始字节的 SHA-256 小写十六进制。 */
  readonly sha256: string;
}

/** 落笔前固定的逐写意图；仅 completion 标记及账本同时确认才纳入索引。 */
export interface TurnWriteEvidence extends TurnOwner {
  /** GUI 会话身份。 */
  readonly sessionId: string;
  /** 原始写入租约纪元。 */
  readonly leaseEpoch: number;
  /** 独立文件操作 ID，也是本意图目录名称。 */
  readonly writeId: string;
  /** 原生工具调用 ID。 */
  readonly callId: string;
  /** 受管执行器分配的作者身份。 */
  readonly actor: "main" | `task:${string}`;
  /** 子任务的父调用；主代理无父调用。 */
  readonly parentCallId: string | null;
  /** 已确认物理范围的项目相对路径。 */
  readonly path: string;
  /** 原生 Windows 大小写表计算的项目相对路径键。 */
  readonly pathKey: string;
  /** 同轮同路径上一个已确认写入，无则是链起点。 */
  readonly previousWriteId: string | null;
  /** 当前落笔前的同句柄镜像。 */
  readonly before: TurnImage | null;
  /** 当前落笔预期并经同句柄确认的后像。 */
  readonly after: TurnImage | null;
}

/** 校验意图目录名称和链中操作身份。 */
export function isTurnWriteId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(value)
  );
}

function isImage(value: unknown): value is TurnImage | null {
  return (
    value === null ||
    (isRecord(value) &&
      hasOnlyKeys(value, "bytes", "sha256") &&
      typeof value.bytes === "number" &&
      Number.isSafeInteger(value.bytes) &&
      value.bytes >= 0 &&
      value.bytes <= TURN_IMAGE_MAX_BYTES &&
      typeof value.sha256 === "string" &&
      /^[\da-f]{64}$/.test(value.sha256))
  );
}

function isId(value: unknown): value is string {
  return isNonEmptyString(value) && value.length <= 256;
}

/** 在私有存储冷读时拒绝畸形、不支持或无法归属的证据。 */
export function isTurnWriteEvidence(value: unknown): value is TurnWriteEvidence {
  return (
    isRecord(value) &&
    hasOnlyKeys(
      value,
      "sessionId",
      "leaseEpoch",
      "writeId",
      "turnId",
      "userTimestamp",
      "callId",
      "actor",
      "parentCallId",
      "path",
      "pathKey",
      "previousWriteId",
      "before",
      "after",
    ) &&
    isId(value.sessionId) &&
    isPositiveInt(value.leaseEpoch) &&
    isTurnWriteId(value.writeId) &&
    isId(value.turnId) &&
    isPositiveInt(value.userTimestamp) &&
    isId(value.callId) &&
    (value.actor === "main"
      ? value.parentCallId === null
      : typeof value.actor === "string" &&
        value.actor.startsWith("task:") &&
        isTurnWriteId(value.actor.slice(5)) &&
        isId(value.parentCallId)) &&
    isNonEmptyString(value.path) &&
    value.path.length <= 2048 &&
    !/[\\:\p{Cc}]/u.test(value.path) &&
    value.path.split("/").every((part) => part !== "" && part !== "." && part !== "..") &&
    typeof value.pathKey === "string" &&
    value.pathKey.length === value.path.length &&
    !/[\\:\p{Cc}]/u.test(value.pathKey) &&
    value.pathKey.split("/").every((part) => part !== "" && part !== "." && part !== "..") &&
    (value.previousWriteId === null ||
      (isTurnWriteId(value.previousWriteId) && value.previousWriteId !== value.writeId)) &&
    isImage(value.before) &&
    isImage(value.after) &&
    (value.before !== null || value.after !== null)
  );
}

/** null（不存在）必须与空文件区分。 */
export function sameTurnImage(first: TurnImage | null, second: TurnImage | null): boolean {
  return (
    first === second ||
    (first !== null &&
      second !== null &&
      first.bytes === second.bytes &&
      first.sha256 === second.sha256)
  );
}
