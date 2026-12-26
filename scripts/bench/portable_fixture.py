"""Isolated portable benchmark profiles, deterministic SSE and subprocess lifetime."""
from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
import ctypes
from ctypes import wintypes
import hashlib
import json
import os
from pathlib import Path
import queue
import re
import subprocess
import sys
import tempfile
import threading
import time

from bench.fixtures import BunRpcClient
from bench.win32_env import REPO_ROOT

sys.path.insert(0, str(REPO_ROOT / "scripts/pack"))
from loopback_verify import LoopbackSseServer, _isolated_env  # noqa: E402
from worker_bundle import worker_command  # noqa: E402


def clock_ms() -> float:
    return time.perf_counter_ns() / 1e6


def manifest(pkg: Path) -> dict:
    native, = (pkg / "runtime/native").rglob("pi_natives.win32-x64.node")
    files = [pkg / "omp-app.exe", native, *(Path(p) for p in worker_command(pkg) if not p.startswith("--"))]
    hashes = {}
    for file in files:
        with file.open("rb") as stream:
            hashes[file.name] = hashlib.file_digest(stream, "sha256").hexdigest()
    return {"name": pkg.name, "sha256": hashes, "worker": files[2].name}


class Model:
    """Only keep markers and timings. Never persist raw requests or project contents."""

    def __init__(self) -> None:
        self.requests: dict[str, list[dict]] = {}
        self.release = threading.Event()
        self.lock = threading.Lock()
        self.held = 0

    def stream(self, body: dict) -> Iterator[str]:
        arrived = clock_ms()
        markers = re.findall(r"QZ[A-Z0-9]+", json.dumps(body["messages"]))
        mark = markers[-1]
        tools = body["tools"]
        record = {
            "arrived": arrived, "model": body["model"], "tools": len(tools),
            "schema_sha256": hashlib.sha256(json.dumps(tools, sort_keys=True).encode()).hexdigest(),
            "prior": sorted(set(markers) - {mark}),
        }
        held = mark.startswith("QZHOLD")
        with self.lock:
            self.requests.setdefault(mark, []).append(record)
            self.held += int(held)
        try:
            if mark.startswith("QZDELAY"):
                time.sleep(0.3)
            record["write"] = clock_ms()
            yield f"ANS{mark[2:]} "
            if held or mark.startswith("QZABORT"):
                for _ in range(900 if held else 80):
                    if self.release.wait(0.1):
                        break
                    yield ""
            elif mark.startswith("QZFLOW"):
                for i in range(75):
                    time.sleep(0.02)
                    yield f"sample {i} "
            else:
                time.sleep(0.08)
            yield f" DONE{mark[2:]}"
        finally:
            with self.lock:
                self.held -= int(held)

    def request(self, mark: str) -> dict:
        req, = self.requests[mark]
        if req["model"] != "loopback-model" or not req["tools"]:
            raise RuntimeError("Expected a single full SDK turn against loopback")
        return req


@contextmanager
def profile(pkg: Path):
    model = Model()
    with tempfile.TemporaryDirectory(prefix="omp-portable-") as tmp, LoopbackSseServer(model.stream) as server:
        base = Path(tmp)
        for name in ("agent", "daemon", "sessions", "tmp", "home", "workspace", "local", "roaming"):
            (base / name).mkdir()
        server.write_models_yml(base / "agent")
        (base / "agent/config.yml").write_text("tools:\n  approvalMode: always-ask\n", encoding="utf-8")
        env = _isolated_env(base, pkg, base / "agent", None, False)
        for key in list(env):
            if key.upper().startswith(("OMP_", "PI_", "AWS_", "AZURE_", "GOOGLE_")) or re.search(
                r"(_KEY|_TOKEN|_SECRET|_AUTH|_PROXY|_CREDENTIALS)$", key, re.I
            ):
                del env[key]
        env.update(
            HOME=str(base / "home"), USERPROFILE=str(base / "home"), OMP_BOT_HOME=str(base / "home"),
            PI_CODING_AGENT_DIR=str(base / "agent"), OMP_DAEMON_DIR=str(base / "daemon"),
            PI_NATIVES_DIR=str(pkg / "runtime/native"), GIT_CONFIG_GLOBAL=str(base / "home/.gitconfig"),
            APPDATA=str(base / "roaming"), LOCALAPPDATA=str(base / "local"), BUN_TMPDIR=str(base / "tmp"),
            XDG_CONFIG_HOME=str(base / "config"), XDG_DATA_HOME=str(base / "data"), XDG_CACHE_HOME=str(base / "cache"),
            BUN_INSTALL_CACHE_DIR=str(base / "modules"), BUN_RUNTIME_TRANSPILER_CACHE_PATH=str(base / "transpile"),
        )
        try:
            yield base, model, env
        finally:
            model.release.set()


class ProcessJob:
    """Windows keeps parent PIDs after exit and reuses them. Count actual job members only."""

    _k = ctypes.WinDLL("kernel32", use_last_error=True)
    _k.CreateJobObjectW.argtypes = [wintypes.LPVOID, wintypes.LPCWSTR]
    _k.CreateJobObjectW.restype = wintypes.HANDLE
    _k.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    _k.QueryInformationJobObject.argtypes = [
        wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD, wintypes.LPVOID,
    ]
    _k.CloseHandle.argtypes = [wintypes.HANDLE]

    class Ids(ctypes.Structure):
        _fields_ = [("assigned", wintypes.DWORD), ("count", wintypes.DWORD),
                    ("pids", ctypes.c_size_t * 512)]

    def __init__(self, proc: subprocess.Popen):
        self.handle = self._k.CreateJobObjectW(None, None)
        if not self.handle or not self._k.AssignProcessToJobObject(self.handle, int(proc._handle)):
            error = ctypes.WinError(ctypes.get_last_error())
            if self.handle:
                self.close()
            proc.kill()
            proc.wait()
            raise error

    def members(self) -> set[int]:
        info = self.Ids()
        # JobObjectBasicProcessIdList includes worker descendants in nested jobs.
        if not self._k.QueryInformationJobObject(self.handle, 3, ctypes.byref(info), ctypes.sizeof(info), None):
            raise ctypes.WinError(ctypes.get_last_error())
        if info.assigned != info.count:
            raise RuntimeError("Incomplete job member list")
        return set(info.pids[:info.count])

    def close(self) -> None:
        self._k.CloseHandle(self.handle)


def startup_probe(pkg: Path) -> dict:
    """Diagnostic only. Time process creation, first stdio reply and auth separately."""
    with profile(pkg) as (base, model, env):
        command = worker_command(pkg)
        started = clock_ms()
        rpc = BunRpcClient(command, pkg, env)
        spawned = clock_ms()
        job = ProcessJob(rpc.proc)
        try:
            pong = rpc.call("ping")
            ready = clock_ms()
            status = rpc.call("probe_auth", {"agentDir": str(base / "agent"), "authFile": str(base / "agent/auth.db")})
            probed = clock_ms()
            if pong["pid"] != rpc.pid or pong["sessions"] or not status["configured"] or model.requests:
                raise RuntimeError("Unexpected startup probe response")
            rpc.close()
            if rpc.proc.returncode != 0 or job.members():
                raise RuntimeError("Worker probe failed to shut down cleanly")
            return {"spawn": spawned - started, "first_ping": ready - spawned,
                    "auth": probed - ready, "total": probed - started}
        finally:
            rpc.close()
            job.close()


class Driver:
    """Run the release example. Supervisor owns the worker process tree via Windows jobs."""

    def __init__(self, exe: Path, pkg: Path, base: Path, env: dict, *args: str):
        self.lines = queue.Queue()
        self.start = clock_ms()
        self.proc = subprocess.Popen(
            [exe, base, pkg, *args], cwd=base / "workspace", env=env, creationflags=subprocess.CREATE_NO_WINDOW,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8", text=True,
        )
        self.job = ProcessJob(self.proc)
        self.reader = threading.Thread(target=self._read, daemon=True)
        self.reader.start()

    def _read(self) -> None:
        for line in self.proc.stdout:
            self.lines.put(line)
        self.lines.put(None)

    def read(self, expected: str | None = None) -> dict:
        line = self.lines.get(timeout=100)
        if not line:
            raise RuntimeError(f"Benchmark stopped early, expected {expected or 'event'}")
        row = json.loads(line)
        if expected and row.get("case") != expected:
            raise RuntimeError(f"Expected {expected}, got {row.get('case')}")
        return row

    def resume(self) -> None:
        self.proc.stdin.write("\n")
        self.proc.stdin.flush()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, *_):
        try:
            if exc_type is None:
                code = self.proc.wait(timeout=25)
                if code:
                    raise RuntimeError(f"Benchmark exited with code {code}")
                for _ in range(30):
                    alive = self.job.members()
                    if not alive:
                        return
                    time.sleep(0.1)
                raise RuntimeError(f"Unreaped processes: {alive}")
        finally:
            if self.proc.poll() is None:
                self.proc.kill()
                self.proc.wait(timeout=10)
            self.job.close()
            self.reader.join(timeout=2)
            self.proc.stdin.close()
            self.proc.stdout.close()
