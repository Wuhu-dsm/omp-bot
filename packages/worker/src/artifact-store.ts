/** 会话工件只读写上层分配的目录，不接受调用方拼接的文件路径。 */

import { Buffer, constants as bufferConstants } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { ArtifactChannel, ArtifactRef } from "@omp-bot/contracts";
import { isArtifactRef } from "@omp-bot/contracts";
import { ARTIFACT_PREVIEW_CHARS, jsonPieces, safeEnd, textPieces } from "./artifact-payload.js";

const supportedChannels: Record<ArtifactChannel, true> = {
  content: true,
  details: true,
  message_payload: true,
  queue_payload: true,
  ui_prompt: true,
  image_payload: true,
};
const artifactIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 保留具体通道的工件引用。 */
export type ArtifactDraft<C extends ArtifactChannel> = ArtifactRef & {
  /** 与存储文件名绑定的通道。 */
  readonly channel: C;
};

function artifactRoot(artifactDir: string): string {
  if (!isAbsolute(artifactDir)) throw new Error("工件目录必须由上层分配为绝对路径");
  const root = resolve(artifactDir);
  if (!lstatSync(root).isDirectory()) throw new Error("工件目录必须是物理目录");
  return realpathSync.native(root);
}

function store<C extends ArtifactChannel>(
  artifactDir: string,
  channel: C,
  chunks: Iterable<Uint8Array>,
  previewText: string,
  truncated: boolean,
): ArtifactDraft<C> {
  if (!Object.hasOwn(supportedChannels, channel)) throw new Error("无效的工件通道");
  const artifactId = randomUUID();
  const path = join(artifactRoot(artifactDir), `${channel}-${artifactId}`);
  const fd = openSync(path, "wx", 0o600);
  const hash = createHash("sha256");
  let byteLength = 0;
  try {
    try {
      for (const chunk of chunks) {
        for (let offset = 0; offset < chunk.byteLength; ) {
          const written = writeSync(fd, chunk, offset, chunk.byteLength - offset);
          if (written === 0) throw new Error("写入工件未取得进展");
          offset += written;
        }
        hash.update(chunk);
        byteLength += chunk.byteLength;
      }
      if (byteLength === 0) throw new Error("不能引用空工件");
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    unlinkSync(path);
    throw error;
  }
  return { artifactId, sha256: hash.digest("hex"), byteLength, channel, previewText, truncated };
}

/** 保存可信控制面生成的原始字节；二进制及交互原文不直接生成预览。 */
export function writeArtifact(
  artifactDir: string,
  channel: ArtifactChannel,
  data: Uint8Array,
): ArtifactRef {
  return store(artifactDir, channel, [data], "", true);
}

function* encodePayload(pieces: Iterable<string>): Generator<Buffer> {
  let pending = "";
  for (const piece of pieces) {
    pending += piece;
    if (pending.length >= 16 * 1024) {
      yield Buffer.from(pending);
      pending = "";
    }
  }
  if (pending) yield Buffer.from(pending);
}

/** 文本保存原始 UTF-8，复合载荷保存分段编码的 JSON。 */
export function writePayload<C extends ArtifactChannel>(
  artifactDir: string,
  channel: C,
  value: unknown,
): ArtifactDraft<C> {
  const rawText = typeof value === "string";
  const parts = rawText ? textPieces(value) : jsonPieces(value);
  // 预览采样独立停止，不扫描或拼接余下的大载荷。
  let sample = "";
  let truncated = false;
  for (const part of rawText ? textPieces(value) : jsonPieces(value)) {
    sample += part;
    if (sample.length > ARTIFACT_PREVIEW_CHARS) {
      sample = sample.slice(0, safeEnd(sample, ARTIFACT_PREVIEW_CHARS));
      truncated = true;
      break;
    }
  }
  return store(artifactDir, channel, encodePayload(parts), sample, truncated);
}

/** 按会话、通道、物理文件、长度和 SHA-256 核验，再返回原始字节。 */
export function readArtifact(artifactDir: string, ref: ArtifactRef): Uint8Array {
  if (
    !isArtifactRef(ref) ||
    ref.artifactId.length !== 36 ||
    !artifactIdPattern.test(ref.artifactId) ||
    ref.byteLength > bufferConstants.MAX_LENGTH
  ) {
    throw new Error("无效的工件引用");
  }
  const root = artifactRoot(artifactDir);
  const path = join(root, `${ref.channel}-${ref.artifactId}`);
  const before = lstatSync(path);
  if (
    !before.isFile() ||
    before.nlink !== 1 ||
    before.size !== ref.byteLength ||
    dirname(realpathSync.native(path)) !== root
  ) {
    throw new Error("工件文件超出会话范围或长度不符");
  }
  const fd = openSync(path, "r");
  try {
    const opened = fstatSync(fd);
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.size !== ref.byteLength ||
      opened.ino !== before.ino ||
      opened.dev !== before.dev
    ) {
      throw new Error("读取前工件文件已变化");
    }
    const data = Buffer.allocUnsafe(ref.byteLength);
    for (let offset = 0; offset < data.byteLength; ) {
      const read = readSync(fd, data, offset, data.byteLength - offset, null);
      if (read === 0) throw new Error("读取期间工件提前结束");
      offset += read;
    }
    if (
      fstatSync(fd).size !== data.byteLength ||
      createHash("sha256").update(data).digest("hex") !== ref.sha256
    ) {
      throw new Error("工件长度或 SHA-256 校验失败");
    }
    return data;
  } finally {
    closeSync(fd);
  }
}
