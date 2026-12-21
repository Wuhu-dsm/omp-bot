"""锁定 Rune 源码核验与增量清单生成，不依赖 experiments/。"""
from contextlib import contextmanager
import hashlib
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]
PRODUCT = ROOT / 'apps/desktop/rune'
REV = '295c17c77be13f6477935de0b390af7b1debc760'
TREE = '8196c4896d134e6a49760dc45836a7fe4a853342'
LOCK_SHA256 = '4ea776d987e0c7f49123ae7a4c6359077bc474feb446144ab7aee357c0292ad4'
DEFAULT_CACHE = Path('D:/Codex/cache/omp-rune/target199')
DEFAULT_TEMP = Path('D:/Codex/tmp/omp-room-proof')


def require_d_drive():
    return os.environ.get('OMP_REQUIRE_D_DRIVE') == '1'


def default_cache():
    value = os.environ.get('OMP_RUNE_CACHE') or os.environ.get('CARGO_TARGET_DIR')
    return Path(value) if value else DEFAULT_CACHE


CACHE = default_cache()


def command(output, args, cwd=None, timeout=360):
    """保留失败命令和完整输出，先决条件失败时不产生通过记录。"""
    print('运行', *args, flush=True)
    with (Path(output) / 'checks.txt').open('ab') as log:
        log.write(('\n> ' + ' '.join(map(str, args)) + '\n').encode())
        log.flush()
        subprocess.run(args, check=True, timeout=timeout, stdout=log, stderr=subprocess.STDOUT, cwd=cwd)


def verify_source(source, output):
    """固定提交允许部分检出。防止未跟踪的模块和清单混入实际构建。"""
    source = Path(source)
    if require_d_drive() and source.resolve().drive.lower() != 'd:':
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
def locked_project(source, output, temp=DEFAULT_TEMP, *, binary='rune-window'):
    """离屏和原生共用检查逻辑，稳定临时目录只替换本地源码位置以保留 Cargo 增量缓存。"""
    source = Path(source).resolve()
    verify_source(source, output)
    key = hashlib.sha256(
        f'{binary}\0{source.as_posix()}\0{PRODUCT.resolve().as_posix()}'.encode('utf-8')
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
    protocol = PRODUCT.parent / 'protocol'
    if 'path = "../../protocol"' in manifest:
        manifest = manifest.replace('path = "../../protocol"', f'path = "{protocol.as_posix()}"')
    manifest += f'\n[[bin]]\nname = "{binary}"\npath = "{PRODUCT.as_posix()}/window/src/main.rs"\n'
    _sync_bytes(folder / 'Cargo.toml', manifest.encode('utf-8'))
    _sync_bytes(folder / 'Cargo.lock', (PRODUCT / 'window/snapshot.lock').read_bytes())
    yield folder
