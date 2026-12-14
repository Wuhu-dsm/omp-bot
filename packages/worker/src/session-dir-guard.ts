type Platform = "win32" | "posix";

type BoundaryErrorCode =
  | "invalid_absolute_path"
  | "overlapping_session_roots"
  | "invalid_session_bucket"
  | "outside_gui_sessions_root";

/** 会话目录分桶或根隔离校验失败。 */
export class SessionDirBoundaryError extends Error {
  /** 可编程判断的越界原因。 */
  readonly code: BoundaryErrorCode;

  constructor(code: BoundaryErrorCode, message: string) {
    super(message);
    this.name = "SessionDirBoundaryError";
    this.code = code;
  }
}

/** 上游分桶所需的规范化路径。 */
export interface CanonicalBucketInput {
  /** 当前工作目录的规范化绝对路径。 */
  canonicalCwd: string;
  /** 用户主目录的规范化绝对路径。 */
  canonicalHomeDir: string;
  /** 系统临时目录的规范化绝对路径。 */
  canonicalTempDir: string;
  /** 路径格式所属的平台，不依赖当前宿主。 */
  platform: Platform;
}

/** GUI 与 TUI 会话目录的隔离边界。 */
export interface SessionRoots {
  /** GUI 独立会话根的绝对路径。 */
  guiSessionsRoot: string;
  /** 默认 TUI 会话根的绝对路径。 */
  defaultTuiSessionsRoot: string;
  /** 用于规范化和比较路径的平台。 */
  platform: Platform;
}

/** 解析 GUI 会话子目录所需的输入。 */
export type GuardedGuiSessionDirInput = CanonicalBucketInput & SessionRoots;

/** 校验 GUI 会话写入目标所需的输入。 */
export interface GuiSessionsTarget extends SessionRoots {
  /** 待校验目标的绝对路径。 */
  targetPath: string;
}

/** 与上游会话目录兼容的分桶结果。 */
export interface SessionBucket {
  /** 分桶依据：临时目录、用户主目录或绝对路径。 */
  scope: "tmp" | "home" | "abs";
  /** 上游编码生成的桶目录名。 */
  encodedDirName: string;
}

/** 通过 GUI 根隔离校验的分桶结果。 */
export interface GuardedGuiSessionDir extends SessionBucket {
  /** 位于 GUI 会话根下的单层子目录绝对路径。 */
  sessionDir: string;
}

interface AbsolutePath {
  /** 包含结尾分隔符的 POSIX、盘符或 UNC 根。 */
  root: string;
  /** 去除空段与点段后，保留原始大小写的路径组成。 */
  segments: string[];
}

const SEPARATORS = { win32: "\\", posix: "/" } as const;
const WINDOWS_DEVICE_PREFIX = /^\\\\[.?]\\/;
const WINDOWS_DRIVE_ROOT = /^[a-z]:\\/i;
const WINDOWS_UNC_ROOT = /^\\\\([^\\]+)\\+([^\\]+)(?:\\+|$)/;

/** 将 Windows 设备路径中的盘符与 UNC 路径转为普通路径，保留无法转换的设备路径。 */
export function stripWindowsExtendedLengthPrefix(inputPath: string, platform: Platform): string {
  if (platform !== "win32" || !WINDOWS_DEVICE_PREFIX.test(inputPath)) return inputPath;
  const rest = inputPath.slice(4);
  if (WINDOWS_DRIVE_ROOT.test(rest)) return rest;
  if (/^unc\\/i.test(rest)) {
    const unc = `\\\\${rest.slice(4)}`;
    if (WINDOWS_UNC_ROOT.test(unc)) return unc;
  }
  return inputPath;
}

function normalizeSegments(tail: string, separator: string): string[] {
  const segments: string[] = [];
  for (const part of tail.split(separator)) {
    if (!part || part === ".") continue;
    if (part === "..") segments.pop();
    else segments.push(part);
  }
  return segments;
}

function normalizeAbsolutePath(path: string, platform: Platform, label: string): AbsolutePath {
  if (typeof path === "string" && !path.includes("\0")) {
    if (platform === "posix" && path.startsWith("/")) {
      return { root: "/", segments: normalizeSegments(path.slice(1), "/") };
    }
    if (platform === "win32") {
      const normalized = stripWindowsExtendedLengthPrefix(path.replaceAll("/", "\\"), platform);
      if (WINDOWS_DEVICE_PREFIX.test(normalized)) {
        throw new SessionDirBoundaryError(
          "invalid_absolute_path",
          `${label}不支持无法转换为盘符或 UNC 路径的 Windows 设备路径`,
        );
      }
      const drive = WINDOWS_DRIVE_ROOT.exec(normalized);
      if (drive) {
        return { root: drive[0], segments: normalizeSegments(normalized.slice(3), "\\") };
      }
      const unc = WINDOWS_UNC_ROOT.exec(normalized);
      if (unc) {
        return {
          root: `\\\\${unc[1]}\\${unc[2]}\\`,
          segments: normalizeSegments(normalized.slice(unc[0].length), "\\"),
        };
      }
    }
  }
  throw new SessionDirBoundaryError("invalid_absolute_path", `${label}必须是非空的绝对路径`);
}

function pathPartEquals(left: string, right: string, platform: Platform): boolean {
  return left === right || (platform === "win32" && left.toLowerCase() === right.toLowerCase());
}

function containsPath(parent: AbsolutePath, target: AbsolutePath, platform: Platform): boolean {
  return (
    parent.segments.length <= target.segments.length &&
    pathPartEquals(parent.root, target.root, platform) &&
    parent.segments.every((part, i) => {
      const targetPart = target.segments[i];
      return targetPart !== undefined && pathPartEquals(part, targetPart, platform);
    })
  );
}

function relativeWithin(parent: AbsolutePath, target: AbsolutePath, platform: Platform) {
  const offset = parent.segments.length;
  // 上游对相对路径使用 startsWith("..")，不是仅排除完整的父目录标记。
  if (!containsPath(parent, target, platform) || target.segments[offset]?.startsWith("..")) {
    return undefined;
  }
  return target.segments.slice(offset).join(SEPARATORS[platform]);
}

function formatAbsolutePath(path: AbsolutePath, platform: Platform): string {
  return path.root + path.segments.join(SEPARATORS[platform]);
}

/** 按上游规则分桶，临时目录优先于用户主目录。 */
export function computeSessionBucketName(input: CanonicalBucketInput): SessionBucket {
  const { canonicalCwd, canonicalHomeDir, canonicalTempDir, platform } = input;
  const cwd = normalizeAbsolutePath(canonicalCwd, platform, "当前工作目录");
  const temp = normalizeAbsolutePath(canonicalTempDir, platform, "系统临时目录");
  const tempRelative = relativeWithin(temp, cwd, platform);
  if (tempRelative !== undefined) {
    return {
      scope: "tmp",
      encodedDirName: tempRelative ? `-tmp-${tempRelative.replace(/[/\\:]/g, "-")}` : "-tmp",
    };
  }

  const home = normalizeAbsolutePath(canonicalHomeDir, platform, "用户主目录");
  const homeRelative = relativeWithin(home, cwd, platform);
  if (homeRelative !== undefined) {
    return { scope: "home", encodedDirName: `-${homeRelative.replace(/[/\\:]/g, "-")}` };
  }

  const encodedAbsolute = formatAbsolutePath(cwd, platform)
    .replace(/^[/\\]/, "")
    .replace(/[/\\:]/g, "-");
  return { scope: "abs", encodedDirName: `--${encodedAbsolute}--` };
}

function requireIsolatedGuiRoot({
  guiSessionsRoot,
  defaultTuiSessionsRoot,
  platform,
}: SessionRoots) {
  const gui = normalizeAbsolutePath(guiSessionsRoot, platform, "GUI 会话根");
  const tui = normalizeAbsolutePath(defaultTuiSessionsRoot, platform, "默认 TUI 会话根");
  if (containsPath(gui, tui, platform) || containsPath(tui, gui, platform)) {
    throw new SessionDirBoundaryError(
      "overlapping_session_roots",
      "GUI 会话根与默认 TUI 会话根不得重合或互相包含",
    );
  }
  return gui;
}

/** 仅将安全的单段桶名拼到已隔离的 GUI 会话根下。 */
export function resolveGuardedGuiSessionDir(
  input: GuardedGuiSessionDirInput,
): GuardedGuiSessionDir {
  const gui = requireIsolatedGuiRoot(input);
  const bucket = computeSessionBucketName(input);
  const name = bucket.encodedDirName;
  if (!name || name === "." || name.includes("..") || /[/\\]/.test(name)) {
    throw new SessionDirBoundaryError("invalid_session_bucket", "会话桶名不是安全的单层目录名");
  }

  const { platform } = input;
  const separator = gui.segments.length > 0 ? SEPARATORS[platform] : "";
  const sessionDir = formatAbsolutePath(gui, platform) + separator + name;
  return { ...bucket, sessionDir };
}

/** 校验目标严格位于独立 GUI 会话根下；只检查路径字面关系，不访问文件系统。 */
export function assertWithinGuiSessionsRoot(params: GuiSessionsTarget): void {
  const gui = requireIsolatedGuiRoot(params);
  const target = normalizeAbsolutePath(params.targetPath, params.platform, "会话目标路径");
  if (
    target.segments.length <= gui.segments.length ||
    !containsPath(gui, target, params.platform)
  ) {
    throw new SessionDirBoundaryError("outside_gui_sessions_root", "会话目标必须位于 GUI 会话根下");
  }
}
