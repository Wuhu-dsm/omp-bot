/** 文本净差异使用首末镜像，二进制变化单独标记，绝不读取工作区。 */
import type { TurnDiffChange } from "./store-types.js";

function decode(bytes: Buffer | null): string | undefined {
  if (bytes === null) return "";
  if (bytes.includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function hunk(body: string[], prefix: string, lines: string[], start: number, end: number): void {
  for (let index = start; index < end; index++) {
    const line = lines[index] as string;
    body.push(prefix, line);
    if (!line.endsWith("\n")) body.push("\n\\ No newline at end of file\n");
  }
}

/** 以首镜像和末镜像生成一个可审查的统一补丁；无实际变化不进入索引。 */
export function turnPatch(
  path: string,
  before: Buffer | null,
  after: Buffer | null,
): TurnDiffChange | undefined {
  if (before === null ? after === null : after !== null && before.equals(after)) return undefined;
  const status = before === null ? "added" : after === null ? "deleted" : "modified";
  const oldText = decode(before);
  const newText = decode(after);
  if (oldText === undefined || newText === undefined) {
    return {
      path,
      status,
      patch: `二进制文件变化（${before?.length ?? 0} → ${after?.length ?? 0} 字节）`,
    };
  }
  const oldLines = oldText.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const newLines = newText.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let prefix = 0;
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (prefix < Math.min(oldEnd, newEnd) && oldLines[prefix] === newLines[prefix]) prefix++;
  while (oldEnd > prefix && newEnd > prefix && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  const body = [
    `--- ${before === null ? "/dev/null" : `a/${path}`}\n+++ ${after === null ? "/dev/null" : `b/${path}`}\n`,
  ];
  if (oldEnd !== prefix || newEnd !== prefix) {
    const oldCount = oldEnd - prefix;
    const newCount = newEnd - prefix;
    body.push(
      `@@ -${prefix + Number(oldCount !== 0)},${oldCount} +${prefix + Number(newCount !== 0)},${newCount} @@\n`,
    );
    hunk(body, "-", oldLines, prefix, oldEnd);
    hunk(body, "+", newLines, prefix, newEnd);
  }
  return { path, status, patch: body.join("") };
}
