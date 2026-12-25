"""Windows Win32 process/memory telemetry, hardware probe, and isolated env setup."""

from __future__ import annotations

import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import subprocess
import sys
from typing import Any


REPO_ROOT = Path(__file__).resolve().parent.parent.parent
NATIVES_DIR = REPO_ROOT / "vendor" / "oh-my-pi" / "packages" / "natives" / "native"
UPSTREAM_CLI = REPO_ROOT / "vendor" / "oh-my-pi" / "packages" / "coding-agent" / "src" / "cli.ts"
WORKER_CLI = REPO_ROOT / "runtime" / "omp-worker" / "src" / "cli.ts"

EXPECTED_DAEMON_MODULES = [
    "lsp",
    "disasm",
    "blob",
    "infer",
    "speech",
    "predict",
    "agents",
    "mutex",
    "provider-slots",
    "mcp",
    "transcripts",
    "perf",
    "judgment",
    "session-leases",
]

MIB = 1024 * 1024

TH32CS_SNAPPROCESS = 0x00000002
INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value


class PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("cntUsage", wintypes.DWORD),
        ("th32ProcessID", wintypes.DWORD),
        ("th32DefaultHeapID", ctypes.POINTER(ctypes.c_ulong)),
        ("th32ModuleID", wintypes.DWORD),
        ("cntThreads", wintypes.DWORD),
        ("th32ParentProcessID", wintypes.DWORD),
        ("pcPriClassBase", wintypes.LONG),
        ("dwFlags", wintypes.DWORD),
        ("szExeFile", wintypes.WCHAR * 260),
    ]


_kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
_kernel32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
_kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
_kernel32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
_kernel32.Process32FirstW.restype = wintypes.BOOL
_kernel32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
_kernel32.Process32NextW.restype = wintypes.BOOL
_kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
_kernel32.CloseHandle.restype = wintypes.BOOL


def snapshot_os_processes() -> dict[int, tuple[int, str]]:
    """Return {pid: (parent_pid, exe_name)} via Win32 CreateToolhelp32Snapshot."""
    snap = _kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if snap == INVALID_HANDLE_VALUE:
        raise OSError(ctypes.get_last_error(), "CreateToolhelp32Snapshot failed")
    try:
        entry = PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
        procs: dict[int, tuple[int, str]] = {}
        ok = _kernel32.Process32FirstW(snap, ctypes.byref(entry))
        while ok:
            procs[int(entry.th32ProcessID)] = (int(entry.th32ParentProcessID), entry.szExeFile)
            ok = _kernel32.Process32NextW(snap, ctypes.byref(entry))
        return procs
    finally:
        _kernel32.CloseHandle(snap)


def sample_win32_perf_proc(pids: list[int]) -> dict[int, dict[str, Any]]:
    """Query Win32_PerfRawData_PerfProc_Process for 3-column Windows memory."""
    if not pids:
        return {}
    filter_expr = " OR ".join(f"IDProcess={int(p)}" for p in pids)
    ps_cmd = (
        f"Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter \"{filter_expr}\" | "
        "Select-Object IDProcess, Name, WorkingSetPrivate, PrivateBytes, WorkingSet | "
        "ConvertTo-Json -Compress"
    )
    proc = subprocess.run(
        ["powershell", "-NoProfile", "-Command", ps_cmd],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    raw = proc.stdout.strip()
    if not raw:
        return {}
    parsed = json.loads(raw)
    rows = parsed if isinstance(parsed, list) else [parsed]
    out: dict[int, dict[str, Any]] = {}
    for row in rows:
        pid = int(row["IDProcess"])
        wsp = int(row["WorkingSetPrivate"])
        priv = int(row["PrivateBytes"])
        ws = int(row["WorkingSet"])
        out[pid] = {
            "pid": pid,
            "name": row.get("Name"),
            "working_set_private_bytes": wsp,
            "private_usage_bytes": priv,
            "working_set_bytes": ws,
            "working_set_private_mib": round(wsp / MIB, 2),
            "private_usage_mib": round(priv / MIB, 2),
            "working_set_mib": round(ws / MIB, 2),
        }
    return out


def snapshot_dir_state(path: Path) -> dict[str, tuple[int, int]]:
    if not path.exists():
        return {}
    entries: dict[str, tuple[int, int]] = {}
    for root, _, files in os.walk(path):
        for name in sorted(files):
            p = Path(root) / name
            try:
                st = p.stat()
                entries[str(p.relative_to(path)).replace("\\", "/")] = (st.st_mtime_ns, st.st_size)
            except OSError:
                pass
    return entries


def check_omp_dir_untouched(
    before: dict[str, tuple[int, int]],
    after: dict[str, tuple[int, int]],
    spawned_pids: set[int],
) -> tuple[bool, list[str]]:
    changed: list[str] = []
    for key in sorted(set(before.keys()) | set(after.keys())):
        if before.get(key) == after.get(key):
            continue
        if key.startswith("logs/omp.") and key.endswith(".log"):
            parts = key.rsplit(".", 2)
            if len(parts) == 3 and parts[1].isdigit() and int(parts[1]) not in spawned_pids:
                continue
        changed.append(key)
    return len(changed) == 0, changed


def collect_system_info() -> dict[str, Any]:
    ps = (
        "$os = Get-CimInstance Win32_OperatingSystem; "
        "$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1; "
        "$cs = Get-CimInstance Win32_ComputerSystem; "
        "[PSCustomObject]@{"
        "os_caption=$os.Caption; os_version=$os.Version; os_build=$os.BuildNumber; "
        "cpu_name=$cpu.Name; logical_cores=$cs.NumberOfLogicalProcessors; "
        "ram_bytes=$cs.TotalPhysicalMemory} | ConvertTo-Json -Compress"
    )
    hw = json.loads(
        subprocess.check_output(
            ["powershell", "-NoProfile", "-Command", ps],
            text=True,
            encoding="utf-8",
        ).strip()
    )
    bun_ver = subprocess.check_output(["bun", "--version"], text=True, encoding="utf-8").strip()
    rustc_ver = subprocess.check_output(["rustc", "--version"], text=True, encoding="utf-8").strip()
    omp_sha = subprocess.check_output(
        ["git", "-C", str(REPO_ROOT / "vendor" / "oh-my-pi"), "rev-parse", "HEAD"],
        text=True,
        encoding="utf-8",
    ).strip()
    return {
        "os": f"{hw['os_caption']} ({hw['os_version']} Build {hw['os_build']})",
        "cpu": str(hw["cpu_name"]).strip(),
        "logical_cores": int(hw["logical_cores"]),
        "ram_gib": round(int(hw["ram_bytes"]) / (1024**3), 2),
        "bun_version": bun_ver,
        "rustc_version": rustc_ver,
        "python_version": sys.version.split()[0],
        "vendor_omp_commit": omp_sha,
        "rune_commit": "fe9b5cfd5409a32d66958d3ecad4645197ae2c75",
    }


def make_isolated_env(tmp_root: Path) -> dict[str, str]:
    dirs = {
        "OMP_BOT_HOME": tmp_root / "omp_bot_home",
        "PI_CODING_AGENT_DIR": tmp_root / "pi_coding_agent",
        "OMP_DAEMON_DIR": tmp_root / "omp_daemon",
        "HOME": tmp_root / "home",
        "USERPROFILE": tmp_root / "home",
        "TEMP": tmp_root / "tmp",
        "TMP": tmp_root / "tmp",
    }
    for d in dirs.values():
        d.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    for k, v in dirs.items():
        env[k] = str(v)
    env["PI_NATIVES_DIR"] = str(NATIVES_DIR)
    env["OMP_DAEMON_IDLE_GRACE_MS"] = "60000"
    env["OMP_MAX_CONCURRENT_LSP"] = "3"
    env["ANTHROPIC_API_KEY"] = "sk-ant-isolated-bench-dummy"
    return env
