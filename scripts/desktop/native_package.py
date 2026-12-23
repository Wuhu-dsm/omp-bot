"""Windows 验证包与桌面构建共用环境配置、OMP 安装与运行期模块检查。"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from desktop.omp_source import DIRECT, POSIX, UPSTREAM, materialize, revision, source_files
from desktop.rune_project import ROOT, command, require_d_drive

DESKTOP = ROOT / 'scripts/desktop'
M0 = ROOT / 'scripts/m0'
NATIVE = ROOT / 'experiments/native-selection'
RUNE = NATIVE / 'rune'
BASE = Path('D:/Codex')
CACHE = BASE / 'cache/omp-room-proof'
OUTPUT = BASE / 'outputs/omp-m1'
TEMP = BASE / 'tmp/omp-m1'
LOCAL = BASE / 'cache/omp-m1'
PROGRAM = Path('driver/experiments/native-selection/rune/native_package.py')
ENTRY = ('pi-coding-agent/src/cli.ts', 'pi-coding-agent/src/rpc.ts',
         'pi-coding-agent/src/main.ts', 'pi-coding-agent/src/modes/interactive-mode.ts',
         'pi-coding-agent/src/ui/overlays/panels/approval-dialog.tsx',
         'pi-tui/src/host.ts', 'pi-tui/src/term/projection.ts', 'pi-tui/src/driver/index.ts',
         'pi-tui/src/driver/ownership.ts', 'pi-wire/src/tsp.ts')


def configure():
    """沿用宿主验证的缓存，所有新进程、临时目录和可配置缓存都在 D 盘。"""
    if sys.platform != 'win32' or not __debug__ or sys.maxsize < 2**32:
        raise RuntimeError('请使用启用断言的 Windows x64 Python')
    for folder in (CACHE, TEMP, LOCAL, OUTPUT):
        folder.mkdir(parents=True, exist_ok=True)
    os.environ.update(TMP=str(TEMP), TEMP=str(TEMP), TMPDIR=str(TEMP), XDG_CACHE_HOME=str(CACHE),
                      BUN_INSTALL_CACHE_DIR=str(CACHE / 'bun'), npm_config_cache=str(CACHE / 'npm'),
                      CARGO_HOME=str(LOCAL / 'cargo'), CARGO_TARGET_DIR=str(CACHE / 'target'),
                      RUSTUP_TOOLCHAIN='1.99.1', PYTHONDONTWRITEBYTECODE='1', PYTHONUTF8='1')
    tempfile.tempdir = str(TEMP)


def digest(path):
    with Path(path).open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def dll_info(pid):
    """只列本次创建的原生进程已装入的模块名。不要记录进程目录或其他应用。"""
    import win32api
    import win32process

    handle = win32api.OpenProcess(0x410, False, pid)
    try:
        return sorted({Path(win32process.GetModuleFileNameEx(handle, m)).name.lower()
                       for m in win32process.EnumProcessModules(handle)})
    finally:
        handle.Close()


def runtime(d, *, allow_webview=False):
    """受测窗口和所有权记录必须指向同一 PID。静态导入与实际加载分别保留。"""
    assert d.proc.poll() is None and d.pid == d.proc.pid
    names = dll_info(d.pid)
    d.record('modules', pid=d.pid, dlls=names)
    assert d.exe.name.lower() in names and 'user32.dll' in names
    assert not any(n.startswith(('mshtml', 'ieframe', 'chrome', 'webview2', 'electron', 'libcef'))
                   for n in names)
    # 基线与未确认外链场景禁止加载 EmbeddedBrowserWebView.dll；仅 M2.5 确认抽屉模式按需允许。
    if not allow_webview:
        assert 'embeddedbrowserwebview.dll' not in names
    return names


def check_types(root, output, *, protected):
    """受保护构建逐一检查 POSIX 基线以外的 Fork 源码。"""
    extra = [name for name, _, _ in source_files(POSIX, revision())] if protected else []
    command(output, ['bun', M0 / 'check.mts', *extra], root)


def install(root, output, *, control=False):
    """桌面默认装载受保护源码。仅隔离的宿主对照可选择直传版本。"""
    for name in ('package.json', 'package-lock.json'):
        shutil.copyfile(M0 / name, root / name)
    command(output, ['npm.cmd', 'ci', '--prefer-offline', '--ignore-scripts', '--no-fund', '--no-audit'], root)
    packages = root / 'node_modules/@oh-my-pi'
    assert json.loads((packages / 'pi-coding-agent/package.json').read_bytes())['version'] == '19.8.6'
    materialize(root, UPSTREAM, DIRECT if control else revision())
    os.environ.update(M0_ROOT=str(root), M0_TYPES_ROOT=str(root))
    check_types(root, output, protected=not control)


def check(folder):
    """用户演示也校验锁定的程序包，不自动下载、安装或替换组件。"""
    folder = Path(folder).resolve(strict=True)
    if require_d_drive() and folder.drive.lower() != 'd:':
        raise ValueError('程序包需要在 D 盘')
    manifest = json.loads((folder / 'package.json').read_bytes())
    for name, expected in manifest['files'].items():
        path = (folder / name).resolve(strict=True)
        if not path.is_relative_to(folder) or digest(path) != expected:
            raise RuntimeError(f'验证包文件不符，请重新构建 {name}')
    if digest(shutil.which('bun')) != manifest['bun_sha256']:
        raise RuntimeError('Bun 版本已改变，请先复验')
    root = folder / 'omp'
    os.environ.update(M0_ROOT=str(root), M0_TYPES_ROOT=str(root))
    return folder / 'host.exe', folder / 'rune-bin/rune-window.exe', manifest


def shortcut(folder):
    """仅在本次验证目录中放一个用户主动点击的无终端启动入口。"""
    import pythoncom
    from win32com.shell import shell

    python = Path(sys.executable).with_name('pythonw.exe').resolve(strict=True)
    link = pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None, pythoncom.CLSCTX_INPROC_SERVER,
                                     shell.IID_IShellLink)
    link.SetPath(str(python))
    link.SetArguments(subprocess.list2cmdline(['-B', '-X', 'utf8', str(folder / PROGRAM),
                                               '--demo', str(folder)]))
    link.SetWorkingDirectory(str(folder))
    link.SetDescription('运行 Rune 本地回环演示，关闭窗口后清理临时会话')
    link.QueryInterface(pythoncom.IID_IPersistFile).Save(str(folder / '启动 Rune.lnk'), 0)


def prepare(source, folder):
    """全新 OMP 副本带保护差异，与同一轮的原生宿主和 Rune 构建一起保存。"""
    from desktop.native_build import build_native

    folder = folder.resolve()
    if (require_d_drive() and folder.drive.lower() != 'd:') or folder.exists() or folder.is_relative_to(ROOT):
        raise ValueError('请选择仓库外尚不存在的构建目录' + ('（D 盘）' if require_d_drive() else ''))
    folder.mkdir(parents=True)
    version = subprocess.check_output(['bun', '-v'], text=True).strip()
    if version != '1.4.5':
        raise RuntimeError('复验需要 Bun 1.4.5')
    command(folder, ['cargo', 'build', '--release', '--locked', '--offline'], cwd=NATIVE)
    host = folder / 'host.exe'
    shutil.copyfile(CACHE / 'target/release/host.exe', host)
    window = build_native(source.resolve(), folder, LOCAL / 'native')
    root = folder / 'omp'
    root.mkdir()
    install(root, folder)
    files = [host, window, folder / 'native-build.json', root / 'package-lock.json']
    files += [root / 'node_modules/@oh-my-pi' / file for file in ENTRY]
    # 演示不依赖用户随后检出的分支，也不会读取下一次试验的脚本。
    for directory in (DESKTOP, M0, NATIVE, RUNE):
        for path in sorted(directory.glob('*.py')):
            dest = folder / 'driver' / path.relative_to(ROOT)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, dest)
            files.append(dest)
    idle_mts = NATIVE / 'workflow_idle.mts'
    idle_dest = folder / 'driver' / idle_mts.relative_to(ROOT)
    idle_dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(idle_mts, idle_dest)
    files.append(idle_dest)
    compile_inputs = [DESKTOP / 'omp_source.py', ROOT / 'apps/desktop/src/rpc.rs',
                      *sorted((NATIVE / 'src').rglob('*.rs')), NATIVE / 'Cargo.lock',
                      NATIVE / 'Cargo.toml', M0 / 'check.mts']
    info = dict(bun=version, omp='19.8.6', omp_fork=revision(), bun_sha256=digest(shutil.which('bun')),
                host_sha256=digest(host), ui_sha256=digest(window),
                host_inputs={f.relative_to(ROOT).as_posix(): digest(f) for f in compile_inputs},
                files={f.relative_to(folder).as_posix(): digest(f) for f in files})
    (folder / 'package.json').write_text(json.dumps(info, indent=2) + '\n', encoding='utf8')
    check(folder)
    shortcut(folder)
    print('已核对验证包', folder, flush=True)


def dispatch(args):
    configure()
    if args.prepare:
        return prepare(*args.prepare)
    host, exe, _ = check(args.demo or args.check_demo)
    out = Path(tempfile.mkdtemp(prefix='demo-', dir=OUTPUT))
    if str(RUNE) not in sys.path:
        sys.path.insert(0, str(RUNE))
    from live_demo import demo
    if args.check_demo:
        print('验收目录', out, flush=True)
    result = demo(host, exe, out, smoke=bool(args.check_demo))
    if args.check_demo:
        print(result, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--prepare', nargs=2, type=Path, metavar=('Rune源码', '新目录'))
    mode.add_argument('--demo', type=Path, metavar='已构建目录')
    mode.add_argument('--check-demo', type=Path, metavar='已构建目录')
    args = parser.parse_args()
    dispatch(args)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        if sys.stderr is not None:
            raise
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, '本地演示出现异常。请核对程序包和本轮清理记录。', 'omp-bot', 16)
        sys.exit(1)
