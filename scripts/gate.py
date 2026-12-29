"""Validate a single dev5.0 candidate. This command never installs dependencies or runs benchmarks."""
from __future__ import annotations

import argparse
from collections import Counter
from contextlib import contextmanager
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))

from gate_lib import BUN, candidate, cases, deps_checks, docs_checks, git, isolated_environment, macos, milestone, paths
from gate_lib import observations, omp_inventory, parity
from gate_lib.deps_checks import require


def fast(root: Path, args: argparse.Namespace, data: dict):
    files = paths(root)
    macos.swift_sources(root, files)
    data['upstream'] = deps_checks.upstream(root)
    deps_checks.workspaces(root)
    warnings = []
    sources = {}
    for path in sorted(files):
        source = (root / path).read_text(encoding='utf-8') if deps_checks.is_production_code(path) else ''
        if source:
            sources[path] = source
        warnings.extend(deps_checks.repository_rules(path, source))
    data['warnings'] = warnings
    data['inventory'] = docs_checks.check(root, files)
    plan = cases.plan(root, files)
    data['bindings'] = dict(Counter(c.layer for c in plan.values()))
    specs = root / 'docs/manual-acceptance'
    m1 = milestone.mapping((specs / 'm1.md').read_text(encoding='utf-8'), plan)
    m2 = milestone.conversation((specs / 'm2.md').read_text(encoding='utf-8'), plan)
    data['target'] = args.target
    data['review_plan'] = m2 if args.target == 'm2' else m1
    report = data['m3_0'] = parity.inspect(root, plan, sources)
    if args.target == 'M3.0':
        data['review_plan'] = parity.review_plan(report)
    data['case_scope'] = cases.scope(root, args.base, plan, args.cases, args.no_behavior, args.case_reason)
    before = data['case_scope']['base']
    require(not git(root, 'diff', '--name-only', before, '--', 'ui-reference/') and
            not git(root, 'ls-files', '--others', '--exclude-standard', '--', 'ui-reference/'),
            'prototype originals are read-only')
    subprocess.run(['git', 'diff', '--check', before, '--'], cwd=root, check=True)
    return plan


def validate_dependencies(root: Path, sdk: str):
    for name in ('bun', 'swiftc'):
        require(shutil.which(name), f'{name} not found. See docs/testing.md')
    require(sdk and Path(sdk).is_absolute(), 'set V5_SDK_ROOT to the absolute prepared SDK export')
    manifest = deps_checks.load(root / 'runtime/v5/package.json')
    for name in ('typescript', 'zod', '@types/bun', '@omp-bot/omp-adapter'):
        path = root / 'runtime/v5/node_modules' / name
        require((path / 'package.json').is_file(), f'missing {name}. Prepare pinned dependencies first')
        if name == deps_checks.ADAPTER:
            require(path.resolve() == root / deps_checks.ADAPTER_DIR, 'wrong adapter workspace')
        else:
            actual = deps_checks.load(path / 'package.json')
            expected = {**manifest['dependencies'], **manifest['devDependencies']}[name]
            require(actual['name'] == name and actual['version'] == expected, f'wrong installed version: {name}')
    return deps_checks.upstream(root, Path(sdk))


def result_scope(mode: str, before: dict, after: dict, *, verified=False) -> str:
    require(before == after, 'candidate changed during verification')
    if mode == 'fast':
        return 'static-only'
    require(verified, 'missing functional evidence')
    return 'pr-passed' if mode == 'pr' else 'incomplete'


class Run:
    def __init__(self, root: Path, mode: str):
        self.root = root
        run_id = time.strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:10]
        self.out = Path(os.environ.get('OMP_GATE_OUTPUT', root / 'out/gate')).resolve() / run_id
        self.out.mkdir(parents=True, mode=0o700)
        self.data = dict(run_id=run_id, mode=mode, result='failed', stages=[],
                         platform=platform.system(), machine=platform.machine(),
                         python=platform.python_version(), benchmark='deferred-T30')

    @contextmanager
    def stage(self, name: str):
        row = {'name': name, 'result': 'failed'}
        self.data['stages'].append(row)
        print(f'[RUN] {name}', flush=True)
        try:
            yield
            row['result'] = 'passed'
        except Exception:
            self.data.setdefault('failure', name)
            raise

    def invoke(self, cmd: list[str], env: dict[str, str], timeout: int = 120) -> str:
        result = subprocess.run(cmd, env=env, cwd=self.root, encoding='utf-8', errors='replace',
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout)
        with (self.out / 'run.log').open('a', encoding='utf-8') as log:
            log.write(result.stdout)
        if result.returncode != 0:
            raise ValueError(f'{Path(cmd[0]).name} exited {result.returncode}. See run.log in this run')
        return result.stdout

    def finish(self):
        result = self.out / 'result.json'
        result.write_text(json.dumps(self.data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print(f'[{self.data["result"]}] {result}', flush=True)


def run_pr(run: Run, env: dict[str, str], sdk: str, plan: dict):
    with run.stage('gate unit tests'):
        output = run.invoke([sys.executable, '-I', '-B', '-X', 'utf8', 'scripts/test_gate.py'], env)
        python_tests = [s[5:] for s in output.splitlines() if s.startswith('PASS test_gate.py::')]
        run.data['python_passed'] = len(python_tests)
    with run.stage('pinned SDK, Bun and Swift'):
        run.data['upstream'] = validate_dependencies(run.root, sdk)
        env['V5_SDK_ROOT'] = sdk
        run.data['bun'] = run.invoke(['bun', '--no-env-file', '--version'], env).strip()
        require(run.data['bun'] == BUN, f'expected Bun {BUN}')
        run.data['swift'] = run.invoke(['swiftc', '--version'], env).splitlines()[0]
    with run.stage('SDK settings registry'):
        catalog = (run.root / parity.DIRECTORY / 'catalog.md').read_text(encoding='utf-8')
        run.data['m3_0']['registered_settings'] = omp_inventory.probe(catalog, Path(sdk), env)
    with run.stage('TypeScript'):
        run.invoke(['bun', '--no-env-file', 'run', 'check:types'], env)
    with run.stage('Swift IPC and Bun functional tests'):
        env['SWIFT_MODULECACHE_PATH'] = str(Path(env['XDG_CACHE_HOME']) / 'swift-modules')
        phase = run.data['m3_0']
        directory = Path(env['TMPDIR']) / 'm3.0'
        test_env = env.copy()
        nonce = uuid.uuid4().hex
        if phase['pairs']:
            directory.mkdir(mode=0o700)
            test_env.update(OMP_M30_DIR=str(directory), OMP_M30_RUN=run.data['run_id'], OMP_M30_NONCE=nonce)
        report = run.out / 'bun.xml'
        run.invoke(['bun', '--no-env-file', 'run', 'test', '--parallel=3', '--reporter=junit',
                    f'--reporter-outfile={report}'], test_env, timeout=900)
        tests, assertions = cases.bun_results(report)
        run.data.update(bun_passed=len(tests), assertions=assertions)
    with run.stage('case evidence'):
        run.data['cases'] = cases.verify(plan, tests + python_tests)
        compared = observations.collect(directory, phase['pairs'], run.data['run_id'], nonce) if phase['pairs'] else {}
        parity.execution(phase, plan, run.data['cases'], compared)
        require(run.data['upstream'] == validate_dependencies(run.root, sdk), 'SDK changed during run')


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    for mode, hint in (('fast', 'static checks only'), ('pr', 'static, Python, TypeScript, Swift and Bun'),
                       ('milestone', 'macOS M1, M2 or M3.0: PR, signed app and L3; exit 2 until reviewed')):
        modes.add_argument('--' + mode, action='store_const', const=mode, dest='mode', help=hint)
    parser.add_argument('--base', default='HEAD', help='commit recorded at task start')
    parser.add_argument('--cases', default='', help='comma-separated IDs of reused executable cases')
    parser.add_argument('--no-behavior', default='', metavar='REASON', help='explain a non-behavior change')
    parser.add_argument('--case-reason', default='', metavar='REASON', help='explain retired tests or layers')
    parser.add_argument('--skip-bench', action='store_true', help='record an explicitly partial milestone')
    targets = parser.add_mutually_exclusive_group()
    targets.add_argument('--target', choices=['m1', 'm2'], default='m1', help='select the macOS review plan')
    targets.add_argument('--m3-0', action='store_const', dest='target', const='M3.0',
                         help='require M3.0 evidence for --milestone')
    parser.add_argument('--review', type=Path, help='independent review.json for a previous milestone package')
    args = parser.parse_args()
    if args.target == 'M3.0' and args.mode != 'milestone':
        parser.error('--m3-0 requires --milestone')
    if args.review and (args.mode != 'milestone' or args.skip_bench):
        parser.error('--review requires --milestone without --skip-bench')
    if args.skip_bench and args.mode != 'milestone':
        parser.error('--skip-bench applies only to --milestone')
    run = Run(ROOT, args.mode)
    sdk = os.environ.get('V5_SDK_ROOT', '')
    try:
        with tempfile.TemporaryDirectory(prefix='gate-', dir=run.out) as tmp:
            env = isolated_environment(Path(tmp))
            # Git and helper processes also run with the allowlist, before the first repository scan.
            os.environ.clear()
            os.environ.update(env)
            with run.stage('static'):
                before = run.data['candidate'] = candidate(ROOT)
                plan = fast(ROOT, args, run.data)
                print(f'{len(plan)} bindings. {run.data["inventory"]}', flush=True)
                phase = run.data['m3_0']
                print(f'M3.0: {phase["inventory"]["comparison"]}, {len(phase["pending"])} requirements '
                      f'with pending layers. {len(phase["pairs"])} paired tests bound.', flush=True)
                for warning in run.data['warnings']:
                    print('[WARN]', warning)
            if args.mode != 'fast':
                run_pr(run, env, sdk, milestone.functional(plan))
            if args.mode == 'milestone':
                milestone.product(run, env, sdk, plan, args.review)
                run.data['deferred'] = ['Windows', 'T30', *run.data['review_plan']['L4-ONLY']]
                require(run.data['upstream'] == validate_dependencies(ROOT, sdk), 'SDK changed during build')
            with run.stage('same candidate'):
                scope = result_scope(args.mode, before, candidate(ROOT), verified=bool(run.data.get('cases')))
                if args.review and run.data.get('review'):
                    scope = f'macos-{args.target.lower()}-engineering-passed'
        run.data['result'] = scope
        if scope == 'incomplete':
            run.data['pending'] = ['macOS L3.5a', 'macOS L3.5b']
            run.data['skip_bench'] = args.skip_bench
            print(f'{args.target.upper()} application ready for independent review. No benchmark started.')
            return 2
        return 0
    except (OSError, ValueError, KeyError, TypeError, IndexError, SyntaxError, subprocess.SubprocessError) as exc:
        run.data['error'] = str(exc)[:480]
        print(f'[FAIL] {run.data.get("failure", "setup")}: {run.data["error"]}', file=sys.stderr, flush=True)
        return 1
    finally:
        run.finish()


if __name__ == '__main__':
    raise SystemExit(main())
