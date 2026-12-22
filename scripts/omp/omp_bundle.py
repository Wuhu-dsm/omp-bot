"""独立于桌面框架预打包锁定版本 Bun/OMP 运行时，并生成逐文件 SHA-256 清单。"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

from .omp_source import OMP_VERSION, UPSTREAM, materialize, revision, source_files

ROOT = Path(__file__).resolve().parents[2]
OMP_SCRIPTS = ROOT / 'scripts/omp'
BASE = Path('D:/Codex')
CACHE = BASE / 'cache/omp-3.0'
LOCAL = CACHE / 'bundles'
BUNDLE = OMP_SCRIPTS / 'bundle_omp.mts'


def command(output, args, cwd=None, timeout=360):
    print('运行', *args, flush=True)
    with (Path(output) / 'checks.txt').open('ab') as log:
        log.write(('\n> ' + ' '.join(map(str, args)) + '\n').encode())
        log.flush()
        subprocess.run(args, check=True, timeout=timeout, stdout=log, stderr=subprocess.STDOUT, cwd=cwd)


def digest(path):
    with Path(path).open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def check_types(root, output, locked):
    """对相对上游存在差异的 Fork 源码执行严格类型检查；零差异时直接通过。"""
    extra = [name for name, _, _ in source_files(UPSTREAM, locked)]
    command(output, ['bun', OMP_SCRIPTS / 'check.mts', *extra], root)


def install(root, output, locked):
    for name in ('package.json', 'package-lock.json'):
        shutil.copyfile(OMP_SCRIPTS / name, root / name)
    command(output, ['npm.cmd', 'ci', '--prefer-offline', '--ignore-scripts', '--no-fund', '--no-audit'], root)
    packages = root / 'node_modules/@oh-my-pi'
    actual = json.loads((packages / 'pi-coding-agent/package.json').read_bytes())['version']
    assert actual == OMP_VERSION, f'期望 OMP {OMP_VERSION}，实际 {actual}'
    materialize(root, UPSTREAM, locked)
    os.environ.update(OMP_CATALOG_ROOT=str(root), OMP_TYPES_ROOT=str(root))
    check_types(root, output, locked)


def cache_key(bun, locked):
    inputs = [bun, BUNDLE, Path(__file__), OMP_SCRIPTS / 'package.json', OMP_SCRIPTS / 'package-lock.json',
              OMP_SCRIPTS / 'omp_source.py', OMP_SCRIPTS / 'check.mts']
    return hashlib.sha256((locked + ''.join(map(digest, inputs))).encode()).hexdigest()


def inventory(folder):
    return {p.relative_to(folder).as_posix(): digest(p) for p in sorted(folder.rglob('*')) if p.is_file()}


def cache_inventory(folder):
    return {part: inventory(folder / part) for part in ('omp', 'verification')}


def prepare_omp(output):
    bun = Path(shutil.which('bun'))
    locked = revision()
    key = cache_key(bun, locked)
    cache = LOCAL / key
    runtime = cache / 'omp'
    if cache.exists():
        if cache_inventory(cache) != json.loads((cache / 'files.json').read_bytes()):
            raise RuntimeError(f'OMP 构建缓存损坏，请检查 {cache}')
        print('复用 OMP', key, flush=True)
    else:
        print('预打包 OMP', key, flush=True)
        cache.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=cache.parent) as tmp:
            stage = Path(tmp)
            install(stage, output, locked)
            ready = stage / 'ready'
            sources = stage / 'node_modules/@oh-my-pi'
            for name in [*(f for f, _, _ in source_files(UPSTREAM, locked)), 'pi-wire/src/tsp.ts']:
                target = ready / 'verification' / name
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(sources / name, target)
            shutil.copyfile(BUNDLE, stage / BUNDLE.name)
            command(output, [bun, '--no-install', BUNDLE.name], stage)
            dist = ready / 'omp'
            (stage / 'dist').rename(dist)
            (dist / 'omp.exe').stat()
            shutil.copyfile(stage / 'package-lock.json', dist / 'package-lock.json')
            leaf = stage / 'node_modules/@oh-my-pi/pi-natives-win32-x64'
            version = json.loads((leaf / 'package.json').read_bytes())['version']
            shutil.copytree(leaf, dist / version)
            (ready / 'files.json').write_text(json.dumps(cache_inventory(ready)), encoding='utf8')
            try:
                ready.rename(cache)
            except FileExistsError:
                if cache_inventory(cache) != cache_inventory(ready):
                    raise
    shutil.copytree(runtime, output / 'omp')
    shutil.copytree(cache / 'verification', output / 'verification')
