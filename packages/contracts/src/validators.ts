/** 跨宿主运行时共同提供的 UTF-8 编码接口。 */
declare const TextEncoder: new () => {
  /** 将字符串编码成 UTF-8 字节。 */
  encode(value: string): Uint8Array;
};

const utf8 = new TextEncoder();

/** 契约校验失败原因。 */
export type ContractErrorCode =
  | "invalid_payload"
  | "invalid_lease_header"
  | "stale_lease"
  | "duplicate_seq"
  | "seq_gap"
  | "frame_too_large"
  | "invalid_worker_transition"
  | "worker_pinned"
  | "worker_exit_unconfirmed"
  | "unauthorized_token"
  | "invalid_origin"
  | "duplicate_client_request"
  | "lease_conflict"
  | "ui_request_consumed"
  | "approval_scope_forbidden"
  | "outcome_unknown_blocked"
  | "session_readonly_quarantined";

/** 可跨宿主传递的结构化诊断。 */
export interface ContractValidationError {
  /** 稳定的机器可读错误码。 */
  readonly code: ContractErrorCode;
  /** 面向用户或开发者的简体中文诊断。 */
  readonly message: string;
}

/** 纯函数的校验结果。 */
export type ValidationResult<T, E extends ContractValidationError = ContractValidationError> =
  | {
      /** 校验成功。 */
      readonly ok: true;
      /** 已校验的值。 */
      readonly value: T;
    }
  | {
      /** 校验失败。 */
      readonly ok: false;
      /** 失败诊断。 */
      readonly error: E;
    };

/** 创建成功结果。 */
export function ok<T>(value: T): ValidationResult<T, never> {
  return { ok: true, value };
}

/** 创建失败结果。 */
export function fail(code: ContractErrorCode, message: string): ValidationResult<never> {
  return { ok: false, error: { code, message } };
}

/** 判断是否为字面量记录或无原型记录。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 判断是否为非空且非纯空白的字符串。 */
export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

const isoTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** 校验带时区的时间戳，拒绝 Date.parse 自动滚入下月的日期。 */
export function isValidIsoTimestamp(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !isoTimestamp.test(value) ||
    !Number.isFinite(Date.parse(value))
  ) {
    return false;
  }
  const day = Number(value.slice(8, 10));
  if (day <= 28) return true;
  const month = Number(value.slice(5, 7));
  if (month !== 2) return day <= 30 || (month !== 4 && month !== 6 && month !== 9 && month !== 11);
  const year = Number(value.slice(0, 4));
  return day === 29 && year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/** 判断是否为可精确传输的非负整数。 */
export function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** 判断是否为可精确传输的正整数。 */
export function isPositiveInt(value: unknown): value is number {
  return isNonNegativeInt(value) && value > 0;
}

/** 判定是否为字符串数组。 */
export function isStringArray(value: unknown): value is readonly string[] {
  return isArrayOf(value, (entry) => typeof entry === "string");
}

/** 检查数组的每个位置，拒绝空洞。 */
export function isArrayOf<T>(value: unknown, check: (entry: unknown) => entry is T): value is T[];
export function isArrayOf(value: unknown, check: (entry: unknown) => boolean): boolean;
export function isArrayOf(value: unknown, check: (entry: unknown) => boolean): boolean {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i++) {
    if (!(i in value) || !check(value[i])) return false;
  }
  return true;
}

/** 检查可省略的字段；显式 undefined 与省略一致。 */
export function isOptional(value: unknown, check: (entry: unknown) => boolean): boolean {
  return value === undefined || check(value);
}

/** 检查记录没有超出约定的线上字段。 */
export function hasOnlyKeys(value: Record<string, unknown>, ...keys: string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

/** 可以无损经由 JSON 传输的值。 */
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | JsonRecord;

/** 以字符串为键的 JSON 记录。 */
export interface JsonRecord {
  /** 按键关联的可序列化字段值。 */
  readonly [key: string]: JsonValue;
}

/** JSON 载荷容器最多允许嵌套的层数。 */
export const MAX_JSON_VALIDATION_DEPTH = 64;

type JsonContainerCursor = {
  /** 下一个待检查的位置。 */
  index: number;
} & (
  | {
      /** 当前访问的数组。 */
      readonly array: readonly unknown[];
    }
  | {
      /** 当前访问的记录。 */
      readonly record: Record<string, unknown>;
      /** 记录自身的可枚举键。 */
      readonly keys: readonly string[];
    }
);

/** 检查 JSON 值的结构和深度，拒绝循环及稀疏数组。 */
export function isJsonValue(value: unknown): value is JsonValue {
  let current = value;
  let stack: JsonContainerCursor[] | undefined;
  let ancestors: Set<object> | undefined;
  while (true) {
    if (current !== null && typeof current !== "boolean" && typeof current !== "string") {
      if (typeof current === "number") {
        if (!Number.isFinite(current)) return false;
      } else {
        if (!Array.isArray(current) && !isRecord(current)) return false;
        stack ??= [];
        ancestors ??= new Set();
        if (stack.length === MAX_JSON_VALIDATION_DEPTH || ancestors.has(current)) return false;
        ancestors.add(current);
        stack.push(
          Array.isArray(current)
            ? { array: current, index: 0 }
            : { record: current, keys: Object.keys(current), index: 0 },
        );
      }
    }

    let top = stack?.at(-1);
    while (top) {
      const index = top.index++;
      if ("array" in top) {
        if (index < top.array.length) {
          if (!(index in top.array)) return false;
          current = top.array[index];
          break;
        }
        ancestors?.delete(top.array);
      } else {
        const key = top.keys[index];
        if (key !== undefined) {
          current = top.record[key];
          break;
        }
        ancestors?.delete(top.record);
      }
      stack?.pop();
      top = stack?.at(-1);
    }
    if (!top) return true;
  }
}

/** 检查字符串键记录及其中的 JSON 值。 */
export function isJsonRecord(value: unknown): value is JsonRecord {
  return isRecord(value) && isJsonValue(value);
}

/** 测量字符串的 UTF-8 字节数。 */
export function measureUtf8Bytes(value: string): number {
  return utf8.encode(value).byteLength;
}

/** 测量最终 JSON 字节数；无法编码的值没有线上长度。 */
export function measureJsonUtf8Bytes(value: unknown): number {
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    throw new TypeError("值无法序列化为 JSON");
  }
  if (json === undefined) throw new TypeError("值无法序列化为 JSON");
  return measureUtf8Bytes(json);
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** 截取 UTF-8 字节预算内的最长前缀，不拆代理对。 */
export function truncateUtf8Safe(value: string, maxBytes: number): string {
  if (!(maxBytes > 0)) return "";
  let i = 0;
  let bytes = 0;
  while (i < value.length) {
    const code = value.charCodeAt(i);
    const pair = isHighSurrogate(code) && isLowSurrogate(value.charCodeAt(i + 1));
    bytes += pair ? 4 : code <= 0x7f ? 1 : code <= 0x7ff ? 2 : 3;
    if (bytes > maxBytes) return value.slice(0, i);
    i += pair ? 2 : 1;
  }
  return value;
}

/** 按最终 JSON 字节裁剪预览；构帧函数须原样嵌入预览，且其余字段不变。 */
export function trimPreviewToJsonFrameBudget(
  buildFrame: (previewText: string) => unknown,
  rawPreview: string,
  maxFrameBytes: number,
): string {
  const overhead = measureJsonUtf8Bytes(buildFrame(""));
  if (!(overhead <= maxFrameBytes)) throw new RangeError("空预览帧已超过字节预算");
  let start = 0;
  let end = Math.min(rawPreview.length, Math.floor(maxFrameBytes - overhead));
  while (start < end) {
    const mid = start + Math.ceil((end - start) / 2);
    const prefix = safePrefix(rawPreview, mid);
    if (measureJsonUtf8Bytes(buildFrame(prefix)) <= maxFrameBytes) start = mid;
    else end = mid - 1;
  }
  return safePrefix(rawPreview, start);
}

function safePrefix(value: string, end: number): string {
  if (isHighSurrogate(value.charCodeAt(end - 1)) && isLowSurrogate(value.charCodeAt(end))) {
    return value.slice(0, end - 1);
  }
  return end === value.length ? value : value.slice(0, end);
}
