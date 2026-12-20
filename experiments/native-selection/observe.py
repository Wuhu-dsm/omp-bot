"""只跟踪本次 Rust 进程及其子树。采集 PID、窗口与退出，不保留命令行和环境。"""
import ctypes as c
import json
import subprocess
import time
from ctypes import wintypes as w

kernel = c.WinDLL('kernel32', use_last_error=True)
user = c.WinDLL('user32', use_last_error=True)
kernel.CreateToolhelp32Snapshot.restype = w.HANDLE
kernel.OpenProcess.restype = w.HANDLE
callback = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000


class Entry(c.Structure):
    """Windows PROCESSENTRY32W 的进程快照布局。"""
    _fields_ = [('size', w.DWORD), ('usage', w.DWORD), ('pid', w.DWORD),
                ('heap', c.c_size_t), ('module', w.DWORD), ('threads', w.DWORD),
                ('parent', w.DWORD), ('priority', w.LONG), ('flags', w.DWORD),
                ('exe', w.WCHAR * 260)]


def processes():
    snap = w.HANDLE(kernel.CreateToolhelp32Snapshot(2, 0))
    if snap.value == w.HANDLE(-1).value:
        raise c.WinError(c.get_last_error())
    try:
        entry = Entry(c.sizeof(Entry))
        result = {}
        more = kernel.Process32FirstW(snap, c.byref(entry))
        while more:
            result[entry.pid] = (entry.parent, entry.exe)
            more = kernel.Process32NextW(snap, c.byref(entry))
        if c.get_last_error() != 18:  # ERROR_NO_MORE_FILES
            raise c.WinError(c.get_last_error())
        return result
    finally:
        kernel.CloseHandle(snap)


def created(pid):
    """只读进程创建 FILETIME。进程已退出或不可查询时，不凭 PID 推测身份。"""
    handle = w.HANDLE(kernel.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid))
    if not handle:
        return None
    try:
        start, end, system, user_time = (w.FILETIME() for _ in range(4))
        if kernel.GetProcessTimes(handle, c.byref(start), c.byref(end), c.byref(system), c.byref(user_time)):
            return (start.dwHighDateTime << 32) | start.dwLowDateTime
    finally:
        kernel.CloseHandle(handle)
    return None


def family_members(snapshot, active, starts, lookup, cutoff):
    """同名同父的进程也可能复用旧 PID。已退出的身份不重新认领。"""
    family = {pid for pid in active if pid in snapshot and lookup(pid) == starts[pid]}
    while True:
        before = len(family)
        for pid, (parent, _) in snapshot.items():
            if parent not in family or pid in starts:
                continue
            start = lookup(pid)
            if start is None or not starts[parent] <= start <= cutoff:
                continue
            starts[pid] = start
            family.add(pid)
        if len(family) == before:
            return family


class Tree:
    """即使父进程已退出，仍按已观察到的子进程身份跟踪守护进程。"""

    def __init__(self, pid):
        self.pid = pid
        start = created(pid)
        if start is None:
            raise ProcessLookupError('无法核实宿主创建时间')
        self.starts = {pid: start}
        self.seen = {}
        self.alive = set()
        self.visible = set()
        self.samples = 0
        self.last = 0

    def sample(self):
        self.last = time.monotonic()
        self.samples += 1
        # 进程也可能在读取快照和打开查询句柄之间退出，随后同号的新进程不能继承其父子关系。
        clock = w.FILETIME()
        kernel.GetSystemTimePreciseAsFileTime(c.byref(clock))
        cutoff = (clock.dwHighDateTime << 32) | clock.dwLowDateTime
        snapshot = processes()
        # 后续程序可能复用已退出的 PID，不能以全部历史 PID 为父进程集合。
        active = {pid for pid in self.alive if snapshot.get(pid) == self.seen[pid]}
        if self.samples == 1:
            active.add(self.pid)
        family = family_members(snapshot, active, self.starts, created, cutoff)
        self.alive = family
        for pid in family:
            self.seen[pid] = snapshot[pid]

        @callback
        def visit(hwnd, _):
            pid = w.DWORD()
            user.GetWindowThreadProcessId(w.HWND(hwnd), c.byref(pid))
            if (pid.value in family and user.IsWindowVisible(w.HWND(hwnd))
                    and created(pid.value) == self.starts[pid.value]):
                self.visible.add(pid.value)
            return True

        if not user.EnumWindows(visit, 0):
            raise c.WinError(c.get_last_error())
        return family

    def roles(self):
        """只导出宿主和守护进程的类别，避免在证据中保留进程参数。"""
        ids = ','.join(str(pid) for pid in self.sample())
        script = """
        $ErrorActionPreference='Stop'
        $ids=@(%s)
        Get-CimInstance Win32_Process -Filter "Name='bun.exe' OR Name='omp.exe'" |
          Where-Object { $_.ProcessId -in $ids } | ForEach-Object {
            $role=if ($_.CommandLine -match '__omp_worker_daemon') {'daemon'}
              elseif ($_.Name -eq 'omp.exe' -and $_.CommandLine -match '--offline') {'cli'}
              elseif ($_.CommandLine -match 'cli\\.ts') {'cli'} else {'other'}
            Write-Output "$($_.ProcessId) $role"
          }
        """ % ids
        output = subprocess.check_output(['powershell.exe', '-NoProfile', '-Command', script],
                                         creationflags=subprocess.CREATE_NO_WINDOW, timeout=15)
        return {int(pid): role for pid, role in (line.split() for line in output.decode().splitlines())
                if created(int(pid)) == self.starts[int(pid)]}

    def finish(self, path, roles):
        start = time.monotonic()
        after_host = sorted(self.sample())
        while (alive := self.sample()) and time.monotonic() - start < 45:
            time.sleep(0.1)
        result = dict(processes=[dict(pid=pid, parent=parent, exe=exe, role=roles.get(pid), created=self.starts[pid])
                                 for pid, (parent, exe) in self.seen.items()],
                      samples=self.samples, visible=sorted(self.visible), after_host=after_host,
                      remaining=sorted(alive),
                      wait_ms=round((time.monotonic() - start) * 1000))
        path.write_text(json.dumps(result, indent=2), encoding='utf-8')
        return result
