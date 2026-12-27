"""Modular invariant helpers for scripts/gate.py."""

import hashlib
import os
import subprocess
from pathlib import Path


def isolated_environment(root: Path) -> dict[str, str]:
    """Build a child-only profile. Resolve the installed toolchain before replacing HOME."""
    root = root.resolve(strict=True)
    env = {
        k: v for k, v in os.environ.items()
        if not k.upper().endswith(('_API_KEY', '_AUTH_TOKEN', '_OAUTH_TOKEN', '_BASE_URL', '_API_BASE'))
        and not k.upper().startswith(('OMP_', 'PI_', 'AWS_', 'AZURE_', 'GOOGLE_'))
        and k.upper() not in ('GITHUB_TOKEN', 'GH_TOKEN', 'COPILOT_GITHUB_TOKEN')
    }
    for key, default in [('CARGO_HOME', '.cargo'), ('RUSTUP_HOME', '.rustup'), ('BUN_INSTALL', '.bun')]:
        env.setdefault(key, str(Path.home() / default))
    for folder, keys in (
        ('home', ('HOME', 'USERPROFILE')), ('omp_bot_home', ('OMP_BOT_HOME',)),
        ('pi_coding_agent', ('PI_CODING_AGENT_DIR',)), ('omp_daemon', ('OMP_DAEMON_DIR',)),
        ('tmp', ('TEMP', 'TMP', 'TMPDIR', 'BUN_TMPDIR')),
        ('config', ('XDG_CONFIG_HOME',)), ('data', ('XDG_DATA_HOME',)),
        ('roaming', ('APPDATA',)), ('local', ('LOCALAPPDATA',)),
        ('cache', ('XDG_CACHE_HOME',)), ('bun', ('BUN_INSTALL_CACHE_DIR',)),
        ('transpile', ('BUN_RUNTIME_TRANSPILER_CACHE_PATH',)),
    ):
        path = root / folder
        path.mkdir(exist_ok=True)
        if path.resolve().parent != root:
            raise ValueError(f'isolation path escapes profile: {path}')
        env.update(dict.fromkeys(keys, str(path)))
    env['GIT_CONFIG_GLOBAL'] = str(root / 'home/.gitconfig')
    return env


def _file_hash(path: Path) -> str:
    content = hashlib.sha256()
    with path.open('rb') as src:
        for block in iter(lambda: src.read(1024 * 1024), b''):
            content.update(block)
    return content.hexdigest()


def _digest(base: Path, paths: list[Path]) -> str:
    digest = hashlib.sha256()
    for path in sorted(set(paths)):
        digest.update(path.relative_to(base).as_posix().encode() + b'\0')
        if not path.is_file():
            digest.update(b'missing\0')
            continue
        digest.update(bytes.fromhex(_file_hash(path)))
    return digest.hexdigest()


def candidate(root: Path, exe: Path | None = None, flow: Path | None = None, portable: bool = False) -> dict:
    """Identify this run's inputs, including dirty/untracked code. Never reuse another run."""
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=root).decode().strip()

    paths = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
                'crates', 'runtime', 'scripts', '.agents/skills/omp-bot-ui-qa', 'Cargo.*', 'bun.*',
                'package.json', 'tsconfig*.json', '.cargo', 'rust-toolchain*')
    inputs = [root / p for p in paths.split('\0') if p and not p.endswith('.md') and not Path(p).name.startswith('.env')]
    if not portable:
        inputs += list((root / 'vendor/oh-my-pi/packages/natives/native').glob('pi_natives.*.node'))
    result = {
        'kind': 'package' if portable else 'qa-tooling' if exe else 'source',
        'head': git('rev-parse', 'HEAD'), 'source_sha256': _digest(root, inputs),
        'spec_sha256': _digest(root, list((root / 'docs/manual-acceptance').glob('m[0-9]*.md'))),
        'config_sha256': hashlib.sha256('\0'.join(os.environ.get(k, '') for k in (
            'RUSTFLAGS', 'CARGO_BUILD_TARGET', 'CARGO_PROFILE_DEV_DEBUG', 'BUN_OPTIONS', 'RUST_TEST_THREADS',
        )).encode()).hexdigest(),
    }
    if exe:
        result['exe_sha256'] = _file_hash(exe)
    if portable:
        # The runtime is delivered with the exe. Never walk the user's data/ or auth files.
        runtime = exe.parent / 'runtime'
        delivered = [p for p in runtime.rglob('*') if p.is_file() and not p.name.startswith('.env')]
        if not delivered:
            raise ValueError('missing portable runtime')
        result['package_sha256'] = _digest(exe.parent, [exe, *delivered])
    if flow:
        result['flow_sha256'] = _file_hash(flow)
    return result
