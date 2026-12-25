"""Workloads C (Global LSP Concurrency Cap 2-3) and D (winsqlite3 MTP Switch Latency)."""

from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
from typing import Any

from .fixtures import BunRpcClient
from .win32_env import REPO_ROOT, WORKER_CLI, snapshot_os_processes


def run_workload_c(tmp_root: Path, env: dict[str, str], spawned_pids: set[int]) -> dict[str, Any]:
    """Launch real stdio LSP stub processes across 4 repos / 8 dirs with cap=3 and OS PID polling."""
    lsp_stub = tmp_root / "lsp_stub.py"
    lsp_stub.write_text(
        """
import json, sys

def read_msg():
    headers = {}
    while True:
        line = sys.stdin.buffer.readline()
        if not line:
            return None
        s = line.decode("ascii", errors="ignore").strip()
        if s == "":
            break
        if ":" in s:
            k, v = s.split(":", 1)
            headers[k.strip().lower()] = v.strip()
    length = int(headers.get("content-length", "0"))
    if length <= 0:
        return None
    return json.loads(sys.stdin.buffer.read(length).decode("utf-8"))

def send_msg(obj):
    raw = json.dumps(obj).encode("utf-8")
    sys.stdout.buffer.write(f"Content-Length: {len(raw)}\\r\\n\\r\\n".encode("ascii") + raw)
    sys.stdout.buffer.flush()

while True:
    msg = read_msg()
    if msg is None:
        break
    method = msg.get("method")
    if method == "initialize":
        send_msg({"jsonrpc": "2.0", "id": msg["id"], "result": {"capabilities": {"hoverProvider": True}}})
    elif method == "shutdown":
        send_msg({"jsonrpc": "2.0", "id": msg["id"], "result": None})
    elif method == "exit":
        break
""".strip()
        + "\n",
        encoding="utf-8",
    )

    dirs: list[Path] = []
    for r in range(4):
        for d in range(2):
            p = tmp_root / "lsp_repos" / f"repo-{r}" / f"pkg-{d}"
            p.mkdir(parents=True, exist_ok=True)
            dirs.append(p)

    cargo_res = subprocess.run(
        ["cargo", "test", "--locked", "--offline", "-p", "omp-supervisor", "worker_pool_and_lsp_cap"],
        cwd=str(REPO_ROOT),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    supervisor_parity_ok = "1 passed; 0 failed" in cargo_res.stdout

    worker = BunRpcClient(["bun", str(WORKER_CLI), "--stdio"], cwd=REPO_ROOT, env=env)
    worker_pid = worker.pid
    spawned_pids.add(worker_pid)

    tracked_lsp_pids: set[int] = set()
    tracked_lock = threading.Lock()
    stop_event = threading.Event()
    poll_counts: list[int] = []

    def poll_os_pids() -> None:
        while not stop_event.is_set():
            snap = snapshot_os_processes()
            with tracked_lock:
                live_tracked = {pid for pid in tracked_lsp_pids if pid in snap}
                live_children = {pid for pid, (ppid, _) in snap.items() if ppid == worker_pid}
                count = len(live_tracked | live_children)
            poll_counts.append(count)
            time.sleep(0.03)

    poller = threading.Thread(target=poll_os_pids, daemon=True)
    poller.start()

    evicted_pids: list[int] = []
    try:
        for idx, cwd in enumerate(dirs):
            key = f"lsp-repo{idx // 2}-pkg{idx % 2}"
            res = worker.call(
                "acquire_lsp",
                {"key": key, "cwd": str(cwd), "command": sys.executable, "args": [str(lsp_stub)]},
            )
            pid = int(res["pid"])
            with tracked_lock:
                tracked_lsp_pids.add(pid)
            for ep in res.get("evictedPids", []):
                evicted_pids.append(int(ep))
            worker.call("release_lsp", {"key": key})
            time.sleep(0.08)

        time.sleep(0.2)
        mid_snap = snapshot_os_processes()
        evicted_still_alive = [pid for pid in evicted_pids if pid in mid_snap]
        active_list = worker.call("list_lsp")
    finally:
        worker.close()
        stop_event.set()
        poller.join(timeout=5.0)

    time.sleep(0.2)
    final_snap = snapshot_os_processes()
    orphans = [pid for pid in tracked_lsp_pids if pid in final_snap]
    max_observed = max(poll_counts) if poll_counts else 0

    passed = (
        supervisor_parity_ok
        and max_observed <= 3
        and len(evicted_pids) == 5
        and len(evicted_still_alive) == 0
        and len(orphans) == 0
        and len(active_list) == 3
    )

    return {
        "passed": passed,
        "max_concurrent_lsp": 3,
        "directories_tested": len(dirs),
        "repos_tested": 4,
        "os_poll_samples": len(poll_counts),
        "max_observed_os_lsp_pids": max_observed,
        "evictions_triggered": len(evicted_pids),
        "evicted_pids_still_alive": len(evicted_still_alive),
        "orphans_after_shutdown": len(orphans),
        "supervisor_cap_parity_test": supervisor_parity_ok,
    }


def run_workload_d(tmp_root: Path, env: dict[str, str]) -> dict[str, Any]:
    subprocess.run(
        ["cargo", "build", "--locked", "--offline", "--release", "-p", "omp-supervisor", "--bin", "mtp_bench"],
        cwd=str(REPO_ROOT),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    mtp_bin = REPO_ROOT / "target" / "release" / ("mtp_bench.exe" if os.name == "nt" else "mtp_bench")
    db_path = tmp_root / "mtp_bench.db"
    proc = subprocess.run(
        [
            str(mtp_bin),
            "--db",
            str(db_path),
            "--sessions",
            "12",
            "--turns",
            "200",
            "--iterations",
            "100",
            "--tail",
            "30",
        ],
        cwd=str(REPO_ROOT),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    data = json.loads(proc.stdout.strip())
    stats = data["stats"]
    passed = (
        stats["session_count"] == 12
        and stats["total_turns"] >= 2400
        and stats["total_blocks"] >= 12000
        and stats["iterations"] == 100
        and stats["p50_ms"] < 16.0
        and stats["p95_ms"] < 16.0
    )
    return {"passed": passed, "ingest_ms": round(data["ingest_ms"], 3), **stats}
