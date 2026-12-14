/** 队列预览只保留完整前置条目，不影响外置快照的采纳计数。 */
import { jsonBytesUpTo } from "./artifact-payload.js";

/** 限制预览总量，不扫描后续队列或大文本的余下部分。 */
export function queuePreview(entries: readonly string[]): string[] {
  const preview: string[] = [];
  let remaining = 2_048;
  for (const entry of entries) {
    const bytes = jsonBytesUpTo(entry, remaining);
    if (bytes > remaining) break;
    preview.push(entry);
    remaining -= bytes + 1;
  }
  return preview;
}
