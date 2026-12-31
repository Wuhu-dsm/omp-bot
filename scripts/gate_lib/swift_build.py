"""Keep local Swift driver state for incremental development builds."""
from __future__ import annotations

from contextlib import contextmanager
import json
import os
from pathlib import Path
import shlex
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import uuid

if __name__ == '__main__':
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from gate_lib import digest, file_hash, paths, reuse
from gate_lib.deps_checks import require


def key(run, *, library_only=False):
    drivers = {'runtime/v5/tests/shell.ts', 'runtime/v5/tests/desktop.ts', 'runtime/v5/tests/desktop.json',
               'runtime/v5/profile.ts', 'runtime/v5/authorizations.json', 'runtime/v5/channel.ts', 'bun.lock'}
    swift = 'clients/swift/Sources/OmpClient/' if library_only else ''
    inputs = {p for p in paths(run.root) if p in drivers or (p.startswith(swift) and p.endswith('.swift')) or
              p.startswith('scripts/') or Path(p).name in ('bunfig.toml', 'package.json', 'tsconfig.json')}
    # The fixture compilers can read these files even when Git ignores them.
    native = ['clients/swift/Sources/OmpClient']
    if not library_only:
        native.extend(('clients/swift/UI', 'clients/swift/Tests', 'runtime/v5/tests/swift'))
    for directory in native:
        inputs.update(str(p.relative_to(run.root)) for p in (run.root / directory).rglob('*.swift'))
    return reuse.sha([digest(run.root, inputs), run.data['environment'], run.data['candidate']['sdk']])


def inventory(directory):
    files = []
    for path in sorted(directory.rglob('*')):
        info = path.lstat()
        require(info.st_uid == os.getuid() and not info.st_mode & 0o022 and not path.is_symlink(),
                'unsafe Swift build file')
        if not path.is_dir():
            require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, 'unsafe Swift build artifact')
            files.append([str(path.relative_to(directory)), info.st_mode, info.st_mtime_ns, file_hash(path)])
    return reuse.sha(files)


def remove_abandoned(directory, current):
    import fcntl

    for work in directory.glob('work-*'):
        if work == current or work.is_symlink() or not work.is_dir():
            continue
        try:
            if work.name != 'work-' + uuid.UUID(work.name[5:]).hex or work.stat().st_uid != os.getuid():
                continue
            with os.fdopen(os.open(work / '.compiler', os.O_RDONLY | os.O_NOFOLLOW), 'rb') as busy:
                fcntl.flock(busy, fcntl.LOCK_EX | fcntl.LOCK_NB)
                shutil.rmtree(work)
        except (OSError, ValueError):
            continue


@contextmanager
def environment(run, env, key, *, kind='fixtures', fresh=False):
    import fcntl

    directory = run.out.parent / ('.swift-development' if kind == 'fixtures' else '.swift-development-app')
    directory.mkdir(mode=0o700, exist_ok=True)
    info = directory.lstat()
    require(directory.is_dir() and directory.resolve() == directory and info.st_uid == os.getuid()
            and info.st_mode & 0o777 == 0o700, 'unsafe Swift development cache')
    state = directory / 'state.json'
    lock_path = directory / 'lock'
    with os.fdopen(os.open(lock_path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600), 'rb') as lock:
        info = os.fstat(lock.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and info.st_nlink == 1
                and not info.st_mode & 0o077, 'unsafe Swift cache lock')
        fcntl.flock(lock, fcntl.LOCK_EX)
        prior = None
        restored = False
        try:
            if state.is_file() and not state.is_symlink():
                saved = json.loads(state.read_bytes())
                name = saved['directory']
                require(isinstance(name, str) and name == 'work-' + uuid.UUID(name[5:]).hex,
                        'invalid Swift cache directory')
                candidate = directory / name
                info = candidate.lstat()
                require(candidate.is_dir() and not candidate.is_symlink() and info.st_uid == os.getuid()
                        and info.st_mode & 0o777 == 0o700, 'unsafe Swift compiler state')
                prior = candidate
                restored = not fresh and saved['key'] == key and saved['artifacts'] == inventory(prior)
        except (OSError, ValueError, KeyError, TypeError):
            pass
        state.unlink(missing_ok=True)
        work = prior
        if not restored:
            work = directory / ('work-' + uuid.uuid4().hex)
            work.mkdir(mode=0o700)
            (work / '.compiler').touch(mode=0o600)
        remove_abandoned(directory, work)
        compiler = shutil.which('swiftc', path=env['PATH'])
        require(compiler, 'Swift compiler not found')
        bin_dir = Path(tempfile.mkdtemp(prefix='swift-build-bin-', dir=env['TMPDIR']))
        driver = bin_dir / 'swiftc'
        args = [sys.executable, '-I', '-B', __file__, str(work), str(run.root), compiler, env['PATH']]
        driver.write_text('#!/bin/sh\nexec ' + shlex.join(args) + ' "$@"\n')
        driver.chmod(0o500)
        run.data.setdefault('swift_incremental', {})[kind] = {'restored': restored}
        pending = directory / 'state.new'
        pending.unlink(missing_ok=True)
        try:
            yield dict(env, PATH=str(bin_dir) + os.pathsep + env['PATH'])
            with pending.open('x', encoding='utf-8') as file:
                json.dump({'key': key, 'artifacts': inventory(work), 'directory': work.name}, file)
            pending.replace(state)
        except BaseException:
            shutil.rmtree(work, ignore_errors=True)
            raise
        finally:
            pending.unlink(missing_ok=True)


def refresh(source, staged):
    content = source.read_bytes()
    if staged.is_file() and staged.read_bytes() == content:
        return False
    staged.parent.mkdir(parents=True, exist_ok=True)
    previous = staged.stat().st_mtime_ns if staged.exists() else 0
    temp = staged.with_suffix('.new')
    temp.write_bytes(content)
    stamp = max(time.time_ns(), previous + 1_000_000)
    os.utime(temp, ns=(stamp, stamp))
    temp.replace(staged)
    return True


def compile_swift(work, root, compiler, path, args):
    output = Path(args[args.index('-o') + 1])
    old = Path.cwd().resolve()
    cache = work / 'targets' / output.name
    sources = {}
    for index, arg in enumerate(args):
        if arg.endswith('.swift'):
            source = Path(arg)
            relative = (Path('generated') / source.relative_to(old) if source.is_relative_to(old)
                        else source.relative_to(root))
            staged = cache / 'sources' / relative
            args[index] = str(staged)
            sources[staged] = source
        elif arg == str(output) or Path(arg).parent == old:
            args[index] = str(work / Path(arg).name)
    args[args.index('-module-cache-path') + 1] = str(work / 'modules')
    if '-I' in args:
        args[args.index('-I') + 1] = str(work)

    recipe = json.dumps(args)
    recipe_file = cache / 'recipe.json'
    if recipe_file.is_file() and recipe_file.read_text() != recipe:
        shutil.rmtree(cache)
        (work / output.name).unlink(missing_ok=True)
    changed = [staged for staged, source in sources.items() if refresh(source, staged)]
    recipe_file.write_text(recipe)

    if output.name == 'OmpClient.o':
        outputs = [work / output.name, work / 'OmpClient.swiftmodule']
        if not changed and all(file.is_file() for file in outputs):
            print('[REUSE] OmpClient module and object', file=sys.stderr, flush=True)
        else:
            subprocess.run([compiler, *args], cwd=work, env=dict(os.environ, PATH=path), check=True)
            for dependent in cache.parent.iterdir():
                if dependent != cache:
                    (work / dependent.name).unlink(missing_ok=True)
                    shutil.rmtree(dependent)
        for artifact in work.glob('OmpClient.*'):
            if artifact.is_file():
                shutil.copy2(artifact, old / artifact.name)
    else:
        if '-whole-module-optimization' in args:
            args.remove('-whole-module-optimization')
        if '-num-threads' in args:
            index = args.index('-num-threads')
            del args[index:index + 2]
        mapping = {'': {'swift-dependencies': str(cache / 'build.swiftdeps')}}
        objects = cache / 'objects'
        objects.mkdir(exist_ok=True)
        for index, source in enumerate(sources):
            mapping[str(source)] = {'object': str(objects / f'{index}.o'),
                                    'swift-dependencies': str(objects / f'{index}.swiftdeps')}
        output_map = cache / 'outputs.json'
        output_map.write_text(json.dumps(mapping))
        flags = ['-incremental', '-enable-batch-mode', '-j', '4', '-enable-incremental-file-hashing',
                 '-driver-show-job-lifecycle', '-output-file-map', str(output_map)]
        subprocess.run([compiler, *flags, *args], cwd=work, env=dict(os.environ, PATH=path), check=True)
        shutil.copy2(work / output.name, output)


if __name__ == '__main__':
    import fcntl

    os.umask(0o077)
    build, project, swift, search, *flags = sys.argv[1:]
    try:
        with (Path(build) / '.compiler').open('rb') as busy:
            fcntl.flock(busy, fcntl.LOCK_SH)
            compile_swift(Path(build), Path(project), swift, search, flags)
    except subprocess.CalledProcessError as err:
        sys.exit(max(err.returncode, 1))
