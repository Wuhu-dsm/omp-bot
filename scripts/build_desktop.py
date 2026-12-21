"""构建可直接启动的 Windows 单对话包。运行期只需 Rust 窗口、入口和内置 Bun/OMP。"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DESKTOP = ROOT / 'scripts/desktop'
if str(ROOT / 'scripts') not in sys.path:
    sys.path.insert(0, str(ROOT / 'scripts'))
from desktop.native_build import build_native  # noqa: E402
from desktop.native_package import LOCAL, M0, TEMP, command, configure, digest, install  # noqa: E402
from desktop.omp_source import UPSTREAM, revision, source_files  # noqa: E402
from desktop.rune_project import default_cache, locked_project, require_d_drive  # noqa: E402


def build_client(output):
    """成品和离屏验收包使用相同的 Rust 入口、Bun 和 OMP 提交。"""
    target = LOCAL / 'desktop'
    subprocess.run(['cargo', 'build', '--release', '--offline', '--locked', '--manifest-path',
                    ROOT / 'apps/desktop/Cargo.toml'], check=True, env=dict(os.environ, CARGO_TARGET_DIR=str(target)))
    shutil.copyfile(target / 'release/omp-bot.exe', output / 'omp-bot.exe')


BUNDLE = ROOT / 'scripts/bundle_omp.mts'


def cache_key(bun, fork):
    inputs = [bun, BUNDLE, Path(__file__), M0 / 'package.json', M0 / 'package-lock.json',
              DESKTOP / 'omp_source.py', M0 / 'check.mts', DESKTOP / 'native_package.py']
    return hashlib.sha256((fork + ''.join(map(digest, inputs))).encode()).hexdigest()


def inventory(folder):
    return {p.relative_to(folder).as_posix(): digest(p) for p in sorted(folder.rglob('*')) if p.is_file()}


def cache_inventory(folder):
    return {part: inventory(folder / part) for part in ('omp', 'verification')}


def prepare_omp(output):
    bun = Path(shutil.which('bun'))
    locked = revision()
    key = cache_key(bun, locked)
    cache = LOCAL / 'bundles' / key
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
            install(stage, output)
            # 仅供验证工具读取。保留实际编译的受保护源码及线协议定义，不分发依赖树。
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


def prepare(output):
    configure()
    if subprocess.check_output(['bun', '-v'], text=True).strip() != '1.4.5':
        raise RuntimeError('桌面包需要 Bun 1.4.5')
    if output.is_relative_to(ROOT) or (require_d_drive() and output.drive.lower() != 'd:'):
        raise ValueError('请指定仓库外新目录' + ('（D 盘）' if require_d_drive() else ''))
    output.mkdir(parents=True)
    prepare_omp(output)
    build_client(output)


def build_harness(source, output):
    """独立构建 native,test-harness 测试窗口，保持生产 --features native 洁净。"""
    cache = LOCAL / 'native-harness'
    cache.mkdir(parents=True, exist_ok=True)
    with locked_project(source, output, TEMP, binary='rune-window-harness') as project:
        subprocess.run(['cargo', 'build', '--release', '--offline', '--locked', '--no-default-features',
                        '--features', 'native,test-harness', '-j', '8'],
                       cwd=project, check=True, env=dict(os.environ, CARGO_TARGET_DIR=str(cache)))
    (output / 'harness-bin').mkdir(exist_ok=True)
    window = output / 'harness-bin/rune-window-harness.exe'
    shutil.copyfile(cache / 'release/rune-window-harness.exe', window)
    record = dict(harness=True, omp_fork=revision(),
                  files={window.relative_to(output).as_posix(): digest(window)})
    (output / 'harness.json').write_text(json.dumps(record, indent=2) + '\n', encoding='utf8')
    print('前台测试窗口', window)
    return window


def finish(source, output, headless, *, harness=False):
    if harness:
        build_harness(source, output)
        return
    if headless:
        cache = default_cache()
        # 冻结回放也使用这个缓存。两个入口必须各自链接，避免覆盖运行中的窗口。
        with locked_project(source, output, TEMP, binary='rune-client-check') as project:
            subprocess.run(['cargo', 'build', '--offline', '--locked', '--no-default-features',
                            '--features', 'native,snapshot', '-j', '8'],
                           cwd=project, check=True, env=dict(os.environ, CARGO_TARGET_DIR=str(cache)))
        (output / 'rune-bin').mkdir(exist_ok=True)
        window = output / 'rune-bin/rune-window.exe'
        shutil.copyfile(cache / 'debug/rune-client-check.exe', window)
    else:
        window = build_native(source, output, LOCAL / 'native')
    files = [output / 'omp-bot.exe', window]
    record = dict(headless=headless, omp_fork=revision(),
                  files={file.relative_to(output).as_posix(): digest(file) for file in files})
    record['files'].update({'omp/' + name: value for name, value in inventory(output / 'omp').items()})
    (output / 'desktop.json').write_text(json.dumps(record, indent=2) + '\n', encoding='utf8')
    print('离屏验收包' if headless else '可启动客户端', output / 'omp-bot.exe')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--headless', action='store_true', help='仅供自动化。编译支持 Rune 离屏交互的测试窗口')
    mode.add_argument('--harness', action='store_true', help='独立编译 native,test-harness 前台测试窗口')
    args = parser.parse_args()
    if args.harness:
        configure()
        out = args.output.resolve()
        if out.is_relative_to(ROOT) or (require_d_drive() and out.drive.lower() != 'd:'):
            raise ValueError('请指定仓库外新目录' + ('（D 盘）' if require_d_drive() else ''))
        out.mkdir(parents=True)
        finish(args.source.resolve(), out, False, harness=True)
    else:
        prepare(args.output.resolve())
        finish(args.source.resolve(), args.output.resolve(), args.headless)
