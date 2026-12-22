import {
  PROCESS_MEMORY_COUNTERS_EX_SIZE,
  PROCESS_QUERY_LIMITED_INFORMATION,
  STILL_ACTIVE,
  Win32Error,
  getKernel32,
  isNonNullHandle,
  type ProcessMemoryCountersExStruct,
  type Win32Handle,
} from "./kernel32";

export interface ProcessMemoryInfo {
  workingSetBytes: number;
  privateUsageBytes: number;
}

export function getCurrentProcessHandleCount(): number {
  const k32 = getKernel32();
  const countOut: [number] = [0];
  const ok = k32.GetProcessHandleCount(k32.GetCurrentProcess(), countOut);
  if (ok === 0) {
    throw new Win32Error("GetProcessHandleCount", k32.GetLastError());
  }
  return countOut[0];
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }

  const k32 = getKernel32();
  const hProcess = k32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
  if (!isNonNullHandle(hProcess)) {
    return false;
  }

  try {
    const exitCodeOut: [number] = [0];
    const ok = k32.GetExitCodeProcess(hProcess, exitCodeOut);
    return ok !== 0 && exitCodeOut[0] === STILL_ACTIVE;
  } finally {
    k32.CloseHandle(hProcess);
  }
}

export function getProcessMemoryInfo(pid?: number): ProcessMemoryInfo | null {
  const k32 = getKernel32();
  if (k32.K32GetProcessMemoryInfo === null) {
    return null;
  }

  let hProcess: Win32Handle;
  let shouldClose = false;

  if (pid === undefined || pid === process.pid) {
    hProcess = k32.GetCurrentProcess();
  } else {
    if (!Number.isInteger(pid) || pid <= 0) {
      return null;
    }
    const opened = k32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if (!isNonNullHandle(opened)) {
      return null;
    }
    hProcess = opened;
    shouldClose = true;
  }

  try {
    const counters: ProcessMemoryCountersExStruct = {
      cb: PROCESS_MEMORY_COUNTERS_EX_SIZE,
      PageFaultCount: 0,
      PeakWorkingSetSize: 0,
      WorkingSetSize: 0,
      QuotaPeakPagedPoolUsage: 0,
      QuotaPagedPoolUsage: 0,
      QuotaPeakNonPagedPoolUsage: 0,
      QuotaNonPagedPoolUsage: 0,
      PagefileUsage: 0,
      PeakPagefileUsage: 0,
      PrivateUsage: 0,
    };

    const ok = k32.K32GetProcessMemoryInfo(hProcess, counters, PROCESS_MEMORY_COUNTERS_EX_SIZE);
    if (ok === 0) {
      return null;
    }

    return {
      workingSetBytes: Number(counters.WorkingSetSize),
      privateUsageBytes: Number(counters.PrivateUsage),
    };
  } finally {
    if (shouldClose) {
      k32.CloseHandle(hProcess);
    }
  }
}
