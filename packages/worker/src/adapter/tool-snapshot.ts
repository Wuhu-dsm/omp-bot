import { closeSync, constants, fstatSync, openSync, readSync, statSync } from "node:fs";
import { extname, isAbsolute } from "node:path";
import { TextDecoder } from "node:util";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { MAX_IMAGE_INPUT_BYTES } from "@oh-my-pi/pi-coding-agent/utils/image-input";
import { parseImageMetadata } from "@oh-my-pi/pi-utils";
import { unwrapHashlineHeaderPath } from "@oh-my-pi/pi-coding-agent/tools/hashline-header-path";
import { resolveToCwd } from "@oh-my-pi/pi-coding-agent/tools/path-utils";
import type { EditToolDetails } from "@oh-my-pi/pi-coding-agent/tools/details/edit";
import type { ReadToolDetails } from "@oh-my-pi/pi-coding-agent/tools/details/read";
import type { WriteToolDetails } from "@oh-my-pi/pi-coding-agent/tools/details/write";
import type { ToolEventPayload, ToolSnapshot } from "@omp-bot/protocol";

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

function readPath(read: ReadToolDetails) {
  const source = read.meta?.source;
  return read.resolvedPath ?? read.mediaPath ?? (source?.type === "path" ? source.value : read.displayTarget);
}

/** 无可核验原文时只补充预览来源。图片进 SDK 内容库，不把大块二进制塞进管道或桌面日志。 */
export function projectReadResult(payload: ToolEventPayload, result: {
  /** SDK 实际识别的文件来源。 */ details?: ReadToolDetails;
  /** 文本、图片等原始输出块，只提取图片。 */ content?: unknown;
}, session: AgentSession | undefined, sanitize: (text: string) => string) {
  const details = result.details;
  const path = details && readPath(details);
  if (path) payload.readPath = sanitize(path);
  // SDK 的展示正文不含发给模型的哈希行前缀和翻页指令。
  if (details?.displayContent?.text) payload.text = sanitize(details.displayContent.text);
  if (details?.displayReadTargets || details?.isDirectory) return;
  if (details?.summary) {
    payload.rangeIssue = "summary";
    return;
  }
  if (details?.displayContent?.text && details.kind !== "url") {
    payload.rangeIssue = details.fileSize !== undefined && details.fileSize > MAX_SNAPSHOT
      ? { limitBytes: MAX_SNAPSHOT } : "unverified";
    return;
  }
  if (!session) return;

  const image = Array.isArray(result.content) && result.content.find(item => item?.type === "image" && item.data);
  let bytes: Buffer | null | undefined;
  if (image && typeof image.data === "string") {
    // 视觉模型优先使用 SDK 实际返回的图像（包括已缩放或转码的图片）。
    if (image.data.startsWith("blob:sha256:")) {
      payload.image = { ref: image.data, mimeType: image.mimeType };
      return;
    }
    bytes = Buffer.from(image.data, "base64");
  } else {
    // 纯文本模型只得到元数据。只使用 SDK 确认的本次本地媒体，绝不从入参解析磁盘路径。
    const media = details?.mediaPath;
    if (!media || !isAbsolute(media) || !/^\.(?:a?png|jpe?g|jfif|jpe|gif|webp)$/i.test(extname(media))) return;
    bytes = readBytes(media, MAX_IMAGE_INPUT_BYTES, details.fileSize);
  }
  if (!bytes || bytes.length > MAX_IMAGE_INPUT_BYTES) return;
  const meta = parseImageMetadata(bytes);
  if (!meta) return;
  const { ref } = session.sessionManager.putBlobSync(bytes);
  payload.image = { ref, mimeType: meta.mimeType };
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
  if (name === "read") {
    const read = details as ReadToolDetails;
    // 普通文本页的 SDK 来源在 meta.source，不能把网址或报告当成本地路径。
    const path = readPath(read);
    const shown = read.displayContent;
    if (!path || !isAbsolute(path) || !shown || read.isDirectory || read.kind === "url" || read.summary) return undefined;
    if (read.fileSize !== undefined && read.fileSize > MAX_SNAPSHOT) return undefined;
    const text = readText(path);
    if (typeof text !== "string") return undefined;
    const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/);
    const visible = shown.text.split("\n");
    let start: number | undefined;
    let end: number | undefined;
    for (const [i, line] of visible.entries()) {
      const number = shown.lineNumbers ? shown.lineNumbers[i] : shown.startLine + i;
      if (number == null) continue;
      if (rows[number - 1] !== line) return undefined;
      start ??= number;
      end = number;
    }
    if (start === undefined && shown.text) return undefined;
    return { path, text, start, end };
  }
  return undefined;
}
