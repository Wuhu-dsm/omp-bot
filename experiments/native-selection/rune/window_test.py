"""只在已核对的 Rune 提交上构建离屏实验。源、编译缓存与证据全部在 D 盘。"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
_SCRIPTS = str(HERE.parents[2] / 'scripts')
if _SCRIPTS not in sys.path:
    sys.path.insert(0, _SCRIPTS)
sys.path.insert(0, str(HERE.parent))
from desktop.rune_project import (  # noqa: E402
    CACHE,
    LOCK_SHA256,
    PRODUCT,
    REV,
    ROOT,
    TREE,
    _sync_bytes,
    default_cache,
    locked_project,
    verify_source,
)
from prove import TEMP, command, configure, install  # noqa: E402
from replay_load import LOCK  # noqa: E402
from sample import record  # noqa: E402


def build(source, output):
    cache = default_cache()
    with locked_project(source, output) as folder:
        old = os.environ.get('CARGO_TARGET_DIR')
        os.environ['CARGO_TARGET_DIR'] = str(cache)
        try:
            command(output, ['cargo', '-V'], folder)
            command(output, ['rustc', '-V'], folder)
            command(output, ['cargo', 'tree', '--locked', '-e', 'features'], folder)
            command(output, ['cargo', 'build', '--locked', '-j', '8'], folder)
        finally:
            if old is None:
                os.environ.pop('CARGO_TARGET_DIR', None)
            else:
                os.environ['CARGO_TARGET_DIR'] = old
    return cache / 'debug/rune-window.exe'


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
