"""只构建并静态审查 Windows x64 原生 Rune 窗口，不启动任何窗口或宿主。"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tomllib

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from desktop.rune_project import (
    LOCK_SHA256,
    PRODUCT,
    REV,
    ROOT,
    TREE,
    locked_project,
    require_d_drive,
    verify_source,
)

TOOLCHAIN = '1.99.1'
FLAGS = ['--locked', '--offline', '--no-default-features', '--features', 'native']
EXE = 'rune-window.exe'
TOOLS = {'snapshot', 'tooling', 'devtools', 'headless', 'test-hooks', 'hot', 'frame-profile',
         'memory-inspect', 'webgl', 'web-browser', 'web-audio', 'web-surface', 'web-video'}
# M2.5 外链抽屉通过 LoadLibraryW 按需动态加载系统 EmbeddedBrowserWebView.dll，零新增 crate、零静态导入。
WEB = ('wry', 'webkit', 'webview', 'web-sys', 'wasm-bindgen', 'electron', 'tauri', 'cef', 'libcef')


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def drive(path):
    path = Path(path).resolve()
    if require_d_drive():
        require(path.drive.lower() == 'd:', f'构建路径必须在 D 盘 {path}')
    return path


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def inputs():
    files = [PRODUCT / name for name in ('Cargo.toml', 'Cargo.lock', 'window/Cargo.toml', 'window/snapshot.lock')]
    files.extend(Path(__file__).with_name(name) for name in ('rune_project.py', 'native_build.py'))
    protocol = PRODUCT.parent / 'protocol'
    protocol_toml = protocol / 'Cargo.toml'
    if protocol_toml.is_file():
        files.append(protocol_toml)
    protocol_src = protocol / 'src'
    if protocol_src.is_dir():
        files.extend(file for file in sorted(protocol_src.rglob('*')) if file.is_file())
    has_protocol = protocol_toml.is_file() or protocol_src.is_dir()
    for rel in ('surface.rs', 'mounted_panel.rs', 'attachments/policy.rs'):
        candidate = ROOT / 'apps/desktop/src' / rel
        if candidate.is_file() or not has_protocol:
            files.append(candidate)
    for src in ('src', 'window/src'):
        files.extend(file for file in sorted((PRODUCT / src).rglob('*')) if file.is_file())
    return {file.relative_to(ROOT).as_posix(): digest(file) for file in files}


def dependencies(tree, manifest):
    """按版本区分应用与同名的上游 rune-window。仅审查 Windows 实际解析的依赖。"""
    expected = {'retained-paint', 'partial-damage', 'uber-shaders', 'png', 'text-edit', 'virtual-list'}
    expected.update(manifest['dependencies']['rune']['features'])
    expected.update(f[5:] for f in manifest['features']['native'] if f.startswith('rune/'))
    packages = {}
    for line in tree.splitlines():
        package, sep, features = line.removesuffix(' (*)').partition('|')
        name, version, *_ = package.split()
        require(sep and not name.startswith(WEB), f'异常依赖 {line}')
        flags = set(filter(None, features.split(',')))
        require(not flags.intersection(TOOLS), f'启用了非原生特性 {line}')
        if name == 'rune-devtools':
            require(flags == expected.intersection({'png', 'cpu-boot'}), '检查 rune-devtools 转发的特性')
        if name == 'rune-headless':
            require(flags <= {'default'}, '检查 rune-headless 的额外特性')
        packages.setdefault(f'{name} {version}', set()).update(flags)
    app = manifest['package']
    require(packages.get(f"{app['name']} v{app['version']}") == {'native'}, '窗口只能启用 native')
    rune = [features for name, features in packages.items() if name.startswith('rune v')]
    require(len(rune) == 1 and expected <= rune[0], 'Rune 实际特性与原生清单不一致')
    return {k: sorted(v) for k, v in sorted(packages.items())}


def release_artifact(log, exe):
    events = (json.loads(line) for line in log.splitlines())
    artifacts = [event for event in events if event['reason'] == 'compiler-artifact'
                 and event['target']['name'] == 'rune-window' and event.get('executable')]
    require(len(artifacts) == 1, 'Cargo 未报告唯一窗口产物')
    app = artifacts[0]
    profile = app['profile']
    require(Path(app['executable']).resolve() == exe and app['features'] == ['native']
            and not profile['debug_assertions'] and not profile['test']
            and not profile['debuginfo'] and profile['opt_level'] != '0', '原生发布产物与构建设置不符')
    return profile


def dumpbin():
    tool = shutil.which('dumpbin.exe')
    if tool:
        return Path(tool)
    vswhere = Path(os.environ['ProgramFiles(x86)']) / 'Microsoft Visual Studio/Installer/vswhere.exe'
    found = subprocess.check_output([vswhere, '-latest', '-products', '*', '-utf8', '-find',
                                     r'VC\Tools\MSVC\**\bin\Hostx64\x64\dumpbin.exe'], encoding='utf-8')
    require(found.strip(), '未安装 MSVC x64 dumpbin')
    return Path(found.splitlines()[0])


def inspect_exe(exe, dump):
    require(re.search(r'(?im)^\s*8664\s+.*\(x64\)', dump), '目标不是 Windows x64')
    dlls = sorted(set(re.findall(r'(?im)^\s*([\w.-]+\.dll)\s*$', dump.lower())))
    require('kernel32.dll' in dlls and 'user32.dll' in dlls, '未取得原生窗口的 PE 导入表')
    for name in dlls:
        require(not name.startswith(WEB + ('mshtml', 'ieframe', 'chrome', 'dbgeng', 'embeddedbrowserwebview'))
                and not re.match(r'(?:vcruntime|msvcp|ucrtbase).*d\.dll$', name), f'异常导入 {name}')
    data = exe.read_bytes().lower()
    require('comdlg32.dll' in dlls and b'getopenfilenamew' in data, '缺少原生文件选择器')
    for mark in ('omp_snapshot', 'omp_sample', 'omp_click', 'webview2loader.dll', 'libcef.dll',
                 'chrome_elf.dll', 'mshtml.dll', 'electron.exe'):
        require(mark.encode() not in data and mark.encode('utf-16le') not in data, f'异常分发标识 {mark}')
    return dlls


def distribution(folder, sha):
    exe = folder / EXE
    require(list(folder.iterdir()) == [exe] and not exe.is_symlink() and digest(exe) == sha,
            '分发目录含额外文件或窗口摘要不匹配')
    return exe


def build_native(source, output, cache):
    """传入独立的证据目录与 CARGO_TARGET_DIR，返回仅含已审查窗口的目录中的 exe。"""
    source, output, cache = map(drive, (source, output, cache))
    drive(PRODUCT)
    old_home = Path(os.environ.get('CARGO_HOME', ''))
    home = (
        old_home
        if old_home.is_absolute() and (not require_d_drive() or old_home.drive.lower() == 'd:')
        else cache / 'cargo-home'
    )
    temp = drive(cache / 'tmp')
    for folder in (output, cache, drive(home), temp):
        folder.mkdir(parents=True, exist_ok=True)
    report, package = output / 'native-build.json', output / 'rune-bin'
    require(not report.exists() and not package.exists(), '请为此轮提供新的证据目录')
    env = dict(os.environ, CARGO_HOME=str(home), CARGO_TARGET_DIR=str(cache), RUSTUP_TOOLCHAIN=TOOLCHAIN,
               TMP=str(temp), TEMP=str(temp), TMPDIR=str(temp), XDG_CACHE_HOME=str(cache), VSLANG='1033')
    require(re.search(r'\.args\(\s*\[\s*\]\s*\)',
                      (PRODUCT / 'window/src/live/mod.rs').read_text(encoding='utf-8')),
            '请核对原生 App 的参数入口')
    before = inputs()
    with locked_project(source, output, temp) as folder:
        def run(name, args):
            print('运行', *args, flush=True)
            dest = output / f'native-{name}.log'
            with dest.open('wb') as stdout, (output / 'native-commands.log').open('ab') as log:
                log.write(('\n> ' + subprocess.list2cmdline(args) + '\n').encode())
                log.flush()
                subprocess.run(args, cwd=folder, env=env, check=True, stdout=stdout, stderr=log, timeout=1800)
            return dest.read_text(encoding='utf-8', errors='replace').strip()

        rust, cargo = run('rust', ['rustc', '-vV']), run('cargo', ['cargo', '-V'])
        require(f'release: {TOOLCHAIN}' in rust and 'host: x86_64-pc-windows-msvc' in rust
                and cargo.startswith(f'cargo {TOOLCHAIN} '), 'Rust 工具链或目标平台不符')
        tree = run('tree', ['cargo', 'tree', *FLAGS, '-e', 'normal,build', '--prefix', 'none',
                            '--format', '{p}|{f}'])
        manifest = tomllib.loads((folder / 'Cargo.toml').read_text(encoding='utf-8'))
        packages = dependencies(tree, manifest)
        build = run('artifacts', ['cargo', 'build', '--release', *FLAGS, '--bin', 'rune-window',
                                  '--message-format=json-render-diagnostics', '-j', '8'])
        exe = drive(cache / 'release' / EXE)
        profile = release_artifact(build, exe)
        require(digest(folder / 'Cargo.lock') == LOCK_SHA256, '构建过程中依赖锁发生变化')
        verify_source(source, output)
        require(before == inputs(), '构建过程中本地源码发生变化')
        sha = digest(exe)
        pe = run('imports', [str(dumpbin()), '/nologo', '/headers', '/dependents', str(exe)])
        dlls = inspect_exe(exe, pe)
    package.mkdir()
    shutil.copyfile(exe, package / EXE)
    window = distribution(package, sha)
    result = dict(revision=REV, tree=TREE, lock=LOCK_SHA256, rust=rust, cargo=cargo, profile=profile,
                  inputs=before, packages=packages, imports=dlls, window=sha, bytes=window.stat().st_size,
                  files=[window.relative_to(output).as_posix()])
    report.write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
    return window


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('cache', type=Path)
    args = parser.parse_args()
    print('已审查窗口', build_native(args.source, args.output, args.cache))


if __name__ == '__main__':
    main()
