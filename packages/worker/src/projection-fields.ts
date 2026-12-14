/** 没有工件字段的摘要只保留预算内的前缀；边界按转义后的 JSON 字节计。 */
import { jsonBytesUpTo, safeEnd } from "./artifact-payload.js";

/** 限制仅用于显示的诊断正文，长值以省略号明确标识。 */
export function clipText(text: string, limit = 2_048): string {
  if (typeof text !== "string") throw new TypeError("原生显示字段不是文本");
  return text.length <= limit ? text : `${text.slice(0, safeEnd(text, limit - 1))}…`;
}

/** 只遍历预算能覆盖的前缀，不为不可能内联的记录构建投影。 */
export function boundedList<T, R>(
  values: readonly T[],
  select: (value: T) => R,
  limit = 16_384,
): R[] {
  if (!Array.isArray(values)) throw new TypeError("原生列表字段无效");
  const projected: R[] = [];
  let remaining = limit - 2;
  for (const value of values) {
    const item = select(value);
    const bytes = jsonBytesUpTo(item, remaining);
    if (bytes > remaining) break;
    projected.push(item);
    remaining -= bytes + 1;
  }
  return projected;
}
