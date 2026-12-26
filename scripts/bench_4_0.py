#!/usr/bin/env python3
"""
Isolated 4.0 benchmark suite entrypoint for omp-bot (dev4.0).

Executes Workloads A-D against real Bun, real vendor/oh-my-pi, and real
crates/supervisor (winsqlite3.dll MTP), inside a temporary directory with zero
~/.omp/ reads or writes. Never fabricates or estimates metrics.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
import tempfile
import time

from bench.fixtures import setup_synthetic_git_topology, write_bun_bench_driver
from bench.win32_env import (
    NATIVES_DIR,
    check_omp_dir_untouched,
    collect_system_info,
    make_isolated_env,
    snapshot_dir_state,
)
from bench.workloads_ab import run_workload_a, run_workload_b
from bench.workloads_cd import run_workload_c, run_workload_d


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--portable", type=Path, help="Run the release Rune + Supervisor suite using this package's Worker")
    parser.add_argument("--compare", type=Path, help="Alternate with a second package built from the same source")
    parser.add_argument("--suite", default="all", help="fresh-path, startup-probe, recycle and reap are opt-in",
                        choices=("all", "interaction", "parallel", "idle", "cold", "fresh-path", "startup-probe", "recycle", "reap"))
    parser.add_argument("--repeats", type=int, default=12, help="Independent session profiles per package")
    parser.add_argument("--waves", type=int, default=3, help="Independent concurrency or recycling trials")
    parser.add_argument("--report", type=Path, help="Save portable measurements and progress as JSON")
    args = parser.parse_args()
    if args.portable:
        if min(args.repeats, args.waves) < 1:
            parser.error("--repeats and --waves must be positive")
        from bench.portable import run_portable
        return run_portable(args)
    if len(sys.argv) > 1:
        parser.error("pass --portable <package directory> to use portable benchmark options")
    if not NATIVES_DIR.joinpath("pi_natives.win32-x64.node").exists():
        print(f"ERROR: missing native addon at {NATIVES_DIR}", file=sys.stderr)
        return 2

    real_omp_dir = Path.home() / ".omp"
    omp_before = snapshot_dir_state(real_omp_dir)
    sys_info = collect_system_info()
    spawned_pids: set[int] = set()

    with tempfile.TemporaryDirectory(prefix="omp_bench_4_0_") as tmp:
        tmp_root = Path(tmp)
        env = make_isolated_env(tmp_root)
        driver = write_bun_bench_driver(tmp_root)
        repos, worktrees = setup_synthetic_git_topology(tmp_root, env)

        workload_a = run_workload_a(tmp_root, env, driver, repos, worktrees, spawned_pids)
        workload_b = run_workload_b(tmp_root, env, driver, spawned_pids)
        workload_c = run_workload_c(tmp_root, env, spawned_pids)
        workload_d = run_workload_d(tmp_root, env)

    omp_after = snapshot_dir_state(real_omp_dir)
    omp_untouched, omp_changed_files = check_omp_dir_untouched(omp_before, omp_after, spawned_pids)

    all_passed = (
        omp_untouched
        and workload_a["passed"]
        and workload_b["passed"]
        and workload_c["passed"]
        and workload_d["passed"]
    )

    report = {
        "benchmark": "omp-bot-4.0",
        "command": "py -3 -X utf8 scripts/bench_4_0.py",
        "timestamp_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "isolation": {
            "temp_root_scoped": True,
            "user_omp_untouched": omp_untouched,
            "user_omp_changed_files": omp_changed_files,
            "natives_dir": str(NATIVES_DIR),
        },
        "environment": sys_info,
        "overall_passed": all_passed,
        "workloads": {
            "A_multi_repo_worktree": workload_a,
            "B_hot_cold_recycle": workload_b,
            "C_global_lsp_cap": workload_c,
            "D_sqlite_mtp_switch": workload_d,
        },
    }

    print(json.dumps(report, indent=2))
    return 0 if all_passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
