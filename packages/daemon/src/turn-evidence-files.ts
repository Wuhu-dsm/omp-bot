/** 冷读证据只触及私有工件目录，从不读取当前工作区内容。 */
import { createHash } from "node:crypto";
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
} from "node:fs";
import { join, relative } from "node:path";
import {
  isTurnWriteEvidence,
  isTurnWriteId,
  TURN_EVIDENCE_DIR,
  type TurnImage,
  type TurnWriteEvidence,
} from "@omp-bot/contracts";

const intentMaxBytes = 16 * 1024;

function plainDir(path: string): boolean {
  return (
    lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true &&
    relative(path, realpathSync.native(path)) === ""
  );
}

function readPlainFile(path: string, max: number): Buffer {
  const stat = lstatSync(path, { bigint: true });
  if (
    !stat.isFile() ||
    stat.nlink !== 1n ||
    stat.size > BigInt(max) ||
    relative(path, realpathSync.native(path)) !== ""
  ) {
    throw new Error("文件证据工件不是普通独占文件");
  }
  const fd = openSync(path, "r");
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (
      !opened.isFile() ||
      opened.dev !== stat.dev ||
      opened.ino !== stat.ino ||
      opened.nlink !== 1n ||
      opened.size !== stat.size
    ) {
      throw new Error("打开的文件证据不匹配");
    }
    const bytes = Buffer.allocUnsafe(Number(opened.size));
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (count === 0) throw new Error("文件证据提前结束");
      offset += count;
    }
    if (fstatSync(fd, { bigint: true }).size !== opened.size) throw new Error("文件证据大小已改变");
    return bytes;
  } finally {
    closeSync(fd);
  }
}

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** 尚未证明完成的意图同样可用于阻断后续证据链。 */
export interface EvidenceEntry {
  /** 经过结构校验的逐写意图。 */
  readonly intent: TurnWriteEvidence;
  /** 镜像与完成标记所属的目录。 */
  readonly dir: string;
  /** 完成标记必须封印这一份意图的实际字节。 */
  readonly seal: string;
}

/** 只识别 UUID 目录，损坏或写到一半的文件不猜测、不补修。 */
export function* readWriteIntents(
  artifactDir: string,
  sessionId: string,
): Generator<EvidenceEntry> {
  const root = join(artifactDir, TURN_EVIDENCE_DIR);
  let names: string[];
  try {
    if (!plainDir(root)) return;
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) {
    if (!isTurnWriteId(name)) continue;
    const dir = join(root, name);
    try {
      if (!plainDir(dir)) continue;
      const raw = readPlainFile(join(dir, "intent.json"), intentMaxBytes);
      const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
      if (!isTurnWriteEvidence(value) || value.sessionId !== sessionId || value.writeId !== name)
        continue;
      yield { intent: value, dir, seal: hash(raw) };
    } catch {
      // 未完整持久化的意图永远没有可用的链节点。
    }
  }
}

function readImage(path: string, reference: TurnImage | null): Buffer | null {
  if (reference === null) {
    if (lstatSync(path, { throwIfNoEntry: false })) throw new Error("缺失镜像标记与工件冲突");
    return null;
  }
  const bytes = readPlainFile(path, reference.bytes);
  if (bytes.length !== reference.bytes || hash(bytes) !== reference.sha256) {
    throw new Error("文件镜像摘要不符");
  }
  return bytes;
}

/** 前后镜像及完成标记均正确时，才返回候选净差异使用的真实字节。 */
export function readCompletedWrite(entry: EvidenceEntry) {
  try {
    if (!plainDir(entry.dir)) return undefined;
    const seal = readPlainFile(join(entry.dir, "complete.sha256"), 64);
    if (!seal.equals(Buffer.from(entry.seal))) return undefined;
    return {
      before: readImage(join(entry.dir, "before.bin"), entry.intent.before),
      after: readImage(join(entry.dir, "after.bin"), entry.intent.after),
    };
  } catch {
    return undefined;
  }
}
