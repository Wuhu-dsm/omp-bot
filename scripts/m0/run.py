"""在隔离发行包上按 Fork 提交复现原版反例并回归 POSIX 宿主。"""
import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from omp_source import BOOTSTRAP, POSIX, UPSTREAM, materialize

HERE = Path(__file__).resolve().parent
TESTS = ('session', 'plan', 'agents', 'approval', 'record', 'extensions', 'queue_reload', 'background')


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
    if control:
        materialize(root, UPSTREAM, BOOTSTRAP)
        for item in ('approval', 'record'):
            test(item, '--control')
    materialize(root, BOOTSTRAP if control else UPSTREAM, POSIX)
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
