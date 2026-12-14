/** 受管会话的物理目录校验，不创建目录或文件。 */
import { lstatSync, readdirSync, realpathSync, type Stats } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { sessionDirForCwd } from "@oh-my-pi/pi-coding-agent/session/session-paths";
import { getTerminalId } from "@oh-my-pi/pi-coding-agent/utils/ttyid";
import {
  getBlobsDir,
  getCustomSessionFilesDir,
  getTerminalSessionsDir,
  hashPath,
} from "@oh-my-pi/pi-utils";
import {
  assertWithinGuiSessionsRoot,
  resolveGuardedGuiSessionDir,
  type SessionRoots,
  stripWindowsExtendedLengthPrefix,
} from "./session-dir-guard.js";

const platform = process.platform === "win32" ? "win32" : "posix";
const windowsDeviceName = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³])(?: *\.|$)/i;

/** 会话进入只读隔离，不能继续复用该写入实例。 */
export class ManagedStorageError extends Error {
  /** Worker 启动失败可直接上报的错误码。 */
  readonly code: "incompatible_session_readonly" | "session_readonly_quarantined";

  constructor(message: string, incompatible = false, options?: ErrorOptions) {
    super(message, options);
    this.name = "ManagedStorageError";
    this.code = incompatible ? "incompatible_session_readonly" : "session_readonly_quarantined";
  }
}

/** Windows 允许大小写及扩展盘符/UNC 拼写，但不接受设备、备用数据流或尾点别名。 */
export function absoluteStoragePath(input: string): string {
  const windows = platform === "win32";
  const raw = windows ? input.replaceAll("/", "\\") : input;
  const value = stripWindowsExtendedLengthPrefix(raw, platform);
  const root = parse(value).root;
  const pieces = value.slice(root.length).split(sep);
  if (windows && root.startsWith("\\\\")) pieces.push(...root.slice(2).split(sep));
  if (
    !isAbsolute(value) ||
    value.includes("\0") ||
    pieces.includes("..") ||
    (windows &&
      (!/^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+(?:\\|$))$/i.test(root) ||
        raw.startsWith("\\\\.\\") ||
        pieces.some(
          (part) =>
            part !== "" && (/[<>:"|?*\p{Cc}]|[. ]$/u.test(part) || windowsDeviceName.test(part)),
        )))
  ) {
    throw new ManagedStorageError("会话路径不是安全的绝对路径");
  }
  return resolve(value);
}

/** 按宿主规则比较已规整路径，避免字符串前缀误判。 */
export function sameStoragePath(left: string, right: string): boolean {
  return relative(absoluteStoragePath(left), absoluteStoragePath(right)) === "";
}

/** 返回物理路径以及存在叶节点的文件系统信息。 */
export interface PhysicalPath {
  /** 展开现存祖先真实名称后的绝对路径。 */
  path: string;
  /** 缺失时为空；悬空链接不是缺失。 */
  stat: Stats | undefined;
}

/** 查验每一层 lstat，以最近存在祖先的真实路径规整大小写、盘符、UNC 与 8.3。 */
export function inspectStoragePath(
  input: string,
  kind: "directory" | "file",
  allowLinks = false,
): PhysicalPath {
  const path = absoluteStoragePath(input);
  const root = parse(path).root;
  const parts = path.slice(root.length).split(sep).filter(Boolean);
  let current = root;
  let stat = lstatSync(root);
  let canonical = absoluteStoragePath(realpathSync.native(root));
  for (const [index, part] of parts.entries()) {
    const next = join(current, part);
    const nextStat = lstatSync(next, { throwIfNoEntry: false });
    if (!nextStat) return { path: join(canonical, ...parts.slice(index)), stat: undefined };
    current = next;
    if (nextStat.isSymbolicLink() && !allowLinks)
      throw new ManagedStorageError("会话路径包含链接或目录连接点");
    const parent = canonical;
    canonical = absoluteStoragePath(realpathSync.native(current));
    if (!allowLinks && !sameStoragePath(dirname(canonical), parent)) {
      throw new ManagedStorageError("会话路径穿过物理重解析边界");
    }
    stat = nextStat.isSymbolicLink() ? lstatSync(canonical) : nextStat;
    const directory = index + 1 < parts.length || kind === "directory";
    if (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) {
      throw new ManagedStorageError("会话路径不是预期的目录或独占普通文件");
    }
  }
  if (kind === "file" && current === root) throw new ManagedStorageError("会话文件不能是盘根");
  return { path: canonical, stat };
}

/** 拒绝附属目录中的重解析点、多硬链或特殊文件。 */
export function assertStorageTree(root: string): void {
  if (!inspectStoragePath(root, "directory").stat) return;
  const pending = [root];
  for (const dir of pending) {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const child = join(dir, name.name);
      if (name.isDirectory()) {
        inspectStoragePath(child, "directory");
        pending.push(child);
      } else {
        inspectStoragePath(child, "file");
      }
    }
  }
}

function overlaps(left: string, right: string): boolean {
  const path = relative(left, right);
  return path === "" || (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`));
}

/** 原生直接写入的共享目录必须保持独立，不能通过连接点进入私有或外部会话树。 */
export function assertNativeSharedRoots(guiRoot: string, tuiRoot: string): void {
  const tui = inspectStoragePath(tuiRoot, "directory", true).path;
  for (const input of [getBlobsDir(), getCustomSessionFilesDir(), getTerminalSessionsDir()]) {
    const { path } = inspectStoragePath(input, "directory");
    if (
      overlaps(guiRoot, path) ||
      overlaps(path, guiRoot) ||
      overlaps(tui, path) ||
      overlaps(path, tui)
    ) {
      throw new ManagedStorageError("原生共享写入目录与会话日志根互相重叠");
    }
  }
}

/** 校验 SDK 创建或移动时实际覆盖的注册表指针和终端面包屑，保留原生行为。 */
export function assertNativeBreadcrumbTargets(file: string): void {
  inspectStoragePath(join(getCustomSessionFilesDir(), hashPath(file)), "file");
  const terminal = getTerminalId();
  if (terminal) inspectStoragePath(join(getTerminalSessionsDir(), terminal), "file");
}

/** 对照原生分桶与 M0 规则，按物理路径再次排除外部 sessions。 */
export function managedBucket(cwd: string, guiRoot: string, tuiRoot: string): string {
  const roots: SessionRoots = {
    guiSessionsRoot: guiRoot,
    defaultTuiSessionsRoot: inspectStoragePath(tuiRoot, "directory", true).path,
    platform,
  };
  const m0 = resolveGuardedGuiSessionDir({
    ...roots,
    canonicalCwd: cwd,
    canonicalHomeDir: inspectStoragePath(homedir(), "directory", true).path,
    canonicalTempDir: inspectStoragePath(tmpdir(), "directory", true).path,
  });
  const native = sessionDirForCwd(cwd, guiRoot);
  if (!sameStoragePath(m0.sessionDir, native))
    throw new ManagedStorageError("原生会话分桶与受管规则不一致");
  const physical = inspectStoragePath(native, "directory").path;
  assertWithinGuiSessionsRoot({ ...roots, targetPath: physical });
  if (!sameStoragePath(dirname(physical), guiRoot))
    throw new ManagedStorageError("会话桶不是受管根的直接子目录");
  return physical;
}
