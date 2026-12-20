"""从子模块的 Git 对象读取完整源码。历史提交只用于复现不同平台的对照环境。"""
import hashlib
from pathlib import Path
import re
import subprocess

PROJECT = Path(__file__).resolve().parents[2]
MODULE = 'vendor/oh-my-pi'
FORK = PROJECT / MODULE
UPSTREAM = '8894f6f8e14a056e48b35d0c8d3dd7067f8b2cb2'  # v19.8.4
BOOTSTRAP = 'eda60fc1478796d8ae50e759009a366aac9f98b9'  # 仅注入宿主，复现原版反例
POSIX = 'a2a6264a5245e768abd4baa8db7f43f3523befde'  # M0 继承套接字
DIRECT = '8c2e6ed4cf079f7774fd13d549c3c16ee4bbce82'  # Windows 未保护直传


def git(*args):
    """按提交读取原始字节，不受 Windows 检出换行和工作区编码影响。"""
    if not (FORK / '.git').exists():
        raise RuntimeError('请先执行 git submodule update --init -- vendor/oh-my-pi')
    return subprocess.check_output(['git', '-C', str(FORK), *args])


def revision():
    """正式路径只能使用父仓库记录的受保护提交。"""
    entry = subprocess.check_output(['git', 'ls-files', '-s', '--', MODULE], cwd=PROJECT).split()
    head = git('rev-parse', 'HEAD').strip()
    if len(entry) != 4 or entry[0] != b'160000' or entry[1] != head:
        raise RuntimeError('子模块与主仓库记录不一致，请同步 vendor/oh-my-pi')
    if head.decode() in (UPSTREAM, BOOTSTRAP, POSIX, DIRECT):
        raise RuntimeError('不可将未保护的对照提交用于桌面')
    git('cat-file', '-e', 'HEAD:packages/tui/src/driver/ownership.ts')
    return head.decode()


def source_files(before, after):
    """限定交互宿主、TUI 和桌面实际使用的本机推理适配器。"""
    changes = git('diff-tree', '-r', '--no-commit-id', '--no-renames', '--raw',
                  '--no-abbrev', before, after).decode().splitlines()
    for change in changes:
        info, name = change.split('\t', 1)
        _, mode, old, new, status = info.split()
        source = re.fullmatch(r'packages/(coding-agent|tui)/src/[\w/-]+\.tsx?', name)
        local = name == 'packages/ai/src/providers/openai-completions.ts' and status == 'M'
        if mode != '100644' or status not in ('A', 'M') or not (source or local):
            raise ValueError(f'需复核的 Fork 变更 {name}')
        yield name.replace('packages/', 'pi-', 1), old, new


def materialize(root, before, after):
    """先核对隔离发行包内全部原件，通过后再写入所选提交的完整文件。"""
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
