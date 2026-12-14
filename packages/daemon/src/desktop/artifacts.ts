/** 整体摘要匹配后才交付当前页，不接受工件引用携带任意文件名。 */
import { createHash } from "node:crypto";
import {
  type BigIntStats,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import { join, relative } from "node:path";
import type { ArtifactPage, ArtifactRef } from "@omp-bot/contracts";
import { privateDirectory } from "../private-paths.js";

const pageSize = 24 * 1024;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function identity(stat: BigIntStats, length: number) {
  if (!stat.isFile() || stat.nlink !== 1n || stat.size !== BigInt(length))
    throw new Error("工件类型或长度不符");
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

function digest(fd: number, size: number) {
  const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, size));
  const hash = createHash("sha256");
  for (let pos = 0; pos < size; ) {
    const count = readSync(fd, buffer, 0, Math.min(size - pos, buffer.length), pos);
    if (!count) throw new Error("工件未完整写入");
    hash.update(buffer.subarray(0, count));
    pos += count;
  }
  return hash.digest("hex");
}

/** 只记住最近核验的文件身份和摘要，防止逐页读取放大为平方级扫描。 */
export class ArtifactReader {
  readonly #verified = new Map<string, string>();
  /** 当前页的前后均核查路径和已打开句柄，页面不得跨越会话目录。 */
  read(root: string, ref: ArtifactRef, offset: number): ArtifactPage {
    if (
      !uuid.test(ref.artifactId) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset >= ref.byteLength
    )
      throw new Error("工件引用不存在");
    const file = join(privateDirectory(root), `${ref.channel}-${ref.artifactId}`);
    const verify = () => {
      const state = identity(lstatSync(file, { bigint: true }), ref.byteLength);
      if (relative(file, realpathSync.native(file)) !== "") throw new Error("工件已转向其他目录");
      return state;
    };
    const initial = verify();
    const fd = openSync(file, "r");
    try {
      const token = `${initial}:${ref.sha256}`;
      if (identity(fstatSync(fd, { bigint: true }), ref.byteLength) !== initial)
        throw new Error("工件已被替换");
      if (this.#verified.get(file) !== token && digest(fd, ref.byteLength) !== ref.sha256)
        throw new Error("工件摘要不符");
      const page = Buffer.allocUnsafe(Math.min(pageSize, ref.byteLength - offset));
      const count = readSync(fd, page, 0, page.length, offset);
      if (
        count !== page.length ||
        initial !== verify() ||
        identity(fstatSync(fd, { bigint: true }), ref.byteLength) !== initial
      )
        throw new Error("读取期间工件发生变化");
      if (this.#verified.size >= 64) this.#verified.clear();
      this.#verified.set(file, token);
      return {
        base64: page.toString("base64"),
        next: offset + count < ref.byteLength ? offset + count : null,
      };
    } finally {
      closeSync(fd);
    }
  }
}
