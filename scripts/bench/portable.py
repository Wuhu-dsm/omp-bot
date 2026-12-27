"""Portable Worker comparison. All event times in ms, memory in bytes."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

from bench.portable_fixture import Driver, clock_ms, manifest, profile, startup_probe
from bench.portable_recycle import recycle
from bench.win32_env import REPO_ROOT, collect_system_info, sample_win32_perf_proc, snapshot_os_processes
from gate import run_cargo


def interaction(exe: Path, pkg: Path, index: int) -> dict:
    events = []
    with profile(pkg) as (base, model, env):
        for stage in ("start", "restart"):
            with Driver(exe, pkg, base, env, stage, f"T{index:03}") as driver:
                while True:
                    row = driver.read()
                    if row["case"] == "startup":
                        offset = row.pop("start") - driver.start
                        row.update(launch_mount=offset + row["mount"], launch_auth=offset + row["auth"])
                    elif row["case"] == "turn":
                        req = model.request(row["mark"])
                        start = row.pop("start")
                        row.update(
                            launch_body=start - driver.start + row["body"],
                            send_http=req["arrived"] - start, write_body=start + row["body"] - req["write"],
                            prior=req["prior"], tools=req["tools"], schema_sha256=req["schema_sha256"],
                        )
                        if min(row["send_http"], row["write_body"]) < 0:
                            raise RuntimeError("Inconsistent driver and endpoint clocks")
                        if row["stage"] in ("fresh", "same_new", "other_new") and row["prior"]:
                            raise RuntimeError("New session received unrelated history")
                        if row["stage"] == "cold_restart" and not any(p.startswith("QZRETURN") for p in row["prior"]):
                            raise RuntimeError("Missing prior turn after process restart")
                    events.append(row)
                    if row["case"] == "shutdown":
                        break
        if len(model.requests) != sum(r["case"] == "turn" for r in events):
            raise RuntimeError("Unexpected request count")
        if any(len(reqs) != 1 for reqs in model.requests.values()):
            raise RuntimeError("Duplicate main request")
    return {"events": events}


def fresh_path(exe: Path, pkg: Path, index: int, *, diagnose: bool) -> dict:
    """New directory for every launch. Never copy an agent profile, credentials or logs."""
    with tempfile.TemporaryDirectory(prefix="omp-first-") as tmp:
        install = Path(tmp)
        for folder in ("runtime", "bun"):
            if (pkg / folder).is_dir():
                shutil.copytree(pkg / folder, install / folder)
        shutil.copy2(pkg / "omp-app.exe", install / "omp-app.exe")
        if diagnose:
            result = {"first": startup_probe(install), "second": startup_probe(install)}
        else:
            result = interaction(exe, install, index)
        if manifest(pkg)["sha256"] != manifest(install)["sha256"]:
            raise RuntimeError("Installation copy mismatch")
        return result


def sample_tree(driver: Driver, label: str, expected: int, worker: str) -> dict:
    """Require matching PID sets before/after sampling, including the headless host."""
    deadline = clock_ms() + 10000
    while clock_ms() < deadline:
        before = driver.job.members()
        started = clock_ms()
        rows = sample_win32_perf_proc(sorted(before))
        ended = clock_ms()
        tree = snapshot_os_processes()
        children = [pid for pid, (parent, name) in tree.items()
                    if pid in before and parent == driver.proc.pid and name.lower() == worker.lower()]
        if (driver.proc.pid in rows and rows.keys() == before
                and before == driver.job.members() and len(children) == expected):
            fields = ("working_set_private_bytes", "private_usage_bytes", "working_set_bytes")
            return {
                "phase": label, "elapsed": started - driver.start, "duration": ended - started,
                "host_pid": driver.proc.pid, "workers": len(children), "worker_pids": children,
                "pids": list(rows.values()),
                "total": {k: sum(r[k] for r in rows.values()) for k in fields},
            }
        time.sleep(0.2)
    raise RuntimeError(f"Unstable or incomplete process tree in {label}, expected {expected} {worker} workers")


def memory_case(exe: Path, pkg: Path, kind: str, count: int, worker: str) -> dict:
    samples = []
    result = {"count": count, "samples": samples}
    with profile(pkg) as (base, model, env):
        turns = 10_000 if kind == "conversation" else 20
        if kind in ("cold", "conversation") and count:
            db = base / "home/mtp.db"
            seed = subprocess.run(
                [exe.parent.parent / "mtp_bench.exe", "--db", db, "--sessions", str(count),
                 "--turns", str(turns), "--iterations", "100", "--tail", "30"],
                cwd=base, env=env, stdout=subprocess.PIPE, timeout=300, check=True,
            )
            result.update(seed=json.loads(seed.stdout), db_bytes=db.stat().st_size)
        mode = "parallel" if kind == "reap" else kind
        with Driver(exe, pkg, base, env, mode, str(count), str(turns)) as driver:
            def measure(phase: str, workers: int) -> None:
                for _ in range(3):
                    samples.append(sample_tree(driver, phase, workers, worker))

            if mode in ("math", "conversation"):
                result["desktop_bytes"] = (pkg / "omp-app.exe").stat().st_size
                phases = (("text", "math", "returned") if mode == "math" else
                          ("tail", "history", "round5", "round10", "round15", "round20"))
                for phase in phases:
                    result[phase] = driver.read(phase)
                    time.sleep(3)  # Same quiet window, including the sandbox's two-second idle release.
                    measure(phase, 0)
                    driver.resume()
                if mode == "conversation":
                    result["typing"] = driver.read("typing")
            elif mode == "parallel":
                held = driver.read("held")
                started = held.pop("start")
                requests = [model.request(f"QZHOLD{i:03}") for i in range(count)]
                if any(r["prior"] or r["arrived"] < started for r in requests):
                    raise RuntimeError("Parallel test requires new cold sessions")
                result.update(held=held, arrivals=[r["arrived"] - started for r in requests])
                time.sleep(2.0)  # Hold all streams through the settle window. Do not trigger GC.
                measure("streaming", count)
                if model.held != count or len(model.requests) != count:
                    raise RuntimeError("Fewer simultaneous SSE streams than requested")
                model.release.set()
                driver.resume()
                result["done"] = driver.read("done")
                done = clock_ms()
                time.sleep(12.5)
                measure("after_12s", count)
                if kind == "reap":
                    # Observe actual production idle timers. No explicit evictions or GC.
                    # A conhost may live for as long as the Rust driver. Track only the observed Workers.
                    worker_pids = set(samples[0]["worker_pids"])
                    while driver.job.members() & worker_pids:
                        if clock_ms() - done > 270_000:
                            raise RuntimeError("Workers failed to exit after idle eviction")
                        time.sleep(0.25)
                    result["last_exit_ms"] = clock_ms() - done
                    time.sleep(5)
                else:
                    time.sleep(max(0.0, 24.5 - (clock_ms() - done) / 1000))
                driver.resume()
                result["settled"] = driver.read("settle")
                if kind == "reap":
                    if result["settled"]["hot"] or result["settled"]["workers"]:
                        raise RuntimeError("Expected all sessions cold and all workers stopped")
                    measure("reaped", 0)
                else:
                    measure("after_24s", count)
                if any(len(records) != 1 for records in model.requests.values()):
                    raise RuntimeError("Duplicate parallel request")
                driver.resume()
            elif kind == "probe":
                result["startup"] = driver.read("startup")
                time.sleep(10)
                measure("probe", 1)
                driver.resume()
                result["reaped"] = driver.read("reaped")
                time.sleep(5)
                measure("reaped", 0)
                driver.resume()
                driver.read("shutdown")
            else:
                result["cold"] = driver.read("cold")
                time.sleep(12.5)
                measure("cold", 0)
                driver.resume()
                result["settled"] = driver.read()
            if mode != "parallel" and model.requests:
                raise RuntimeError("Read-only profile unexpectedly sent prompts")
    return result


def run_portable(args: argparse.Namespace) -> int:
    packages = [args.portable.resolve()]
    if args.compare:
        packages.append(args.compare.resolve())
    builds = [manifest(p) for p in packages]
    for same_file in ("omp-app.exe", "pi_natives.win32-x64.node"):
        if len({b["sha256"][same_file] for b in builds}) > 1:
            raise ValueError(f"Different {same_file} binaries would invalidate the comparison")
    flags = ["build", "--release", "--locked", "--offline"]
    run_cargo([*flags, "-p", "omp-app", "--example", "portable_bench"], cwd=REPO_ROOT)
    if args.suite in ("cold", "conversation", "all"):
        run_cargo([*flags, "-p", "omp-supervisor", "--bin", "mtp_bench"], cwd=REPO_ROOT)
    target = Path(os.environ.get("CARGO_TARGET_DIR", REPO_ROOT / "target"))
    exe = (REPO_ROOT / target / "release/examples/portable_bench.exe").resolve()
    trials: list[dict] = []
    report = {
        "benchmark": "omp-bot-4.0-portable", "timestamp_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "packages": builds, "environment": collect_system_info(), "suite": args.suite, "trials": trials,
        "overall_passed": False,
    }

    def save() -> None:
        if args.report:
            args.report.parent.mkdir(parents=True, exist_ok=True)
            tmp = args.report.with_suffix(args.report.suffix + ".tmp")
            tmp.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
            tmp.replace(args.report)

    save()
    for suite, mode, repeats, counts in (
        ("math", "math", args.waves, [0]),
        ("conversation", "conversation", args.waves, [2]),
        ("interaction", "interaction", args.repeats, [0]),
        ("parallel", "parallel", args.waves, [1, 4, 10]),
        ("idle", "probe", 1, [0]),
        ("cold", "cold", 1, [0, 100, 1000]),
        ("reap", "reap", 1, [4]),
        ("recycle", "recycle", args.waves, [10]),
        ("fresh-path", "fresh-path", args.repeats, [0]),
        ("startup-probe", "startup-probe", args.repeats, [0]),
    ):
        if suite in ("math", "conversation", "reap", "recycle", "fresh-path", "startup-probe") and args.suite == "all":
            continue
        if args.suite not in (suite, "all"):
            continue
        for i in range(repeats):
            for count in counts:
                order = list(range(len(packages)))
                for idx in (order[::-1] if i % 2 else order):
                    print(f"[{mode} n={count} #{i + 1}] {packages[idx].name}", file=sys.stderr, flush=True)
                    if mode == "interaction":
                        data = interaction(exe, packages[idx], i)
                    elif mode == "recycle":
                        data = recycle(packages[idx], count)
                    elif mode in ("fresh-path", "startup-probe"):
                        data = fresh_path(exe, packages[idx], i, diagnose=mode == "startup-probe")
                    else:
                        data = memory_case(exe, packages[idx], mode, count, builds[idx]["worker"])
                    trials.append({"package": idx, "iteration": i, "mode": mode, **data})
                    save()
    report["overall_passed"] = True
    save()
    if args.report:
        print(f"[PASS] {len(trials)} isolated trials -> {args.report}")
    else:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0
