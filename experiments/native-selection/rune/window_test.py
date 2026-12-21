"""只在已核对的 Rune 提交上构建离屏实验。源、编译缓存与证据全部在 D 盘。"""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent))
from prove import ROOT, TEMP, command, configure, install
from replay_load import LOCK
from sample import record

PRODUCT = ROOT / 'apps/desktop/rune'
REV = '295c17c77be13f6477935de0b390af7b1debc760'
TREE = '8196c4896d134e6a49760dc45836a7fe4a853342'
LOCK_SHA256 = 'e3dfffea253259124e123cc2146cb58f062fb9db3351dba27872eb2b70eea38e'
CACHE = Path('D:/Codex/cache/omp-rune/target199')


def verify_source(source, output):
    """固定提交允许部分检出。防止未跟踪的模块和清单混入实际构建。"""
    if source.resolve().drive.lower() != 'd:':
        raise ValueError('Rune 源码必须位于 D 盘')
    sha = subprocess.check_output(['git', 'rev-parse', REV + ':crates'], cwd=source, text=True).strip()
    if sha != TREE:
        raise ValueError('Rune 源码树不匹配')
    paths = ['Cargo.toml', 'Cargo.lock', 'crates']
    command(output, ['git', '--no-optional-locks', 'diff', '--quiet', '--no-ext-diff',
                     '--no-textconv', REV, '--', *paths], source)
    if subprocess.check_output(['git', 'ls-files', '--others', '--', *paths], cwd=source):
        raise ValueError('Rune 源码含额外文件')
    if hashlib.sha256((PRODUCT / 'window/snapshot.lock').read_bytes()).hexdigest() != LOCK_SHA256:
        raise ValueError('窗口依赖锁不匹配')


def _sync_bytes(path, data):
    """内容未变时不覆写，保留 mtime 以免破坏 Cargo 增量编译。"""
    if path.is_file() and path.read_bytes() == data:
        return
    tmp = path.with_name(f'{path.name}.{os.getpid()}.tmp')
    tmp.write_bytes(data)
    os.replace(tmp, path)


@contextmanager
def locked_project(source, output, temp=TEMP, *, binary='rune-window'):
    """离屏和原生共用检查逻辑，稳定临时目录只替换本地源码位置以保留 Cargo 增量缓存。"""
    verify_source(source, output)
    key = hashlib.sha256(
        f'{binary}\0{source.resolve().as_posix()}\0{PRODUCT.resolve().as_posix()}'.encode('utf-8')
    ).hexdigest()[:12]
    folder = Path(temp) / f'rune-build-{binary}-{key}'
    folder.mkdir(parents=True, exist_ok=True)
    manifest = (PRODUCT / 'window/Cargo.toml').read_text(encoding='utf-8')
    git = f'git = "https://github.com/anomalyco/rune", rev = "{REV}"'
    for package in ('rune', 'rune-kit-core', 'rune-url'):
        start = package + ' = { '
        if manifest.count(start + git) != 1:
            raise ValueError(f'{package} 必须引用锁定的 Rune 版本')
        manifest = manifest.replace(start + git, start + f'path = "{source.as_posix()}/crates/{package}"')
    manifest = manifest.replace('path = ".."', f'path = "{PRODUCT.as_posix()}"')
    manifest += f'\n[[bin]]\nname = "{binary}"\npath = "{PRODUCT.as_posix()}/window/src/main.rs"\n'
    _sync_bytes(folder / 'Cargo.toml', manifest.encode('utf-8'))
    _sync_bytes(folder / 'Cargo.lock', (PRODUCT / 'window/snapshot.lock').read_bytes())
    yield folder


def build(source, output):
    with locked_project(source, output) as folder:
        old = os.environ['CARGO_TARGET_DIR']
        os.environ['CARGO_TARGET_DIR'] = str(CACHE)
        try:
            command(output, ['cargo', '-V'], folder)
            command(output, ['rustc', '-V'], folder)
            command(output, ['cargo', 'tree', '--locked', '-e', 'features'], folder)
            command(output, ['cargo', 'build', '--locked', '-j', '8'], folder)
        finally:
            os.environ['CARGO_TARGET_DIR'] = old
    return CACHE / 'debug/rune-window.exe'


def exercise(exe, output, path, replay=None, *, draft=None, button=False):
    """真实回执在宿主存活期间核对。其余负载在宿主退出后独立验证。"""
    with tempfile.TemporaryDirectory(prefix='rune-profile-', dir=TEMP) as tmp:
        env = {k: os.environ[k] for k in ('PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'XDG_CACHE_HOME')}
        env.update(HOME=tmp, USERPROFILE=tmp, APPDATA=tmp, LOCALAPPDATA=tmp, OMP_SAMPLE=str(path))
        def run(name, **extra):
            with (output / (name + '.log')).open('wb') as stream:
                subprocess.run([exe], cwd=tmp, env=dict(env, **extra), creationflags=subprocess.CREATE_NO_WINDOW,
                               check=True, timeout=240 if name == "search" else 30, stdout=stream, stderr=subprocess.STDOUT)

        if draft is not None:
            name = 'button' if button else 'enter'
            dest = output / (name + '.txt')
            run(name, OMP_DRAFT=draft, OMP_CLICK=str(dest), **({'OMP_BUTTON': '1'} if button else {}))
            return dest.read_text(encoding='utf-8')
        if replay is None:
            dest = output / 'action.txt'
            run('readonly', OMP_CLICK=str(dest), OMP_APPROVAL='1', OMP_READ_ONLY='1')
            assert not dest.exists()
            run('submit', OMP_CLICK=str(dest), OMP_APPROVAL='1')
            return dest.read_text(encoding='utf-8')
        history = replay / 'W2.jsonl'
        for file, expected in LOCK.items():
            assert hashlib.sha256((replay / file).read_bytes()).hexdigest() == expected
        for name, settings in [('conversation', {}), ('approval', {'OMP_APPROVAL': '1'}),
                               ('large', {'OMP_APPROVAL': '1', 'OMP_LARGE': '1'}),
                               ('history', {'OMP_W2': str(history)})]:
            image = output / (name + '.png')
            run(name, OMP_SNAPSHOT=str(image), **settings)
            data = image.read_bytes()
            assert data[:8] == b'\x89PNG\r\n\x1a\n'
            assert int.from_bytes(data[16:20], 'big') == (1440 if name == 'large' else 960)
        dest = output / 'unexpected.txt'
        run('editor', OMP_CLICK=str(dest))
        run('search', OMP_CLICK=str(dest), OMP_W2=str(history))
        run('heavy', OMP_W3=str(replay), OMP_SNAPSHOT=str(output))
        assert not dest.exists()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='含固定提交及其 crates 工作树的 Rune 仓库')
    parser.add_argument('replay', type=Path, help='第 3 步的冻结回放目录')
    args = parser.parse_args()
    output = configure()
    os.environ['RUSTUP_TOOLCHAIN'] = '1.99.1'
    print('证据目录', output, flush=True)
    window = build(args.source.resolve(), output)
    command(output, ['cargo', 'build', '--locked', '--release'], HERE.parent)
    host = Path(os.environ['CARGO_TARGET_DIR']) / 'release/host.exe'
    with tempfile.TemporaryDirectory(prefix='omp-ui-', dir=TEMP) as folder:
        install(Path(folder), output)
        record(host, output / 'capture', lambda path, **kw: exercise(window, output, path, **kw))
    exercise(window, output, output / 'capture/sample.json', args.replay.resolve())
    result = dict(revision=REV, tree=TREE, host=hashlib.sha256(host.read_bytes()).hexdigest(),
                  window=hashlib.sha256(window.read_bytes()).hexdigest(),
                  frames={f.name: hashlib.sha256(f.read_bytes()).hexdigest() for f in output.glob('*.png')})
    (output / 'window.json').write_text(json.dumps(result, indent=2), encoding='utf-8')


if __name__ == '__main__':
    main()
