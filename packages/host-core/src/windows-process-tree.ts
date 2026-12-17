import { execFile } from "node:child_process";
import * as path from "node:path";

// Windows 的 breakaway 只改变 Job Object 归属，taskkill /T 仍沿父 PID 查找。
// 先终止入口停止派生，再按快照跳过共享 daemon 整支；不执行未知进程的命令行。
const KILL_OWNED_TREE = String.raw`
$ErrorActionPreference = 'Stop'
$root = Get-Process -Id $rootPid -ErrorAction SilentlyContinue
if ($root -and $rootExited) { return }
if ($root) {
  $born = $root.StartTime
  try { Stop-Process -InputObject $root -Force } catch { if (!$root.HasExited) { throw } }
}
$children = @{}
foreach ($entry in Get-CimInstance Win32_Process) {
  if ($born -and $entry.CreationDate -lt $born) { continue }
  $parent = [int]$entry.ParentProcessId
  if (!$children.ContainsKey($parent)) { $children[$parent] = [Collections.Generic.List[object]]::new() }
  $children[$parent].Add($entry)
}
function Stop-OwnedChildren([int]$parent) {
  foreach ($entry in $children[$parent]) {
    # 无法识别命令行时不穿过该分支，避免误杀共享守护进程及其服务。
    if (!$entry.CommandLine -or $entry.CommandLine -match '(?:^|[\s"])__omp_worker_daemon(?:[\s"]|$)') { continue }
    $child = Get-Process -Id ([int]$entry.ProcessId) -ErrorAction SilentlyContinue
    if ($child -and [Math]::Abs(($child.StartTime - $entry.CreationDate).TotalMilliseconds) -lt 2) {
      try { Stop-Process -InputObject $child -Force } catch { if (!$child.HasExited) { throw } }
    }
    Stop-OwnedChildren $entry.ProcessId
  }
}
Stop-OwnedChildren $rootPid
`;

/** Windows PowerShell 强杀兜底超时（毫秒），防止 WMI/CIM 查询卡死拖垮停机。 */
const WINDOWS_KILL_TIMEOUT_MS = 15_000;

/** 强杀 Worker 及其普通 Windows 派生进程，始终排除共享 daemon 分支。 */
export function forceKillWindowsTree(pid: number, rootExited = false): Promise<void> {
  const powershell = path.join(
    process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe",
  );
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const command = `$rootPid = ${pid}\n$rootExited = ${rootExited ? "$true" : "$false"}\n${KILL_OWNED_TREE}`;
  execFile(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command], {
    windowsHide: true,
    timeout: WINDOWS_KILL_TIMEOUT_MS,
  }, (error) => error ? reject(error) : resolve());
  return promise;
}
