/** Q4 使用同一行 Windows 原始性能计数器；私有工作集不得用 RSS 代替。 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";

/** 按 PID 而非同名进程序号定位，取不到完整计数时样本无效。 */
export function sampleProcess(pid: number) {
  if (
    process.platform !== "win32" ||
    !process.env.SystemRoot ||
    !Number.isSafeInteger(pid) ||
    pid <= 0
  )
    throw new Error("仅支持 Windows 进程取样");
  const command = `$ErrorActionPreference='Stop'; Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter 'IDProcess=${pid}' | Select-Object WorkingSetPrivate,PrivateBytes,WorkingSet | ConvertTo-Json -Compress`;
  const executable = join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
  const row = JSON.parse(
    execFileSync(executable, ["-NoProfile", "-NonInteractive", "-Command", command], {
      windowsHide: true,
      encoding: "utf8",
      timeout: 8000,
    }),
  );
  const mib = (bytes: number) => {
    if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new Error("系统未返回完整内存计数");
    return Math.round(bytes / 104857.6) / 10;
  };
  return {
    pws: mib(row.WorkingSetPrivate),
    commit: mib(row.PrivateBytes),
    workingSet: mib(row.WorkingSet),
  };
}
