import { freemem } from "node:os";
import koffi from "koffi";

const MiB = 1024 * 1024;
const IDLE_TTL = 30_000;

/** 以字节表示的新进程可用资源。 */
export interface WorkerHeadroom {
  /** 操作系统可用的物理内存，含可立即回收的页。 */
  availablePhysical: number;
  /** Windows 提交上限减去已提交量；其他宿主无此指标。 */
  availableCommit: number | undefined;
}

/** 任一指标不足、监测失败或 Windows 缺失提交量时禁止新进程。 */
export function hasWorkerHeadroom(
  snapshot: WorkerHeadroom | undefined,
  windows: boolean,
  starting = 0,
): boolean {
  if (!snapshot || !Number.isFinite(snapshot.availablePhysical)) return false;
  // 冷启动尚未反映在系统采样中时，同一份余量不能反复准入。
  const needed = starting + 1;
  if (snapshot.availablePhysical < needed * 512 * MiB) return false;
  const commit = snapshot.availableCommit;
  return (
    !windows || (commit !== undefined && Number.isFinite(commit) && commit >= needed * 1280 * MiB)
  );
}

/** 根据单调时间判断最后一个空闲热槽是否到期。 */
export function idleExpired(lastActive: number, now: number): boolean {
  return now - lastActive >= IDLE_TTL;
}

let windowsHeadroom: (() => WorkerHeadroom | undefined) | undefined;

/** 取样失败时不从进程级或物理内存指标推断 Windows 提交量。 */
export function readWorkerHeadroom(): WorkerHeadroom | undefined {
  try {
    if (process.platform !== "win32") {
      return { availablePhysical: freemem(), availableCommit: undefined };
    }
    windowsHeadroom ??= createWindowsHeadroom();
    return windowsHeadroom();
  } catch {
    return undefined;
  }
}

function createWindowsHeadroom(): () => WorkerHeadroom | undefined {
  // PERFORMANCE_INFORMATION 的内存计数以页为单位，SIZE_T 随架构变化。
  const info = koffi.struct({
    cb: "uint32_t",
    CommitTotal: "size_t",
    CommitLimit: "size_t",
    CommitPeak: "size_t",
    PhysicalTotal: "size_t",
    PhysicalAvailable: "size_t",
    SystemCache: "size_t",
    KernelTotal: "size_t",
    KernelPaged: "size_t",
    KernelNonpaged: "size_t",
    PageSize: "size_t",
    HandleCount: "uint32_t",
    ProcessCount: "uint32_t",
    ThreadCount: "uint32_t",
  });
  const size = koffi.sizeof(info);
  const buffer = Buffer.alloc(size);
  const getPerformanceInfo: (value: Buffer, size: number) => number = koffi
    .load("kernel32.dll")
    .func("__stdcall", "K32GetPerformanceInfo", "int", ["void *", "uint32_t"]);
  const pageSizeAt = koffi.offsetof(info, "PageSize");
  const availableAt = koffi.offsetof(info, "PhysicalAvailable");
  const limitAt = koffi.offsetof(info, "CommitLimit");
  const totalAt = koffi.offsetof(info, "CommitTotal");
  const pages =
    koffi.sizeof("size_t") === 8
      ? (offset: number) => Number(buffer.readBigUInt64LE(offset))
      : (offset: number) => buffer.readUInt32LE(offset);
  return () => {
    buffer.writeUInt32LE(size, 0);
    if (!getPerformanceInfo(buffer, size)) return undefined;
    const scale = pages(pageSizeAt);
    return {
      availablePhysical: pages(availableAt) * scale,
      availableCommit: (pages(limitAt) - pages(totalAt)) * scale,
    };
  };
}
