/** 先持久化前后像与意图，再将同句柄验证结果封印成独立标记。 */
import { createHash } from "node:crypto";
import {
  isTurnWriteEvidence,
  TURN_EVIDENCE_DIR,
  type TurnImage,
  type TurnWriteEvidence,
} from "@omp-bot/contracts";
import { matchesFileImage, writeFileImage } from "./guarded-bytes.js";
import {
  closeHandle,
  createEvidenceChild,
  inspectHandle,
  type NativeHandle,
  openEvidenceMetadata,
} from "./guarded-native.js";
import { childName, pinEvidenceDirectory } from "./guarded-path.js";

/** 为冷读取证提供与业务文件正文无关的摘要。 */
export function fingerprintImage(bytes: Uint8Array | null): TurnImage | null {
  return bytes === null
    ? null
    : {
        bytes: bytes.byteLength,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      };
}

interface EvidenceFile {
  /** 从物理父柄新建且禁止共享写入和删除的句柄。 */
  readonly handle: NativeHandle;
  /** 本意图目录内的固定叶名称。 */
  readonly name: string;
  /** 准备时从磁盘取得的物理身份。 */
  readonly id: string;
  /** 与意图摘要绑定的原始字节，用于逐字节复核。 */
  readonly bytes: Uint8Array;
}

/** 证据只新建，并跨越许可、落笔和封存持有同一组真实句柄。 */
export function prepareWriteEvidence(
  artifactDir: string,
  intent: TurnWriteEvidence,
  before: Uint8Array | null,
  after: Uint8Array | null,
) {
  if (!isTurnWriteEvidence(intent)) throw new Error("无法保存工作区文件意图");
  const directory = pinEvidenceDirectory(artifactDir, TURN_EVIDENCE_DIR, intent.writeId);
  const { parent } = directory;
  const files: EvidenceFile[] = [];
  const marker = "complete.sha256";

  function persist(name: string, bytes: Uint8Array): EvidenceFile {
    const handle = createEvidenceChild(parent.handle, name, "file");
    try {
      const { id, size } = inspectHandle(handle, false);
      childName(parent.path, name, handle, true);
      writeFileImage(handle, size, bytes);
      const file = { handle, name, id, bytes };
      files.push(file);
      return file;
    } catch (error) {
      closeHandle(handle);
      throw error;
    }
  }

  function assertAbsent(name: string): void {
    const unexpected = openEvidenceMetadata(parent.handle, name);
    if (unexpected === null) return;
    closeHandle(unexpected);
    throw new Error(`原应缺失的证据文件已经出现：${name}`);
  }

  function verify({ handle, name, id, bytes }: EvidenceFile): void {
    const observed = openEvidenceMetadata(parent.handle, name);
    if (observed === null) throw new Error(`持久化证据已缺失：${name}`);
    try {
      if (inspectHandle(observed, false).id !== id) throw new Error(`证据已被替换：${name}`);
    } finally {
      closeHandle(observed);
    }
    const state = inspectHandle(handle, false);
    // 完整字节必须等同于计算意图摘要时的输入，不仅依赖长度或修改时间。
    if (state.id !== id || !matchesFileImage(handle, state.size, bytes)) {
      throw new Error(`证据字节或物理身份发生变更：${name}`);
    }
  }

  function assertIntact(): void {
    directory.assertPinned();
    if (before === null) assertAbsent("before.bin");
    if (after === null) assertAbsent("after.bin");
    assertAbsent(marker);
    for (const file of files) verify(file);
  }

  function close(): void {
    let failure: unknown;
    for (const { handle } of files) {
      try {
        closeHandle(handle);
      } catch (error) {
        failure ??= error;
      }
    }
    directory.close();
    if (failure) throw failure;
  }

  try {
    if (before !== null) persist("before.bin", before);
    if (after !== null) persist("after.bin", after);
    const record = Buffer.from(JSON.stringify(intent), "utf8");
    persist("intent.json", record);
    const seal = () => {
      assertIntact();
      const digest = createHash("sha256").update(record).digest("hex");
      verify(persist(marker, Buffer.from(digest, "ascii")));
    };
    return Object.assign(seal, { assertIntact, close });
  } catch (error) {
    close();
    throw error;
  }
}
