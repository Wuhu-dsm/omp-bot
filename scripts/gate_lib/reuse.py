"""Local, content-addressed functional receipts. Never cache independent QA or L3."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
from stat import S_ISDIR, S_ISLNK, S_ISREG
import subprocess
import sys

from . import SAFE_KEYS, cases, file_hash, milestone, reject_private, shard_count
from .deps_checks import load, require


def sha(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def tree(root: Path, boundary=None, *, linked_roots=()):
    """Include real dependencies and symlink destinations, without following cycles."""
    root = root.resolve(strict=True)
    boundaries = (boundary or root, *linked_roots)
    result = hashlib.sha256()
    buffer = memoryview(bytearray(256 * 1024))

    def visit(directory, parent=''):
        with os.scandir(directory) as entries:
            for entry in sorted(entries, key=lambda item: item.name):
                name = os.path.join(parent, entry.name)
                mode = entry.stat(follow_symlinks=False).st_mode
                if S_ISLNK(mode):
                    target = Path(entry.path).resolve()
                    require(any(target.is_relative_to(path) for path in boundaries),
                            f'external dependency link: {entry.name}')
                    content = os.readlink(entry.path)
                elif S_ISDIR(mode):
                    visit(entry.path, name)
                    content = ''
                else:
                    require(S_ISREG(mode), 'unexpected dependency type')
                    reject_private(entry.name)
                    content = file_hash(entry.path, buffer=buffer)
                result.update(json.dumps([name, mode, content]).encode())

    visit(root)
    return result.hexdigest()


def environment(root, sdk, env):
    with ThreadPoolExecutor(max_workers=1) as pool:
        export = pool.submit(tree, Path(sdk))
        local = installed_environment(root, env)
        return dict(local, sdk=str(sdk), export=export.result())


def installed_environment(root, env):
    def probe(*cmd):
        return subprocess.check_output(cmd, env=env, text=True, stderr=subprocess.STDOUT, timeout=15).strip()

    swift = probe('/usr/bin/xcrun', '--find', 'swiftc')
    frontend = str(Path(swift).parent / 'swift-frontend')
    tools = [sys.executable, swift, frontend, *(shutil.which(name, path=env['PATH']) for name in ('bun', 'swiftc', 'git')),
             '/usr/bin/codesign', '/usr/bin/sips', '/usr/bin/iconutil', '/usr/bin/otool']
    targets = {str(tool): Path(tool).resolve(strict=True) for tool in tools}
    tool_hashes = {target: file_hash(target) for target in dict.fromkeys(targets.values())}
    installs = [root / d / 'node_modules' for d in ('.', 'runtime/v5', 'runtime/omp-adapter')]
    for directory in installs:
        require(not directory.is_symlink(), 'use project-local dependencies')
    return dict(os=[platform.system(), platform.release(), platform.version(), platform.machine(),
                    probe('/usr/bin/sw_vers', '-buildVersion')],
                tools={tool: tool_hashes[target] for tool, target in targets.items()},
                swift=probe('swiftc', '--version'), bun=probe('bun', '--no-env-file', '--version'),
                python=sys.version, sdk_build=probe('/usr/bin/xcrun', '--show-sdk-build-version'),
                env=sha({k: env[k] for k in SAFE_KEYS if k in env}), root=str(root),
                deps={str(p): tree(p, root) for p in installs if p.is_dir()})


def key(data, ids, full):
    # The target-specific plan, report, package review and fresh challenge are
    # always checked separately. Only identical executable cases can be shared.
    return sha([milestone.build_inputs(data['candidate']), data['environment'], data['case_scope'], ids, full])


def pointer(root, identifier):
    require(len(identifier) == 64 and all(c in '0123456789abcdef' for c in identifier), 'bad cache key')
    return root / ('.functional-' + identifier + '.json')


def files(directory, data):
    names = ['result.json', 'run.log', 'types.log']
    stages = {row['name'] for row in data['stages']}
    if 'Swift fixture dependencies' in stages:
        names.append('swift-dependencies.log')
    groups = data['workers']
    require(all(row['result'] == 'passed' for row in groups), 'unfinished group')
    for number in range(1, len(groups) + 1):
        names.extend([f'bun-{number}.xml', f'bun-{number}.log'])
    paths = [directory / name for name in names]
    require(all(f.resolve() == f and f.is_file() for f in paths), 'missing or linked evidence')
    require(set(directory.glob('bun-*.xml')) == {f for f in paths if f.suffix == '.xml'}, 'unexpected reports')
    return {f.name: file_hash(f) for f in paths}


def valid(data, full):
    expected = {'pr': 'pr-passed', 'milestone': 'incomplete'} if full else {'dev': 'dev-passed'}
    swift = data.get('swift_required', bool(data['bun_passed']))
    require(type(swift) is bool and (not data['bun_passed'] or swift or not data['selection']['full']),
            'full Bun evidence requires shared Swift fixtures')
    required = {'static', 'pinned SDK, Bun and Swift', 'gate unit tests', 'SDK settings registry',
                'TypeScript', 'case evidence', 'same candidate'}
    if swift:
        required.update({'Swift offscreen fixture', 'Swift IPC and Bun functional tests'})
        require(all(len(data.get(key, '')) == 64 for key in ('window_sha256', 'desktop_sha256')), 'missing Swift digests')
    else:
        required.add('Bun functional tests')
        if data['bun_passed']:
            required.add('Swift fixture dependencies')
    if data['mode'] == 'milestone':
        required.update({'macOS application', 'external workspace self-test'})
    require(required <= {row['name'] for row in data['stages']}, 'missing stage evidence')
    require(data['mode'] in expected and data['result'] == expected[data['mode']] and
            not data.get('skip_bench') and not data.get('failure') and not data.get('error') and
            not data['cache']['hit'] and (not full or data['selection']['full'] is True) and
            data['stages'][-1]['name'] == 'same candidate' and
            all(row['result'] == 'passed' for row in data['stages']), 'not a complete successful run')


def publish(directory, data):
    full = data['mode'] != 'dev'
    valid(data, full)
    dest = pointer(directory.parent, data['cache']['key'])
    receipt = dict(source=directory.name, hashes=files(directory, data))
    tmp = directory / 'receipt.tmp'
    tmp.write_text(json.dumps(receipt), encoding='utf-8')
    os.replace(tmp, dest)


def read(root, identifier, plan, full):
    index = pointer(root, identifier)
    require(index.resolve() == index, 'linked receipt')
    receipt = load(index)
    source = receipt['source']
    directory = root / source
    require(source and Path(source).name == source and directory.resolve() == directory, 'bad receipt path')
    require(not (directory / 'result.json').is_symlink(), 'linked result')
    data = load(directory / 'result.json')
    require(receipt['hashes'] == files(directory, data), 'functional evidence changed')
    valid(data, full)
    graph = 'swift-dependencies.log'
    if graph in receipt['hashes']:
        require(load(directory / graph) is data['swift_required'], 'wrong Swift dependency evidence')
    require(data['seconds'] > 0, 'missing elapsed time')
    require(data['run_id'] == source and identifier == data['cache']['key'] == key(data, sorted(plan), full)
            and data['selection']['ids'] == sorted(plan), 'wrong receipt inputs')
    passed = [s[5:] for s in (directory / 'run.log').read_text(encoding='utf-8', errors='replace').splitlines()
              if s.startswith('PASS test_gate.py::')]
    require(len(passed) == data['python_passed'], 'wrong Python evidence')
    total = 0
    for number in range(1, len(data['workers']) + 1):
        tests, count = cases.bun_results(directory / f'bun-{number}.xml')
        passed.extend(tests)
        total += count
    if data['bun_passed']:
        bun_files = {c.ref.partition('::')[0] for c in plan.values() if '.test.ts::' in c.ref}
        jobs = data.get('jobs', min(2, len(bun_files)))
        require(type(jobs) is int and 1 <= jobs <= len(bun_files) and
                len(data['workers']) == shard_count(jobs, len(bun_files)), 'missing Bun shard')
    require(total == data['assertions'] and len(passed) == data['bun_passed'] + data['python_passed']
            and cases.verify(plan, passed) == {k: v for k, v in data['cases'].items() if v['layer'] != 'L3'},
            'wrong functional totals')
    phase = data['m3_0']
    expected = {k for k in phase['pairs'] if phase['bindings'][k]['L2.5'] in plan}
    require(phase['registered_settings'] and set(phase['compared']) == expected and
            all(len(row['sha256']) == 2 and row['requests'] > 0 for row in phase['compared'].values()),
            'incomplete SDK evidence')
    if data['mode'] == 'milestone':
        require(data.get('skip_bench') is False and data['bundle_sha256'] and data['self_test']['challenge'],
                'missing package evidence')
    if 'bundle_sha256' in data:
        app = directory / 'catboy.app'
        require(not app.is_symlink() and milestone.fingerprint(app) == data['bundle_sha256'], 'changed bundle')
    return data
