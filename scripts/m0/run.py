"""在新建的临时发行包副本上先跑反例，再打入剩余源码改动并复测。"""
import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
TESTS = ('session', 'plan', 'agents', 'approval', 'record', 'extensions', 'queue_reload', 'background')


def apply(root, bootstrap):
    """把上游 Git 路径映射到同版源码发行包。逐文件校验前后 Git 对象，防止零上下文错位。"""
    base = root / 'node_modules/@oh-my-pi'
    patch = (HERE / 'omp.patch').read_text().replace('a/packages/', 'a/pi-').replace('b/packages/', 'b/pi-')
    chunks = re.split(r'(?m)(?=^diff --git )', patch)
    for diff in filter(None, chunks):
        name = diff.splitlines()[0].split(' b/')[1]
        if (name in ('pi-coding-agent/src/main.ts', 'pi-coding-agent/src/rpc.ts')) != bootstrap:
            continue
        path = base / name
        before, after = diff.splitlines()[1 if 'new file mode' not in diff else 2].split()[1].split('..')

        def verify(expected):
            actual = subprocess.check_output(['git', 'hash-object', str(path)], cwd=base,
                                             text=True).strip() if path.exists() else '0' * 40
            if actual != expected:
                raise ValueError(f'源码与锁定版本不一致，停止应用差异 {name}')

        verify(before)
        subprocess.run(['git', 'apply', '--unidiff-zero', '-'], input=diff, text=True, cwd=base, check=True)
        verify(after)


def run(root, control, live):
    env = dict(os.environ, M0_ROOT=str(root), M0_TYPES_ROOT=str(root), PYTHONDONTWRITEBYTECODE='1')
    key = env.pop('M0_LOCAL_KEY', None)

    def test(name, *args):
        print('运行', name, *args, flush=True)
        subprocess.run([sys.executable, '-u', str(HERE / (name + '.py')), *args], cwd=root,
                       env=env, check=True, timeout=120)

    for name in ('package.json', 'package-lock.json'):
        shutil.copyfile(HERE / name, root / name)
    subprocess.run(['npm', 'ci', '--prefer-offline', '--ignore-scripts', '--no-fund', '--no-audit'],
                   cwd=root, env=env, check=True, timeout=300)
    apply(root, True)
    if control:
        for item in ('approval', 'record'):
            test(item, '--control')
    apply(root, False)
    subprocess.run(['bun', str(HERE / 'check.mts')], cwd=root, env=env, check=True, timeout=150)
    for item in TESTS:
        test(item)
    if live:
        env['M0_LOCAL_KEY'] = key
        test('live')
    print('M0 全部选定用例通过', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--control', action='store_true', help='在隔离目录复现原审批误命中和录制空帧')
    parser.add_argument('--live', action='store_true', help='另用本机 7863 服务发送一道随机算术题')
    args = parser.parse_args()
    if args.live and not os.environ.get('M0_LOCAL_KEY'):
        parser.error('真实模型需要 M0_LOCAL_KEY')
    if not __debug__ or os.environ.get('PYTHONOPTIMIZE'):
        parser.error('请启用 Python 断言')
    with tempfile.TemporaryDirectory(prefix='omp-m0-install-') as folder:
        run(Path(folder).resolve(), args.control, args.live)
