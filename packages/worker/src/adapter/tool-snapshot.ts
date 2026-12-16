import { closeSync, constants, fstatSync, openSync, readSync, statSync } from "node:fs";
import { extname, isAbsolute } from "node:path";
import { TextDecoder } from "node:util";
import { MAX_IMAGE_INPUT_BYTES } from "@oh-my-pi/pi-coding-agent/utils/image-input";
import { unwrapHashlineHeaderPath } from "@oh-my-pi/pi-coding-agent/tools/hashline-header-path";
import { resolveToCwd } from "@oh-my-pi/pi-coding-agent/tools/path-utils";
import type { EditToolDetails } from "@oh-my-pi/pi-coding-agent/tools/details/edit";
import type { ReadToolDetails } from "@oh-my-pi/pi-coding-agent/tools/details/read";
import type { WriteToolDetails } from "@oh-my-pi/pi-coding-agent/tools/details/write";
import type { ReadFacts, ReadRange, ToolEventPayload, ToolSnapshot } from "@omp-bot/protocol";

/** 为单条协议帧预留余量，避免把大型或二进制文件整个排入管道。 */
const MAX_SNAPSHOT = 256 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** 同一描述符读取，拒绝非普通文件及读取过程中发生的变更。 */
function readBytes(path: string, limit: number, expected?: number): Buffer | null | undefined {
  let fd: number | undefined;
  try {
    if (!statSync(path).isFile()) return undefined;
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    const original = fstatSync(fd);
    if (!original.isFile() || original.size > limit || (expected !== undefined && original.size !== expected)) return undefined;
    const bytes = Buffer.allocUnsafe(original.size);
    let offset = 0;
    while (offset < bytes.length) {
      const read = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (read === 0) return undefined;
      offset += read;
    }
    const current = fstatSync(fd);
    if (original.mtimeMs !== current.mtimeMs || original.size !== current.size) return undefined;
    return bytes;
  } catch (error) {
    // 只把确实不存在的路径当作新文件。
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function readText(path: string): string | null | undefined {
  const bytes = readBytes(path, MAX_SNAPSHOT);
  if (!bytes) return bytes;
  if (bytes.includes(0)) return undefined;
  try { return utf8.decode(bytes); } catch { return undefined; }
}

/** 仅为 SDK 确认的本地图像保留当次可预览内容，绝不从请求参数读取文件。 */
export function localImageBytes(read: ReadToolDetails, facts: ReadFacts) {
  const media = read.mediaPath;
  if (!media || !isAbsolute(media) || facts.source !== "file" || facts.target !== media ||
      !/^\.(?:a?png|jpe?g|jfif|jpe|gif|webp)$/i.test(extname(media))) return;
  return readBytes(media, MAX_IMAGE_INPUT_BYTES, read.fileSize);
}

/** 每个可见原文行都要与快照吻合。省略标记没有映射，不得补成连续范围。 */
function verifiedRanges(text: string, shown: NonNullable<ReadToolDetails["displayContent"]>) {
  const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const lines = text === "" ? 0 : rows.length - Number(text.endsWith("\n"));
  const visible = shown.text.split(/\r?\n/);
  const mapping = shown.lineNumbers;
  if (shown.text.endsWith("\n") && (!mapping || mapping.length === visible.length - 1)) visible.pop();
  if (mapping && mapping.length !== visible.length) return;
  const ranges: ReadRange[] = [];
  for (let i = 0; i < visible.length; i++) {
    const n = mapping ? mapping[i] : shown.startLine + i;
    if (n == null) continue;
    if (n < 1 || n > lines || rows[n - 1] !== visible[i]) return;
    const last = ranges.at(-1);
    if (last && last.end + 1 === n) last.end = n;
    else ranges.push({ start: n, end: n });
  }
  if (!ranges.length) return;
  return { ranges, lines, complete: ranges.length === 1 && ranges[0].start === 1 && ranges[0].end === lines &&
    !mapping?.includes(null) };
}

/** 本地普通文本才尝试核验原文；上限限制的是预览能力，不是工具返回的长度。 */
export function captureRead(payload: ToolEventPayload, facts: ReadFacts, read: ReadToolDetails, sanitize: (s: string) => string) {
  const shown = read.displayContent;
  if (facts.source !== "file" || !shown || !["text", "partial", "empty"].includes(facts.result!)) return;
  const source = read.meta?.source;
  const path = source?.type === "path" ? source.value : read.resolvedPath ?? read.displayTarget;
  if (read.fileSize !== undefined && read.fileSize > MAX_SNAPSHOT) {
    payload.rangeIssue = { limitBytes: MAX_SNAPSHOT };
    return;
  }
  payload.rangeIssue = "unverified";
  if (!path || !isAbsolute(path) || path !== facts.target || read.method || read.isDirectory || read.summary ||
      read.kind === "url" || (source && source.type !== "path") || read.displayReadTargets ||
      (!shown.lineNumbers && facts.selector?.includes(","))) return;
  const text = readText(path);
  if (typeof text !== "string" || (read.fileSize !== undefined && Buffer.byteLength(text) !== read.fileSize)) return;
  if (!text && !shown.text && !facts.truncated && read.fileSize === 0) {
    facts.result = "empty";
    payload.snapshot = { path, text };
    delete payload.rangeIssue;
    return;
  }
  const checked = verifiedRanges(text, shown);
  if (!checked) return;
  const { ranges, lines, complete } = checked;
  facts.ranges = ranges;
  if (complete && !facts.truncated && (read.totalLines === undefined || read.totalLines === lines)) {
    facts.result = "full";
    facts.lines = lines;
  } else if (!facts.truncated) facts.result = "lines";
  payload.snapshot = { path, text: sanitize(text), ...(ranges.length === 1 && ranges[0]) };
  delete payload.rangeIssue;
}

/** 写操作开始时记录覆盖前的版本；只在成功且 SDK 解析得到同一路径时显示。 */
export interface WriteBaseline {
  /** SDK 路径解析一致的本地路径。 */
  path: string;
  /** 文件原文；不存在时是 null。 */
  text: string | null;
}

/** 捕获简单本地 Write；内部协议、偏移选择器和不能确认的路径不猜测。 */
export function captureWrite(cwd: string, args: unknown): WriteBaseline | undefined {
  const rawPath = args && typeof args === "object" && "path" in args ? args.path : undefined;
  if (typeof rawPath !== "string" || rawPath.includes("://")) return undefined;
  const path = resolveToCwd(unwrapHashlineHeaderPath(rawPath), cwd);
  const text = readText(path);
  return text === undefined ? undefined : { path, text };
}

/** 优先使用 SDK 的源快照，没有版本证据时不伪造差异。 */
export function projectSnapshot(name: string, details: unknown, baseline?: WriteBaseline): ToolSnapshot | undefined {
  if (!details) return undefined;
  if (name === "edit") {
    const edit = details as EditToolDetails;
    if (edit.perFileResults && edit.perFileResults.length !== 1) return undefined;
    const file = edit.perFileResults?.[0] ?? edit;
    const { path, newText, oldText, op } = file;
    if (!path || !isAbsolute(path) || file.snapshotsPruned || ("isError" in file && file.isError)) return undefined;
    const text = newText ?? (op === "delete" ? "" : undefined);
    const before = oldText ?? (op === "create" ? "" : undefined);
    if (text !== undefined && before !== undefined && Buffer.byteLength(text) + Buffer.byteLength(before) <= MAX_SNAPSHOT) {
      return { path, text, before };
    }
  }
  if (name === "write") {
    const { resolvedPath, touchesNoFiles } = details as WriteToolDetails;
    if (!resolvedPath || touchesNoFiles || !isAbsolute(resolvedPath)) return undefined;
    const text = readText(resolvedPath);
    if (typeof text !== "string") return undefined;
    const same = baseline && (process.platform === "win32"
      ? baseline.path.toLowerCase() === resolvedPath.toLowerCase() : baseline.path === resolvedPath);
    return { path: resolvedPath, text, before: same ? baseline.text ?? "" : undefined };
  }
  return undefined;
}
