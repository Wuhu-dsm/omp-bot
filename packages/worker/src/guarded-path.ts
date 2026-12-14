/** Windows 项目路径策略与不可替换父链。所有祖先均从实际卷根逐层锁定。 */
import { win32 } from "node:path";
import type { ManagedSession } from "@omp-bot/contracts";
import {
  checkVolume,
  closeHandle,
  createEvidenceChild,
  fileAccess,
  finalName,
  inspectHandle,
  type NativeHandle,
  nativeFiles,
  openChild,
  openDrive,
  windowsFold,
} from "./guarded-native.js";

// biome-ignore lint/suspicious/noControlCharactersInRegex: Windows 文件组件明确禁止这些控制字符。
const invalid = /[\x00-\x1f<>:"|?*]|[ .]$/u;
const device = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³])(?: *\.|$)/i;
const metadata =
  /^(?:\.git|\.hg|\.svn|\.omp|\$mft(?:mirr)?|\$extend|\$bitmap|\$logfile|\$secure|\$upcase|\$volume|\$attrdef|\$badclus|\$boot|\$recycle\.bin|system volume information)$/i;

function checkComponent(name: string, privateDirectory: boolean): void {
  if (
    !name ||
    name.length > 255 ||
    invalid.test(name) ||
    device.test(name) ||
    !name.isWellFormed() ||
    (!privateDirectory && metadata.test(name))
  ) {
    throw new Error("项目路径含保留名称、数据流、元数据或非法组件");
  }
}

function splitProjectPath(path: string): string[] {
  if (path.length > 2048) throw new Error("项目相对路径过长");
  const components = path.split(/[/\\]/u);
  for (const component of components) checkComponent(component, false);
  return components;
}

/** 按 Windows UTF-16 原生大小写比较，拒绝 8.3、路径别名或父项改变。 */
export function childName(
  parent: string,
  supplied: string,
  handle: NativeHandle,
  privateDirectory = false,
): string {
  const actual = finalName(handle);
  const prefix = parent.endsWith("\\") ? parent : `${parent}\\`;
  const name = actual.slice(prefix.length);
  if (
    !actual.startsWith(prefix) ||
    !name ||
    name.includes("\\") ||
    windowsFold(supplied) !== windowsFold(name)
  ) {
    throw new Error("安全文件路径被重定向、移动或使用了短名称别名");
  }
  checkComponent(name, privateDirectory);
  return name;
}

interface PinnedDirectory {
  /** 按祖先句柄相对打开的目录。 */
  readonly handle: NativeHandle;
  /** 卷 GUID 路径及真实大小写。 */
  readonly path: string;
  /** 当前目录的卷和文件标识。 */
  readonly id: string;
}

/** 私有证据的目录链跨许可等待持续固定。 */
interface PinnedEvidenceDirectory {
  /** 本次写入专用目录的真实句柄、路径及身份。 */
  readonly parent: PinnedDirectory;
  /** 确认各祖先仍为原物理普通目录。 */
  assertPinned(): void;
  /** 在写入结算后释放整个证据目录链。 */
  close(): void;
}

/** 保护区内的项目父链和不含路径别名的目标信息。 */
export interface PinnedTarget {
  /** 叶名称的相对打开锚点。 */
  readonly parent: PinnedDirectory;
  /** 不随 DOS 盘符变化的实际卷 GUID 路径。 */
  readonly volume: string;
  /** 请求的叶名称；缺失叶保留申请时的拼写。 */
  readonly leaf: string;
  /** 卷根至最终父目录的物理身份。 */
  readonly identity: string;
  /** 已换成真实大小写的项目相对父路径，不含叶。 */
  readonly prefix: string;
  /** 保护区中重新查验所有已钉住的目录，防止原位添加重解析标记。 */
  assertPinned(): void;
}

function pathBelow(parent: string, name: string): string {
  return parent.endsWith("\\") ? `${parent}${name}` : `${parent}\\${name}`;
}

class DirectoryPins {
  readonly #directories = new Map<string, PinnedDirectory>();
  readonly #handles: NativeHandle[] = [];
  readonly #privateIds = new Set<string>();
  readonly #privatePaths = new Set<string>();

  #append(key: string, handle: NativeHandle, path: string): PinnedDirectory {
    const record = { handle, path, id: inspectHandle(handle, true).id };
    this.#directories.set(key, record);
    return record;
  }

  #root(drive: string): PinnedDirectory {
    const key = drive.toUpperCase();
    const pinned = this.#directories.get(key);
    if (pinned) return pinned;
    const handle = openDrive(drive);
    this.#handles.push(handle);
    const physical = finalName(handle);
    checkVolume(handle, physical);
    return this.#append(key, handle, physical);
  }

  #child(
    parent: PinnedDirectory,
    requested: string,
    privateDirectory: boolean,
  ): PinnedDirectory | null {
    const key = `${parent.handle}:${requested}`;
    const pinned = this.#directories.get(key);
    if (pinned) {
      checkComponent(win32.basename(pinned.path), privateDirectory);
      return pinned;
    }
    const handle = openChild(parent.handle, requested, fileAccess.directory, true);
    if (handle === null) return null;
    this.#handles.push(handle);
    const actual = childName(parent.path, requested, handle, privateDirectory);
    return this.#append(key, handle, pathBelow(parent.path, actual));
  }

  #extend(
    chain: PinnedDirectory[],
    components: readonly string[],
    privateDirectory: boolean,
  ): string | null {
    for (const requested of components) checkComponent(requested, privateDirectory);
    let parent = chain.at(-1);
    if (!parent) throw new Error("没有项目物理卷根");
    for (const [index, requested] of components.entries()) {
      const opened = this.#child(parent, requested, privateDirectory);
      if (!opened) return pathBelow(parent.path, components.slice(index).join("\\"));
      chain.push(opened);
      parent = opened;
    }
    return null;
  }

  #absolute(input: string, privateDirectory: boolean) {
    const path = input.replaceAll("/", "\\").replace(/^\\\\\?\\(?=[a-z]:\\)/i, "");
    const drive = /^[a-z]:(?=\\)/i.exec(path)?.[0];
    if (!drive) throw new Error("安全文件位置必须是本地盘符的绝对路径");
    const remainder = path.slice(3).replace(/\\$/, "");
    const volume = this.#root(drive);
    const chain = [volume];
    const missing = remainder ? this.#extend(chain, remainder.split("\\"), privateDirectory) : null;
    return { volume, chain, missing };
  }

  evidence(artifactDir: string, root: string, writeId: string): PinnedDirectory {
    const { chain, missing } = this.#absolute(artifactDir, true);
    let parent = chain.at(-1);
    if (missing || !parent) throw new Error("缺少本次写入的私有工件目录");
    for (const [name, kind] of [
      [root, "root"],
      [writeId, "directory"],
    ] as const) {
      checkComponent(name, true);
      const handle = createEvidenceChild(parent.handle, name, kind);
      this.#handles.push(handle);
      const actual = childName(parent.path, name, handle, true);
      parent = this.#append(`${parent.handle}:${name}`, handle, pathBelow(parent.path, actual));
    }
    return parent;
  }

  protect(path: string): void {
    const { chain, missing } = this.#absolute(path, true);
    if (missing) {
      // 首次启动时配置根可能尚未出现，仍保护最近真实祖先之后的预留位置。
      this.#privatePaths.add(windowsFold(missing));
    } else {
      const root = chain.at(-1);
      if (root) this.#privateIds.add(root.id);
    }
  }

  target(cwd: string, components: string[], leaf: string): PinnedTarget {
    const { volume, chain, missing } = this.#absolute(cwd, false);
    const project = chain.at(-1);
    if (missing || !project || this.#extend(chain, components, false)) {
      throw new Error("只允许在既有项目父目录中写入");
    }
    const parent = chain.at(-1);
    if (!parent) throw new Error("没有可用的项目父目录");
    const destination = windowsFold(pathBelow(parent.path, leaf));
    if (
      chain.some(({ id }) => this.#privateIds.has(id)) ||
      Array.from(this.#privatePaths).some(
        (path) => destination === path || destination.startsWith(`${path}\\`),
      )
    ) {
      throw new Error("不能写入共享配置或工作台私有数据目录");
    }
    const prefix = parent.path.slice(project.path.length).replace(/^\\/, "").replaceAll("\\", "/");
    return {
      parent,
      volume: volume.path.toUpperCase(),
      leaf,
      identity: JSON.stringify(chain.map(({ id }) => id)),
      prefix: prefix ? `${prefix}/` : "",
      assertPinned: () => this.assertPinned(),
    };
  }

  assertPinned(): void {
    for (const { path, handle, id } of this.#directories.values()) {
      if (inspectHandle(handle, true).id !== id || finalName(handle) !== path) {
        throw new Error("安全文件的父目录在持柄期间发生变更");
      }
    }
  }

  close(): void {
    // 先释放最深层，出错也必须尝试关闭其余所有祖先。
    let failure: unknown;
    for (let i = this.#handles.length - 1; i >= 0; i--) {
      const handle = this.#handles[i];
      if (handle === undefined) continue;
      try {
        closeHandle(handle);
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure) throw failure;
  }
}

/** 绑定私有工件目录到实际卷根，从已验证的父柄仅新建本次写入的目录。 */
export function pinEvidenceDirectory(
  artifactDir: string,
  root: string,
  writeId: string,
): PinnedEvidenceDirectory {
  const pins = new DirectoryPins();
  try {
    const parent = pins.evidence(artifactDir, root, writeId);
    return { parent, assertPinned: () => pins.assertPinned(), close: () => pins.close() };
  } catch (error) {
    pins.close();
    throw error;
  }
}

/** 项目和私有根均按磁盘身份核对，不信任用户提供的盘符、短名或大小写。 */
export function withPinnedTarget<T>(
  session: ManagedSession,
  path: string,
  run: (target: PinnedTarget) => T,
): T {
  nativeFiles();
  const components = splitProjectPath(path);
  const leaf = components.pop();
  if (!leaf) throw new Error("项目相对路径不能为空");
  const pins = new DirectoryPins();
  try {
    // 宿主已建立这些根：会话根的父目录还承载数据库、原生组件和锁。
    for (const root of new Set([
      session.agentDir,
      win32.dirname(session.guiRoot),
      win32.dirname(session.artifactDir),
    ])) {
      pins.protect(root);
    }
    return run(pins.target(session.cwd, components, leaf));
  } finally {
    pins.close();
  }
}
