"""Seal the Swift executable from successful builds before bundle signing."""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import stat
import subprocess
import tempfile

from . import REVISION, digest, file_hash, macos, paths, reuse
from .deps_checks import require


PACKAGED_CASE = 'M78.3-05'
CACHE_NAME = '.swift-application'
RPATH = re.compile(r'^[ \t]+cmd LC_RPATH\n[ \t]+cmdsize \d+\n[ \t]+path (.+) \(offset \d+\)$', re.M)


def driver_libraries(probe, executables):
    trees, missing = set(), set()
    for executable in {path.resolve(strict=True) for path in executables}:
        require(executable.parent.parts[-2:] == ('usr', 'bin'), 'unrecognized Swift toolchain layout')
        lib = executable.parent.parent / 'lib'
        require(lib.is_dir() and lib.resolve() == lib, 'unrecognized Swift toolchain library directory')
        allowed = {lib}
        bundle = next((parent for parent in executable.parents
                       if parent.name == 'Contents' and parent.parent.suffix == '.app'), None)
        if bundle:
            allowed.add(bundle / 'SharedFrameworks')
        trees.add(lib)
        commands = probe('/usr/bin/otool', '-l', executable)
        rpaths = RPATH.findall(commands)
        require(len(rpaths) == commands.count('cmd LC_RPATH'), 'unrecognized Swift library search commands')
        for rpath in rpaths:
            prefix, _, relative = rpath.partition('/')
            declared = executable.parent / relative if prefix in ('@executable_path', '@loader_path') else Path(rpath)
            require(declared.is_absolute(), 'relative Swift library search directory')
            destination = declared.resolve()
            if destination.is_relative_to('/usr/lib') or destination.is_relative_to('/System/Library'):
                continue
            if not destination.exists():
                require(not declared.is_symlink(), 'broken Swift library search directory')
                missing.add(destination)
                continue
            require(destination.is_dir() and any(destination.is_relative_to(root) for root in allowed),
                    'unrecognized Swift library search directory')
            trees.add(destination)
    return trees, missing


def selected_toolchain(env):
    def probe(*args):
        return subprocess.check_output(args, env=env, cwd=env['TMPDIR'], stdin=subprocess.DEVNULL,
                                       stderr=subprocess.STDOUT, text=True, timeout=15).strip()

    def values(command, flag):
        return [value for option, value in zip(command, command[1:]) if option == flag]

    swiftc = Path(probe('/usr/bin/xcrun', '--find', 'swiftc'))
    active = shutil.which('swiftc', path=env['PATH'])
    require(active and Path(active).resolve() in (Path('/usr/bin/swiftc').resolve(), swiftc.resolve()),
            'unrecognized Swift driver in PATH')
    jobs = probe('swiftc', '-driver-print-jobs', '-target', macos.SWIFT_TARGET, '-parse-as-library',
                 '-whole-module-optimization', '-O', '-o', os.devnull, '-')
    frontend, clang = map(shlex.split, jobs.splitlines())
    require('-frontend' in frontend and Path(clang[0]).name == 'clang', 'unrecognized Swift jobs')
    sdk = Path(values(frontend, '-sdk')[0])
    require(sdk.resolve() == Path(values(clang, '--sysroot')[0]).resolve(), 'different Swift and Clang SDKs')

    clang_target = (clang[0], '--target=' + macos.SWIFT_TARGET, '--sysroot', sdk)
    jobs = probe(*clang_target, '-###', '-x', 'c', os.devnull, '-o', os.devnull)
    commands = (shlex.split(line) for line in jobs.splitlines() if line.lstrip().startswith('"'))
    linker, = (command for command in commands if '-syslibroot' in command)
    require(sdk.resolve() == Path(values(linker, '-syslibroot')[0]).resolve(), 'different Swift and linker SDKs')
    paths = json.loads(probe('swiftc', '-target', macos.SWIFT_TARGET, '-sdk', sdk, '-print-target-info'))['paths']

    files = {swiftc, *(Path(command[0]) for command in (frontend, clang, linker))}
    files.update(map(Path, values(frontend, '-new-driver-path')))
    libraries, missing_libraries = driver_libraries(probe, files)
    files.update(map(Path, values(linker, '-lto_library')))
    files.update(Path(value) for value in clang if value.startswith('/') and value.endswith('.a'))
    trees = {sdk, Path(paths['runtimeResourcePath']), Path(probe(*clang_target, '-print-resource-dir')), *libraries}
    trees.update(map(Path, paths['runtimeLibraryImportPaths'] + values(clang, '-L')))
    optional = set(values(frontend, '-plugin-path') + values(frontend, '-in-process-plugin-server-path'))
    for entry in values(frontend, '-external-plugin-path'):
        directory, server = entry.split('#', 1)
        optional.update((directory, server))
    return files, trees, set(map(Path, optional)), missing_libraries


def toolchain(env):
    try:
        files, trees, optional, missing_libraries = selected_toolchain(env)
        require(all(path.is_absolute() for path in files | trees | optional), 'relative Swift toolchain input')
        require(not any(path.exists() or path.is_symlink() for path in missing_libraries),
                'Swift library search directories changed')
        missing = sorted(map(str, missing_libraries))
        for path in sorted(optional):
            if path.is_dir():
                trees.add(path)
            elif path.is_file():
                files.add(path)
            else:
                require(not path.exists() and not path.is_symlink(), 'invalid optional Swift plugin path')
                missing.append(str(path))
        destinations = {str(path): path.resolve(strict=True) for path in trees}
        directories = set(destinations.values())
        roots = {path for path in directories if not any(path != root and path.is_relative_to(root)
                                                      for root in directories)}
        contents = {str(root): [root.stat().st_mode, reuse.tree(root, linked_roots=roots)] for root in roots}
        binaries = {}
        for path in files:
            target = path.resolve(strict=True)
            require(target.is_file(), 'invalid Swift toolchain file')
            binaries[str(path)] = [str(target), target.stat().st_mode, file_hash(target)]
        return dict(directories={path: str(target) for path, target in destinations.items()},
                    contents=contents, binaries=binaries, missing=missing)
    except (OSError, ValueError, KeyError, IndexError, TypeError, RuntimeError, subprocess.SubprocessError) as exc:
        raise ValueError(f'cannot fingerprint Swift application toolchain: {exc}') from exc


def key(run, native_tools):
    sources, views = macos.swift_sources(run.root, paths(run.root))
    inputs = {path.relative_to(run.root).as_posix() for path in sources + views}
    inputs.update(('scripts/gate_lib/macos.py', 'scripts/gate_lib/paste_rules.ts'))
    return reuse.sha([digest(run.root, inputs), run.data['environment'], native_tools,
                      REVISION, run.data['candidate']['sdk']])


def unchanged(run, env):
    identifier = run.data.get('swift_application', {}).get('key')
    if identifier:
        require(key(run, toolchain(env)) == identifier, 'Swift application inputs changed during run')


def witnessed(data):
    statuses = {'focus': 'diagnostic-only', 'pr': 'pr-passed', 'milestone': 'incomplete'}
    stages = data['stages']
    journey = data.get('cases', {}).get(PACKAGED_CASE, {})
    return (data['result'] == statuses.get(data['mode']) and not data.get('skip_bench') and
            not data.get('failure') and not data.get('error') and not data.get('cache', {}).get('hit') and
            stages and stages[-1]['name'] == 'same candidate' and all(stage['result'] == 'passed' for stage in stages) and
            {'macOS application', 'case evidence'} <= {stage['name'] for stage in stages} and
            data.get('package') and data.get('bundle_sha256') and data.get('assertions', 0) > 0 and
            journey.get('layer') == 'L2.5' and journey['passed'].partition('::')[0] == macos.PACKAGE_JOURNEY)


@contextmanager
def local_file(path, *, read_only=False):
    require(path.parent.resolve() == path.parent, 'linked Swift application cache directory')
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(path, flags), 'rb') as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == os.getuid() and
                not info.st_mode & 0o022, 'untrusted Swift application cache file')
        if read_only:
            require(stat.S_IMODE(info.st_mode) == 0o400, 'writable Swift application cache')
        yield stream


def executable_mode(mode):
    return type(mode) is int and mode == mode & 0o755 and bool(mode & 0o100)


def restore(run, identifier):
    root = run.out.parent
    with local_file(root / CACHE_NAME, read_only=True) as stream:
        header = json.loads(stream.readline(256))
        source = header['source']
        require(Path(source).name == source and source not in ('', '.', '..'), 'invalid Swift application source')
        with local_file(root / source / 'result.json') as result:
            raw = result.read()
        require(hashlib.sha256(raw).hexdigest() == header['result_sha256'], 'changed Swift application result')
        data = json.loads(raw)
        record = data['swift_application']
        require(data['run_id'] == source and witnessed(data) and record['key'] == identifier and record['hit'] is False,
                'different or unverified Swift application inputs')
        size, mode = record['size'], record['mode']
        require(type(size) is int and size > 0 and executable_mode(mode) and
                stream.tell() + size == os.fstat(stream.fileno()).st_size, 'invalid Swift application executable')
        payload = stream.read(size)
        require(len(payload) == size and not stream.read(1) and hashlib.sha256(payload).hexdigest() == record['sha256'],
                'changed Swift application executable')
    return payload, record, source


def compile_or_restore(run, root, binary, env, *, invoke, fresh=False):
    try:
        native_tools = toolchain(env)
    except ValueError as exc:
        run.data['swift_application'] = dict(hit=False, reason=str(exc)[:200])
        macos.compile_swift(root, binary, env, invoke=invoke)
        return
    identifier = key(run, native_tools)
    record = run.data['swift_application'] = dict(key=identifier, hit=False, reason='forced' if fresh else 'not found')
    if not fresh:
        try:
            payload, previous, source = restore(run, identifier)
        except (OSError, ValueError, KeyError, TypeError, AttributeError, RuntimeError) as exc:
            record['reason'] = str(exc)[:200]
        else:
            with binary.open('xb') as dest:
                dest.write(payload)
            binary.chmod(previous['mode'])
            record.update(hit=True, reason='matched', source=source, sha256=previous['sha256'])
            return
    macos.compile_swift(root, binary, env, invoke=invoke)
    try:
        mode, payload = stat.S_IMODE(binary.stat().st_mode), binary.read_bytes()
        require(payload and executable_mode(mode), 'unexpected mode or empty Swift application executable')
    except (OSError, ValueError) as exc:
        record['capture_error'] = str(exc)[:200]
    else:
        record.update(sha256=hashlib.sha256(payload).hexdigest(), size=len(payload), mode=mode)
        run.native_application_bytes = payload


def publish(run):
    payload = getattr(run, 'native_application_bytes', None)
    if payload is None or not witnessed(run.data):
        return
    seal = dict(source=run.out.name, result_sha256=file_hash(run.out / 'result.json'))
    with tempfile.TemporaryDirectory(dir=run.out) as tmp:
        staged = Path(tmp) / 'swift'
        with staged.open('xb') as dest:
            dest.write((json.dumps(seal) + '\n').encode('ascii'))
            dest.write(payload)
        staged.chmod(0o400)
        staged.replace(run.out.parent / CACHE_NAME)
