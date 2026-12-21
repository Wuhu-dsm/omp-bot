"""Windows 宿主与输入归属回归。只在 D 盘隔离副本中运行。"""
import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
M0 = ROOT / 'scripts/m0'
BASE = Path('D:/Codex')
CACHE = BASE / 'cache/omp-room-proof'
TEMP = BASE / 'tmp/omp-room-proof'
OUTPUT = BASE / 'outputs/omp-room-proof'


def configure():
    if sys.platform != 'win32' or platform.machine().lower() != 'amd64' or not __debug__:
        raise SystemExit('请在 Windows x64 上使用启用断言的 Python 运行')
    for folder in (CACHE, TEMP, OUTPUT):
        folder.mkdir(parents=True, exist_ok=True)
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(M0))
    os.environ.update(TMP=str(TEMP), TEMP=str(TEMP), TMPDIR=str(TEMP),
                      XDG_CACHE_HOME=str(CACHE), BUN_INSTALL_CACHE_DIR=str(CACHE / 'bun'),
                      npm_config_cache=str(CACHE / 'npm'), CARGO_TARGET_DIR=str(CACHE / 'target'))
    if not os.environ.get('CARGO_HOME', '').lower().startswith('d:'):
        os.environ['CARGO_HOME'] = str(CACHE / 'cargo')
    return Path(tempfile.mkdtemp(prefix='windows-', dir=OUTPUT))


def command(output, args, cwd=HERE):
    """保留失败命令和完整输出，先决条件失败时不产生通过记录。"""
    print('运行', *args, flush=True)
    with (output / 'checks.txt').open('ab') as log:
        log.write(('\n> ' + ' '.join(map(str, args)) + '\n').encode())
        log.flush()
        subprocess.run(args, check=True, timeout=360, stdout=log, stderr=subprocess.STDOUT, cwd=cwd)


def manifest(output, exe, args):
    def version(*args):
        return subprocess.check_output(args, cwd=HERE, text=True).strip()

    from omp_source import DIRECT, revision

    files = [ROOT / 'apps/desktop/src/rpc.rs', *sorted(HERE.glob('*.py')), *sorted(HERE.glob('src/*.rs')), HERE / 'Cargo.toml',
             HERE / 'Cargo.lock', HERE / 'workflow_idle.mts', M0 / 'package.json', M0 / 'package-lock.json',
             *sorted(HERE.glob('*.json')), M0 / 'check.mts', M0 / 'composer-feedback.mts', *sorted(M0.glob('*.py'))]
    hashes = {p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
    record = dict(os=platform.platform(), cpu=platform.processor(), python=platform.python_version(),
                  commit=version('git', 'rev-parse', 'HEAD'), rust=version('rustc', '-V'),
                  npm=version('npm.cmd', '-v'), bun=version('bun', '-v'), omp='19.8.6',
                  control=args.switch_control, tasks=vars(args), sha256=hashes,
                  omp_fork=revision(), direct_control=DIRECT,
                  host_sha256=hashlib.sha256(exe.read_bytes()).hexdigest())
    (output / 'manifest.json').write_text(json.dumps(record, indent=2), encoding='utf-8')
    if record['bun'] != '1.4.5':
        raise RuntimeError('本轮对照要求 Bun 1.4.5')


def install(root, output, *, control=False):
    """桌面默认装载受保护源码。仅隔离的宿主对照可选择直传版本。"""
    from omp_source import DIRECT, UPSTREAM, materialize, revision

    for name in ('package.json', 'package-lock.json'):
        shutil.copyfile(M0 / name, root / name)
    command(output, ['npm.cmd', 'ci', '--prefer-offline', '--ignore-scripts', '--no-fund', '--no-audit'], root)
    packages = root / 'node_modules/@oh-my-pi'
    assert json.loads((packages / 'pi-coding-agent/package.json').read_bytes())['version'] == '19.8.6'
    materialize(root, UPSTREAM, DIRECT if control else revision())
    os.environ.update(M0_ROOT=str(root), M0_TYPES_ROOT=str(root))
    check_types(root, output, protected=not control)


def check_types(root, output, *, protected):
    """受保护构建逐一检查 POSIX 基线以外的 Fork 源码。"""
    from omp_source import POSIX, revision, source_files
    extra = [name for name, _, _ in source_files(POSIX, revision())] if protected else []
    command(output, ['bun', M0 / 'check.mts', *extra], root)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--switch-control', action='store_true', help='另跑三轮未保护的跨会话直传对照')
    parser.add_argument('--ownership', action='store_true', help='验证受保护的输入与代理发送')
    parser.add_argument('--replay', action='store_true', help='录制并复验 TSP 负载')
    args = parser.parse_args()
    output = configure()
    print('证据目录', output, flush=True)
    for task in ('fmt --check', 'check --locked --all-targets', 'clippy --locked --all-targets -- -D warnings',
                 'test --locked', 'build --release --locked', 'tree --locked -e features'):
        command(output, ['cargo', *task.split()])
    exe = CACHE / 'target/release/host.exe'
    manifest(output, exe, args)
    with tempfile.TemporaryDirectory(prefix='omp-install-', dir=TEMP) as folder:
        control = args.switch_control or args.replay or not args.ownership
        install(Path(folder), output, control=control)
        if control:
            os.environ['OMP_CONTROL_LEGACY_ENV'] = '1'
        try:
            if args.switch_control or not any(vars(args).values()):
                from host_test import verify
                verify(exe, output, setup=True)
                verify(exe, output, setup=False)
            if args.switch_control:
                from switch_control import reproduce
                for n in range(1, 4):
                    reproduce(exe, output, n)
            if args.replay:
                import replay
                replay.verify(exe, output)
        finally:
            os.environ.pop('OMP_CONTROL_LEGACY_ENV', None)
        if args.ownership:
            import ownership_test
            if control:
                from omp_source import DIRECT, materialize, revision
                materialize(Path(folder), DIRECT, revision())
                check_types(Path(folder), output, protected=True)
            ownership_test.verify(exe, output)
            feedback = Path(folder) / 'composer-feedback.mts'
            shutil.copyfile(M0 / feedback.name, feedback)
            command(output, ['bun', '--no-install', feedback.name], Path(folder))
    print('所选 Windows 宿主复验已完成。未包含原生界面。')


if __name__ == '__main__':
    main()
