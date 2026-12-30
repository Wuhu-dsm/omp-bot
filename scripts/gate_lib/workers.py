"""Run independent Bun files with private writable profiles and immutable Swift fixtures."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import subprocess
import time
from xml.etree import ElementTree

from . import cases, isolated_environment, macos
from .deps_checks import require


def fixtures(run, env):
    output = run.invoke(['bun', '--no-env-file', '--no-install', '-e',
                         'import {compileShell, shellBinary} from "./runtime/v5/tests/shell.ts"; '
                         'import {compileDesktop, desktopBinary} from "./runtime/v5/tests/desktop.ts"; '
                         'await compileShell(); await compileDesktop(); '
                         'console.log(JSON.stringify({window: shellBinary, desktop: desktopBinary}))'],
                        env, timeout=380)
    paths = {name: Path(path) for name, path in json.loads(output.splitlines()[-1]).items()}
    hashes = macos.fixture_digests(paths, Path(env['TMPDIR']))
    for name, path in paths.items():
        path.chmod(0o500)
        run.data[name + '_sha256'] = hashes[name]
        key = 'OMP_TEST_' + name.upper()
        env[key] = str(path)
        env[key + '_SHA256'] = hashes[name]
    return paths, hashes


def bun_cases(run, env, files=None, *, timeout=900):
    # Full runs keep Bun's own test discovery, including unexpected tests.
    groups = min(3, len(files)) if files is not None else 3
    require(groups and (files is None or len(set(files)) == len(files)), 'empty or duplicate Bun files')
    jobs = min(groups, 2, os.cpu_count() or 1)
    run.data['jobs'] = jobs
    rows = run.data['workers'] = [dict(index=i + 1, result='failed') for i in range(groups)]
    start = time.monotonic()

    def worker(i):
        row = rows[i]
        started = time.monotonic()
        name = f'bun-{i+1}'
        report = run.out / (name + '.xml')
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
            args = ([f'--shard={i+1}/{groups}'] if files is None else
                    [f'./tests/{file}' for file in files[i::groups]])
            row['files'] = args
            print(f'[RUN] {name} {args}', flush=True)
            # dev5.0 originally bounded the whole functional run to 900 s.
            limit = timeout - (started - start) if timeout == 900 else timeout
            require(limit > 0, 'Bun deadline expired')
            run.invoke(['bun', '--no-env-file', '--cwd=runtime/v5', 'test', '--timeout', '30000',
                        '--isolate', *args, '--reporter=junit', f'--reporter-outfile={report}'],
                       profile, timeout=limit, log_name=name + '.log')
            tests, count = cases.bun_results(report)
            if files is not None:
                require({test.partition('::')[0] for test in tests} == set(files[i::groups]),
                        'wrong Bun file selection')
            row['suites'] = {s.attrib['file']: float(s.get('time', 0))
                             for s in ElementTree.parse(report).iter('testsuite')}
            row.update(result='passed', passed=len(tests), assertions=count)
            return tests, count
        except (ValueError, OSError, KeyError, subprocess.SubprocessError) as exc:
            row['error'] = str(exc)[:300]
            log = run.out / (name + '.log')
            if log.is_file():
                row['failures'] = [line[7:][:200] for line in log.read_text(errors='replace').splitlines()
                                   if line.startswith('(fail) ')]
            row['failed_at'] = round(time.monotonic() - start, 4)
            return [], 0
        finally:
            row['seconds'] = round(time.monotonic() - started, 3)

    with ThreadPoolExecutor(max_workers=jobs) as pool:
        results = list(pool.map(worker, range(groups)))
    failures = sorted((row for row in rows if 'error' in row), key=lambda row: row['failed_at'])
    run.data['slowest'] = sorted(((seconds, file) for row in rows for file, seconds in row.get('suites', {}).items()),
                                 reverse=True)[:8]
    require(not failures, 'Bun: ' + ', '.join(f"{r['index']}: {r['error']}" for r in failures))
    return [entry for entries, _ in results for entry in entries], sum(n for _, n in results)
