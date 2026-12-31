"""Shared gate utilities. Only pass explicitly safe variables to child processes."""
from __future__ import annotations

import hashlib
import os
import subprocess
from pathlib import Path

SDK = 'vendor/oh-my-pi'
REVISION = '3766207235cff9469925705895436938820722e6'
VERSION = '19.8.14'
BUN = '1.5.0'
MILESTONES = ('0', '1', '2', '3.0', '3', '4', '5', '6', '7', '8', '9')
SAFE_KEYS = (
    'PATH', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'SystemDrive',
    'ProgramFiles', 'ProgramFiles(x86)', 'DEVELOPER_DIR', 'SDKROOT',
    'VCToolsInstallDir', 'WindowsSdkDir', 'WindowsSDKVersion', 'INCLUDE', 'LIB', 'LIBPATH',
)

def shard_count(jobs: int, files: int | None = None) -> int:
    return max(6, 2 * jobs) if files is None else files


def acceptance_report(milestone: str) -> str:
    if milestone not in MILESTONES:
        raise ValueError(f'unknown acceptance milestone: {milestone}')
    return f'docs/acceptance/m{milestone}.md'


def isolated_environment(root: Path) -> dict[str, str]:
    root = root.resolve(strict=True)
    env = {key: os.environ[key] for key in SAFE_KEYS if key in os.environ}
    for folder, keys in (
        ('home', ('HOME', 'USERPROFILE')), ('bot', ('OMP_BOT_HOME',)),
        ('agent', ('PI_CODING_AGENT_DIR',)), ('daemon', ('OMP_DAEMON_DIR',)),
        ('tmp', ('TEMP', 'TMP', 'TMPDIR', 'BUN_TMPDIR')),
        ('config', ('XDG_CONFIG_HOME',)), ('data', ('XDG_DATA_HOME',)),
        ('roaming', ('APPDATA',)), ('local', ('LOCALAPPDATA',)),
        ('cache', ('XDG_CACHE_HOME',)), ('bun', ('BUN_INSTALL_CACHE_DIR',)),
        ('transpile', ('BUN_RUNTIME_TRANSPILER_CACHE_PATH',)),
    ):
        path = root / folder
        path.mkdir(exist_ok=True)
        if path.is_symlink() or path.resolve() != path:
            raise ValueError(f'isolation path escapes profile: {path}')
        env.update(dict.fromkeys(keys, str(path)))
    return dict(env, LANG='en_US.UTF-8', GIT_CONFIG_GLOBAL=str(root / 'home/.gitconfig'),
                GIT_CONFIG_NOSYSTEM='1', GIT_TERMINAL_PROMPT='0', PYTHONDONTWRITEBYTECODE='1',
                BUN_CONFIG_NO_INSTALL='1', BUN_CONFIG_NO_LOGS='1')


def git(root: Path, *args: str) -> str:
    return subprocess.check_output(
        ['git', *args], cwd=root, encoding='utf-8',
    ).rstrip('\n')


def reject_private(path: Path | str):
    name = os.path.basename(path).casefold()
    if name.startswith('.env') or name in ('auth.db', 'credentials.json', 'kimi.key'):
        raise ValueError('remove private configuration from the candidate')


def paths(root: Path) -> set[str]:
    entries = git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard')
    files = set(entries.split('\0')) - {''}
    for name in files:
        reject_private(Path(name))
    return {name for name in files if (root / name).exists()}


def file_hash(path: Path | str, *, buffer: memoryview | None = None) -> str:
    if buffer is None:
        buffer = memoryview(bytearray(64 * 1024))
    content = hashlib.sha256()
    with open(path, 'rb', buffering=0) as src:
        while count := src.readinto(buffer):
            content.update(buffer[:count])
    return content.hexdigest()


def digest(root: Path, files: set[str], snapshot=None) -> str:
    combined = hashlib.sha256()
    for name in sorted(files):
        path = root / name
        reject_private(path)
        if not path.is_file() or path.is_symlink() or path.resolve() != root.resolve() / name:
            raise ValueError(f'invalid source path: {name}')
        mode, checksum = path.stat().st_mode & 0o777, file_hash(path)
        if snapshot is not None:
            snapshot[name] = [checksum, mode]
        combined.update(name.encode() + b'\0' + mode.to_bytes(2, 'big') + bytes.fromhex(checksum))
    return combined.hexdigest()


def candidate(root: Path, snapshot=None) -> dict:
    files = paths(root) - {SDK}
    specs = {p for p in files if p.startswith('docs/manual-acceptance/')}
    reports = {'docs/acceptance.md', *(acceptance_report(m) for m in MILESTONES)}
    report = {p for p in files if p in reports or p.startswith('docs/acceptance-assets/')}
    sources = {p for p in files if p.startswith(('clients/', 'runtime/', 'scripts/', 'assets/'))
               or p in ('package.json', 'bun.lock', '.gitmodules', 'bunfig.toml')}
    return {
        'head': git(root, 'rev-parse', 'HEAD'),
        'sdk': git(root, 'ls-files', '--stage', '--', SDK),
        'source_sha256': digest(root, sources, snapshot),
        'spec_sha256': digest(root, specs, snapshot),
        'docs_sha256': digest(root, files - sources - specs - report, snapshot),
        'report_sha256': digest(root, report, snapshot),
    }
