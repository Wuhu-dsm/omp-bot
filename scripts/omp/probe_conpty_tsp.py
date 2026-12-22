"""Windows ConPTY + OMP v19.8.9 TSP empirical probe (M0.1).

Exercises unmodified OMP v19.8.9 over real hidden Windows ConPTY using the
bundled official Microsoft conpty.dll + OpenConsole.exe (and optionally
compares against system inbox kernel32.dll conhost.exe).

All tests use isolated temporary HOME/profile/daemon directories and a local
loopback mock OpenAI-compatible server with a dummy API key. Never steals
foreground focus and cleans up all child processes via Windows Job Objects.
"""
from __future__ import annotations

import argparse
import base64
import ctypes
from ctypes import wintypes
import hashlib
import http.server
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import zlib

if os.name != "nt":
    raise SystemExit("probe_conpty_tsp.py only runs on Windows")

kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

EXTENDED_STARTUPINFO_PRESENT = 0x00080000
CREATE_UNICODE_ENVIRONMENT = 0x00000400
PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE = 0x00020016
STARTF_USESTDHANDLES = 0x00000100
STARTF_USESHOWWINDOW = 0x00000001
SW_HIDE = 0
JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS = 9
JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000
WAIT_OBJECT_0 = 0

ALL_52_TSP_KINDS = [
    "col", "row", "card", "section", "rule", "spacer", "text", "md", "code", "diff",
    "ansi", "math", "image", "media", "web", "attachment", "kv", "table", "tree", "json",
    "badge", "kbd", "icon", "spinner", "shimmer", "elapsed", "progress", "rate", "list",
    "item", "tabs", "editor", "input", "button", "buttons", "menu", "doc", "status", "seg",
    "overlay", "toast", "rows", "picker", "prefs", "tool", "checklist", "agent", "chart",
    "meter", "effort", "shell", "el",
]


class COORD(ctypes.Structure):
    _fields_ = [("X", wintypes.SHORT), ("Y", wintypes.SHORT)]


class STARTUPINFOW(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("lpReserved", wintypes.LPWSTR),
        ("lpDesktop", wintypes.LPWSTR),
        ("lpTitle", wintypes.LPWSTR),
        ("dwX", wintypes.DWORD),
        ("dwY", wintypes.DWORD),
        ("dwXSize", wintypes.DWORD),
        ("dwYSize", wintypes.DWORD),
        ("dwXCountChars", wintypes.DWORD),
        ("dwYCountChars", wintypes.DWORD),
        ("dwFillAttribute", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("wShowWindow", wintypes.WORD),
        ("cbReserved2", wintypes.WORD),
        ("lpReserved2", ctypes.POINTER(wintypes.BYTE)),
        ("hStdInput", wintypes.HANDLE),
        ("hStdOutput", wintypes.HANDLE),
        ("hStdError", wintypes.HANDLE),
    ]


class STARTUPINFOEXW(ctypes.Structure):
    _fields_ = [("StartupInfo", STARTUPINFOW), ("lpAttributeList", ctypes.c_void_p)]


class PROCESS_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("hProcess", wintypes.HANDLE),
        ("hThread", wintypes.HANDLE),
        ("dwProcessId", wintypes.DWORD),
        ("dwThreadId", wintypes.DWORD),
    ]


class IO_COUNTERS(ctypes.Structure):
    _fields_ = [
        ("ReadOperationCount", ctypes.c_uint64),
        ("WriteOperationCount", ctypes.c_uint64),
        ("OtherOperationCount", ctypes.c_uint64),
        ("ReadTransferCount", ctypes.c_uint64),
        ("WriteTransferCount", ctypes.c_uint64),
        ("OtherTransferCount", ctypes.c_uint64),
    ]


class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("PerProcessUserTimeLimit", ctypes.c_int64),
        ("PerJobUserTimeLimit", ctypes.c_int64),
        ("LimitFlags", wintypes.DWORD),
        ("MinimumWorkingSetSize", ctypes.c_size_t),
        ("MaximumWorkingSetSize", ctypes.c_size_t),
        ("ActiveProcessLimit", wintypes.DWORD),
        ("Affinity", ctypes.c_size_t),
        ("PriorityClass", wintypes.DWORD),
        ("SchedulingClass", wintypes.DWORD),
    ]


class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION),
        ("IoInfo", IO_COUNTERS),
        ("ProcessMemoryLimit", ctypes.c_size_t),
        ("JobMemoryLimit", ctypes.c_size_t),
        ("PeakProcessMemoryUsed", ctypes.c_size_t),
        ("PeakJobMemoryUsed", ctypes.c_size_t),
    ]


def _bind_conpty_dll(dll: ctypes.WinDLL) -> ctypes.WinDLL:
    dll.CreatePseudoConsole.argtypes = [COORD, wintypes.HANDLE, wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(ctypes.c_void_p)]
    dll.CreatePseudoConsole.restype = ctypes.c_long
    dll.ClosePseudoConsole.argtypes = [ctypes.c_void_p]
    dll.ClosePseudoConsole.restype = None
    return dll


_bind_conpty_dll(kernel32)
kernel32.CreatePipe.argtypes = [ctypes.POINTER(wintypes.HANDLE), ctypes.POINTER(wintypes.HANDLE), ctypes.c_void_p, wintypes.DWORD]
kernel32.CreatePipe.restype = wintypes.BOOL
kernel32.InitializeProcThreadAttributeList.argtypes = [ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, ctypes.POINTER(ctypes.c_size_t)]
kernel32.InitializeProcThreadAttributeList.restype = wintypes.BOOL
kernel32.UpdateProcThreadAttribute.argtypes = [ctypes.c_void_p, wintypes.DWORD, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_void_p]
kernel32.UpdateProcThreadAttribute.restype = wintypes.BOOL
kernel32.DeleteProcThreadAttributeList.argtypes = [ctypes.c_void_p]
kernel32.DeleteProcThreadAttributeList.restype = None
kernel32.CreateProcessW.argtypes = [
    wintypes.LPCWSTR, wintypes.LPWSTR, ctypes.c_void_p, ctypes.c_void_p,
    wintypes.BOOL, wintypes.DWORD, ctypes.c_void_p, wintypes.LPCWSTR,
    ctypes.POINTER(STARTUPINFOEXW), ctypes.POINTER(PROCESS_INFORMATION),
]
kernel32.CreateProcessW.restype = wintypes.BOOL
kernel32.ReadFile.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
kernel32.ReadFile.restype = wintypes.BOOL
kernel32.WriteFile.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
kernel32.WriteFile.restype = wintypes.BOOL
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
kernel32.CloseHandle.restype = wintypes.BOOL
kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
kernel32.WaitForSingleObject.restype = wintypes.DWORD
kernel32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
kernel32.GetExitCodeProcess.restype = wintypes.BOOL
kernel32.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
kernel32.TerminateProcess.restype = wintypes.BOOL
kernel32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
kernel32.CreateJobObjectW.restype = wintypes.HANDLE
kernel32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
kernel32.SetInformationJobObject.restype = wintypes.BOOL
kernel32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
kernel32.AssignProcessToJobObject.restype = wintypes.BOOL
kernel32.GetCurrentProcess.argtypes = []
kernel32.GetCurrentProcess.restype = wintypes.HANDLE
kernel32.GetProcessHandleCount.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
kernel32.GetProcessHandleCount.restype = wintypes.BOOL


def load_conpty_provider(dll_path: str | None) -> ctypes.WinDLL:
    if not dll_path:
        return kernel32
    return _bind_conpty_dll(ctypes.WinDLL(str(Path(dll_path).resolve()), use_last_error=True))


def own_handle_count() -> int:
    count = wintypes.DWORD(0)
    kernel32.GetProcessHandleCount(kernel32.GetCurrentProcess(), ctypes.byref(count))
    return int(count.value)


def create_kill_on_close_job() -> wintypes.HANDLE:
    job = kernel32.CreateJobObjectW(None, None)
    if not job:
        raise ctypes.WinError(ctypes.get_last_error())
    info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
    info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if not kernel32.SetInformationJobObject(job, JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS, ctypes.byref(info), ctypes.sizeof(info)):
        err = ctypes.get_last_error()
        kernel32.CloseHandle(job)
        raise ctypes.WinError(err)
    return job


class LiveTspStreamParser:
    """Incremental parser for outbound `\x1b_tsp;...\x1b\\` APC messages with timestamps."""

    def __init__(self) -> None:
        self._buf = ""
        self._pending: dict[str, tuple[str, dict[str, str], list[str], float]] = {}
        self.raw_messages: list[dict] = []
        self.assembled: list[dict] = []
        self.malformed_json = 0

    def feed(self, text: str, at_ms: float) -> list[dict]:
        self._buf += text
        newly_assembled: list[dict] = []
        while True:
            start = self._buf.find("\x1b_tsp;")
            if start < 0:
                # Keep trailing partial opener if any
                self._buf = self._buf[-8:]
                break
            end = self._buf.find("\x1b\\", start + 6)
            if end < 0:
                self._buf = self._buf[start:]
                break
            payload = self._buf[start + 6 : end]
            self._buf = self._buf[end + 2 :]
            semi = payload.find(";")
            if semi <= 0:
                continue
            verb = payload[:semi]
            rest = payload[semi + 1 :]
            params: dict[str, str] = {}
            while True:
                pm = re.match(r"^([A-Za-z0-9_]+)=([^;]*);", rest)
                if not pm:
                    break
                params[pm.group(1)] = pm.group(2)
                rest = rest[pm.end() :]
            self.raw_messages.append({"verb": verb, "params": params, "body_len": len(rest.encode("utf-8")), "at_ms": at_ms})
            cid = params.get("c")
            if cid is None:
                msg = self._finalize(verb, params, rest, at_ms)
                self.assembled.append(msg)
                newly_assembled.append(msg)
                continue
            if cid not in self._pending:
                base_params = {k: v for k, v in params.items() if k not in ("c", "m")}
                self._pending[cid] = (verb, base_params, [], at_ms)
            self._pending[cid][2].append(rest)
            if params.get("m") != "1":
                p_verb, p_params, parts, first_ms = self._pending.pop(cid)
                msg = self._finalize(p_verb, p_params, "".join(parts), at_ms, first_chunk_ms=first_ms)
                self.assembled.append(msg)
                newly_assembled.append(msg)
        return newly_assembled

    def _finalize(self, verb: str, params: dict[str, str], body: str, at_ms: float, first_chunk_ms: float | None = None) -> dict:
        parsed = None
        if verb != "b":
            try:
                parsed = json.loads(body)
            except json.JSONDecodeError:
                self.malformed_json += 1
        return {
            "verb": verb,
            "params": params,
            "body": body,
            "json": parsed,
            "at_ms": round(at_ms, 2),
            "first_chunk_ms": round(first_chunk_ms if first_chunk_ms is not None else at_ms, 2),
        }

    @property
    def incomplete_chunks(self) -> int:
        return len(self._pending)


class ConPtyProcess:
    def __init__(
        self,
        argv: list[str],
        cwd: str,
        env: dict[str, str],
        *,
        conpty_dll: ctypes.WinDLL,
        cols: int = 120,
        rows: int = 40,
        job: wintypes.HANDLE | None = None,
        on_chunk=None,
    ):
        self.t0 = time.perf_counter()
        self._conpty_dll = conpty_dll
        self._on_chunk = on_chunk
        self.chunks: list[tuple[float, bytes]] = []
        self._lock = threading.Lock()
        self._closed = False
        self.pty_in_r = wintypes.HANDLE()
        self.pty_in_w = wintypes.HANDLE()
        self.pty_out_r = wintypes.HANDLE()
        self.pty_out_w = wintypes.HANDLE()
        if not kernel32.CreatePipe(ctypes.byref(self.pty_in_r), ctypes.byref(self.pty_in_w), None, 1024 * 1024):
            raise ctypes.WinError(ctypes.get_last_error())
        if not kernel32.CreatePipe(ctypes.byref(self.pty_out_r), ctypes.byref(self.pty_out_w), None, 1024 * 1024):
            raise ctypes.WinError(ctypes.get_last_error())
        self.hpc = ctypes.c_void_p()
        hr = conpty_dll.CreatePseudoConsole(COORD(cols, rows), self.pty_in_r, self.pty_out_w, 0, ctypes.byref(self.hpc))
        if hr != 0:
            raise OSError(f"CreatePseudoConsole failed: HRESULT=0x{hr & 0xFFFFFFFF:08x}")

        attr_size = ctypes.c_size_t(0)
        kernel32.InitializeProcThreadAttributeList(None, 1, 0, ctypes.byref(attr_size))
        attr_buf = ctypes.create_string_buffer(attr_size.value)
        if not kernel32.InitializeProcThreadAttributeList(attr_buf, 1, 0, ctypes.byref(attr_size)):
            raise ctypes.WinError(ctypes.get_last_error())
        if not kernel32.UpdateProcThreadAttribute(
            attr_buf, 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, self.hpc, ctypes.sizeof(ctypes.c_void_p), None, None
        ):
            raise ctypes.WinError(ctypes.get_last_error())

        si = STARTUPINFOEXW()
        si.StartupInfo.cb = ctypes.sizeof(STARTUPINFOEXW)
        si.StartupInfo.dwFlags = STARTF_USESHOWWINDOW | STARTF_USESTDHANDLES
        si.StartupInfo.wShowWindow = SW_HIDE
        si.lpAttributeList = ctypes.addressof(attr_buf)

        cmd_line = subprocess.list2cmdline(argv)
        env_block = "\0".join(f"{k}={v}" for k, v in env.items()) + "\0\0"
        pi = PROCESS_INFORMATION()
        ok = kernel32.CreateProcessW(
            None,
            ctypes.create_unicode_buffer(cmd_line),
            None,
            None,
            False,
            EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
            ctypes.create_unicode_buffer(env_block),
            cwd,
            ctypes.byref(si),
            ctypes.byref(pi),
        )
        if not ok:
            err = ctypes.get_last_error()
            kernel32.DeleteProcThreadAttributeList(attr_buf)
            conpty_dll.ClosePseudoConsole(self.hpc)
            raise ctypes.WinError(err)
        if job:
            kernel32.AssignProcessToJobObject(job, pi.hProcess)
        kernel32.CloseHandle(self.pty_in_r)
        kernel32.CloseHandle(self.pty_out_w)
        kernel32.DeleteProcThreadAttributeList(attr_buf)
        kernel32.CloseHandle(pi.hThread)
        self.hProcess = pi.hProcess
        self.pid = int(pi.dwProcessId)
        self._reader = threading.Thread(target=self._read_loop, daemon=True)
        self._reader.start()

    def _read_loop(self) -> None:
        buf = ctypes.create_string_buffer(65536)
        n = wintypes.DWORD(0)
        while kernel32.ReadFile(self.pty_out_r, buf, len(buf), ctypes.byref(n), None) and n.value > 0:
            now_ms = (time.perf_counter() - self.t0) * 1000.0
            data = buf.raw[: n.value]
            with self._lock:
                self.chunks.append((now_ms, data))
            if self._on_chunk:
                self._on_chunk(now_ms, data)

    def write(self, data: bytes) -> None:
        mv = memoryview(data)
        off = 0
        while off < len(mv):
            piece = bytes(mv[off : off + 4096])
            w = wintypes.DWORD(0)
            if not kernel32.WriteFile(self.pty_in_w, piece, len(piece), ctypes.byref(w), None):
                raise ctypes.WinError(ctypes.get_last_error())
            off += int(w.value)

    def output(self) -> bytes:
        with self._lock:
            return b"".join(chunk for _, chunk in self.chunks)

    def wait(self, timeout_ms: int) -> int | None:
        res = kernel32.WaitForSingleObject(self.hProcess, timeout_ms)
        if res != WAIT_OBJECT_0:
            return None
        code = wintypes.DWORD(0)
        kernel32.GetExitCodeProcess(self.hProcess, ctypes.byref(code))
        return int(code.value)

    def terminate(self) -> None:
        kernel32.TerminateProcess(self.hProcess, 1)

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        self._conpty_dll.ClosePseudoConsole(self.hpc)
        self._reader.join(timeout=5.0)
        kernel32.CloseHandle(self.pty_in_w)
        kernel32.CloseHandle(self.pty_out_r)
        kernel32.CloseHandle(self.hProcess)


def osc877_tsp(verb: str, payload: dict) -> bytes:
    """Encode an inbound TSP message using ConPTY-safe OSC 877 framing."""
    body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    return f"\x1b]877;tsp;{verb};{body}\x07".encode("utf-8")


def make_test_png(width: int = 128, height: int = 128) -> bytes:
    """Create a deterministic PNG > 20 KiB so base64 crosses the 15 KiB APC boundary."""
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    rows = bytearray()
    for y in range(height):
        rows.append(0)
        for x in range(width):
            r = (x * 73 ^ y * 151 ^ (x * y)) & 0xFF
            g = (x * 137 + y * 29 ^ (x + y * 7)) & 0xFF
            b = (x * 19 ^ y * 97 + (x ^ y) * 31) & 0xFF
            rows.extend((r, g, b))
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(rows), 1)) + chunk(b"IEND", b"")


def make_large_diff(lines: int = 700) -> str:
    parts = [
        "diff --git a/src/sample.ts b/src/sample.ts",
        "--- a/src/sample.ts",
        "+++ b/src/sample.ts",
        f"@@ -1,{lines} +1,{lines} @@",
    ]
    for i in range(lines):
        parts.append(f"-export const old_{i:04d} = 'line-{i:04d}-alpha-beta-gamma-delta-中文';")
        parts.append(f"+export const new_{i:04d} = 'line-{i:04d}-omega-theta-sigma-lambda-边界';")
    return "\n".join(parts) + "\n"


def start_mock_openai(diff_text: str, image_path: str):
    state = {"requests": 0, "tool_results": 0}

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format, *args):  # noqa: A002
            return

        def _sse(self, events: list[dict]) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()
            for ev in events:
                self.wfile.write(f"data: {json.dumps(ev, ensure_ascii=False)}\n\n".encode("utf-8"))
                self.wfile.flush()
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            state["requests"] += 1
            msgs = body.get("messages", [])
            has_tool = any(m.get("role") == "tool" for m in msgs)
            user_texts = [str(m.get("content", "")) for m in msgs if m.get("role") == "user"]
            if not has_tool and "M0_PROBE_FULL" in " ".join(user_texts):
                self._sse([
                    {
                        "id": "chatcmpl-m0-1",
                        "object": "chat.completion.chunk",
                        "choices": [{
                            "index": 0,
                            "delta": {
                                "role": "assistant",
                                "tool_calls": [{
                                    "index": 0,
                                    "id": "call_read_png_1",
                                    "type": "function",
                                    "function": {"name": "read", "arguments": json.dumps({"path": image_path})},
                                }],
                            },
                            "finish_reason": None,
                        }],
                    },
                    {
                        "id": "chatcmpl-m0-1",
                        "object": "chat.completion.chunk",
                        "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}],
                    },
                ])
                return

            if has_tool:
                state["tool_results"] += 1
                reply = f"PROBE_REPLY_OK 中文验证\n\n```diff\n{diff_text}```\n\nDONE_M0_PROBE"
            else:
                reply = "MOCK_OK"

            chunk_size = 4096
            chunks = [reply[i : i + chunk_size] for i in range(0, len(reply), chunk_size)]
            events = [
                {
                    "id": "chatcmpl-m0-2",
                    "object": "chat.completion.chunk",
                    "choices": [{"index": 0, "delta": {"role": "assistant", "content": ch}, "finish_reason": None}],
                }
                for ch in chunks
            ]
            events.append({
                "id": "chatcmpl-m0-2",
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
            })
            self._sse(events)

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port, state


def write_isolated_config(agent_dir: Path, port: int) -> None:
    agent_dir.mkdir(parents=True, exist_ok=True)
    models = {
        "providers": {
            "mocklocal": {
                "baseUrl": f"http://127.0.0.1:{port}/v1",
                "apiKey": "sk-mock-local-only",
                "api": "openai-completions",
                "models": [{
                    "id": "mock-model",
                    "name": "Mock Local Model",
                    "reasoning": False,
                    "input": ["text", "image"],
                    "contextWindow": 65536,
                    "maxTokens": 16384,
                }],
            }
        }
    }
    (agent_dir / "models.yml").write_text(json.dumps(models, indent=2), encoding="utf-8")
    (agent_dir / "config.yml").write_text(
        json.dumps({"setupVersion": 3, "update": {"auto": False}, "startup": {"checkUpdate": False}}, indent=2),
        encoding="utf-8",
    )


def list_owned_processes(omp_exe: str, openconsole_exe: str | None = None, owned_pids: set[int] | None = None) -> list[dict]:
    ps = (
        "Get-CimInstance Win32_Process | "
        "Where-Object { $_.Name -like '*omp*' -or $_.Name -eq 'OpenConsole.exe' } | "
        "Select-Object ProcessId,ParentProcessId,Name,CommandLine,ExecutablePath | ConvertTo-Json -Compress"
    )
    out = subprocess.check_output(["powershell.exe", "-NoProfile", "-Command", ps], text=True, stderr=subprocess.DEVNULL).strip()
    if not out:
        return []
    parsed = json.loads(out)
    rows = parsed if isinstance(parsed, list) else [parsed]
    targets = {os.path.normcase(os.path.abspath(omp_exe))}
    if openconsole_exe:
        targets.add(os.path.normcase(os.path.abspath(openconsole_exe)))
    owned = owned_pids or set()
    matched = []
    for row in rows:
        pid = int(row.get("ProcessId", -1))
        ppid = int(row.get("ParentProcessId", -1))
        exe_path = row.get("ExecutablePath") or ""
        cmd = os.path.normcase((row.get("CommandLine") or "").replace("/", "\\"))
        exe_norm = os.path.normcase(os.path.abspath(exe_path)) if exe_path else ""
        if pid in owned or ppid in owned or exe_norm in targets or any(t in cmd for t in targets):
            matched.append(row)
    return matched


def base_env(root: Path, home: Path, agent: Path, daemon: Path, *, hibernate: bool = False) -> dict[str, str]:
    tmp = root / "tmp"
    tmp.mkdir(parents=True, exist_ok=True)
    env = {
        "SystemRoot": os.environ.get("SystemRoot", r"C:\Windows"),
        "COMSPEC": os.environ.get("COMSPEC", r"C:\Windows\System32\cmd.exe"),
        "PATH": os.environ.get("PATH", r"C:\Windows\System32;C:\Windows"),
        "PATHEXT": os.environ.get("PATHEXT", ".COM;.EXE;.BAT;.CMD"),
        "TERM_PROGRAM": "tern",
        "TERM": "xterm-256color",
        "COLORTERM": "truecolor",
        "HOME": str(home),
        "USERPROFILE": str(home),
        "APPDATA": str(home / "AppData" / "Roaming"),
        "LOCALAPPDATA": str(home / "AppData" / "Local"),
        "XDG_CONFIG_HOME": str(home / ".config"),
        "XDG_DATA_HOME": str(home / ".local" / "share"),
        "XDG_STATE_HOME": str(home / ".local" / "state"),
        "TEMP": str(tmp),
        "TMP": str(tmp),
        "PI_CODING_AGENT_DIR": str(agent),
        "OMP_DAEMON_DIR": str(daemon),
        "OMP_DAEMON_IDLE_GRACE_MS": "1000",
        "PI_NO_GLYPH_PROTOCOL": "1",
        "NO_PROXY": "localhost,127.0.0.1,::1",
    }
    if hibernate:
        env["TERN_HIBERNATE_RESUME"] = "1"
    return env


def run_raw_conpty_probe(conpty_dll: ctypes.WinDLL, job: wintypes.HANDLE, temp_dir: Path) -> dict:
    temp_dir.mkdir(parents=True, exist_ok=True)
    child_py = temp_dir / "_raw_child.py"
    in_result = temp_dir / "_raw_in.txt"
    child_py.write_text(
        r'''
import ctypes, json, sys, time
from ctypes import wintypes

k32 = ctypes.WinDLL("kernel32", use_last_error=True)
k32.SetConsoleCP(65001)
k32.SetConsoleOutputCP(65001)
h_in = k32.GetStdHandle(-10)
h_out = k32.GetStdHandle(-11)
k32.SetConsoleMode(h_in, 0x0080 | 0x0200)
k32.SetConsoleMode(h_out, 0x0001 | 0x0004 | 0x0008)

def write_out(data: bytes):
    off = 0
    while off < len(data):
        w = wintypes.DWORD(0)
        k32.WriteFile(h_out, data[off:off+65536], min(65536, len(data)-off), ctypes.byref(w), None)
        off += w.value

cases = json.loads(open(sys.argv[1], encoding="utf-8").read())
for c in cases:
    write_out(c["wire"].encode("utf-8"))
write_out(b"<<<OUT_READY>>>\r\n")

class KEY_EVENT_RECORD(ctypes.Structure):
    _fields_ = [("bKeyDown", wintypes.BOOL), ("wRepeatCount", wintypes.WORD),
                ("wVirtualKeyCode", wintypes.WORD), ("wVirtualScanCode", wintypes.WORD),
                ("UnicodeChar", wintypes.WCHAR), ("dwControlKeyState", wintypes.DWORD)]
class _U(ctypes.Union):
    _fields_ = [("KeyEvent", KEY_EVENT_RECORD), ("_pad", ctypes.c_byte * 16)]
class INPUT_RECORD(ctypes.Structure):
    _fields_ = [("EventType", wintypes.WORD), ("Event", _U)]

recs = (INPUT_RECORD * 4096)()
chars = []
deadline = time.time() + 6.0
while time.time() < deadline:
    if k32.WaitForSingleObject(h_in, 100) == 0:
        n = wintypes.DWORD(0)
        if k32.ReadConsoleInputW(h_in, recs, 4096, ctypes.byref(n)):
            for i in range(n.value):
                if recs[i].EventType == 1 and recs[i].Event.KeyEvent.bKeyDown:
                    ch = recs[i].Event.KeyEvent.UnicodeChar
                    if ch and ch != "\x00":
                        chars.append(ch)
            if "<<<IN_DONE>>>" in "".join(chars[-100:]):
                break
open(sys.argv[2], "w", encoding="utf-8", errors="surrogatepass").write("".join(chars))
''',
        encoding="utf-8",
    )
    out_cases = [
        {"name": "apc_hello", "kind": "apc", "body": 'tsp;q;{"q":"hello","v":[1],"app":"omp"}', "wire": '\x1b_tsp;q;{"q":"hello","v":[1],"app":"omp"}\x1b\\'},
        {"name": "apc_15360", "kind": "apc", "body": "tsp;f;c=1;m=1;" + "A" * 15360, "wire": "\x1b_tsp;f;c=1;m=1;" + "A" * 15360 + "\x1b\\"},
        {"name": "apc_32768", "kind": "apc", "body": "tsp;f;" + "B" * 32768, "wire": "\x1b_tsp;f;" + "B" * 32768 + "\x1b\\"},
        {"name": "apc_utf8_emoji", "kind": "apc", "body": "tsp;f;中文🚀边界;" + "é" * 2000, "wire": "\x1b_tsp;f;中文🚀边界;" + "é" * 2000 + "\x1b\\"},
        {"name": "osc877_st_15360", "kind": "osc877", "body": "tsp;f;c=2;m=1;" + "C" * 15360, "wire": "\x1b]877;tsp;f;c=2;m=1;" + "C" * 15360 + "\x1b\\"},
    ]
    in_cases = [
        ("apc_hello_44", '\x1b_tsp;r;{"r":"hello","v":1,"term":"probe"}\x1b\\'),
        ("apc_15360", '\x1b_tsp;e;' + 'P' * 15360 + '\x1b\\'),
        ("osc877_hello_bel_47", '\x1b]877;tsp;r;{"r":"hello","v":1,"term":"probe"}\x07'),
        ("osc877_hello_st_48", '\x1b]877;tsp;r;{"r":"hello","v":1,"term":"probe"}\x1b\\'),
        ("osc877_15360_bel", '\x1b]877;tsp;e;' + 'Q' * 15360 + '\x07'),
        ("osc877_utf8_emoji_bel", '\x1b]877;tsp;e;中文输入😀测试\x07'),
    ]
    cases_json = temp_dir / "_raw_cases.json"
    cases_json.write_text(json.dumps(out_cases), encoding="utf-8")
    proc = ConPtyProcess(
        [sys.executable, str(child_py), str(cases_json), str(in_result)],
        str(temp_dir),
        dict(os.environ, TERM_PROGRAM="tern"),
        conpty_dll=conpty_dll,
        job=job,
    )
    try:
        deadline = time.perf_counter() + 5.0
        while time.perf_counter() < deadline:
            if b"<<<OUT_READY>>>" in proc.output():
                break
            time.sleep(0.02)
        for name, wire in in_cases:
            proc.write(f"<<<I:{name}>>>{wire}<<<E:{name}>>>".encode("utf-8"))
            time.sleep(0.04)
        proc.write(b"<<<IN_DONE>>>")
        exit_code = proc.wait(10000)
        raw_out = proc.output()
    finally:
        proc.close()

    found_apc = {
        hashlib.sha256(m.group(1)).hexdigest(): len(m.group(1))
        for m in re.finditer(rb"\x1b_(tsp;.*?)\x1b\\", raw_out, re.S)
    }
    found_osc = {
        hashlib.sha256(m.group(1)).hexdigest(): len(m.group(1))
        for m in re.finditer(rb"\x1b\]877;(tsp;.*?)(?:\x07|\x1b\\)", raw_out, re.S)
    }
    outbound_results = []
    for c in out_cases:
        body_bytes = c["body"].encode("utf-8")
        digest = hashlib.sha256(body_bytes).hexdigest()
        pool = found_apc if c["kind"] == "apc" else found_osc
        outbound_results.append({
            "name": c["name"],
            "framing": c["kind"],
            "sent_bytes": len(body_bytes),
            "exact_match": digest in pool,
            "recv_bytes": pool.get(digest, 0),
        })

    inbound_text = in_result.read_text(encoding="utf-8", errors="surrogatepass") if in_result.exists() else ""
    inbound_text = inbound_text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")
    inbound_results = []
    for name, wire in in_cases:
        bi = inbound_text.find(f"<<<I:{name}>>>")
        ei = inbound_text.find(f"<<<E:{name}>>>")
        inner = inbound_text[bi + len(f"<<<I:{name}>>>") : ei] if bi >= 0 and ei >= 0 else ""
        inbound_results.append({
            "name": name,
            "sent_chars": len(wire),
            "recv_chars": len(inner),
            "exact_match": inner == wire,
        })
    return {
        "exit_code": exit_code,
        "outbound_all_exact": all(r["exact_match"] for r in outbound_results),
        "inbound_all_exact": all(r["exact_match"] for r in inbound_results),
        "outbound": outbound_results,
        "inbound": inbound_results,
    }


def _find_editor_id(frame_json: dict | None) -> str | None:
    if not isinstance(frame_json, dict):
        return None
    found = None

    def walk(node):
        nonlocal found
        if found is not None or not isinstance(node, dict):
            return
        if node.get("k") == "editor" and node.get("id"):
            found = str(node["id"])
            return
        for ch in node.get("c") or ():
            walk(ch)

    for op in frame_json.get("ops") or ():
        if isinstance(op, list) and len(op) >= 5 and op[0] == "add":
            walk(op[4])
    return found


class LiveTspPeer:
    """Fake Tern host speaking inbound OSC 877 and parsing live outbound APC over ConPTY."""

    def __init__(self, proc: ConPtyProcess) -> None:
        self.proc = proc
        self.parser = LiveTspStreamParser()
        self.lock = threading.Lock()
        self.cond = threading.Condition(self.lock)
        self.hello_sent = False
        self.hello_reply_bytes = 0
        self.sf_id = "s:1"
        self.editor_id: str | None = None
        self.q_hello_ms: float | None = None
        self.open_ms: float | None = None
        self.first_frame_ms: float | None = None
        self.blob_uploaded = False
        self.done_reply_ms: float | None = None
        self.closed_surface = False
        self._utf8_tail = b""

    def on_chunk(self, at_ms: float, data: bytes) -> None:
        combined = self._utf8_tail + data
        # Keep trailing incomplete UTF-8 sequence if chunk split mid-codepoint
        cut = len(combined)
        while cut > 0 and cut > len(combined) - 4:
            try:
                text = combined[:cut].decode("utf-8")
                self._utf8_tail = combined[cut:]
                break
            except UnicodeDecodeError:
                cut -= 1
        else:
            text = combined.decode("utf-8", errors="replace")
            self._utf8_tail = b""

        with self.cond:
            msgs = self.parser.feed(text, at_ms)
            for msg in msgs:
                verb = msg["verb"]
                obj = msg["json"]
                if verb == "q" and isinstance(obj, dict) and obj.get("q") == "hello" and not self.hello_sent:
                    self.q_hello_ms = msg["at_ms"]
                    self.hello_sent = True
                    hello = osc877_tsp(
                        "r",
                        {
                            "r": "hello",
                            "v": 1,
                            "term": "omp-bot-m0-probe",
                            "ver": "3.0-m0.1",
                            "kinds": ALL_52_TSP_KINDS,
                            "features": ["blobs", "edit", "undo", "send", "scroll", "adopt", "styles"],
                            "apc": 16384,
                            "credits": 4,
                            "cols": 120,
                            "dark": True,
                            "reduceMotion": False,
                        },
                    )
                    self.hello_reply_bytes = len(hello)
                    self.proc.write(hello + b"\x1b[?62;22c")
                elif verb == "o" and isinstance(obj, dict):
                    if self.open_ms is None:
                        self.open_ms = msg["at_ms"]
                    if obj.get("id"):
                        self.sf_id = str(obj["id"])
                elif verb == "q" and isinstance(obj, dict) and obj.get("q") == "blobs":
                    self.proc.write(osc877_tsp("r", {"r": "blobs", "have": []}))
                elif verb == "b":
                    self.blob_uploaded = True
                elif verb == "f" and isinstance(obj, dict):
                    if self.first_frame_ms is None:
                        self.first_frame_ms = msg["at_ms"]
                    if self.editor_id is None:
                        self.editor_id = _find_editor_id(obj)
                    s_num = obj.get("s")
                    sf = obj.get("sf", self.sf_id)
                    if isinstance(s_num, int):
                        self.proc.write(osc877_tsp("e", {"ev": "ack", "sf": sf, "s": s_num}))
                    if self.done_reply_ms is None and "DONE_M0_PROBE" in msg["body"]:
                        self.done_reply_ms = msg["at_ms"]
                elif verb == "x":
                    self.closed_surface = True
            if msgs:
                self.cond.notify_all()

    def wait_until(self, predicate, timeout_s: float) -> bool:
        deadline = time.perf_counter() + timeout_s
        with self.cond:
            while not predicate():
                remaining = deadline - time.perf_counter()
                if remaining <= 0:
                    return False
                self.cond.wait(timeout=min(0.1, remaining))
            return True


def probe_omp_single_conversation(
    omp_exe: str,
    conpty_dll: ctypes.WinDLL,
    root: Path,
    port: int,
    png_bytes: bytes,
    job: wintypes.HANDLE,
) -> dict:
    home = root / "conv-home"
    agent = root / "conv-agent"
    daemon = root / "conv-daemon"
    proj = root / "conv-proj"
    proj.mkdir(parents=True, exist_ok=True)
    (proj / "fixture.png").write_bytes(png_bytes)
    write_isolated_config(agent, port)
    env = base_env(root, home, agent, daemon)

    peer_box: list[LiveTspPeer] = []
    proc = ConPtyProcess(
        [omp_exe, "--model", "mocklocal/mock-model", "--no-extensions", "--no-skills", "--no-lsp"],
        str(proj),
        env,
        conpty_dll=conpty_dll,
        job=job,
        on_chunk=lambda t, d: peer_box[0].on_chunk(t, d) if peer_box else None,
    )
    peer = LiveTspPeer(proc)
    peer_box.append(peer)
    # Replay any bytes that arrived before peer_box was bound
    with proc._lock:
        early = list(proc.chunks)
    for t, d in early:
        peer.on_chunk(t, d)

    try:
        ready = peer.wait_until(lambda: peer.editor_id is not None and peer.open_ms is not None, 20.0)
        assert ready, "OMP did not complete live TSP handshake and expose composer editor node"
        send_bytes = osc877_tsp(
            "e",
            {"ev": "send", "sf": peer.sf_id, "id": peer.editor_id, "text": "M0_PROBE_FULL read fixture.png and show diff"},
        )
        proc.write(send_bytes)
        got_reply = peer.wait_until(lambda: peer.done_reply_ms is not None and peer.blob_uploaded, 25.0)
        time.sleep(0.4)
        proc.write(b"\x03")
        time.sleep(0.2)
        proc.write(b"\x04")
        exit_code = proc.wait(6000)
        if exit_code is None:
            proc.terminate()
            exit_code = proc.wait(4000)
        conpty_raw = proc.output()
    finally:
        proc.close()

    expected_png_sha = hashlib.sha256(png_bytes).hexdigest()
    verbs: dict[str, int] = {}
    max_chunk_bytes = 0
    chunked_count = 0
    for rm in peer.parser.raw_messages:
        verbs[rm["verb"]] = verbs.get(rm["verb"], 0) + 1
        max_chunk_bytes = max(max_chunk_bytes, rm["body_len"])
        if "c" in rm["params"]:
            chunked_count += 1

    blobs = []
    diff_found = False
    diff_markers_intact = False
    for am in peer.parser.assembled:
        if am["verb"] == "b":
            decoded = base64.b64decode(am["body"])
            sha = hashlib.sha256(decoded).hexdigest()
            blobs.append({
                "id": am["params"].get("id"),
                "mime": am["params"].get("mime"),
                "bytes": len(decoded),
                "sha256": sha,
                "matches_fixture_png": sha == expected_png_sha and len(decoded) == len(png_bytes),
            })
        elif am["verb"] == "f" and "new_0699" in am["body"]:
            diff_found = True
            diff_markers_intact = all(
                marker in am["body"]
                for marker in ("old_0000", "new_0000", "new_0200", "new_0400", "new_0699", "中文验证", "边界", "DONE_M0_PROBE")
            )

    sessions = sorted((agent / "sessions").rglob("*.jsonl")) if (agent / "sessions").exists() else []
    return {
        "exit_code": exit_code,
        "inbound_framing": "OSC 877 (BEL)",
        "outbound_framing": "APC (ESC _ tsp; ... ESC \\)",
        "hello_reply_bytes": peer.hello_reply_bytes,
        "hello_kinds_count": len(ALL_52_TSP_KINDS),
        "editor_id_found": peer.editor_id,
        "surface_closed_cleanly": peer.closed_surface,
        "got_reply_and_blob": got_reply,
        "timings_ms": {
            "q_hello": peer.q_hello_ms,
            "open_surface": peer.open_ms,
            "first_frame": peer.first_frame_ms,
            "done_reply": peer.done_reply_ms,
        },
        "live_conpty_tsp": {
            "conpty_stdout_bytes": len(conpty_raw),
            "raw_apc_messages": len(peer.parser.raw_messages),
            "assembled_tsp_messages": len(peer.parser.assembled),
            "malformed_json_count": peer.parser.malformed_json,
            "incomplete_chunks_count": peer.parser.incomplete_chunks,
            "verb_counts": verbs,
            "chunked_apc_messages": chunked_count,
            "max_raw_chunk_body_bytes": max_chunk_bytes,
            "diff_frame_found": diff_found,
            "diff_markers_intact": diff_markers_intact,
            "blobs": blobs,
        },
        "session_file": str(sessions[-1]) if sessions else None,
    }


def probe_dual_daemon(
    omp_exe: str,
    openconsole_exe: str | None,
    conpty_dll: ctypes.WinDLL,
    root: Path,
    port: int,
) -> dict:
    home = root / "dual-home"
    agent = root / "dual-agent"
    daemon = root / "dual-daemon"
    proj_a = root / "dual-proj-a"
    proj_b = root / "dual-proj-b"
    for d in (home, agent, daemon, proj_a, proj_b):
        d.mkdir(parents=True, exist_ok=True)
    write_isolated_config(agent, port)
    env_a = base_env(root, home, agent, daemon)
    env_b = base_env(root, home, agent, daemon)

    handles_before = own_handle_count()
    dual_job = create_kill_on_close_job()
    daemon_pids_seen: set[int] = set()
    omp_pids: list[int] = []
    try:
        box_a: list[LiveTspPeer] = []
        box_b: list[LiveTspPeer] = []
        proc_a = ConPtyProcess(
            [omp_exe, "--model", "mocklocal/mock-model", "--no-extensions", "--no-skills", "--no-lsp"],
            str(proj_a),
            env_a,
            conpty_dll=conpty_dll,
            job=dual_job,
            on_chunk=lambda t, d: box_a[0].on_chunk(t, d) if box_a else None,
        )
        peer_a = LiveTspPeer(proc_a)
        box_a.append(peer_a)

        proc_b = ConPtyProcess(
            [omp_exe, "--model", "mocklocal/mock-model", "--no-extensions", "--no-skills", "--no-lsp"],
            str(proj_b),
            env_b,
            conpty_dll=conpty_dll,
            job=dual_job,
            on_chunk=lambda t, d: box_b[0].on_chunk(t, d) if box_b else None,
        )
        peer_b = LiveTspPeer(proc_b)
        box_b.append(peer_b)
        omp_pids = [proc_a.pid, proc_b.pid]
        try:
            tsp_a = peer_a.wait_until(lambda: peer_a.open_ms is not None and peer_a.first_frame_ms is not None, 20.0)
            tsp_b = peer_b.wait_until(lambda: peer_b.open_ms is not None and peer_b.first_frame_ms is not None, 20.0)
            time.sleep(1.0)
            ps_a = subprocess.run([omp_exe, "ps"], cwd=str(proj_a), env=dict(env_a), capture_output=True, text=True, timeout=15)
            ps_b = subprocess.run([omp_exe, "ps"], cwd=str(proj_b), env=dict(env_b), capture_output=True, text=True, timeout=15)
            time.sleep(0.5)
            procs_live = list_owned_processes(omp_exe, openconsole_exe, set(omp_pids))
            for p in procs_live:
                if "__omp_worker_daemon" in (p.get("CommandLine") or ""):
                    daemon_pids_seen.add(int(p["ProcessId"]))
            daemon_files = sorted(p.name for p in daemon.iterdir()) if daemon.exists() else []
            for p in (proc_a, proc_b):
                p.write(b"\x03")
                time.sleep(0.15)
                p.write(b"\x04")
            for p in (proc_a, proc_b):
                if p.wait(5000) is None:
                    p.terminate()
                    p.wait(5000)
        finally:
            proc_a.close()
            proc_b.close()
        time.sleep(1.2)
        before_close = list_owned_processes(omp_exe, openconsole_exe, set(omp_pids) | daemon_pids_seen)
        alive_before_job_close = [
            {"pid": p["ProcessId"], "name": p["Name"], "cmd": (p.get("CommandLine") or "")[-48:]}
            for p in before_close
        ]
    finally:
        kernel32.CloseHandle(dual_job)

    time.sleep(0.5)
    after_procs = list_owned_processes(omp_exe, openconsole_exe, set(omp_pids) | daemon_pids_seen)
    leftovers = [
        {"pid": p["ProcessId"], "name": p["Name"], "cmd": (p.get("CommandLine") or "")[:120]}
        for p in after_procs
    ]
    handles_after = own_handle_count()
    return {
        "omp_pids": omp_pids,
        "both_completed_live_tsp": bool(tsp_a and tsp_b),
        "ps_a_exit_code": ps_a.returncode,
        "ps_b_exit_code": ps_b.returncode,
        "ps_a_header": (ps_a.stdout.splitlines()[0] if ps_a.stdout else ""),
        "ps_b_header": (ps_b.stdout.splitlines()[0] if ps_b.stdout else ""),
        "daemon_files_while_live": daemon_files,
        "daemon_pids_seen_while_live": sorted(daemon_pids_seen),
        "single_shared_daemon": len(daemon_pids_seen) == 1,
        "alive_before_job_close": alive_before_job_close,
        "leftover_pids_after_job_close": leftovers,
        "host_handles_before": handles_before,
        "host_handles_after": handles_after,
        "host_handle_delta": handles_after - handles_before,
    }


def probe_hibernate_resume(
    omp_exe: str,
    conpty_dll: ctypes.WinDLL,
    root: Path,
    port: int,
    session_file: str | None,
    png_bytes: bytes,
) -> dict:
    if not session_file or not Path(session_file).is_file():
        return {"skipped": True, "reason": "no session file produced by single conversation probe"}

    home = root / "hib-home"
    agent = root / "hib-agent"
    daemon = root / "hib-daemon"
    proj = root / "hib-proj"
    for d in (home, agent, daemon, proj):
        d.mkdir(parents=True, exist_ok=True)
    write_isolated_config(agent, port)
    expected_png_sha = hashlib.sha256(png_bytes).hexdigest()

    def run_once(hibernate: bool, idx: int) -> dict:
        env = base_env(root, home, agent, daemon, hibernate=hibernate)
        run_job = create_kill_on_close_job()
        try:
            box: list[LiveTspPeer] = []
            proc = ConPtyProcess(
                [omp_exe, "--model", "mocklocal/mock-model", "--resume", session_file, "--no-extensions", "--no-skills", "--no-lsp"],
                str(proj),
                env,
                conpty_dll=conpty_dll,
                job=run_job,
                on_chunk=lambda t, d: box[0].on_chunk(t, d) if box else None,
            )
            peer = LiveTspPeer(proc)
            box.append(peer)
            with proc._lock:
                early = list(proc.chunks)
            for t, d in early:
                peer.on_chunk(t, d)
            try:
                peer.wait_until(lambda: peer.first_frame_ms is not None and peer.blob_uploaded, 15.0)
                time.sleep(0.3)
                proc.write(b"\x03")
                time.sleep(0.1)
                proc.write(b"\x04")
                if proc.wait(4000) is None:
                    proc.terminate()
                    proc.wait(4000)
                conpty_raw = proc.output()
            finally:
                proc.close()
        finally:
            kernel32.CloseHandle(run_job)

        frames = [m for m in peer.parser.assembled if m["verb"] == "f"]
        first_frame = frames[0]["body"] if frames else ""
        blobs = []
        for m in peer.parser.assembled:
            if m["verb"] == "b":
                decoded = base64.b64decode(m["body"])
                blobs.append({
                    "id": m["params"].get("id"),
                    "bytes": len(decoded),
                    "matches_fixture_png": hashlib.sha256(decoded).hexdigest() == expected_png_sha,
                })
        return {
            "hibernate": hibernate,
            "run": idx,
            "q_hello_ms": peer.q_hello_ms,
            "open_ms": peer.open_ms,
            "first_frame_ms": peer.first_frame_ms,
            "open_to_first_frame_ms": round(peer.first_frame_ms - peer.open_ms, 2)
            if (peer.open_ms is not None and peer.first_frame_ms is not None)
            else None,
            "frame_count": len(frames),
            "first_frame_len": len(first_frame),
            "first_frame_has_resumed_content": "M0_PROBE_FULL" in first_frame and "new_0699" in first_frame,
            "first_frame_has_welcome_block": "omp.welcome.block" in first_frame,
            "malformed_json_count": peer.parser.malformed_json,
            "incomplete_chunks_count": peer.parser.incomplete_chunks,
            "live_raw_apc_count": len(peer.parser.raw_messages),
            "live_blobs": blobs,
            "conpty_stdout_bytes": len(conpty_raw),
        }

    warmup = run_once(False, 0)
    runs_off = [run_once(False, i) for i in range(1, 4)]
    runs_on = [run_once(True, i) for i in range(1, 4)]
    return {"warmup": warmup, "control_no_hibernate": runs_off, "hibernate_resume_1": runs_on}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--omp", required=True, help="Path to standalone omp.exe")
    parser.add_argument("--conpty-dll", help="Optional path to bundled conpty.dll (defaults to <omp_dir>/conpty/conpty.dll)")
    parser.add_argument("--compare-inbox", action="store_true", help="Also run raw wire comparison against system kernel32.dll conhost.exe")
    parser.add_argument("--out", required=True, help="Path to write JSON evidence report")
    args = parser.parse_args()

    omp_path = Path(args.omp).resolve()
    if not omp_path.is_file():
        raise SystemExit(f"omp executable not found: {omp_path}")

    conpty_dll_path = Path(args.conpty_dll).resolve() if args.conpty_dll else (omp_path.parent / "conpty" / "conpty.dll")
    if not conpty_dll_path.is_file():
        raise SystemExit(f"bundled conpty.dll not found: {conpty_dll_path}")
    openconsole_path = conpty_dll_path.parent / "OpenConsole.exe"
    if not openconsole_path.is_file():
        raise SystemExit(f"bundled OpenConsole.exe not found: {openconsole_path}")

    conpty_dll = load_conpty_provider(str(conpty_dll_path))
    png_bytes = make_test_png()
    diff_text = make_large_diff()

    env_tmp = Path(os.environ.get("TEMP", tempfile.gettempdir()))
    env_tmp.mkdir(parents=True, exist_ok=True)
    root = Path(tempfile.mkdtemp(prefix="omp-m0-1-probe-"))
    try:
        png_fixture = root / "conv-proj" / "fixture.png"
        server, port, mock_state = start_mock_openai(diff_text, str(png_fixture))
        try:
            raw_job = create_kill_on_close_job()
            try:
                raw_bundled = run_raw_conpty_probe(conpty_dll, raw_job, root / "raw-bundled")
                raw_inbox = run_raw_conpty_probe(kernel32, raw_job, root / "raw-inbox") if args.compare_inbox else None
            finally:
                kernel32.CloseHandle(raw_job)

            conv_job = create_kill_on_close_job()
            try:
                conv = probe_omp_single_conversation(str(omp_path), conpty_dll, root, port, png_bytes, conv_job)
            finally:
                kernel32.CloseHandle(conv_job)
                time.sleep(0.4)

            dual = probe_dual_daemon(str(omp_path), str(openconsole_path), conpty_dll, root, port)
            hibernate = probe_hibernate_resume(str(omp_path), conpty_dll, root, port, conv.get("session_file"), png_bytes)
        finally:
            server.shutdown()
            server.server_close()

        conpty_ver = subprocess.check_output(
            ["powershell.exe", "-NoProfile", "-Command", f"(Get-Item '{conpty_dll_path}').VersionInfo.FileVersion"],
            text=True,
        ).strip()
        conhost_ver = subprocess.check_output(
            ["powershell.exe", "-NoProfile", "-Command", "(Get-Item C:\\Windows\\System32\\conhost.exe).VersionInfo.FileVersion"],
            text=True,
        ).strip()
        report = {
            "platform": sys.platform,
            "os_version": subprocess.check_output(["cmd", "/c", "ver"], text=True).strip(),
            "system_conhost_version": conhost_ver,
            "bundled_conpty_dll": str(conpty_dll_path),
            "bundled_conpty_version": conpty_ver,
            "omp_exe": str(omp_path),
            "omp_version": subprocess.check_output([str(omp_path), "--version"], text=True).strip(),
            "fixture_png_bytes": len(png_bytes),
            "fixture_png_sha256": hashlib.sha256(png_bytes).hexdigest(),
            "fixture_diff_bytes": len(diff_text.encode("utf-8")),
            "mock_server_state": mock_state,
            "raw_conpty_bundled": raw_bundled,
            **({"raw_conpty_system_inbox": raw_inbox} if raw_inbox is not None else {}),
            "single_conversation": conv,
            "dual_daemon": dual,
            "hibernate_resume": hibernate,
        }
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
        print(json.dumps(report, indent=2, ensure_ascii=False))
    finally:
        time.sleep(0.4)
        shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    main()
