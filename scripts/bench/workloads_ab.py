"""Workloads A (Multi-Repo 4 + 13 Worktrees) and B (Hot <-> Cold-MTP Recycle)."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import time
from typing import Any

from .fixtures import BunRpcClient, run_git, write_realistic_transcript
from .win32_env import (
    EXPECTED_DAEMON_MODULES,
    MIB,
    REPO_ROOT,
    UPSTREAM_CLI,
    WORKER_CLI,
    sample_win32_perf_proc,
)


def run_workload_a(
    tmp_root: Path,
    env: dict[str, str],
    driver: Path,
    repos: list[Path],
    worktrees: list[dict[str, Any]],
    spawned_pids: set[int],
) -> dict[str, Any]:
    agent_dir = Path(env["PI_CODING_AGENT_DIR"])
    daemon_dir = Path(env["OMP_DAEMON_DIR"])

    daemon_proc = subprocess.Popen(
        ["bun", "--no-env-file", str(UPSTREAM_CLI), "__omp_worker_daemon"],
        cwd=str(REPO_ROOT),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )
    spawned_pids.add(daemon_proc.pid)

    daemon_probe: dict[str, Any] = {}
    try:
        deadline = time.monotonic() + 10.0
        while time.monotonic() < deadline:
            if (daemon_dir / "token").exists() and (daemon_dir / "daemon.db").exists():
                probe_out = subprocess.check_output(
                    ["bun", "--no-env-file", str(driver), "probe-daemon"],
                    cwd=str(REPO_ROOT),
                    env=env,
                    text=True,
                    encoding="utf-8",
                )
                daemon_probe = json.loads(probe_out.strip())
                if daemon_probe.get("connected"):
                    break
            time.sleep(0.2)

        if not daemon_probe.get("connected"):
            raise RuntimeError(f"Isolated __omp_worker_daemon failed to start/connect: {daemon_probe}")

        caps = set(daemon_probe.get("caps", []))
        missing_modules = [m for m in EXPECTED_DAEMON_MODULES if m not in caps]
        if missing_modules:
            raise RuntimeError(f"Daemon missing expected modules: {missing_modules}")

        repo0_wts = [w for w in worktrees if w["repo_idx"] == 0]
        assert len(repo0_wts) == 10

        batch_worker = BunRpcClient(["bun", "--no-env-file", str(WORKER_CLI), "--stdio"], cwd=REPO_ROOT, env=env)
        spawned_pids.add(batch_worker.pid)
        try:
            for wt in repo0_wts:
                res = batch_worker.call(
                    "open_session",
                    {
                        "sessionId": wt["session_id"],
                        "cwd": wt["wt_path"],
                        "agentDir": str(agent_dir),
                        "sessionDir": wt["session_dir"],
                        "sessionFile": wt["session_file"],
                        "mode": "batch_worktree",
                    },
                )
                assert res["mode"] == "batch_worktree"

            listed = batch_worker.call("list_sessions")
            assert len(listed) == 10
            assert all(s["spawns"] == "" and s["bindProcessState"] is False for s in listed)
            assert len({s["agentId"] for s in listed}) == 10

            time.sleep(1.0)
            batch_mem = sample_win32_perf_proc([batch_worker.pid])[batch_worker.pid]
        finally:
            batch_worker.close()

        full_workers: dict[int, BunRpcClient] = {}
        warm_reuse_count = 0
        try:
            for r_idx in range(4):
                w = BunRpcClient(["bun", "--no-env-file", str(WORKER_CLI), "--stdio"], cwd=REPO_ROOT, env=env)
                spawned_pids.add(w.pid)
                full_workers[r_idx] = w
                wt = next(item for item in worktrees if item["repo_idx"] == r_idx)
                w.call(
                    "open_session",
                    {
                        "sessionId": f"warm-init-r{r_idx}",
                        "cwd": str(repos[r_idx]),
                        "agentDir": str(agent_dir),
                        "sessionDir": wt["session_dir"],
                        "sessionFile": wt["session_file"],
                        "mode": "full_repo",
                    },
                )
                w.call("evict_cold", {"sessionId": f"warm-init-r{r_idx}"})

            expected_pids = {r_idx: w.pid for r_idx, w in full_workers.items()}
            for rnd in range(20):
                r_idx = rnd % 4
                w = full_workers[r_idx]
                wt = next(item for item in worktrees if item["repo_idx"] == r_idx)
                sid = f"full-r{r_idx}-round{rnd}"
                ping_before = w.call("ping")
                if int(ping_before["pid"]) == expected_pids[r_idx] and w.proc.poll() is None:
                    warm_reuse_count += 1
                w.call(
                    "open_session",
                    {
                        "sessionId": sid,
                        "cwd": str(repos[r_idx]),
                        "agentDir": str(agent_dir),
                        "sessionDir": wt["session_dir"],
                        "sessionFile": wt["session_file"],
                        "mode": "full_repo",
                    },
                )
                w.call("evict_cold", {"sessionId": sid})

            full_mem_map = sample_win32_perf_proc(list(expected_pids.values()))
        finally:
            for w in full_workers.values():
                w.close()

        wt_manifest = tmp_root / "wt_cleanup.json"
        wt_manifest.write_text(json.dumps(worktrees), encoding="utf-8")
        cleanup_out = subprocess.check_output(
            ["bun", "--no-env-file", str(driver), "cleanup-worktrees", str(wt_manifest)],
            cwd=str(REPO_ROOT),
            env=env,
            text=True,
            encoding="utf-8",
        )
        cleanup_res = json.loads(cleanup_out.strip())

        leftover_porcelain: dict[str, list[str]] = {}
        for idx, repo in enumerate(repos):
            porcelain = run_git(repo, ["worktree", "list", "--porcelain"], env)
            wt_entries = [
                line[len("worktree ") :]
                for line in porcelain.splitlines()
                if line.startswith("worktree ")
            ]
            leftover_porcelain[f"repo-{idx}"] = [p for p in wt_entries if Path(p).resolve() != repo.resolve()]

        leftover_dirs = [wt["wt_path"] for wt in worktrees if Path(wt["wt_path"]).exists()]
    finally:
        if daemon_proc.poll() is None:
            daemon_proc.terminate()
            try:
                daemon_proc.wait(timeout=5.0)
            except subprocess.TimeoutExpired:
                daemon_proc.kill()
                daemon_proc.wait(timeout=5.0)

    total_extra_porcelain = sum(len(v) for v in leftover_porcelain.values())
    passed = (
        daemon_probe.get("connected") is True
        and len(caps) == 14
        and batch_mem["working_set_private_mib"] <= 550.0
        and warm_reuse_count >= 19
        and cleanup_res.get("removed_count") == len(worktrees)
        and total_extra_porcelain == 0
        and len(leftover_dirs) == 0
    )

    return {
        "passed": passed,
        "daemon": {"pid": daemon_probe.get("pid"), "module_count": len(caps), "modules": sorted(caps)},
        "batch_worktree_10_sessions": batch_mem,
        "batch_limit_mib": 550.0,
        "multi_repo_full_mode": {
            "repo_workers": 4,
            "rounds": 20,
            "warm_reuse_count": warm_reuse_count,
            "min_required": 19,
            "worker_memory_sample": list(full_mem_map.values()),
        },
        "worktree_teardown": {
            "removed_count": cleanup_res.get("removed_count"),
            "leftover_git_worktrees": total_extra_porcelain,
            "leftover_dirs": len(leftover_dirs),
        },
    }


def run_workload_b(
    tmp_root: Path,
    env: dict[str, str],
    driver: Path,
    spawned_pids: set[int],
) -> dict[str, Any]:
    agent_dir = Path(env["PI_CODING_AGENT_DIR"])
    wb_dir = tmp_root / "workload_b"
    wb_sessions_dir = wb_dir / "sessions"
    wb_sessions: list[dict[str, str]] = []

    for i in range(10):
        cwd = wb_dir / f"proj-{i}"
        cwd.mkdir(parents=True, exist_ok=True)
        (cwd / "sample.ts").write_text(f"export const sessionIdx = {i};\n", encoding="utf-8")
        sid = f"wb-heavy-{i}"
        sfile = wb_sessions_dir / f"{sid}.jsonl"
        write_realistic_transcript(sfile, sid, cwd, turns=200)
        wb_sessions.append(
            {
                "sessionId": sid,
                "cwd": str(cwd),
                "agentDir": str(agent_dir),
                "sessionDir": str(wb_sessions_dir),
                "sessionFile": str(sfile),
            }
        )

    worker = BunRpcClient(["bun", "--no-env-file", str(driver), "host-stdio"], cwd=REPO_ROOT, env=env)
    spawned_pids.add(worker.pid)

    checkpoints: list[dict[str, Any]] = []
    rehydrate_checks: list[dict[str, Any]] = []
    try:
        for s in wb_sessions:
            res = worker.call("open_session", {**s, "mode": "batch_worktree"})
            assert res["messageCount"] == 400, f"expected 400 messages, got {res['messageCount']}"

        for r in range(1, 21):
            is_checkpoint = r in (5, 10, 15, 20)
            hot_mem = None
            cold_mem = None

            if is_checkpoint:
                time.sleep(0.5)
                hot_mem = sample_win32_perf_proc([worker.pid])[worker.pid]

            for s in wb_sessions:
                worker.call("evict_cold", {"sessionId": s["sessionId"]})

            if is_checkpoint:
                time.sleep(2.0)
                cold_mem = sample_win32_perf_proc([worker.pid])[worker.pid]

            for idx, s in enumerate(wb_sessions):
                reh = worker.call("rehydrate_hot", {"sessionId": s["sessionId"]})
                assert reh["temperature"] == "hot"
                assert reh["rehydrateCount"] == r
                assert reh["messageCount"] == 400, f"turn continuity lost: {reh['messageCount']}"
                if is_checkpoint and idx == 0:
                    edit_check = worker.call("verify_edit_store", {"sessionId": s["sessionId"]})
                    assert edit_check["readOk"] and edit_check["editApplied"], (
                        f"EditStore verify failed: {json.dumps(edit_check)}"
                    )
                    rehydrate_checks.append(
                        {
                            "round": r,
                            "session_id": s["sessionId"],
                            "rehydrate_count": reh["rehydrateCount"],
                            "message_count": reh["messageCount"],
                            "edit_store_verified": True,
                        }
                    )

            if is_checkpoint and hot_mem and cold_mem:
                checkpoints.append(
                    {
                        "round": r,
                        "hot": hot_mem,
                        "cold_mtp": cold_mem,
                        "release_delta_working_set_private_mib": round(
                            hot_mem["working_set_private_mib"] - cold_mem["working_set_private_mib"], 2
                        ),
                        "release_delta_private_usage_mib": round(
                            hot_mem["private_usage_mib"] - cold_mem["private_usage_mib"], 2
                        ),
                    }
                )
    finally:
        worker.close()

    r5 = checkpoints[0]["cold_mtp"]
    r20 = checkpoints[-1]["cold_mtp"]
    wsp_drift_mib = round(abs(r20["working_set_private_bytes"] - r5["working_set_private_bytes"]) / MIB, 2)
    wsp_limit_mib = round(max(0.05 * r5["working_set_private_mib"], 16.0), 2)
    priv_drift_mib = round(abs(r20["private_usage_bytes"] - r5["private_usage_bytes"]) / MIB, 2)
    priv_limit_mib = round(max(0.05 * r5["private_usage_mib"], 16.0), 2)

    all_positive_release = all(
        cp["cold_mtp"]["working_set_private_bytes"] < cp["hot"]["working_set_private_bytes"]
        for cp in checkpoints
    )
    drift_ok = wsp_drift_mib <= wsp_limit_mib and priv_drift_mib <= priv_limit_mib
    continuity_ok = len(rehydrate_checks) == 4 and all(c["edit_store_verified"] for c in rehydrate_checks)

    return {
        "passed": all_positive_release and drift_ok and continuity_ok,
        "sessions": 10,
        "turns_per_session": 200,
        "rounds": 20,
        "idle_settle_ms": 2000,
        "checkpoints": checkpoints,
        "r5_to_r20_quiescent_drift": {
            "working_set_private_drift_mib": wsp_drift_mib,
            "working_set_private_limit_mib": wsp_limit_mib,
            "private_usage_drift_mib": priv_drift_mib,
            "private_usage_limit_mib": priv_limit_mib,
        },
        "rehydrate_continuity_checks": rehydrate_checks,
    }
