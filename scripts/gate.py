#!/usr/bin/env python3
"""omp-bot 4.0 unified verification gate (--fast, --pr, --milestone)."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gate_lib.deps_checks import (  # noqa: F401
    ALLOWED_TOP_SCRIPTS,
    BANNED_NET_ASYNC_CRATES,
    BANNED_SQLITE_CRATES,
    BANNED_WEB_CRATES,
    CRATE_DIRS,
    WEBVIEW_MODULE,
    check_anti_bloat,
    check_native_and_deps,
    is_production_code,
    is_rust_test_file,
)
from gate_lib.docs_checks import (  # noqa: F401
    ALLOWED_APP_STATUSES,
    CORE_DOCS,
    FOUNDATION_APP_MODULES,
    LOCKED_OMP_SHA,
    PROTOTYPE_GATE_CLAUSE,
    PROTOTYPE_GATE_DOCS,
    VALID_PROTOTYPE_STATUSES,
    check_docs,
    check_fork_ledger,
    check_prototype_gate,
)
from gate_lib.rust_strip import (  # noqa: F401
    collapse_concats,
    strip_c_comments,
    strip_comments,
    strip_rust_cfg_test,
    strip_rust_code,
)

REPO_ROOT = Path(__file__).resolve().parent.parent
FAST_WARN_S = 5.0
PR_WARN_S = 60.0


class GateFailure(Exception):
    pass


def list_repo_files(root: Path) -> set[str]:
    out = subprocess.check_output(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd=root)
    return {p for p in out.decode().split('\0') if p and (root / p).is_file() and not (root / p).is_symlink()}


def check_ignored_tracked(root: Path) -> list[str]:
    out = subprocess.check_output(['git', 'ls-files', '-z', '-ci', '--exclude-standard'], cwd=root)
    return [f'{p}: ignored file is tracked (run git rm --cached)' for p in out.decode().split('\0') if p]


def find_vcvars64() -> Path | None:
    if sys.platform != 'win32' or shutil.which('cl.exe'):
        return None
    env_override = os.environ.get('VCVARS64')
    if env_override and Path(env_override).is_file():
        return Path(env_override)
    for pf_var in ('ProgramFiles(x86)', 'ProgramFiles'):
        base = os.environ.get(pf_var)
        if not base:
            continue
        vswhere = Path(base) / 'Microsoft Visual Studio/Installer/vswhere.exe'
        if not vswhere.is_file():
            continue
        proc = subprocess.run(
            [str(vswhere), '-latest', '-products', '*', '-property', 'installationPath'],
            capture_output=True, text=True, check=False,
        )
        if proc.stdout.strip():
            cand = Path(proc.stdout.strip()) / 'VC/Auxiliary/Build/vcvars64.bat'
            if cand.is_file():
                return cand
    for fallback in (
        Path(r'C:\Program Files\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'),
        Path(r'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'),
        Path(r'D:\VSBuildTools\BuildTools\VC\Auxiliary\Build\vcvars64.bat'),
    ):
        if fallback.is_file():
            return fallback
    return None


def run_cargo(args: list[str], cwd: Path) -> None:
    vcvars = find_vcvars64()
    if vcvars is not None:
        cmd = f'call "{vcvars}" >nul && {subprocess.list2cmdline(["cargo", *args])}'
        proc = subprocess.run(cmd, cwd=cwd, shell=True, check=False)
    else:
        proc = subprocess.run(['cargo', *args], cwd=cwd, check=False)
    if proc.returncode != 0:
        raise GateFailure(f'cargo {" ".join(args)} failed (exit {proc.returncode})')


def run_fast(root: Path) -> list[str]:
    t0 = time.monotonic()
    files = list_repo_files(root)
    bloat_errors, warnings = check_anti_bloat(root, files)
    errors = [
        *check_ignored_tracked(root),
        *check_native_and_deps(root, files),
        *bloat_errors,
        *check_docs(root, files),
        *check_fork_ledger(root, files),
        *check_prototype_gate(root, files),
    ]
    for w in warnings:
        print(f'[WARN] {w}')
    if errors:
        raise GateFailure('\n'.join(errors))
    elapsed = time.monotonic() - t0
    print(f'[PASS] --fast ({len(files)} files checked in {elapsed:.2f}s)')
    if elapsed > FAST_WARN_S:
        print(f'[WARN] --fast exceeded {FAST_WARN_S:.1f}s guideline ({elapsed:.2f}s)', file=sys.stderr)
    return warnings


def run_pr(root: Path) -> None:
    run_fast(root)
    t0 = time.monotonic()
    unit = subprocess.run(
        [sys.executable, '-X', 'utf8', '-m', 'unittest', 'discover', '-s', 'scripts', '-p', 'test_*.py'],
        cwd=root, check=False,
    )
    if unit.returncode != 0:
        raise GateFailure(f'script unit tests failed (exit {unit.returncode})')
    bun_bin = shutil.which('bun') or 'bun'
    for pkg_dir in ('runtime/omp-compat', 'runtime/omp-worker'):
        pkg_path = root / pkg_dir
        if (pkg_path / 'package.json').is_file():
            for script_name, cmd in (
                ('check:types', [bun_bin, 'run', 'check:types']),
                ('test', [bun_bin, 'test']),
            ):
                proc = subprocess.run(cmd, cwd=pkg_path, check=False)
                if proc.returncode != 0:
                    raise GateFailure(f'{pkg_dir} {script_name} failed (exit {proc.returncode})')
    run_cargo(['test', '--locked', '--offline', '--manifest-path', 'Cargo.toml', '--', '--skip', 'l3_'], cwd=root)
    elapsed = time.monotonic() - t0
    print(f'[PASS] --pr completed in {elapsed:.2f}s')
    if elapsed > PR_WARN_S:
        print(f'[WARN] --pr exceeded {PR_WARN_S:.1f}s guideline ({elapsed:.2f}s)', file=sys.stderr)


def run_milestone(root: Path, *, require_l3: bool, skip_bench: bool = False) -> None:
    run_pr(root)
    files = list_repo_files(root)
    l3_count = sum(
        len(re.findall(r'\bfn\s+l3_[A-Za-z0-9_]+\s*\(', (root / p).read_text(encoding='utf-8-sig')))
        for p in files if p.startswith('crates/') and p.endswith('.rs')
    )
    if l3_count == 0:
        if require_l3:
            raise GateFailure('L3 smoke tests required but 0 `fn l3_*` found')
        print('[INFO] L3 smoke pending L3 wiring (0 `fn l3_*` found)')
    else:
        run_cargo(['test', '--locked', '--offline', '--manifest-path', 'Cargo.toml', '--', 'l3_'], cwd=root)
        print(f'[PASS] --milestone L3 smoke ({l3_count} test(s))')
    if skip_bench:
        print('[INFO] --skip-bench set; skipping scripts/bench_4_0.py')
        return
    bench = subprocess.run([sys.executable, '-X', 'utf8', 'scripts/bench_4_0.py'], cwd=root, check=False)
    if bench.returncode != 0:
        raise GateFailure(f'scripts/bench_4_0.py failed (exit {bench.returncode})')
    print('[PASS] --milestone isolated 4.0 benchmark (scripts/bench_4_0.py)')


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--fast', action='store_true', help='Static invariants, boundaries, submodule, prototype gate, links')
    mode.add_argument('--pr', action='store_true', help='Fast + test_gate.py + runtime typechecks & bun tests + cargo test (skip l3_)')
    mode.add_argument('--milestone', action='store_true', help='PR + capped l3_ smoke tests + bench_4_0.py')
    parser.add_argument('--require-l3', action='store_true', help='Fail --milestone if 0 l3_ tests exist')
    parser.add_argument('--skip-bench', action='store_true', help='Skip scripts/bench_4_0.py during --milestone for fast L3 reruns')
    args = parser.parse_args()
    try:
        if args.fast:
            run_fast(REPO_ROOT)
        elif args.pr:
            run_pr(REPO_ROOT)
        else:
            run_milestone(REPO_ROOT, require_l3=args.require_l3, skip_bench=args.skip_bench)
    except GateFailure as exc:
        print(f'[FAIL]\n{exc}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
