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

/** 检查数组的每个位置（包括空洞）。 */
export function isArrayOf<T>(value: unknown, check: (entry: unknown) => entry is T): value is T[];
export function isArrayOf(value: unknown, check: (entry: unknown) => boolean): boolean;
export function isArrayOf(value: unknown, check: (entry: unknown) => boolean): boolean {
  if (!Array.isArray(value)) return false;
  for (const entry of value) if (!check(entry)) return false;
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

/** 检查结构与数值能经由 JSON 往返，拒绝循环引用。 */
export function isJsonValue(value: unknown): value is JsonValue {
  return checkJsonValue(value, new Set());
}

function checkJsonValue(value: unknown, ancestors: Set<object>): boolean {
  if (value === null || typeof value === "boolean" || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (!(Array.isArray(value) || isRecord(value)) || ancestors.has(value)) return false;
  ancestors.add(value);
  const valid = Array.isArray(value)
    ? isArrayOf(value, (item) => checkJsonValue(item, ancestors))
    : Object.values(value).every((item) => checkJsonValue(item, ancestors));
  ancestors.delete(value);
  return valid;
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
