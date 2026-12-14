/** Win32 x64 文件句柄 ABI；不以路径 API 或不支持事务的文件系统降级写入。 */
import { dlopen, type Library, type Pointer, ptr } from "bun:ffi";

const READ_ATTRIBUTES = 0x80;
const SYNCHRONIZE = 0x100000;
const FILE_SHARE_READ = 1;
const FILE_SHARE_WRITE = 2;
const OPEN_EXISTING = 3;
const FILE_CREATE = 2;
const FILE_OPEN = 1;
const FILE_OPEN_IF = 3;
const REPARSE_POINT = 0x400;
const DIRECTORY = 0x10;
const OFFLINE = 0x1000;
const FILE_TYPE_DISK = 1;
const FILE_SUPPORTS_TRANSACTIONS = 0x200000;
const FILE_READ_ONLY_VOLUME = 0x80000;
const STATUS_OBJECT_NAME_NOT_FOUND = 0xc0000034;

/** 目录打开时请求遍历权；普通叶始终请求查验权，按操作增添数据写权或删除权。 */
export const fileAccess = { directory: 0x21, read: 1, write: 3, delete: 0x10001 } as const;

/** Win32 内核 HANDLE；只能来自原生打开或事务创建。 */
export type NativeHandle = Pointer;

const winFunctions = {
  CreateFileW: { args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "ptr"], returns: "i64" },
  CloseHandle: { args: ["ptr"], returns: "bool" },
  GetDriveTypeW: { args: ["ptr"], returns: "u32" },
  GetFileType: { args: ["ptr"], returns: "u32" },
  GetVolumeInformationByHandleW: {
    args: ["ptr", "ptr", "u32", "ptr", "ptr", "ptr", "ptr", "u32"],
    returns: "bool",
  },
  GetFinalPathNameByHandleW: { args: ["ptr", "ptr", "u32", "u32"], returns: "u32" },
  GetFileInformationByHandleEx: { args: ["ptr", "u32", "ptr", "u32"], returns: "bool" },
  GetLastError: { args: [], returns: "u32" },
  ReadFile: { args: ["ptr", "ptr", "u32", "ptr", "ptr"], returns: "bool" },
  WriteFile: { args: ["ptr", "ptr", "u32", "ptr", "ptr"], returns: "bool" },
  SetFilePointerEx: { args: ["ptr", "i64", "ptr", "u32"], returns: "bool" },
  SetEndOfFile: { args: ["ptr"], returns: "bool" },
  FlushFileBuffers: { args: ["ptr"], returns: "bool" },
  SetFileInformationByHandle: { args: ["ptr", "u32", "ptr", "u32"], returns: "bool" },
} as const;

const ntFunctions = {
  NtCreateFile: {
    args: ["ptr", "u32", "ptr", "ptr", "ptr", "u32", "u32", "u32", "u32", "ptr", "u32"],
    returns: "u32",
  },
  RtlGetCurrentTransaction: { args: [], returns: "ptr" },
  RtlSetCurrentTransaction: { args: ["ptr"], returns: "bool" },
  RtlUpcaseUnicodeChar: { args: ["u16"], returns: "u16" },
} as const;

const ktmFunctions = {
  CreateTransaction: { args: ["ptr", "ptr", "u32", "u32", "u32", "u32", "ptr"], returns: "i64" },
  CommitTransaction: { args: ["ptr"], returns: "bool" },
} as const;

interface NativeFiles {
  /** 文件句柄和卷的 Win32 操作。 */
  readonly win: Library<typeof winFunctions>["symbols"];
  /** 相对锚点开柄及同步线程事务绑定。 */
  readonly nt: Library<typeof ntFunctions>["symbols"];
  /** 内核事务管理器。 */
  readonly ktm: Library<typeof ktmFunctions>["symbols"];
}

let loaded: NativeFiles | undefined;

/** 延迟装载使不支持的平台在执行时明确拒绝，而不是影响其他工具启动。 */
export function nativeFiles(): NativeFiles {
  if (!loaded) {
    try {
      if (process.platform !== "win32" || process.arch !== "x64") {
        throw new Error("当前平台不支持受管安全文件写入");
      }
      loaded = {
        win: dlopen("kernel32.dll", winFunctions).symbols,
        nt: dlopen("ntdll.dll", ntFunctions).symbols,
        ktm: dlopen("ktmw32.dll", ktmFunctions).symbols,
      };
    } catch (error) {
      throw new Error("没有可用的 Win32 x64 安全文件原语", { cause: error });
    }
  }
  return loaded;
}

/** 使用 Windows 单 UTF-16 码元大小写表，不合并不同长度的 Unicode 名称。 */
export function windowsFold(name: string): string {
  const { nt } = nativeFiles();
  let folded = "";
  for (let i = 0; i < name.length; i++) {
    folded += String.fromCharCode(nt.RtlUpcaseUnicodeChar(name.charCodeAt(i)));
  }
  return folded;
}

/** 形成不含用户物理路径的原生失败诊断。 */
export function winFailure(label: string): Error {
  const { win } = nativeFiles();
  return new Error(`${label}（Win32 ${win.GetLastError()}）`);
}

/** 不降级为按路径重试；关闭失败不能作为已完成。 */
export function closeHandle(handle: NativeHandle): void {
  const { win } = nativeFiles();
  if (!win.CloseHandle(handle)) throw winFailure("关闭安全句柄失败");
}

/** 卷根是唯一通过 Win32 路径打开的对象；子节点一律相对已持有的目录句柄。 */
export function openDrive(drive: string): NativeHandle {
  const { win } = nativeFiles();
  const name = Buffer.from(`\\\\?\\${drive}\\\0`, "utf16le");
  if (win.GetDriveTypeW(name) !== 3) throw new Error("只允许本地固定卷上的受管文件");
  const handle = win.CreateFileW(
    name,
    fileAccess.directory | READ_ATTRIBUTES,
    3,
    null,
    OPEN_EXISTING,
    0x02200000,
    null,
  );
  if (handle === -1n) throw winFailure("打开物理卷根失败");
  return Number(handle) as NativeHandle;
}

/** 绑定本地物理 NTFS 卷；SUBST 目录没有合法的卷根句柄。 */
export function checkVolume(handle: NativeHandle, name: string): void {
  if (!/^\\\\\?\\Volume\{[\da-f-]{36}\}\\$/i.test(name)) {
    throw new Error("不是直接本地物理卷根，拒绝卷别名或重定向");
  }
  const { win } = nativeFiles();
  const flags = Buffer.alloc(4);
  const fsName = Buffer.alloc(32);
  if (!win.GetVolumeInformationByHandleW(handle, null, 0, null, null, flags, fsName, 16)) {
    throw winFailure("无法识别安全读写卷");
  }
  const type = fsName.toString("utf16le", 0, 8);
  const capabilities = flags.readUInt32LE();
  if (
    type !== "NTFS" ||
    (capabilities & FILE_SUPPORTS_TRANSACTIONS) === 0 ||
    (capabilities & FILE_READ_ONLY_VOLUME) !== 0
  ) {
    throw new Error("只允许启用原生事务的可写本地 NTFS 卷");
  }
}

/** 相对父柄只打开一个组件，不跟随重解析；唯一的缺失结果是不存的当前叶。 */
export function openChild(
  parent: NativeHandle,
  name: string,
  access: number,
  directory: boolean,
  create = false,
): NativeHandle | null {
  return openRelativeChild(
    parent,
    name,
    access,
    directory,
    create ? FILE_CREATE : FILE_OPEN,
    directory ? FILE_SHARE_READ | FILE_SHARE_WRITE : 0,
  );
}

/** 存证叶只允许其他读者；只有共享证据根允许打开既有目录。 */
export function createEvidenceChild(
  parent: NativeHandle,
  name: string,
  kind: "root" | "directory" | "file",
): NativeHandle {
  const directory = kind !== "file";
  const handle = openRelativeChild(
    parent,
    name,
    directory ? fileAccess.directory : fileAccess.write,
    directory,
    kind === "root" ? FILE_OPEN_IF : FILE_CREATE,
    directory ? FILE_SHARE_READ | FILE_SHARE_WRITE : FILE_SHARE_READ,
  );
  if (handle === null) throw new Error("无法建立独占文件证据");
  return handle;
}

/** 只查询当前名称的物理身份，不与持有数据访问权的证据句柄争用。 */
export function openEvidenceMetadata(parent: NativeHandle, name: string): NativeHandle | null {
  return openRelativeChild(parent, name, 0, false, FILE_OPEN, FILE_SHARE_READ | FILE_SHARE_WRITE);
}

function openRelativeChild(
  parent: NativeHandle,
  name: string,
  access: number,
  directory: boolean,
  disposition: number,
  share: number,
): NativeHandle | null {
  const { nt } = nativeFiles();
  // 同一块缓冲区把 x64 OBJECT_ATTRIBUTES、UNICODE_STRING 和 UTF-16 名称一起固定到调用返回。
  const attrs = Buffer.alloc(64 + name.length * 2);
  const base = BigInt(ptr(attrs));
  attrs.writeUInt32LE(48);
  attrs.writeBigUInt64LE(BigInt(parent), 8);
  attrs.writeBigUInt64LE(base + 48n, 16);
  attrs.writeUInt32LE(0x1040, 24); // OBJ_DONT_REPARSE | OBJ_CASE_INSENSITIVE
  attrs.writeUInt16LE(name.length * 2, 48);
  attrs.writeUInt16LE(name.length * 2, 50);
  attrs.writeBigUInt64LE(base + 64n, 56);
  attrs.write(name, 64, "utf16le");
  const result = Buffer.alloc(8);
  // FILE_OPEN_REPARSE_POINT | FILE_COMPLETE_IF_OPLOCKED | FILE_SYNCHRONOUS_IO_NONALERT
  const options = 0x200120 | (directory ? 1 : 0x40);
  const status = nt.NtCreateFile(
    result,
    access | READ_ATTRIBUTES | SYNCHRONIZE,
    attrs,
    Buffer.alloc(16),
    null,
    0x80,
    share,
    disposition,
    options,
    null,
    0,
  );
  const handle = Number(result.readBigUInt64LE()) as NativeHandle;
  if (status === 0 && handle) return handle;
  if (handle) closeHandle(handle);
  if (disposition === FILE_OPEN && status === STATUS_OBJECT_NAME_NOT_FOUND) return null;
  throw new Error(
    `安全打开文件失败：项目路径不存在、被占用或已变更（NT 0x${status.toString(16)}）`,
  );
}

/** 文件的规范卷路径用于拒绝重定向和短名称，不用于打开子项。 */
export function finalName(handle: NativeHandle): string {
  const { win } = nativeFiles();
  let buffer = Buffer.allocUnsafe(1024);
  let size = win.GetFinalPathNameByHandleW(handle, buffer, buffer.length / 2, 1);
  if (size >= buffer.length / 2 && size <= 32768) {
    buffer = Buffer.allocUnsafe(size * 2);
    size = win.GetFinalPathNameByHandleW(handle, buffer, buffer.length / 2, 1);
  }
  if (size === 0 || size >= buffer.length / 2) throw winFailure("无法取得句柄的物理名称");
  return buffer.toString("utf16le", 0, size * 2);
}

function fileInfo(handle: NativeHandle, info: number, length: number): Buffer {
  const { win } = nativeFiles();
  const buffer = Buffer.alloc(length);
  if (!win.GetFileInformationByHandleEx(handle, info, buffer, length)) {
    throw winFailure("无法验证实际文件句柄");
  }
  return buffer;
}

/** 核验结果全部从同一个句柄取得，包含磁盘身份、内容版本和大小。 */
export interface FileState {
  /** 卷序号及 128 位文件编号，不随普通原位写变化。 */
  readonly id: string;
  /** 变更时间，用于排除许可期间即使恢复同样字节的外部改写。 */
  readonly version: bigint;
  /** 实际字节数。 */
  readonly size: bigint;
  /** 只读属性必须在变更内容或名称前拒绝。 */
  readonly readonly: boolean;
}

/** 确认普通目录或恰有一个链接的普通文件，并拒绝重解析点与等待删除对象。 */
export function inspectHandle(handle: NativeHandle, directory: boolean): FileState {
  const { win } = nativeFiles();
  const basic = fileInfo(handle, 0, 40); // FILE_BASIC_INFO
  const attributes = basic.readUInt32LE(32);
  if (
    win.GetFileType(handle) !== FILE_TYPE_DISK ||
    (attributes & (REPARSE_POINT | OFFLINE)) !== 0 ||
    ((attributes & DIRECTORY) !== 0) !== directory
  ) {
    throw new Error("只允许普通物理目录或文件，不接受重解析点、脱机文件或设备");
  }
  const standard = fileInfo(handle, 1, 24); // FILE_STANDARD_INFO
  if (standard[20] !== 0 || (!directory && standard.readUInt32LE(16) !== 1)) {
    throw new Error("拒绝硬链接或等待删除的文件");
  }
  return {
    id: fileInfo(handle, 18, 24).toString("hex"), // FILE_ID_INFO
    version: basic.readBigInt64LE(24),
    size: standard.readBigInt64LE(8),
    readonly: (attributes & 1) !== 0,
  };
}

/** 创建隔离叶状态的 KTM 事务；后续句柄关闭会清理未提交的事务。 */
export function beginFileTransaction(): NativeHandle {
  const { ktm } = nativeFiles();
  const transaction = ktm.CreateTransaction(null, null, 0, 0, 0, 0, null);
  if (transaction === -1n) throw winFailure("无法建立安全文件事务");
  return Number(transaction) as NativeHandle;
}

/** 只在单次同步 NtCreateFile 周围切换线程事务，回调永远不能继承事务。 */
export function openTransactedLeaf(
  transaction: NativeHandle,
  parent: NativeHandle,
  name: string,
  access: number,
  create: boolean,
): NativeHandle | null {
  const { nt } = nativeFiles();
  const previous = nt.RtlGetCurrentTransaction();
  if (!nt.RtlSetCurrentTransaction(transaction)) throw new Error("无法绑定安全文件事务");
  let opened: NativeHandle | null = null;
  let failure: unknown;
  try {
    opened = openChild(parent, name, access, false, create);
  } catch (error) {
    failure = error;
  }
  if (!nt.RtlSetCurrentTransaction(previous)) {
    if (opened !== null) closeHandle(opened);
    throw new Error("无法解除安全文件事务", { cause: failure });
  }
  if (failure !== undefined) throw failure;
  return opened;
}

/** 只提交已经核验的句柄事务；不使用非事务写入补偿。 */
export function commitFileTransaction(transaction: NativeHandle): void {
  const { ktm } = nativeFiles();
  if (!ktm.CommitTransaction(transaction)) throw winFailure("提交安全文件事务失败");
}
