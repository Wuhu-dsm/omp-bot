"""Local, content-addressed functional receipts. Never cache independent QA or L3."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys

from . import SAFE_KEYS, cases, file_hash, milestone, reject_private
from .deps_checks import load, require


def sha(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def tree(root: Path, boundary=None):
    """Include real dependencies and symlink destinations, without following cycles."""
    root = root.resolve(strict=True)
    boundary = boundary or root
    result = hashlib.sha256()

    def visit(directory):
        with os.scandir(directory) as entries:
            for entry in sorted(entries, key=lambda item: item.name):
                path = Path(entry.path)
                mode = entry.stat(follow_symlinks=False).st_mode
                if entry.is_symlink():
                    target = path.resolve()
                    require(target.is_relative_to(boundary), f'external dependency link: {path.name}')
                    content = os.readlink(path)
                elif entry.is_dir(follow_symlinks=False):
                    visit(path)
                    content = ''
                else:
                    require(entry.is_file(follow_symlinks=False), 'unexpected dependency type')
                    reject_private(path)
                    content = file_hash(path)
                result.update(json.dumps([str(path.relative_to(root)), mode, content]).encode())

    visit(root)
    return result.hexdigest()


def environment(root, sdk, env):
    def probe(*cmd):
        return subprocess.check_output(cmd, env=env, text=True, stderr=subprocess.STDOUT, timeout=15).strip()

    swift = probe('/usr/bin/xcrun', '--find', 'swiftc')
    frontend = str(Path(swift).parent / 'swift-frontend')
    tools = [sys.executable, swift, frontend, *(shutil.which(name, path=env['PATH']) for name in ('bun', 'swiftc', 'git')),
             '/usr/bin/codesign', '/usr/bin/sips', '/usr/bin/iconutil', '/usr/bin/otool']
    installs = [root / d / 'node_modules' for d in ('.', 'runtime/v5', 'runtime/omp-adapter')]
    for directory in installs:
        require(not directory.is_symlink(), 'use project-local dependencies')
    return dict(os=[platform.system(), platform.release(), platform.version(), platform.machine(),
                    probe('/usr/bin/sw_vers', '-buildVersion')],
                tools={str(t): file_hash(Path(t)) for t in tools},
                swift=probe('swiftc', '--version'), bun=probe('bun', '--no-env-file', '--version'),
                python=sys.version, sdk_build=probe('/usr/bin/xcrun', '--show-sdk-build-version'),
                env=sha({k: env[k] for k in SAFE_KEYS if k in env}), root=str(root), sdk=str(sdk),
                deps={str(p): tree(p, root) for p in installs if p.is_dir()}, export=tree(Path(sdk)))


def key(data, ids, full):
    # The target-specific plan, report, package review and fresh challenge are
    # always checked separately. Only identical executable cases can be shared.
    return sha([milestone.build_inputs(data['candidate']), data['environment'], data['case_scope'], ids, full])


def pointer(root, identifier):
    require(len(identifier) == 64 and all(c in '0123456789abcdef' for c in identifier), 'bad cache key')
    return root / ('.functional-' + identifier + '.json')


def files(directory, data):
    names = ['result.json', 'run.log']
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
    required = {'static', 'pinned SDK, Bun and Swift', 'gate unit tests', 'SDK settings registry',
                'TypeScript', 'Swift IPC and Bun functional tests', 'case evidence', 'same candidate'}
    if data['bun_passed']:
        required.add('Swift offscreen fixture')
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
        require(len(data['workers']) == min(3, len({c.ref.partition('::')[0] for c in plan.values()
                                                   if '.test.ts::' in c.ref})), 'missing Bun shard')
        require(all(len(data[k]) == 64 for k in ('window_sha256', 'desktop_sha256')), 'missing Swift digests')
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
