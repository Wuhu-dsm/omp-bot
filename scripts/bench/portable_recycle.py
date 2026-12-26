"""Exercise repeated hydration over the shipped stdio API, independently of source benchmark B."""
from __future__ import annotations

from pathlib import Path
import time

from bench.fixtures import BunRpcClient, write_realistic_transcript
from bench.portable_fixture import ProcessJob, clock_ms, profile, worker_command
from bench.win32_env import sample_win32_perf_proc


def check_history(worker: BunRpcClient, sid: str) -> None:
    history = worker.call("get_session_history", {"sessionId": sid})
    messages = [e for e in history["entries"] if e["type"] == "message"]
    expected_ids = [f"{role}-{turn:04d}" for turn in range(200) for role in ("u", "a")]
    if (history["sessionId"] != sid or [e["entryId"] for e in messages] != expected_ids
            or any(f"step {i} for {sid}:" not in e["textPreview"] for i, e in enumerate(messages[1::2]))):
        raise RuntimeError(f"History lost, reordered or mixed for {sid}")


def sample_worker(worker: BunRpcClient, ids: list[str], phase: str) -> list[dict]:
    sessions = worker.call("list_sessions")
    if ({s["sessionId"] for s in sessions} != set(ids) or len(sessions) != len(ids)
            or any(s["temperature"] != phase or s["mode"] != "batch_worktree" for s in sessions)):
        raise RuntimeError(f"Expected all sessions at {phase}")
    time.sleep(2)
    return [sample_win32_perf_proc([worker.pid])[worker.pid] for _ in range(3)]


def recycle(pkg: Path, count: int) -> dict:
    """Only the Worker PID is measured. Use normal eviction without a forced GC."""
    with profile(pkg) as (base, model, env):
        inputs = []
        for i in range(count):
            cwd = base / "workspace" / f"proj-{i}"
            cwd.mkdir()
            (cwd / "sample.ts").write_text(f"export const sessionIdx = {i};\n", encoding="utf-8")
            sid = f"wb-heavy-{i}"
            path = base / "sessions" / f"{sid}.jsonl"
            write_realistic_transcript(
                path, sid, cwd, turns=200, api="openai-completions", provider="loopback", model="loopback-model",
            )
            inputs.append({"sessionId": sid, "mode": "batch_worktree", "cwd": str(cwd),
                           "agentDir": str(base / "agent"), "sessionDir": str(path.parent), "sessionFile": str(path)})
        ids = [s["sessionId"] for s in inputs]
        worker = BunRpcClient(worker_command(pkg), pkg, env)
        job = ProcessJob(worker.proc)
        rounds = []
        try:
            for session in inputs:
                result = worker.call("open_session", session)
                if result["temperature"] != "hot" or result["sessionId"] != session["sessionId"]:
                    raise RuntimeError("Opening a fixture session failed")
                check_history(worker, session["sessionId"])
            for i in range(1, 21):
                row = {"round": i}
                if i % 5 == 0:
                    row["hot"] = sample_worker(worker, ids, "hot")
                start = clock_ms()
                for sid in ids:
                    if not worker.call("evict_cold", {"sessionId": sid})["ok"]:
                        raise RuntimeError(f"Eviction rejected for {sid}")
                row["evict_ms"] = clock_ms() - start
                if i % 5 == 0:
                    row["cold_mtp"] = sample_worker(worker, ids, "cold_mtp")
                start = clock_ms()
                for sid in ids:
                    state = worker.call("rehydrate_hot", {"sessionId": sid})
                    if state["sessionId"] != sid or state["rehydrateCount"] != i or state["temperature"] != "hot":
                        raise RuntimeError(f"Rehydration mismatch at round {i} for {sid}")
                row["rehydrate_ms"] = clock_ms() - start
                if i % 5 == 0:
                    for sid in ids:
                        check_history(worker, sid)
                    row["verified_messages"] = len(ids) * 400
                rounds.append(row)
            worker.close()
            if worker.proc.returncode or job.members() or model.requests:
                raise RuntimeError("Unexpected process, exit error or model traffic in recycle benchmark")
            return {"count": count, "worker_pid": worker.pid, "turns": 200, "rounds": rounds}
        finally:
            worker.close()
            job.close()
