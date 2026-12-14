/** 原生 FileSessionStorage 的写边界；不把任何续写失败交给 SDK 自动换 ID。 */
import { basename, dirname } from "node:path";
import {
  FileSessionStorage,
  SessionFileMissingError,
  type SessionLine,
  type SessionStorageWriteOptions,
  type SessionStorageWriter,
  SessionWriteConflictError,
  type WriteTextAtomicOptions,
} from "@oh-my-pi/pi-coding-agent/session/session-storage";
import type { SessionTitleUpdate } from "@oh-my-pi/pi-coding-agent/session/session-title-slot";
import type { ManagedStorageFence } from "./managed-storage-fence.js";

/** 保留 SDK 流式暂存写入，仅拦截落盘前的最终同步 rename。 */
class ManagedPublisher extends FileSessionStorage {
  constructor(
    private readonly fence: ManagedStorageFence,
    profile: string,
  ) {
    super(profile);
  }

  override ensureDirSync(dir: string): void {
    this.fence.bucket(dir);
    super.ensureDirSync(dir);
  }

  override renameSync(source: string, target: string): void {
    this.fence.stage(source, target);
    super.renameSync(source, target);
    this.fence.published(target);
  }
}

/** 将 SDK 日志写入、目录创建及原生侧车限定在本次租约。 */
export class ManagedFileStorage extends FileSessionStorage {
  readonly #publisher: ManagedPublisher;

  constructor(
    private readonly fence: ManagedStorageFence,
    profile: string,
  ) {
    super(profile);
    this.#publisher = new ManagedPublisher(fence, profile);
  }

  override ensureDirSync(dir: string): void {
    this.fence.bucket(dir);
    super.ensureDirSync(dir);
  }

  override claimSession(
    id: string,
    file: string,
    options?: Parameters<FileSessionStorage["claimSession"]>[2],
  ): () => void {
    this.fence.bind(id, file);
    const release = super.claimSession(id, file, options);
    if (!release) return this.fence.refuse("原生会话所有权未授予，禁止自动换 ID");
    return release;
  }

  override updateSessionOwner(
    id: string,
    file: string,
    options: Parameters<FileSessionStorage["updateSessionOwner"]>[2],
  ): void {
    this.fence.owner(id, file, options.draftCwd);
    super.updateSessionOwner(id, file, options);
  }

  #writeError(error: unknown): never {
    if (error instanceof SessionWriteConflictError || error instanceof SessionFileMissingError) {
      this.fence.refuse("原生日志已变更或丢失，禁止自动换 ID 或重建", error);
    }
    throw error;
  }

  override writeTextSync(
    file: string,
    content: string,
    options?: SessionStorageWriteOptions,
  ): void {
    this.fence.journal(file, true);
    try {
      this.#publisher.writeTextSync(file, content, options);
    } catch (error) {
      this.#writeError(error);
    }
  }

  override writeLinesSync(
    file: string,
    lines: readonly SessionLine[],
    options?: SessionStorageWriteOptions,
  ): void {
    this.fence.journal(file, true);
    try {
      this.#publisher.writeLinesSync(file, lines, options);
    } catch (error) {
      this.#writeError(error);
    }
  }

  override async writeTextAtomic(
    file: string,
    content: string,
    options?: WriteTextAtomicOptions,
  ): Promise<void> {
    this.fence.journal(file, true);
    try {
      await this.#publisher.writeTextAtomic(file, content, options);
    } catch (error) {
      this.#writeError(error);
    }
  }

  override async writeLinesAtomic(
    file: string,
    lines: readonly SessionLine[],
    options?: WriteTextAtomicOptions,
  ): Promise<void> {
    this.fence.journal(file, true);
    try {
      await this.#publisher.writeLinesAtomic(file, lines, options);
    } catch (error) {
      this.#writeError(error);
    }
  }

  override async writeText(file: string, content: string): Promise<void> {
    this.fence.sidecar(file);
    await super.writeText(file, content);
  }

  override async updateSessionTitle(file: string, update: SessionTitleUpdate): Promise<void> {
    this.fence.journal(file);
    await super.updateSessionTitle(file, update);
  }

  override openWriter(
    file: string,
    options?: Parameters<FileSessionStorage["openWriter"]>[1],
  ): SessionStorageWriter {
    this.fence.journal(file);
    if (options?.flags === "w") return this.fence.refuse("日志追加器不能截断会话文件");
    const writer = super.openWriter(file, options);
    return {
      append: async (line) => {
        this.fence.journal(file);
        try {
          await writer.append(line);
        } catch (error) {
          this.#writeError(error);
        }
      },
      appendSync: (line) => {
        this.fence.journal(file);
        try {
          if (!writer.appendSync) return this.fence.refuse("原生日志追加器缺少同步写入");
          writer.appendSync(line);
        } catch (error) {
          this.#writeError(error);
        }
      },
      flush: async () => {
        this.fence.journal(file);
        await writer.flush();
      },
      flushSync: () => {
        this.fence.journal(file);
        writer.flushSync?.();
      },
      isOpen: () => writer.isOpen(),
      close: () => writer.close(),
      getError: () => writer.getError(),
    };
  }

  override renameSync(source: string, target: string): void {
    this.fence.rename(source, target);
    super.renameSync(source, target);
  }

  override async rename(source: string, target: string): Promise<void> {
    this.fence.rename(source, target);
    await super.rename(source, target);
  }

  override replaceSessionFileSync(
    file: string,
    replacement: string,
    unchanged: () => boolean,
  ): boolean {
    this.fence.journal(file);
    return this.#publisher.replaceSessionFileSync(file, replacement, unchanged);
  }

  override withSessionFileLockSync<T>(file: string, operation: () => T): T {
    this.fence.journal(file);
    return super.withSessionFileLockSync(file, () => {
      this.fence.journal(file);
      return operation();
    });
  }

  override async unlink(file: string): Promise<void> {
    if (file.endsWith(".jsonl")) this.fence.journal(file);
    else this.fence.sidecar(file);
    await super.unlink(file);
  }

  override async deleteSessionWithArtifacts(file: string): Promise<void> {
    this.fence.artifacts(file);
    const name = basename(file);
    for (const entry of this.listFilesSync(dirname(file), "*.bak")) {
      if (basename(entry).startsWith(`${name}.`))
        this.fence.artifactPath(dirname(file), entry, "file");
    }
    await super.deleteSessionWithArtifacts(file);
  }

  override async deleteSessionWithArtifactsIf(
    file: string,
    shouldDelete: (content: string) => boolean,
  ): Promise<boolean> {
    return await super.deleteSessionWithArtifactsIf(file, (content) => {
      if (!shouldDelete(content)) return false;
      this.fence.artifacts(file);
      return true;
    });
  }

  override async drain(): Promise<void> {
    const file = this.fence.location.file;
    if (file) this.fence.journal(file);
    else this.fence.checkLive();
  }
}
