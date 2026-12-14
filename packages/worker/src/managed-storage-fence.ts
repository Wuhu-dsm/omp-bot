/** 将物理写权限限定为单一租约日志及其原生附属目录。 */
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { SESSION_STAGING_RE } from "@oh-my-pi/pi-coding-agent/session/session-storage";
import { isNativeSessionFile, readManagedHeader } from "./managed-storage-journal.js";
import {
  absoluteStoragePath,
  assertNativeBreadcrumbTargets,
  assertNativeSharedRoots,
  assertStorageTree,
  inspectStoragePath,
  ManagedStorageError,
  sameStoragePath,
} from "./managed-storage-paths.js";
import { assertWithinGuiSessionsRoot } from "./session-dir-guard.js";

/** 已核实的单个日志位置。 */
export interface JournalLocation {
  /** 工作目录真实路径。 */
  cwd: string;
  /** 原生规则和 M0 均认可的桶。 */
  bucket: string;
  /** 严格绑定的日志路径；新建时仅允许 SDK claim 绑定一次。 */
  file: string | null;
}

/** 解析物理边界与文件身份；违规后永久禁止该实例写入。 */
export class ManagedStorageFence {
  #initialPublish: boolean;
  #active: JournalLocation;
  #destination: JournalLocation | undefined;
  #failure: ManagedStorageError | undefined;
  #identity: { dev: number; ino: number; birthtimeMs: number } | undefined;

  constructor(
    readonly sessionId: string,
    readonly guiRoot: string,
    readonly tuiRoot: string,
    location: JournalLocation,
    readonly assertLive: () => void,
  ) {
    this.#active = location;
    this.#initialPublish = location.file === null;
  }

  /** 当前授权日志位置。 */
  get location(): JournalLocation {
    return this.#active;
  }

  /** 保留首个异常，消除 SDK 重试或自动换 ID 的入口。 */
  refuse(message: string, cause?: unknown): never {
    this.#failure ??=
      cause instanceof ManagedStorageError
        ? cause
        : new ManagedStorageError(message, false, { cause });
    throw this.#failure;
  }

  /** 每次写之前先验进程租约。 */
  checkLive(): void {
    if (this.#failure) throw this.#failure;
    try {
      this.assertLive();
    } catch (error) {
      this.refuse("会话写入租约失效", error);
    }
  }

  /** 固定根路径及外部根隔离，并验所有存在祖先。 */
  #checkPath(path: string, kind: "directory" | "file") {
    this.checkLive();
    try {
      const physical = inspectStoragePath(path, kind);
      assertWithinGuiSessionsRoot({
        guiSessionsRoot: this.guiRoot,
        defaultTuiSessionsRoot: inspectStoragePath(this.tuiRoot, "directory", true).path,
        platform: process.platform === "win32" ? "win32" : "posix",
        targetPath: physical.path,
      });
      if (!sameStoragePath(path, physical.path)) this.refuse("会话写入目的地已发生重解析");
      return physical.stat;
    } catch (error) {
      return this.refuse("会话写入路径不再安全", error);
    }
  }

  /** 只允许创建已授权桶目录。 */
  bucket(dir: string): void {
    this.#checkPath(dir, "directory");
    if (
      !sameStoragePath(dir, this.#active.bucket) &&
      !(this.#destination && sameStoragePath(dir, this.#destination.bucket))
    )
      this.refuse("不能写入未授权会话桶");
  }

  /** SDK claim 必须持有租约 ID；首次绑定只接受原生文件名且不能覆盖现存文件。 */
  bind(id: string, file: string): void {
    this.checkLive();
    if (id !== this.sessionId) this.refuse("禁止变更租约会话 ID");
    if (this.#active.file === null) {
      if (
        !isNativeSessionFile(file, id) ||
        !sameStoragePath(dirname(file), this.#active.bucket) ||
        this.#checkPath(file, "file") ||
        this.#checkPath(file.slice(0, -6), "directory")
      ) {
        this.refuse("新会话日志路径无效或已被占用");
      }
      try {
        assertNativeBreadcrumbTargets(file);
      } catch (error) {
        this.refuse("原生会话注册指针不在安全路径内", error);
      }
      this.#active = { ...this.#active, file: absoluteStoragePath(file) };
    }
    this.journal(file, true);
  }

  /** 校验日志及已存在的文件头；仅首次落盘可以使用空槽。 */
  journal(file: string, allowInitial = false): void {
    const location = this.#findLocation(file);
    const stat = this.#checkPath(file, "file");
    if (!stat) {
      if (allowInitial && this.#initialPublish) return;
      this.refuse("受管会话日志已丢失");
    }
    if (this.#initialPublish) this.refuse("新会话日志路径在发布前已被占用");
    try {
      const identity = this.#identity;
      if (
        identity &&
        (identity.dev !== stat.dev ||
          identity.ino !== stat.ino ||
          identity.birthtimeMs !== stat.birthtimeMs)
      ) {
        this.refuse("会话日志已被外部替换");
      }
      this.#assertHeader(file, location);
      this.#identity ??= { dev: stat.dev, ino: stat.ino, birthtimeMs: stat.birthtimeMs };
    } catch (error) {
      this.refuse("会话日志头无法验证", error);
    }
  }

  #assertHeader(file: string, location: JournalLocation): void {
    const header = readManagedHeader(file);
    const cwd = inspectStoragePath(header.cwd, "directory", true);
    if (
      !cwd.stat ||
      header.id !== this.sessionId ||
      (!sameStoragePath(cwd.path, location.cwd) &&
        !(
          this.#destination &&
          (sameStoragePath(cwd.path, this.#active.cwd) ||
            sameStoragePath(cwd.path, this.#destination.cwd))
        ))
    ) {
      this.refuse("会话日志路径上的 ID 或工作目录与租约不一致");
    }
  }

  #findLocation(file: string): JournalLocation {
    for (const location of [this.#active, this.#destination]) {
      if (location?.file && sameStoragePath(file, location.file)) return location;
    }
    return this.refuse("禁止写入租约之外的日志文件");
  }

  /** 在最终原子发布点重新验证目标与 SDK 暂存文件，禁止回退移动原文件。 */
  stage(source: string, target: string): void {
    this.journal(target, true);
    const name = SESSION_STAGING_RE.exec(relative(dirname(target), source))?.[1];
    if (
      !sameStoragePath(dirname(source), dirname(target)) ||
      name === undefined ||
      !sameStoragePath(join(dirname(target), name), target) ||
      !this.#checkPath(source, "file")
    ) {
      this.refuse("原子发布的暂存文件不属于当前租约");
    }
    try {
      this.#assertHeader(source, this.#findLocation(target));
    } catch (error) {
      this.refuse("暂存会话日志无法验证", error);
    }
  }

  /** 首次正式发布后，再次缺失不得重建。 */
  published(file: string): void {
    this.#initialPublish = false;
    this.#identity = undefined;
    this.journal(file);
  }

  /** 写入原生侧车前，确定路径位于本会话实际的附属目录。 */
  sidecar(file: string): void {
    const journal = this.#active.file;
    if (!journal) this.refuse("尚未绑定会话日志");
    this.journal(journal);
    const name = relative(journal.slice(0, -6), absoluteStoragePath(file));
    if (name !== "draft.txt" && name !== ".draft-only-session")
      this.refuse("禁止写入未授权的原生侧车");
    this.#checkPath(file, "file");
  }

  /** SDK 可自行写或移除原生工件目录，调用前验证整个现存子树。 */
  artifacts(file: string): string {
    this.journal(file);
    const dir = file.slice(0, -6);
    try {
      assertStorageTree(dir);
    } catch (error) {
      this.refuse("原生工件目录越过会话物理边界", error);
    }
    return dir;
  }

  /** 原生 moveTo 会直接调用文件系统；只在实名操作期间授权源和空目标。 */
  beginMove(next: JournalLocation): void {
    const file = this.#active.file;
    if (!file || !next.file || this.#destination) this.refuse("没有可用的会话移动授权");
    this.artifacts(file);
    if (
      !sameStoragePath(next.file, file) &&
      (this.#checkPath(next.file, "file") || this.#checkPath(next.file.slice(0, -6), "directory"))
    )
      this.refuse("会话移动目标已被占用");
    assertNativeSharedRoots(this.guiRoot, this.tuiRoot);
    assertNativeBreadcrumbTargets(next.file);
    this.#destination = next;
  }

  /** 阻断未走实名移动接口的 SDK owner 迁移。 */
  owner(id: string, file: string, cwd: string): void {
    const location = this.#findLocation(file);
    this.checkLive();
    if (
      id !== this.sessionId ||
      (!sameStoragePath(cwd, location.cwd) &&
        !(this.#destination && sameStoragePath(cwd, this.#destination.cwd)))
    )
      this.refuse("禁止变更受管会话所有者");
    if (location === this.#active) this.journal(file);
    else this.#checkPath(file, "file");
  }

  /** 完成 SDK 移动后，只保留新日志地址。 */
  finishMove(): void {
    const next = this.#destination;
    if (!next?.file) this.refuse("会话移动缺少授权目标");
    this.#active = next;
    this.#destination = undefined;
    this.journal(next.file);
  }

  /** 向指定位置移动日志时验证两侧，且不能覆盖目标。 */
  rename(source: string, target: string): void {
    this.journal(source);
    if (
      !this.#destination?.file ||
      !sameStoragePath(target, this.#destination.file) ||
      this.#checkPath(target, "file")
    ) {
      this.refuse("禁止未经授权的会话日志移动");
    }
  }

  /** 返回原生工件内经物理校验的文件或目录。 */
  artifactPath(root: string, path: string, kind: "directory" | "file"): void {
    const part = relative(root, absoluteStoragePath(path));
    if (part === ".." || part.startsWith(`..${sep}`) || isAbsolute(part))
      this.refuse("原生工件不在绑定目录内");
    this.#checkPath(path, kind);
  }
}
