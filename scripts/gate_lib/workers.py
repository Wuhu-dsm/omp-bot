"""Run independent Bun files with private writable profiles and immutable Swift fixtures."""
from __future__ import annotations

from collections import Counter, defaultdict
import hashlib
import json
import math
import os
from pathlib import Path
import re
from statistics import median
import subprocess
import tempfile
import time
from xml.etree import ElementTree

from . import BUN, cases, isolated_environment, macos, reuse, shard_count, swift_build
from .deps_checks import require


def _local(path):
    info = path.lstat()
    require(path.is_file() and path.resolve() == path and info.st_nlink == 1 and
            info.st_uid == os.getuid() and not info.st_mode & 0o022, 'untrusted fixture cache')
    return path


def _fixture_cache(run):
    name = '.swift-fixtures' if run.data['mode'] == 'dev' else '.swift-fixtures-cold'
    return run.out.parent / name


def _restore(run, scratch, key):
    root = run.out.parent
    artifact = _local(_fixture_cache(run))
    require(artifact.stat().st_mode & 0o777 == 0o400, 'writable fixture cache')
    development = run.data['mode'] == 'dev'
    with artifact.open('rb') as src:
        if development:
            identifier = src.read(64).decode('ascii')
            receipt = json.loads(_local(reuse.pointer(root, identifier)).read_bytes())
            source, seal = receipt['source'], receipt['hashes']['result.json']
        else:
            header = json.loads(src.readline(256))
            source, seal = header['source'], header['result_sha256']
        require(Path(source).name == source and source not in ('', '..'), 'bad fixture source')
        raw = _local(root / source / 'result.json').read_bytes()
        require(hashlib.sha256(raw).hexdigest() == seal, 'changed fixture result')
        data = json.loads(raw)
        record = data['swift_fixtures']
        if development:
            require(data['cache']['key'] == identifier and data['mode'] == 'dev' and
                    data['result'] == 'dev-passed', 'different development fixture inputs')
        else:
            status = {'focus': 'diagnostic-only', 'pr': 'pr-passed', 'milestone': 'incomplete'}
            require(data['result'] == status[data['mode']] and not data.get('skip_bench') and
                    data['stages'] and data['stages'][-1]['name'] == 'same candidate' and
                    all(stage['result'] == 'passed' for stage in data['stages']), 'unverified cold build')
        require(data['run_id'] == source and record['key'] == key and record['hit'] is False,
                'different fixture inputs')
        sizes = record['sizes']
        require(all(type(sizes[k]) is int and sizes[k] > 0 for k in ('window', 'desktop')) and
                sizes['window'] + sizes['desktop'] + src.tell() == os.fstat(src.fileno()).st_size,
                'bad fixture lengths')
        directory = Path(tempfile.mkdtemp(prefix='omp-swift-', dir=scratch))
        copies = {name: directory / name for name in ('window', 'desktop')}
        for name, path in copies.items():
            path.write_bytes(src.read(sizes[name]))
            path.chmod(0o500)
        require(not src.read(1), 'extra fixture bytes')
    hashes = macos.fixture_digests(copies, scratch)
    require(all(digest == data[name + '_sha256'] for name, digest in hashes.items()), 'changed Swift fixture')
    return copies, hashes, source


def publish_fixtures(run):
    if not hasattr(run, 'fixture_bytes'):
        return
    with tempfile.TemporaryDirectory(dir=run.out) as tmp:
        staged = Path(tmp) / 'swift'
        with staged.open('xb') as dest:
            if run.data['mode'] == 'dev':
                dest.write(run.data['cache']['key'].encode('ascii'))
            else:
                record = dict(source=run.out.name, result_sha256=reuse.file_hash(run.out / 'result.json'))
                dest.write((json.dumps(record) + '\n').encode('ascii'))
            dest.writelines(run.fixture_bytes)
        staged.chmod(0o400)
        os.replace(staged, _fixture_cache(run))


def _compile(run, env):
    output = run.invoke(['bun', '--no-env-file', '--no-install', '-e',
                         'import {compileShell, shellBinary} from "./runtime/v5/tests/shell.ts"; '
                         'import {compileDesktop, desktopBinary} from "./runtime/v5/tests/desktop.ts"; '
                         'await compileShell(); await compileDesktop(); '
                         'console.log(JSON.stringify({window: shellBinary, desktop: desktopBinary}))'],
                        env, timeout=380, log_name='swift-fixtures.log')
    paths = {name: Path(path) for name, path in json.loads(output.splitlines()[-1]).items()}
    return paths, macos.fixture_digests(paths, Path(env['TMPDIR']))


def _prepare(run, env, fresh):
    run.fixture_input_key = swift_build.key(run)
    record = run.data['swift_fixtures'] = dict(key=run.fixture_input_key, hit=False)
    if not fresh:
        try:
            paths, hashes, source = _restore(run, Path(env['TMPDIR']), record['key'])
            record.update(hit=True, source=source)
            print(f'[REUSE] Swift fixtures from {source}', flush=True)
            return paths, hashes
        except (OSError, ValueError, TypeError, KeyError) as exc:
            record['reason'] = str(exc)[:200]
    if run.data['mode'] == 'dev':
        with swift_build.environment(run, env, swift_build.key(run, library_only=True), fresh=fresh) as build_env:
            paths, hashes = _compile(run, build_env)
    else:
        paths, hashes = _compile(run, env)
    record['sizes'] = {name: path.stat().st_size for name, path in paths.items()}
    run.fixture_bytes = [paths[name].read_bytes() for name in ('window', 'desktop')]
    return paths, hashes


def fixtures(run, env, *, fresh=False):
    paths, hashes = _prepare(run, env, fresh)
    for name, path in paths.items():
        path.chmod(0o500)
        run.data[name + '_sha256'] = hashes[name]
        key = 'OMP_TEST_' + name.upper()
        env[key] = str(path)
        env[key + '_SHA256'] = hashes[name]
    return paths, hashes


def _suite_times(report):
    durations = defaultdict(float)
    for suite in ElementTree.parse(report).iter('testsuite'):
        durations[Path(suite.attrib['file']).as_posix()] += float(suite.get('time', 0))
    return dict(durations)


def _past_times(directory, workers):
    for worker in workers:
        if worker['result'] == 'passed':
            if 'suites' in worker:
                yield from worker['suites'].items()
            else:
                report = directory / f"bun-{int(worker['index'])}.xml"
                if report.is_file() and not report.is_symlink():
                    yield from _suite_times(report).items()


def _bun_timings(run, selected):
    samples = defaultdict(list)
    sources = []
    root = run.out.parent
    sdk = run.data.get('candidate', {}).get('sdk')
    for result in sorted(root.glob('*/result.json'), reverse=True)[:60]:
        directory = result.parent
        if directory == run.out or directory.is_symlink() or result.is_symlink() or not result.is_file():
            continue
        try:
            past = json.loads(result.read_text(encoding='utf-8'))
            if (past['run_id'] != directory.name or past['bun'] != BUN or
                    past['platform'] != run.data['platform'] or past['machine'] != run.data['machine'] or
                    past.get('candidate', {}).get('sdk') != sdk):
                continue
            observed = {
                name: seconds for name, seconds in _past_times(directory, past['workers'])
                if (selected is None or name in selected) and
                not Path(name).is_absolute() and '..' not in Path(name).parts and
                type(seconds) in (float, int) and 0 < seconds <= 3600
            }
        except (OSError, ValueError, TypeError, KeyError, AttributeError, ElementTree.ParseError):
            continue
        recent = {name: value for name, value in observed.items() if len(samples[name]) < 5}
        if recent:
            sources.append(directory.name)
            for name, seconds in recent.items():
                samples[name].append(seconds)
        if selected and all(len(samples.get(name, ())) >= 5 for name in selected):
            break
    run.data['schedule'] = dict(history=sources, timed_files=len(samples))
    if not samples:
        return [], {}
    path = run.out / 'bun-timings.json'
    weights = {
        name: math.ceil(median(samples[name]) * 1000) for name in sorted(samples)
    }
    path.write_text(json.dumps(dict(version=1, files=weights)), encoding='utf-8')
    path.chmod(0o400)
    return [f'--timings={path}'], weights


def _partial_results(report):
    try:
        root = ElementTree.parse(report).getroot()
    except (OSError, ElementTree.ParseError):
        return {}, []
    if root.tag not in ('testsuites', 'testsuite'):
        return {}, []
    counts = Counter()
    failures = []
    for node in root.iter('testcase'):
        if 'file' not in node.attrib or 'name' not in node.attrib:
            continue
        if node.find('failure') is not None or node.find('error') is not None:
            counts['failed'] += 1
            failures.append(f"{Path(node.attrib['file']).name}::{node.attrib['name']}")
        elif node.find('skipped') is not None:
            counts['skipped'] += 1
        else:
            counts['passed'] += 1
    return dict(counts), failures


def _resource_totals(path):
    try:
        source = path.read_text(encoding='utf-8', errors='replace')
    except OSError:
        return {}
    rss = re.search(r'^\s*(\d+)\s+maximum resident set size\s*$', source, re.M)
    clock = r'(\d+(?:\.\d+)?)'
    cpu = re.search(rf'^\s*{clock} real\s+{clock} user\s+{clock} sys', source, re.M)
    if not rss or not cpu:
        return {}
    real, user, system = map(float, cpu.groups())
    return dict(rss_kib=math.ceil(int(rss[1]) / 1024), cpu_seconds=user + system, wall_seconds=real)


def bun_cases(run, env, files=None, *, discover=False, timeout=900, jobs=None, measure_workers=False):
    require(files is None or files and len(set(files)) == len(files), 'empty or duplicate Bun files')
    require(jobs is None or jobs >= 1, 'invalid Bun concurrency')
    capacity = os.cpu_count() or 1
    count = len(files) if files is not None else None
    available = count if count is not None else min(jobs or 2, capacity)
    jobs = min(jobs or capacity, available)
    groups = shard_count(jobs, count)
    baseline_jobs = min(groups, 2, capacity)
    selected = None if discover or files is None else {f'tests/{file}' for file in files}
    filters = [] if discover or files is None else [f'./tests/{file}' for file in files]
    run.data['schedule'] = dict(history=[], timed_files=0)
    timing_options, weights = _bun_timings(run, selected) if groups > 1 else ([], {})
    order = list(range(groups))
    if files is not None and weights:
        # With one shard per file, pinned Bun indexes its sorted discovery list.
        names = sorted(files)
        fallback = median(weights.values())
        order.sort(key=lambda index: -weights.get(f'tests/{names[index]}', fallback))
    run.data['schedule']['order'] = [index + 1 for index in order]
    run.data['jobs'] = jobs
    rows = run.data['workers'] = [dict(index=i + 1, result='failed') for i in range(groups)]
    start = time.monotonic()
    original_waves = 1 if timeout == 900 else math.ceil(min(groups, 3) / baseline_jobs)
    deadline = start + timeout * original_waves

    def worker(i):
        row = rows[i]
        started = time.monotonic()
        row['queued_seconds'] = round(started - start, 3)
        name = f'bun-{i+1}'
        report = run.out / (name + '.xml')
        resources = run.out / (name + '.time')
        try:
            root = Path(env['TMPDIR']) / name
            root.mkdir(mode=0o700)
            profile = isolated_environment(root)
            profile.update({k: v for k, v in env.items() if k.startswith('OMP_TEST_') or
                            k in ('V5_SDK_ROOT', 'OMP_M30_NONCE', 'OMP_M30_RUN')})
            profile['SWIFT_MODULECACHE_PATH'] = str(root / 'modules')
            out = root / 'pairs'
            out.mkdir(mode=0o700)
            if 'OMP_M30_RUN' in profile:
                profile['OMP_M30_DIR'] = str(out)
            shard = [f'--shard={i+1}/{groups}'] if groups > 1 else []
            args = [*shard, *filters]
            row['files'] = args
            print(f'[RUN] {name} {shard or filters}', flush=True)
            limit = min(timeout, deadline - time.monotonic())
            require(limit > 0, 'Bun deadline expired')
            command = ['bun', '--no-env-file', '--cwd=runtime/v5', 'test', '--timeout', '30000',
                       '--isolate', *timing_options, *args, '--reporter=junit', f'--reporter-outfile={report}']
            if measure_workers:
                command = ['/usr/bin/time', '-l', '-o', str(resources), *command]
            run.invoke(command, profile, timeout=limit, log_name=name + '.log')
            tests, count = cases.bun_results(report)
            row['suites'] = _suite_times(report)
            row.update(result='passed', passed=len(tests), assertions=count)
            return tests, count
        except (ValueError, OSError, KeyError, subprocess.SubprocessError) as exc:
            row['failed_at'] = round(time.monotonic() - start, 4)
            row['error'] = str(exc)[:300]
            reported, failed_cases = _partial_results(report)
            if reported:
                row['reported'] = reported
            if failed_cases:
                row['failed_cases'] = failed_cases
            log = run.out / (name + '.log')
            if log.is_file():
                row['failures'] = [line[7:][:200] for line in log.read_text(errors='replace').splitlines()
                                   if line.startswith('(fail) ')]
            return [], 0
        finally:
            row['seconds'] = round(time.monotonic() - started, 3)
            if measure_workers:
                row['resources'] = _resource_totals(resources)

    with run.parallel(jobs) as pool:
        results = list(pool.map(worker, order))
    failures = sorted((row for row in rows if 'error' in row), key=lambda row: row['failed_at'])
    run.data['slowest'] = sorted(((seconds, file) for row in rows for file, seconds in row.get('suites', {}).items()),
                                 reverse=True)[:8]
    require(not failures, 'Bun: ' + ', '.join(f"{r['index']}: {r['error']}" for r in failures))
    if files is not None:
        found = Counter(name for row in rows for name in row['suites'])
        if discover:
            found = Counter(Path(name).name for name in found.elements())
        require(found == Counter(files if discover else selected), 'wrong or repeated Bun file selection')
    return [entry for entries, _ in results for entry in entries], sum(n for _, n in results)


def uses_swift(run, env, files):
    script = r"""const result = await Bun.build({
        entrypoints: process.argv.slice(1), target: 'bun', packages: 'external',
        metafile: true, write: false, throw: false
    });
    const inputs = Object.keys(result.metafile?.inputs ?? {});
    let needed = !result.success || !inputs.length || !result.outputs.length ||
        inputs.some(path => ['desktop.ts', 'shell.ts'].includes(path.split('/').pop()));
    for (const output of result.outputs) {
        if (needed) break;
        needed = /(?:\bimport|require)\s*\(/.test(await output.text());
    }
    console.log(JSON.stringify(needed));"""
    output = run.invoke(['bun', '--no-env-file', '--no-install', '-e', script,
                         *['./runtime/v5/tests/' + name for name in files]], env, log_name='swift-dependencies.log')
    return json.loads(output)
