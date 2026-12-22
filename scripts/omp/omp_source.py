"""从 vendor/oh-my-pi 子模块的 Git 对象读取锁定提交与受限源码差异。"""
import hashlib
import os
from pathlib import Path
import re
import subprocess

PROJECT = Path(__file__).resolve().parents[2]
MODULE = 'vendor/oh-my-pi'
FORK = PROJECT / MODULE
OMP_VERSION = '19.8.9'
UPSTREAM = 'c6884ae630a67e6ab7d59ebdab70db0f51e171da'  # v19.8.9


def git(*args):
    """按提交读取原始字节，不受 Windows 检出换行和工作区编码影响。"""
    if not (FORK / '.git').exists():
        raise RuntimeError('请先执行 git submodule update --init -- vendor/oh-my-pi')
    return subprocess.check_output(['git', '-C', str(FORK), *args])


def revision():
    """读取主仓库索引锁定的子模块提交，要求工作树 HEAD 与其完全一致。"""
    command = ['git']
    marker = PROJECT / '.git'
    if os.name != 'nt' and marker.is_file():
        checkout = re.fullmatch(r'gitdir: ([A-Za-z]:[/\\][^\r\n]+)', marker.read_text(encoding='utf8').strip())
        if checkout:
            git_dir = subprocess.check_output(['wslpath', '-u', checkout[1]], text=True).strip()
            command += [f'--git-dir={git_dir}', f'--work-tree={PROJECT}']
    entry = subprocess.check_output([*command, 'ls-files', '-s', '--', MODULE], cwd=PROJECT).split()
    head = git('rev-parse', 'HEAD').strip()
    if len(entry) != 4 or entry[0] != b'160000' or entry[1] != head:
        raise RuntimeError('子模块与主仓库记录不一致，请同步 vendor/oh-my-pi')
    return head.decode()


def source_files(before, after):
    """枚举相对上游发行包的改动文件；零改动时返回空序列。"""
    if before == after:
        return
    changes = git('diff-tree', '-r', '--no-commit-id', '--no-renames', '--raw',
                  '--no-abbrev', before, after).decode().splitlines()
    for change in changes:
        info, name = change.split('\t', 1)
        _, mode, old, new, status = info.split()
        allowed = re.fullmatch(r'packages/(coding-agent|tui|wire)/src/[\w/-]+\.tsx?', name)
        if mode != '100644' or status not in ('A', 'M') or not allowed:
            raise ValueError(f'需复核的 Fork 变更 {name}')
        yield name.replace('packages/', 'pi-', 1), old, new


def materialize(root, before, after):
    """核对隔离发行包内原件与上游一致后，再覆盖任何经批准的最小 Fork 源文件。"""
    base = root / 'node_modules/@oh-my-pi'
    ready = {}
    for name, old, new in source_files(before, after):
        path = base / name
        if path.exists():
            raw = path.read_bytes()
            actual = hashlib.sha1(f'blob {len(raw)}\0'.encode() + raw).hexdigest()
        else:
            actual = '0' * 40
        if actual != old:
            raise ValueError(f'发行包源码与锁定版本不一致 {name}')
        ready[path] = git('cat-file', 'blob', new)
    for path, data in ready.items():
        path.write_bytes(data)
