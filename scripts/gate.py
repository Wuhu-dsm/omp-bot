#!/usr/bin/env python3
"""omp-bot 4.0 unified verification gate (--fast, --pr, --milestone)."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gate_lib import candidate, cases, isolated_environment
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


def cargo_command(args: list[str]) -> str | list[str]:
    vcvars = find_vcvars64()
    cmd = ['cargo', *args]
    return f'call "{vcvars}" >nul && {subprocess.list2cmdline(cmd)}' if vcvars else cmd


def run_cargo(args: list[str], cwd: Path, env: dict[str, str] | None = None, *, capture: bool = False) -> str:
    command = cargo_command(args)
    proc = subprocess.run(command, cwd=cwd, shell=isinstance(command, str), env=env, check=False,
                          stdout=subprocess.PIPE if capture else None, text=True, encoding='utf-8', errors='replace')
    if proc.returncode != 0:
        if proc.stdout:
            print(proc.stdout, file=sys.stderr)
        raise GateFailure(f'cargo {" ".join(args)} failed (exit {proc.returncode})')
    return proc.stdout or ''


def run_fast(root: Path, args: argparse.Namespace, emit=print):
    t0 = time.monotonic()
    files = list_repo_files(root)
    specs = {}
    bloat_errors, warnings = check_anti_bloat(root, files)
    errors = [
        *check_ignored_tracked(root),
        *check_native_and_deps(root, files),
        *bloat_errors,
        *check_docs(root, files, specs),
        *check_fork_ledger(root, files),
        *check_prototype_gate(root, files),
    ]
    for w in warnings:
        emit(f'[WARN] {w}')
    if errors:
        raise GateFailure('\n'.join(errors))
    scope = cases.check_scope(root, args.base, specs, args.cases, args.no_behavior, args.case_reason)
    plan = cases.bind(root, files, specs)
    emit(f'[INFO] {len(plan)} automated Cases, {sum(map(len, plan.values()))} bindings')
    elapsed = time.monotonic() - t0
    emit(f'[INFO] {len(files)} files checked in {elapsed:.2f}s')
    if elapsed > FAST_WARN_S:
        emit(f'[WARN] --fast exceeded {FAST_WARN_S:.1f}s guideline ({elapsed:.2f}s)')
    return warnings, scope, plan


L25 = 'm1_fullstack::l25_m1_fullstack_journey'
L25_M2 = 'm2_fullstack::l25_m2_conversation'
L25_REQUIRED = (L25, L25_M2, 'm2_fullstack::l25_m2_configured_steering')
L3 = ('l3_worker_handshake_and_render_blocks', 'l3_multi_worktree_isolation_and_lsp_cap',
      'l3_hot_cold_mtp_dispose_and_rehydrate')
CHECKPOINTS = list(cases.M1_POINTS)


def require_tests(output: str, expected: tuple[str, ...]) -> list[str]:
    passed = re.findall(r'^test (\S+) \.\.\. ok$', output, re.M)
    missing = [name for name in expected if passed.count(name) != 1]
    if missing:
        raise GateFailure('expected exactly one successful execution of ' + ', '.join(missing))
    return passed


def result_scope(mode: str, before: dict, after: dict, points: list[str], benchmark: str) -> str:
    if before != after or before.get('kind') != 'source':
        raise GateFailure('candidate changed during verification')
    if mode != 'fast' and points != CHECKPOINTS:
        raise GateFailure(f'L2.5 checkpoint mismatch: {points!r}, expected {CHECKPOINTS!r}')
    if mode == 'milestone' and benchmark != 'passed':
        if benchmark == 'skipped':
            return 'partial'
        raise GateFailure('A-D benchmark did not pass')
    return 'passed'


def record_benchmark(output: str, data: dict):
    # Cargo can print build progress before the benchmark's JSON report.
    start = re.search(r'(?m)^\{\s*"benchmark"\s*:\s*"omp-bot-4\.0"', output)
    if not start:
        raise GateFailure('missing A-D benchmark report')
    report, _ = json.JSONDecoder().raw_decode(output[start.start():])
    cases = report.get('workloads')
    if not isinstance(cases, dict) or not all(isinstance(v, dict) for v in cases.values()):
        raise GateFailure('invalid benchmark workloads')
    required = {'A_multi_repo_worktree', 'B_hot_cold_recycle', 'C_global_lsp_cap', 'D_sqlite_mtp_switch'}
    data['workloads'] = {k: v.get('passed') is True for k, v in cases.items()}
    data['drift'] = cases.get('B_hot_cold_recycle', {}).get('r5_to_r20_quiescent_drift')
    failed = {k for k, ok in data['workloads'].items() if not ok} | (required - cases.keys())
    if failed or report.get('overall_passed') is not True:
        raise GateFailure('benchmark failed or incomplete: ' + ', '.join(sorted(failed)))


class Run:
    def __init__(self, root: Path, mode: str, skip_bench: bool):
        self.root = root
        run_id = time.strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:10]
        target = Path(os.environ.get('CARGO_TARGET_DIR', root / 'target'))
        self.out = Path(os.environ.get('OMP_GATE_OUTPUT', target / 'gate')) / run_id
        self.out.mkdir(parents=True)
        self.log = self.out / 'run.log'
        self.data = dict(run_id=run_id, mode=mode, result='failed', stages=[], checkpoints=[],
                         benchmark=('skipped' if skip_bench else 'not_run') if mode == 'milestone' else 'not_requested',
                         log=str(self.log.resolve()))

    def write(self, line: str):
        print(line, flush=True)
        with self.log.open('a', encoding='utf-8') as stream:
            print(line, file=stream)

    @contextmanager
    def stage(self, name: str):
        self.write(f'[START] {name}')
        started = time.monotonic()
        stage = {'name': name, 'result': 'failed'}
        self.data['stages'].append(stage)
        try:
            yield
            stage['result'] = 'passed'
        finally:
            stage['seconds'] = round(time.monotonic() - started, 2)
            self.write(f'[{stage["result"].upper()}] {name} ({stage["seconds"]:.2f}s)')

    def command(self, cmd, cwd: Path, env: dict[str, str]) -> str:
        # Keep live output during cold builds and a private log for this run only.
        lines = []
        with self.log.open('a', encoding='utf-8') as log, subprocess.Popen(
            cmd, cwd=cwd, shell=isinstance(cmd, str), env=env, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace',
        ) as child:
            for line in child.stdout:
                line = re.sub(r'(?i)(bearer\s+|(?:api[_-]?key|token|secret|password)\s*[:=]\s*)\S+', r'\1[redacted]', line)
                print(line, end='', flush=True)
                log.write(line)
                lines.append(line)
        output = ''.join(lines)
        if self.data['stages'][-1]['name'] == 'benchmark' and (not child.returncode or '"benchmark"' in output):
            record_benchmark(output, self.data)
        if child.returncode:
            first = next((s.strip() for s in lines if re.search(
                r'^(?:error[:\[]|FAIL[: ]|ERROR:|AssertionError|.* \.\.\. FAILED|\(fail\)|thread .*panicked)', s, re.I)), '')
            raise GateFailure(f'exit {child.returncode} {first[:320]}')
        return output

    def finish(self):
        dest = self.out / 'summary.json'
        dest.write_text(json.dumps(self.data, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
        points = ','.join(self.data['checkpoints']) or '-'
        self.write(f'[{self.data["result"].upper()}] --{self.data["mode"]} checkpoints={points} '
                   f'benchmark={self.data["benchmark"]} {dest.resolve()}')


def run_pr(run: Run, env: dict[str, str]):
    t0 = time.monotonic()
    with run.stage('script tests'):
        output = run.command([sys.executable, '-X', 'utf8', '-m', 'unittest', 'discover', '-v',
                              '-s', 'scripts', '-p', 'test_*.py'], run.root, env)
        run.data['python_tests'] = ['test_gate.py::' + name for name in
            re.findall(r'^(\w+) \(test_gate\.[^)]*\) \.\.\. ok$', output, re.M)]
    assertions = Path(env['TEMP']) / 'case-assertions'
    assertions.mkdir()
    env = dict(env, OMP_CASE_DIR=str(assertions))
    bun = shutil.which('bun') or 'bun'
    run.data['bun_tests'] = []
    for package in ('omp-compat', 'omp-worker'):
        cwd = run.root / 'runtime' / package
        with run.stage(f'{package} check:types'):
            run.command([bun, '--no-env-file', 'run', 'check:types'], cwd, env)
        with run.stage(f'{package} test'):
            report = Path(env['TEMP']) / f'{package}.xml'
            run.command([bun, '--no-env-file', 'test', '--reporter=junit', f'--reporter-outfile={report}'], cwd, env)
            run.data['bun_tests'].extend(cases.bun_passes(report))
    with run.stage('Rust L1/L2/L2.5'):
        checkpoint_file = Path(env['TEMP']) / 'l25-m1.checkpoints'
        if checkpoint_file.exists():
            raise GateFailure('unexpected previous checkpoint file in fresh profile')
        try:
            output = run.command(cargo_command(['test', '--locked', '--offline', '--', '--skip', 'l3_']),
                                 run.root, dict(env, OMP_TEST_CHECKPOINTS='1'))
        finally:
            if checkpoint_file.is_file():
                run.data['checkpoints'] = checkpoint_file.read_text(encoding='utf-8').splitlines()
        run.data['rust_tests'] = require_tests(output, L25_REQUIRED)
        run.data['assertions'] = sorted(p.name for p in assertions.iterdir() if p.is_file())
        if run.data['checkpoints'] != CHECKPOINTS:
            raise GateFailure(f'missing or out-of-order L2.5 checkpoints: {run.data["checkpoints"]!r}')
    elapsed = time.monotonic() - t0
    run.write(f'[INFO] PR test stages completed in {elapsed:.2f}s')
    if elapsed > PR_WARN_S:
        run.write(f'[WARN] --pr exceeded {PR_WARN_S:.1f}s guideline ({elapsed:.2f}s)')


def run_milestone(run: Run, env: dict[str, str]):
    with run.stage('L3'):
        output = run.command(cargo_command(['test', '--locked', '--offline', '--', 'l3_']), run.root, env)
        run.data['l3'] = require_tests(output, L3)
    if run.data['benchmark'] == 'skipped':
        run.write('[SKIP] A-D benchmark. This run only covers PR and L3.')
        return
    with run.stage('benchmark'):
        run.data['benchmark'] = 'failed'
        run.command([sys.executable, '-X', 'utf8', '-u', 'scripts/bench_4_0.py'], run.root, env)
        run.data['benchmark'] = 'passed'


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    for name, help_text in [('fast', 'Static invariants'), ('pr', 'Fast + Python, Bun and Rust L1/L2/L2.5'),
                            ('milestone', 'PR + all three L3 smokes + A-D benchmark')]:
        modes.add_argument('--' + name, action='store_const', const=name, dest='mode', help=help_text)
    parser.add_argument('--require-l3', action='store_true', help=argparse.SUPPRESS)  # legacy, always required
    parser.add_argument('--skip-bench', action='store_true', help='Partial milestone verification (PR + L3 only)')
    parser.add_argument('--base', default='HEAD', help='Compare with the commit recorded at task start')
    parser.add_argument('--cases', default='', help='Existing Case IDs exercised by this change, comma separated')
    parser.add_argument('--no-behavior', default='', metavar='REASON', help='Explain a behavior-preserving change')
    parser.add_argument('--case-reason', default='', metavar='REASON', help='Explain removed Cases or layers')
    args = parser.parse_args()
    if args.mode != 'milestone' and (args.skip_bench or args.require_l3):
        parser.error('--skip-bench and --require-l3 apply only to --milestone')
    run = Run(REPO_ROOT, args.mode, args.skip_bench)
    try:
        with run.stage('fast'):
            run.data['candidate'] = candidate(run.root)
            run.data['warnings'], run.data['case_scope'], plan = run_fast(run.root, args, run.write)
        if args.mode != 'fast':
            with tempfile.TemporaryDirectory(prefix='omp-gate-', dir=run.out) as tmp:
                env = isolated_environment(Path(tmp))
                # Keep concurrent headless rendering from starving the timed Worker checks.
                env.setdefault('RUST_TEST_THREADS', '4')
                run.data['rust_test_threads'] = env['RUST_TEST_THREADS']
                run_pr(run, env)
                if args.mode == 'milestone':
                    run_milestone(run, env)
                with run.stage('Case assertions'):
                    tests = (run.data['rust_tests'] + run.data['bun_tests'] + run.data['python_tests']
                             + run.data.get('l3', []))
                    results = cases.verify(plan, tests, run.data['assertions'], args.mode == 'milestone')
        run.data['result'] = result_scope(args.mode, run.data['candidate'], candidate(run.root),
                                          run.data['checkpoints'], run.data['benchmark'])
        if args.mode != 'fast':
            run.data['cases'] = results
    except (GateFailure, OSError, ValueError, subprocess.SubprocessError) as exc:
        stages = run.data['stages']
        run.data['failure'] = next((s['name'] for s in stages if s['result'] == 'failed'), 'finalize')
        run.data['error'] = str(exc)[:480]
        last = next((s['name'] for s in reversed(stages) if s['result'] == 'passed'), '-')
        run.write(f'[FAIL] {run.data["failure"]} after {last}: {exc}')
        return 1
    finally:
        run.finish()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
