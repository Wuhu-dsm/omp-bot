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
import signal
import subprocess
import sys
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))

from gate_lib import BUN, candidate, cases, deps_checks, docs_checks, git, isolated_environment, macos, milestone, paths
from gate_lib import observations, omp_inventory, parity, impact, reuse, workers
from gate_lib.workers import bun_cases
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
    report = data['m3_0'] = parity.inspect(root, plan, sources)
    data['m5'] = milestone.models((specs / 'm5.md').read_text(encoding='utf-8'), plan, data['inventory']['ui']['m5'])
    if args.target == 'M3.0':
        data['review_plan'] = parity.review_plan(report)
    elif args.target == 'M5':
        data['review_plan'] = milestone.model_reviews(data['m5'])
    else:
        data['review_plan'] = m2 if args.target == 'm2' else m1
    data['case_scope'] = cases.scope(root, args.base, plan, args.cases, args.no_behavior,
                                     args.case_reason, development=args.mode == 'dev')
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
    if mode == 'dev':
        return 'dev-passed'
    return 'pr-passed' if mode == 'pr' else 'incomplete'


class Run:
    def __init__(self, root: Path, mode: str):
        self.start = time.monotonic()
        self.root = root
        run_id = time.strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:10]
        self.out = Path(os.environ.get('OMP_GATE_OUTPUT', root / 'out/gate')).resolve() / run_id
        self.out.mkdir(parents=True, mode=0o700)
        self.data = dict(run_id=run_id, mode=mode, result='failed', stages=[],
                         platform=platform.system(), machine=platform.machine(),
                         python=platform.python_version(), benchmark='deferred-T30')

    @contextmanager
    def stage(self, name: str):
        started = time.monotonic()
        row = {'name': name, 'result': 'failed'}
        self.data['stages'].append(row)
        print(f'[RUN] {name}', flush=True)
        try:
            yield
            row['result'] = 'passed'
        except Exception as exc:
            self.data.setdefault('failure', name)
            row['error'] = str(exc)[:2000]
            raise
        finally:
            row['seconds'] = round(time.monotonic() - started, 3)

    def invoke(self, cmd, env, timeout=120, log_name='run.log') -> str:
        # Capture failures while they happen, including output before a
        # timeout. Bun's script launcher can have several live test children.
        with (self.out / log_name).open('a+b') as log:
            offset = log.tell()
            with subprocess.Popen(cmd, env=env, cwd=self.root, start_new_session=True,
                                  stdout=log, stderr=subprocess.STDOUT) as child:
                try:
                    status = child.wait(timeout=timeout)
                except BaseException:
                    try:
                        os.killpg(child.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    raise
            if status:
                raise ValueError(f'{Path(cmd[0]).name} exited {status}. See {log_name} in this run')
            log.seek(offset)
            return log.read().decode('utf-8', errors='replace')

    def finish(self):
        self.data['seconds'] = round(time.monotonic() - self.start, 3)
        result = self.out / 'result.json'
        result.write_text(json.dumps(self.data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        if (self.data['result'] in ('dev-passed', 'pr-passed', 'incomplete') and
                not self.data.get('skip_bench') and not self.data['cache']['hit']):
            try:
                reuse.publish(self.out, self.data)
            except (OSError, ValueError) as exc:
                self.data['cache']['publish_error'] = str(exc)[:200]
                result.write_text(json.dumps(self.data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
                print('[WARN] receipt unavailable:', exc, flush=True)
        if self.data['result'] in ('static-only', 'incomplete') and not self.data.get('skip_bench'):
            (self.out / 'frozen.sha256').write_text(reuse.file_hash(result))
        print(f'[{self.data["result"]}] {result}', flush=True)


GROUP_TIMEOUT = 1350


def evidence(run, plan, phase, compared, actual, partial):
    run.data['cases'] = actual
    if partial:
        # Only claim the layers actually observed. Keep the static plan intact.
        subset = dict(phase, pairs=list(compared), bindings={
            key: {level: ref for level, ref in bindings.items() if ref in plan}
            for key, bindings in phase['bindings'].items()})
        parity.execution(subset, plan, actual, compared)
        phase.update(executed=subset['executed'], compared=compared)
    else:
        parity.execution(phase, plan, actual, compared)
    milestone.model_execution(run.data['m5'], actual, selected=plan if partial else None)


def run_pr(run, env, sdk, plan, args):
    data = run.data
    phase = data['m3_0']
    partial = not data['selection']['full']
    files = sorted({c.ref.partition('::')[0] for c in plan.values() if '.test.ts::' in c.ref})
    with run.stage('pinned SDK, Bun and Swift'):
        data['upstream'] = validate_dependencies(run.root, sdk)
        env['V5_SDK_ROOT'] = sdk
        data['environment'] = reuse.environment(run.root, sdk, env)
        data['bun'] = data['environment']['bun']
        require(data['bun'] == BUN, f'expected Bun {BUN}')
        data['swift'] = data['environment']['swift'].splitlines()[0]
    with run.stage('functional receipt'):
        identifier = reuse.key(data, sorted(plan), args.mode != 'dev')
        cache = data['cache'] = dict(key=identifier, hit=False, reason='forced' if args.fresh else 'not found')
        index = reuse.pointer(run.out.parent, identifier)
        # Serialize identical invocations through final publication, not unrelated candidates.
        import fcntl
        run.lock = index.with_suffix('.lock').open('a+')
        fcntl.flock(run.lock, fcntl.LOCK_EX)
        run.lock.seek(0)
        previous = run.lock.read().splitlines()
        executions = sum(line.endswith(' executed') for line in previous)
        cache['prior_attempts'] = len(previous) - executions
        run.lock.write(data['run_id'] + '\n')
        run.lock.flush()
        cached = None
        if not args.fresh and index.exists():
            try:
                cached = reuse.read(run.out.parent, identifier, plan, args.mode != 'dev')
                require(cached['upstream'] == data['upstream'], 'different upstream')
            except (ValueError, KeyError, TypeError, AttributeError, IndexError, OSError) as exc:
                cached = None
                cache['reason'] = str(exc)[:200]
        if not cached:
            index.unlink(missing_ok=True)
    package = None
    if args.mode == 'milestone' or 'package.journey.test.ts' in files:
        package = milestone.application(run, env, sdk, args.review, cached)
        if cached and 'package.journey.test.ts' in files and cached.get('bundle_sha256') != data['bundle_sha256']:
            cached = None
            cache['reason'] = 'different signed package'
            index.unlink(missing_ok=True)
    if cached:
        with run.stage('revalidate case evidence'):
            cache['reexecutions'] = max(0, executions - 1)
            cache.update(hit=True, source=cached['run_id'], reason='matched', avoided_cases=len(plan),
                         source_seconds=cached['seconds'])
            print(f"[REUSE] {cached['run_id']} ({len(plan)} cases)", flush=True)
            for key in ('bun_passed', 'assertions', 'python_passed', 'window_sha256', 'desktop_sha256'):
                if key in cached:
                    data[key] = cached[key]
            old = cached['m3_0']
            phase['registered_settings'] = old['registered_settings']
            evidence(run, plan, phase, old['compared'], {k: cached['cases'][k] for k in plan}, partial)
        return package
    cache['reexecutions'] = executions
    run.lock.write(data['run_id'] + ' executed\n')
    run.lock.flush()
    with run.stage('gate unit tests'):
        output = run.invoke([sys.executable, '-I', '-B', '-X', 'utf8', 'scripts/test_gate.py'], env)
        python_tests = [s[5:] for s in output.splitlines() if s.startswith('PASS test_gate.py::')]
        data['python_passed'] = len(python_tests)
    with run.stage('SDK settings registry'):
        catalog = (run.root / parity.DIRECTORY / 'catalog.md').read_text(encoding='utf-8')
        phase['registered_settings'] = omp_inventory.probe(catalog, Path(sdk), env)
    with run.stage('TypeScript'):
        run.invoke(['bun', '--no-env-file', 'run', 'check:types'], env)
    scratch = Path(env['TMPDIR'])
    test_env = dict(env, SWIFT_MODULECACHE_PATH=str(Path(env['XDG_CACHE_HOME']) / 'swift-modules'))
    if package:
        test_env['OMP_TEST_APPLICATION'] = str(package[0])
    if files:
        with run.stage('Swift offscreen fixture'):
            executables, hashes = workers.fixtures(run, test_env)
    with run.stage('Swift IPC and Bun functional tests'):
        nonce = uuid.uuid4().hex
        pairs = [k for k in phase['pairs'] if phase['bindings'][k]['L2.5'] in plan]
        if pairs:
            test_env.update(OMP_M30_RUN=data['run_id'], OMP_M30_NONCE=nonce)
        if files:
            tests, assertions = bun_cases(run, test_env, files if partial else None, timeout=GROUP_TIMEOUT)
        else:
            tests, assertions, data['workers'] = [], 0, []
        data.update(bun_passed=len(tests), assertions=assertions)
    with run.stage('case evidence'):
        if files:
            require(macos.fixture_digests(executables, scratch) == hashes, 'Swift fixture changed during run')
        if package:
            milestone.unchanged(run, package[0])
        actual = cases.verify(plan, tests + python_tests)
        compared = {}
        for row in data['workers']:
            folder = scratch / f"bun-{row['index']}" / 'pairs'
            names = {Path(name).name for name in row['suites']}
            group = [k for k in pairs if plan[phase['bindings'][k]['L2.5']].ref.partition('::')[0] in names]
            compared.update(observations.collect(folder, group, data['run_id'], nonce))
        require(set(compared) == set(pairs), 'missing selected paired evidence')
        evidence(run, plan, phase, compared, actual, partial)
    return package


def arguments(argv=None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    for mode, hint in (('fast', 'static checks only'), ('dev', 'development impact tests'),
                       ('pr', 'static, Python, TypeScript, Swift and Bun'),
                       ('milestone', 'macOS M1, M2, M3.0 or M5: PR, signed app and L3; exit 2 until reviewed')):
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
    targets.add_argument('--m5', action='store_const', dest='target', const='M5',
                         help='require M5.1–M5.5 and F15 evidence for --milestone')
    parser.add_argument('--review', type=Path, help='independent review.json for a previous milestone package')
    parser.add_argument('--since', help='development delta from an earlier local --fast run ID')
    parser.add_argument('--fresh', action='store_true', help='invalidate the matching functional receipt')
    args = parser.parse_args(argv)
    if args.since and args.mode != 'dev':
        parser.error('--since is restricted to --dev')
    if args.target in ('M3.0', 'M5') and args.mode != 'milestone':
        parser.error('--' + args.target.lower().replace('.', '-') + ' requires --milestone')
    if args.review and (args.mode != 'milestone' or args.skip_bench):
        parser.error('--review requires --milestone without --skip-bench')
    if args.skip_bench and args.mode != 'milestone':
        parser.error('--skip-bench applies only to --milestone')
    return args


def main() -> int:
    args = arguments()
    run = Run(ROOT, args.mode)
    sdk = os.environ.get('V5_SDK_ROOT', '')
    try:
        with tempfile.TemporaryDirectory(prefix='gate-', dir=run.out) as tmp:
            env = isolated_environment(Path(tmp))
            # Git and helper processes also run with the allowlist, before the first repository scan.
            os.environ.clear()
            os.environ.update(env)
            with run.stage('static'):
                snapshot = run.data.setdefault('snapshot', {}) if args.mode == 'fast' or args.since else None
                before = run.data['candidate'] = candidate(ROOT, snapshot)
                plan = fast(ROOT, args, run.data)
                print(f'{len(plan)} bindings. {run.data["inventory"]}', flush=True)
                phase = run.data['m3_0']
                print(f'M3.0: {phase["inventory"]["comparison"]}, {len(phase["pending"])} requirements '
                      f'with pending layers. {len(phase["pairs"])} paired tests bound.', flush=True)
                for warning in run.data['warnings']:
                    print('[WARN]', warning)
                delta = impact.changes(run, args, paths(ROOT))
            if args.mode != 'fast':
                selected = impact.coverage(args, run.data, milestone.functional(plan), *delta)
                package = run_pr(run, env, sdk, selected, args)
            if args.mode == 'milestone':
                milestone.product(run, env, package, plan, args.review)
                run.data['deferred'] = ['Windows', 'T30', *run.data['review_plan']['L4-ONLY']]
            with run.stage('same candidate'):
                if args.mode != 'fast':
                    require(run.data['upstream'] == validate_dependencies(ROOT, sdk) and
                            run.data['environment'] == reuse.environment(ROOT, sdk, env), 'dependencies changed during run')
                    if package:
                        milestone.unchanged(run, package[0])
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
        try:
            run.finish()
        finally:
            if hasattr(run, 'lock'):
                run.lock.close()


if __name__ == '__main__':
    raise SystemExit(main())
