/** 共享私有文件由 Windows 内核独占打开，进程异常退出时由内核释放。 */

import { dlopen, FFIType } from "bun:ffi";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { inspectStoragePath } from "./managed-storage-paths.js";

const api = {
  CreateFileW: {
    args: [
      FFIType.ptr,
      FFIType.u32,
      FFIType.u32,
      FFIType.ptr,
      FFIType.u32,
      FFIType.u32,
      FFIType.ptr,
    ],
    returns: FFIType.i64,
  },
  CloseHandle: { args: [FFIType.i64], returns: FFIType.i32 },
  GetLastError: { args: [], returns: FFIType.u32 },
} as const;
let kernel: ReturnType<typeof dlopen<typeof api>> | undefined;

/** 轮询只等待受管写者释放句柄，不删除锁文件、不读取锁文件正文。 */
export async function lockWriteTarget(
  guiRoot: string,
  physicalTarget: string,
  assertLive: () => void,
) {
  if (process.platform !== "win32") throw new Error("当前平台没有可用的工作区写锁");
  const dir = join(guiRoot, "write-locks");
  if (!inspectStoragePath(dir, "directory").stat) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const key = createHash("sha256").update(physicalTarget).digest("hex");
  const file = inspectStoragePath(join(dir, `${key}.lock`), "file").path;
  const name = Buffer.from(`\\\\?\\${file}\0`, "utf16le");
  kernel ??= dlopen("kernel32.dll", api);
  const { CreateFileW, CloseHandle, GetLastError } = kernel.symbols;
  for (;;) {
    assertLive();
    // OPEN_ALWAYS + OPEN_REPARSE_POINT，share=0；文件本身不记录锁状态。
    const handle = CreateFileW(name, 0x80000000, 0, null, 4, 0x00200080, null);
    if (handle !== -1n) return () => CloseHandle(handle);
    if (GetLastError() !== 32) throw new Error("无法取得工作区文件写锁");
    await Bun.sleep(25);
  }
}
