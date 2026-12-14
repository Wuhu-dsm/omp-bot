/** 分段编码 JSON，预算探测与落盘都不创建大载荷的整份序列化副本。 */

import { Buffer } from "node:buffer";
import type { JsonValue } from "@omp-bot/contracts";
import { isJsonValue, isRecord } from "@omp-bot/contracts";

const chunkChars = 16 * 1024;

/** 外置工件的预览采样上限，仍须按最终整帧的字节预算缩减。 */
export const ARTIFACT_PREVIEW_CHARS = 4_096;

/** 截到 UTF-16 边界，不拆开已有的代理对。 */
export function safeEnd(text: string, end: number): number {
  const high = text.charCodeAt(end - 1);
  const low = text.charCodeAt(end);
  return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff ? end - 1 : end;
}

/** 对 UTF-8 文本分段，同一对代理项始终在同一段。 */
export function* textPieces(text: string): Generator<string> {
  for (let start = 0; start < text.length; ) {
    const end = safeEnd(text, Math.min(start + chunkChars, text.length));
    yield text.slice(start, end);
    start = end;
  }
}

function* jsonString(text: string): Generator<string> {
  if (text.length <= chunkChars) {
    yield JSON.stringify(text);
    return;
  }
  yield '"';
  for (const part of textPieces(text)) yield JSON.stringify(part).slice(1, -1);
  yield '"';
}

function omitted(value: unknown): boolean {
  return value === undefined || typeof value === "function" || typeof value === "symbol";
}

function* jsonArray(value: readonly unknown[], ancestors: Set<object>): Generator<string> {
  yield "[";
  for (let i = 0; i < value.length; i++) {
    if (i !== 0) yield ",";
    const item: unknown = value[i];
    yield* jsonPieces(omitted(item) ? null : item, ancestors);
  }
  yield "]";
}

function* jsonObject(value: Record<string, unknown>, ancestors: Set<object>): Generator<string> {
  yield "{";
  let first = true;
  for (const key of Object.keys(value)) {
    const item = value[key];
    if (omitted(item)) continue;
    if (!first) yield ",";
    first = false;
    yield* jsonString(key);
    yield ":";
    yield* jsonPieces(item, ancestors);
  }
  yield "}";
}

/** 对 SDK 的普通数据按 JSON 语义编码；不执行对象的自定义序列化钩子。 */
export function* jsonPieces(value: unknown, ancestors = new Set<object>()): Generator<string> {
  if (typeof value === "string") {
    yield* jsonString(value);
  } else if (value === null || typeof value === "number" || typeof value === "boolean") {
    yield JSON.stringify(value);
  } else if (Array.isArray(value) || isRecord(value)) {
    if (ancestors.has(value)) throw new TypeError("工件载荷含循环引用");
    ancestors.add(value);
    if (Array.isArray(value)) yield* jsonArray(value, ancestors);
    else yield* jsonObject(value, ancestors);
    ancestors.delete(value);
  } else {
    throw new TypeError("工件载荷不是可序列化的普通数据");
  }
}

/** 规范化已通过大小校验的 SDK 载荷，保留已经合规的 JSON 对象。 */
export function normalizeInlineJson(value: unknown): JsonValue {
  if (isJsonValue(value)) return value;
  return JSON.parse([...jsonPieces(value)].join("")) as JsonValue;
}

/** 测量精确 JSON 字节，碰到上限即停止遍历。 */
export function jsonBytesUpTo(value: unknown, limit: number): number {
  if (limit < 0) return Number.POSITIVE_INFINITY;
  let bytes = 0;
  for (const part of jsonPieces(value)) {
    bytes += Buffer.byteLength(part);
    if (bytes > limit) return Number.POSITIVE_INFINITY;
  }
  return bytes;
}
